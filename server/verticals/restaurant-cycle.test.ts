// V3: the whole restaurant cycle with real roles. The "device" below does what the browser does: it loads
// /api/bridge/state, runs the same pure functions the screens run, and posts the difference to /api/bridge/sync.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { diffCollection, snapshotFrom, type CollectionSnapshot } from '../../services/web/sync';
import {
  cancelSale, processSale, processShiftVariance, type BusinessOptions, type BusinessState, type Result,
} from '../../services/business';
import {
  billTotals, freeTable, mergeTabs, removeFromTab, sendToTable, setBatchStatus, tabLines, takeLines, transferTab,
} from '../../services/pos/tableTabs';
import { buildDefaultChart } from '../../services/accounting/chart';
import { trialBalance } from '../../services/accounting/reports';
import { fromMinor, toMinor } from '../../services/money';
import type { CartItem, MenuItem, Order, Shift, Table } from '../../types';

const PW = 'Owner-Pass-2026';
const RATES = { taxRate: 0.15, serviceRate: 0.1 };
const NOW = () => new Date().toISOString();

const menu: MenuItem[] = [
  { id: 'm-burger', nameAr: 'برجر', nameEn: 'Burger', basePrice: 35, cost: 12, categoryId: 'c1', image: '', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'i-meat', quantity: 0.2 }, { inventoryItemId: 'i-bun', quantity: 1 }] },
  { id: 'm-juice', nameAr: 'عصير', nameEn: 'Juice', basePrice: 13, cost: 4, categoryId: 'c1', image: '', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'i-orange', quantity: 0.3 }] },
];
const line = (id: string, quantity: number): CartItem => {
  const m = menu.find((x) => x.id === id)!;
  return { ...m, quantity, selectedAddons: [], totalItemPrice: m.basePrice };
};

const COLS = ['orders', 'tables', 'inventory', 'stockMovements', 'treasury', 'shiftHistory', 'warehouses', 'menuItems'] as const;
type Col = typeof COLS[number];

class Device {
  cols: Record<string, any[]> = {};
  snaps: Record<string, CollectionSnapshot> = {};
  writable = new Set<string>();
  readable = new Set<string>();
  entries: any[] = [];
  seenEntries = new Set<string>();
  counters: BusinessState['counters'] = {};
  constructor(public client: Client, public code: string, public name: string) {}

  async load() {
    const s = (await this.client.request('GET', '/api/bridge/state')).body;
    this.writable = new Set(s.access.write);
    this.readable = new Set(s.access.read);
    for (const c of COLS) {
      const rows = s.collections[c] ?? [];
      this.cols[c] = rows.map((r: any) => r.data);
      this.snaps[c] = snapshotFrom(rows);
    }
    return s;
  }

  table(id: string): Table { return this.cols.tables.find((t) => t.id === id); }
  setTable(...ts: Table[]) { for (const t of ts) this.cols.tables = this.cols.tables.map((x) => (x.id === t.id ? t : x)); }

  biz(): BusinessState {
    return {
      inventory: this.cols.inventory, stockMovements: this.cols.stockMovements, treasury: this.cols.treasury, customers: [], suppliers: [],
      orders: this.cols.orders, purchases: [], counters: this.counters,
      ledger: { accounts: buildDefaultChart(), entries: [...this.entries], lock: { closedThrough: null } }, cancelled: [],
    };
  }
  opts(): BusinessOptions {
    return { menuItems: menu, warehouseId: 'wh1', allowNegativeStock: true, now: NOW(), by: { name: this.name, role: this.name }, deviceCode: this.code };
  }
  apply(r: Result) {
    if (r.ok === false) throw new Error((r as { message: string }).message);
    const st = (r as { state: BusinessState }).state;
    Object.assign(this.cols, { inventory: st.inventory, stockMovements: st.stockMovements, treasury: st.treasury, orders: st.orders });
    this.entries = st.ledger.entries;
    this.counters = st.counters;
  }

  /** Post only what this role may write (exactly like the web bridge) and return the server answer. */
  async save(values?: Record<string, unknown>) {
    const collections: Record<string, unknown> = {};
    for (const c of COLS) {
      if (!this.writable.has(c)) continue;
      const { diff, next } = diffCollection(this.snaps[c], this.cols[c]);
      if (diff.upsert || diff.delete) collections[c] = diff;
      this.snaps[c] = next;
    }
    const journalEntries = this.entries.filter((e) => !this.seenEntries.has(e.id));
    journalEntries.forEach((e) => this.seenEntries.add(e.id));
    const r = await this.client.request('POST', '/api/bridge/sync', { collections, values, journalEntries }, { 'x-client-id': `device-${this.code}-0000` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body;
  }
}

describe('restaurant: the full dine-in cycle with real roles', () => {
  let h: Harness;
  let owner: Client;
  let cashier: Device;
  let waiter: Device;
  let chef: Device;
  let manager: Device;
  let shift: Shift;

  beforeAll(async () => {
    h = await startHarness();
    const root = h.client();
    await root.request('POST', '/api/platform/auth/login', ADMIN);
    const t = await root.request('POST', '/api/platform/tenants', {
      vertical: 'restaurant', slug: 'resto-cycle', name: 'مطعم', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const login = async (username: string) => {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: 'resto-cycle', username, password: PW });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return c;
    };
    owner = await login('owner');
    const inv = (id: string, cost: number, qty: number) => ({ id, seq: 1, data: { id, nameAr: id, nameEn: id, unit: 'pcs', minLevel: 0, costPerUnit: cost, warehouseQuantities: { wh1: qty } } });
    const table = (id: string, seq: number) => ({ id, seq, data: { id, name: id, capacity: 4, status: 'available' } });
    const seed = await owner.request('POST', '/api/bridge/sync', {
      collections: {
        warehouses: { upsert: [{ id: 'wh1', seq: 1, data: { id: 'wh1', name: 'الرئيسي' } }] },
        inventory: { upsert: [inv('i-meat', 40, 50), inv('i-bun', 1, 200), inv('i-orange', 6, 80)] },
        menuItems: { upsert: menu.map((m, i) => ({ id: m.id, seq: i + 1, data: m })) },
        tables: { upsert: [table('T1', 1), table('T2', 2), table('T3', 3)] },
      },
      values: { settings: { ...RATES, restaurantNameAr: 'مطعم', currencyAr: 'ر.س', currencyEn: 'SAR' } },
    });
    expect(seed.body.rejected, JSON.stringify(seed.body)).toEqual([]);

    const branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    const staff = async (username: string, role: string, code: string) => {
      const u = await owner.request('POST', '/api/admin/users', { username, displayName: username, password: PW, roles: [role], branchIds: [branch], mustChangePassword: false });
      expect(u.status, JSON.stringify(u.body)).toBe(201);
      return new Device(await login(username), code, username);
    };
    cashier = await staff('cashier1', 'cashier', '01');
    waiter = await staff('waiter1', 'waiter', '02');
    chef = await staff('chef1', 'chef', '03');
    manager = await staff('manager1', 'branch_manager', '04');
  }, 180_000);
  afterAll(async () => { await h?.close(); }, 120_000);

  const stored = async (collection: string) => ((await owner.request('GET', '/api/bridge/state')).body.collections[collection] ?? []).map((r: any) => r.data);
  const storedTable = async (id: string) => (await stored('tables')).find((t: any) => t.id === id);
  const qtyOf = async (id: string) => (await stored('inventory')).find((i: any) => i.id === id).warehouseQuantities.wh1;

  /** What POS does when a bill is paid: one sale through processSale, the table updated with it. */
  const pay = async (d: Device, tableId: string, items: CartItem[], after: Table, method: 'cash' | 'card' = 'cash') => {
    const t = billTotals(items, RATES, true);
    const order: Order = {
      id: `ORD-${d.code}-${Math.random().toString(36).slice(2, 10)}`, items, subtotal: t.subtotal, discount: 0, tax: t.tax,
      serviceCharge: t.serviceCharge, total: t.total, paymentMethod: method, type: 'dine-in', tableId, status: 'completed', createdAt: NOW(), shiftId: shift.id,
    };
    d.apply(processSale(d.biz(), order, d.opts()));
    d.setTable(after);
    const r = await d.save();
    expect(r.rejected, JSON.stringify(r.rejected)).toEqual([]);
    return d.cols.orders.find((o) => o.id === order.id) as Order & { invoiceNumber: string };
  };

  it('cashier opens a shift; the waiter cannot', async () => {
    await cashier.load();
    await waiter.load();
    shift = { id: 'SH-1', userId: 'cashier1', userName: 'cashier1', startTime: NOW(), startBalance: 200, totalSales: 0, status: 'open' };
    expect((await cashier.save({ activeShift: shift })).rejected).toEqual([]);
    const no = await waiter.save({ activeShift: { ...shift, id: 'SH-W' } });
    expect(no.rejected.map((r: any) => r.code)).toEqual(['FORBIDDEN']);
  });

  it('the waiter sends rounds to the kitchen; stock is not touched before payment', async () => {
    await waiter.load();
    const r1 = sendToTable(waiter.table('T1'), [line('m-burger', 2), line('m-juice', 1)], NOW(), 'b1');
    waiter.setTable((r1 as { value: Table }).value);
    expect((await waiter.save()).rejected).toEqual([]);
    const r2 = sendToTable(waiter.table('T1'), [line('m-juice', 2)], NOW(), 'b2');
    waiter.setTable((r2 as { value: Table }).value);
    expect((await waiter.save()).rejected).toEqual([]);
    const t = await storedTable('T1');
    expect(t.status).toBe('occupied');
    expect(t.tab.batches.map((b: any) => b.status)).toEqual(['pending', 'pending']);
    expect(await qtyOf('i-bun')).toBe(200);
  });

  it('the chef sees table rounds and moves them through the kitchen statuses', async () => {
    await chef.load();
    expect(chef.readable.has('tables')).toBe(true);
    expect(chef.cols.tables.find((t) => t.id === 'T1').tab.batches).toHaveLength(2);
    chef.setTable(setBatchStatus(chef.table('T1'), 'b1', 'preparing'));
    expect((await chef.save()).rejected).toEqual([]);
    chef.setTable(setBatchStatus(chef.table('T1'), 'b1', 'ready'));
    expect((await chef.save()).rejected).toEqual([]);
    expect((await storedTable('T1')).tab.batches.map((b: any) => b.status)).toEqual(['ready', 'pending']);
  });

  it('a chef status sent from a stale screen does not erase a newer round from the waiter', async () => {
    await chef.load();
    await waiter.load();
    const more = sendToTable(waiter.table('T1'), [line('m-burger', 1)], NOW(), 'b3');
    waiter.setTable((more as { value: Table }).value);
    await waiter.save();
    chef.setTable(setBatchStatus(chef.table('T1'), 'b2', 'preparing')); // chef has not seen b3
    expect((await chef.save()).rejected).toEqual([]);
    const t = await storedTable('T1');
    expect(t.tab.batches.map((b: any) => [b.id, b.status])).toEqual([['b1', 'ready'], ['b2', 'preparing'], ['b3', 'pending']]);
  });

  it('the chef cannot change a bill, free or delete a table, or create and re-price invoices', async () => {
    await chef.load();
    const before = await storedTable('T1');
    chef.setTable(freeTable(chef.table('T1')));
    await chef.save();
    expect(await storedTable('T1')).toEqual(before);
    await chef.load();
    chef.cols.tables = chef.cols.tables.filter((t) => t.id !== 'T3');
    await chef.save();
    expect(await storedTable('T3')).toBeTruthy();
    const forged = await chef.client.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: [{ id: 'ORD-CHEF', seq: 9, data: { id: 'ORD-CHEF', items: [line('m-juice', 1)], subtotal: 11.3, tax: 1.7, serviceCharge: 0, total: 13, discount: 0, paymentMethod: 'cash', type: 'takeaway', status: 'completed', createdAt: NOW() } }] } },
    });
    expect(forged.body.rejected.map((r: any) => r.code)).toEqual(['FORBIDDEN']);
    expect((await stored('orders')).find((o: any) => o.id === 'ORD-CHEF')).toBeUndefined();
  });

  it('transfer then merge keeps every line and kitchen status', async () => {
    await waiter.load();
    const moved = transferTab(waiter.table('T1'), waiter.table('T2'));
    waiter.setTable(...(moved as { value: [Table, Table] }).value);
    expect((await waiter.save()).rejected).toEqual([]);
    expect((await storedTable('T1')).status).toBe('available');
    expect((await storedTable('T1')).tab).toBeUndefined();

    const extra = sendToTable(waiter.table('T3'), [line('m-juice', 1)], NOW(), 'b4');
    waiter.setTable((extra as { value: Table }).value);
    await waiter.save();
    const merged = mergeTabs(waiter.table('T2'), waiter.table('T3'));
    waiter.setTable(...(merged as { value: [Table, Table] }).value);
    expect((await waiter.save()).rejected).toEqual([]);
    const t2 = await storedTable('T2');
    expect(t2.tab.batches.map((b: any) => b.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
    const qty = Object.fromEntries(tabLines(t2).map((l) => [l.id, l.quantity]));
    expect(qty).toEqual({ 'm-burger': 3, 'm-juice': 4 });
    expect((await storedTable('T3')).status).toBe('available');
  });

  it('split bill: several invoices add up to the whole bill, VAT and service on each; the table is freed at the end', async () => {
    await cashier.load();
    const all = tabLines(cashier.table('T2'));
    const whole = billTotals(all, RATES, true);
    // 3 burgers + 4 juices = 157 SAR of menu prices: ex VAT 136.52, service 13.65, VAT 22.53
    expect(whole).toMatchObject({ subtotal: 136.52, serviceCharge: 13.65, tax: 22.53, total: 172.7 });

    const first = takeLines(all, all.map((l) => (l.id === 'm-burger' ? 1 : 0)));
    const { taken } = (first as { value: { taken: CartItem[] } }).value;
    const after1 = (removeFromTab(cashier.table('T2'), taken) as { value: Table }).value;
    const inv1 = await pay(cashier, 'T2', taken, after1, 'card');
    expect((await storedTable('T2')).status).toBe('occupied');

    const rest = tabLines(cashier.table('T2'));
    const after2 = (removeFromTab(cashier.table('T2'), rest) as { value: Table }).value;
    const inv2 = await pay(cashier, 'T2', rest, after2);
    const t2 = await storedTable('T2');
    expect(t2.status).toBe('available');
    expect(t2.tab).toBeUndefined();

    for (const inv of [inv1, inv2]) {
      expect(toMinor(inv.subtotal) + toMinor(inv.serviceCharge) + toMinor(inv.tax)).toBe(toMinor(inv.total));
    }
    // each invoice rounds its own VAT and service, so the parts may differ from the whole by one halala per extra invoice
    expect(Math.abs(toMinor(inv1.total) + toMinor(inv2.total) - toMinor(whole.total))).toBeLessThanOrEqual(1);
    expect(inv1.invoiceNumber).not.toBe(inv2.invoiceNumber);
    // recipe: 3 burgers, 4 juices left the warehouse, once
    expect(await qtyOf('i-bun')).toBe(197);
    expect(await qtyOf('i-meat')).toBeCloseTo(49.4, 3);
    expect(await qtyOf('i-orange')).toBeCloseTo(78.8, 3);
  });

  it('a waiter cannot void a paid invoice; a manager can, and the recipe stock returns', async () => {
    const order = (await stored('orders')).find((o: any) => o.paymentMethod === 'cash');
    await waiter.load();
    const bad = await waiter.client.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: [{ id: order.id, seq: 1, data: { ...order, status: 'cancelled' } }] } },
    });
    expect(bad.body.rejected.map((r: any) => r.code)).toEqual(['FORBIDDEN']);
    expect((await stored('orders')).find((o: any) => o.id === order.id).status).toBe('completed');

    const buns = await qtyOf('i-bun');
    await manager.load();
    manager.apply(cancelSale(manager.biz(), order.id, 'طلب خاطئ', manager.opts()));
    expect((await manager.save()).rejected).toEqual([]);
    expect((await stored('orders')).find((o: any) => o.id === order.id).status).toBe('cancelled');
    const burgers = order.items.find((l: any) => l.id === 'm-burger')?.quantity ?? 0;
    expect(await qtyOf('i-bun')).toBe(buns + burgers);
  });

  it('paid dine-in order without a tab: the chef completes its ticket and the table is free again', async () => {
    await cashier.load();
    const items = [line('m-juice', 1)];
    const occupied: Table = { ...cashier.table('T3'), status: 'occupied', currentOrderId: 'x' };
    const order = await pay(cashier, 'T3', items, occupied);
    cashier.setTable({ ...cashier.table('T3'), currentOrderId: order.id });
    cashier.cols.orders = cashier.cols.orders.map((o) => (o.id === order.id ? { ...o, status: 'pending' } : o));
    expect((await cashier.save()).rejected).toEqual([]);

    await chef.load();
    for (const status of ['preparing', 'ready', 'completed']) {
      chef.cols.orders = chef.cols.orders.map((o) => (o.id === order.id ? { ...o, status, total: 1 } : o));
      if (status === 'completed') chef.setTable({ ...chef.table('T3'), status: 'available', currentOrderId: undefined });
      expect((await chef.save()).rejected).toEqual([]);
    }
    const saved = (await stored('orders')).find((o: any) => o.id === order.id);
    expect(saved).toMatchObject({ status: 'completed', total: order.total });
    expect((await storedTable('T3')).status).toBe('available');
  });

  it('the cashier closes the shift with a variance and every journal entry balances', async () => {
    await cashier.load();
    const orders = cashier.cols.orders.filter((o) => o.shiftId === shift.id);
    const cashIn = orders.filter((o) => o.paymentMethod === 'cash' && o.status !== 'cancelled').reduce((s, o) => s + toMinor(o.total), 0);
    const expected = fromMinor(toMinor(shift.startBalance) + cashIn);
    cashier.apply(processShiftVariance(cashier.biz(), { id: shift.id, userName: 'cashier1', variance: -5 }, cashier.opts()));
    cashier.cols.shiftHistory = [{ ...shift, status: 'closed', endTime: NOW(), endBalance: expected - 5, expectedBalance: expected, variance: -5 }, ...cashier.cols.shiftHistory];
    expect((await cashier.save({ activeShift: null })).rejected).toEqual([]);

    const kv = (await owner.request('GET', '/api/bridge/kv')).body.data;
    const entries = JSON.parse(kv.journal_entries);
    expect(entries.length).toBeGreaterThanOrEqual(4);
    for (const e of entries) {
      const d = e.lines.reduce((s: number, l: any) => s + toMinor(l.debit), 0);
      const c = e.lines.reduce((s: number, l: any) => s + toMinor(l.credit), 0);
      expect(d, e.description).toBe(c);
    }
    const tb = trialBalance(buildDefaultChart(), entries);
    expect(toMinor(tb.totalDebit)).toBe(toMinor(tb.totalCredit));
  });
});

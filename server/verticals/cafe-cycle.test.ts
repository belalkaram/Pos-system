// Full cafe cycle, run the way the browser does it: the pure functions in services/business.ts change the state,
// then the changed records go to POST /api/bridge/sync under the signed-in user's own role.
// owner: setup, purchase, cancel, return — cashier: shift and sales — barista: kitchen statuses.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { buildDefaultChart, ACC } from '../../services/accounting/chart';
import {
  cancelSale, processPurchase, processSale, processShiftVariance, returnSaleItems,
  type BusinessOptions, type BusinessState, type Result,
} from '../../services/business';
import { calculateTotals } from '../../services/totals';
import { formatOrderDisplayNumber, newOrderId } from '../../services/numbering';
import { sendToTable, setBatchStatus } from '../../services/pos/tableTabs';
import type { CartItem, MenuItem, Order, Table } from '../../types';

const PW = 'Owner-Pass-2026';
const STAFF_PW = 'Staff-Pass-2026';
const NOW = '2026-12-20T10:00:00.000Z';
const WH = 'wh-1';

const latte: MenuItem = {
  id: 'm-latte', nameAr: 'لاتيه', nameEn: 'Latte', basePrice: 15, cost: 3.3, categoryId: 'cat-hot', image: '', available: true,
  variants: [{ id: 'v-l', nameAr: 'كبير', nameEn: 'Large', price: 4 }],
  addons: [{ id: 'a-shot', nameAr: 'شوت إضافي', nameEn: 'Extra shot', price: 3 }],
  // coffee and milk are bought in kg / litres while the recipe is written in grams / millilitres
  recipe: [
    { inventoryItemId: 'i-coffee', quantity: 18, unit: 'g' },
    { inventoryItemId: 'i-milk', quantity: 200, unit: 'ml' },
    { inventoryItemId: 'i-cup', quantity: 1 },
  ],
};

interface Actor { client: Client; headers: Record<string, string>; code: string; name: string; role: string }

const emptyState = (): BusinessState => ({
  inventory: [
    { id: 'i-coffee', nameAr: 'بن', nameEn: 'Coffee beans', unit: 'kg', minLevel: 1, costPerUnit: 0, warehouseQuantities: { [WH]: 0 } },
    { id: 'i-milk', nameAr: 'حليب', nameEn: 'Milk', unit: 'L', minLevel: 1, costPerUnit: 0, warehouseQuantities: { [WH]: 0 } },
    { id: 'i-cup', nameAr: 'كوب', nameEn: 'Cup', unit: 'pc', minLevel: 10, costPerUnit: 0, warehouseQuantities: { [WH]: 0 } },
  ],
  stockMovements: [], treasury: [], customers: [], orders: [], purchases: [], counters: {}, cancelled: [],
  suppliers: [{ id: 's-1', name: 'محمصة', phone: '', balance: 0 }],
  ledger: { accounts: buildDefaultChart(), entries: [], lock: { closedThrough: null } },
});

const line = (quantity: number, large: boolean, shot: boolean): CartItem => ({
  ...latte, quantity,
  ...(large ? { selectedVariant: latte.variants[0] } : {}),
  selectedAddons: shot ? [latte.addons[0]] : [],
  totalItemPrice: latte.basePrice + (large ? 4 : 0) + (shot ? 3 : 0),
});

describe('cafe full cycle with real roles', () => {
  let h: Harness;
  let owner: Actor;
  let cashier: Actor;
  let barista: Actor;
  let st = emptyState();
  let table: Table = { id: 't-1', name: 'طاولة 1', capacity: 4, status: 'available' } as Table;
  let seq = 0;
  let displaySeq = 0;

  const call = (a: Actor, method: string, path: string, body?: unknown) => a.client.request(method, path, body, a.headers);

  async function push(a: Actor, collections: Record<string, any>, extra: Record<string, unknown> = {}) {
    const r = await call(a, 'POST', '/api/bridge/sync', { collections, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as { rejected: any[]; denied: string[] };
  }

  /** Send what a business action changed, exactly like the browser's diff. */
  async function commit(a: Actor, next: BusinessState, extra: Record<string, unknown> = {}) {
    const collections: Record<string, { upsert: any[] }> = {};
    for (const name of ['orders', 'purchases', 'inventory', 'stockMovements', 'treasury', 'customers', 'suppliers'] as const) {
      const before = new Map((st[name] as any[]).map((x) => [x.id, JSON.stringify(x)]));
      const changed = (next[name] as any[]).filter((x) => before.get(x.id) !== JSON.stringify(x));
      if (changed.length) collections[name] = { upsert: changed.map((x) => ({ id: x.id, seq: ++seq, data: x })) };
    }
    const known = new Set(st.ledger.entries.map((e) => e.id));
    const journalEntries = next.ledger.entries.filter((e) => !known.has(e.id));
    const body = await push(a, collections, { journalEntries, ...extra });
    st = next;
    expect(body.rejected).toEqual([]);
    expect(body.denied).toEqual([]);
  }

  const options = (a: Actor): BusinessOptions => ({
    menuItems: [latte], warehouseId: WH, warehouseIds: [WH], allowNegativeStock: false, now: NOW,
    by: { name: a.name, role: a.role }, deviceCode: a.code,
  });
  const ok = (r: Result): BusinessState => {
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return (r as Extract<Result, { ok: true }>).state;
  };

  function newOrder(items: CartItem[], method: Order['paymentMethod'], shiftId: string): Order {
    const gross = items.reduce((n, i) => n + i.totalItemPrice * i.quantity, 0);
    const t = calculateTotals({ itemsGross: gross, taxRate: 0.15, pricesIncludeTax: true });
    return {
      id: newOrderId(), orderNumber: formatOrderDisplayNumber(++displaySeq, cashier.code), items,
      subtotal: t.subtotal, discount: 0, tax: t.tax, serviceCharge: 0, total: t.total,
      paymentMethod: method, type: 'takeaway', status: 'pending', createdAt: NOW, shiftId,
    } as Order;
  }

  const serverState = async () => (await call(owner, 'GET', '/api/bridge/state')).body.collections as Record<string, { id: string; data: any }[]>;
  const stock = async (id: string) => (await serverState()).inventory.find((r) => r.id === id)!.data.warehouseQuantities[WH] as number;
  const balance = async (code: string) => {
    const kv = (await call(owner, 'GET', '/api/bridge/kv')).body.data;
    const entries = JSON.parse(kv.journal_entries) as { lines: { accountCode: string; debit: number; credit: number }[] }[];
    return Math.round(entries.flatMap((e) => e.lines).filter((l) => l.accountCode === code)
      .reduce((n, l) => n + l.debit - l.credit, 0) * 100) / 100;
  };

  beforeAll(async () => {
    h = await startHarness();
    const root = h.client();
    await root.request('POST', '/api/platform/auth/login', ADMIN);
    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'cafe', slug: 'cycle-cafe', name: 'كافيه الدورة', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const signIn = async (username: string, password: string, device: string, name: string, role: string): Promise<Actor> => {
      const client = h.client();
      expect((await client.request('POST', '/api/auth/login', { tenant: 'cycle-cafe', username, password })).status).toBe(200);
      const headers = { 'x-client-id': device };
      const reg = await client.request('POST', '/api/bridge/device', { deviceId: device }, headers);
      return { client, headers, code: reg.body.data.code, name, role };
    };
    owner = await signIn('owner', PW, 'owner-device-1', 'المالك', 'admin');

    const branchId = (await call(owner, 'GET', '/api/admin/branches')).body.data[0].id;
    for (const [username, role] of [['cashier1', 'cashier'], ['barista1', 'barista']]) {
      const u = await call(owner, 'POST', '/api/admin/users', {
        username, displayName: username, password: STAFF_PW, roles: [role], branchIds: [branchId], mustChangePassword: false,
      });
      expect(u.status, JSON.stringify(u.body)).toBe(201);
    }
    cashier = await signIn('cashier1', STAFF_PW, 'cashier-device', 'cashier1', 'cashier');
    barista = await signIn('barista1', STAFF_PW, 'barista-device', 'barista1', 'chef');

    const rec = (id: string, data: any) => ({ id, seq: ++seq, data });
    const seed = await push(owner, {
      categories: { upsert: [rec('cat-hot', { id: 'cat-hot', nameAr: 'ساخن', nameEn: 'Hot' })] },
      menuItems: { upsert: [rec(latte.id, latte)] },
      warehouses: { upsert: [rec(WH, { id: WH, name: 'الرئيسي' })] },
      inventory: { upsert: st.inventory.map((i) => rec(i.id, i)) },
      suppliers: { upsert: st.suppliers.map((s) => rec(s.id, s)) },
      tables: { upsert: [rec(table.id, table)] },
    }, { values: { settings: { taxRate: 0.15, serviceRate: 0 } } });
    expect(seed.rejected).toEqual([]);
    expect((await call(owner, 'PUT', '/api/bridge/kv/chart_of_accounts', { value: JSON.stringify(buildDefaultChart()) })).status).toBe(200);
  }, 180_000);

  afterAll(async () => { await h?.close(); }, 120_000);

  it('keeps the recipe units the menu screen saved', async () => {
    const menu = (await call(cashier, 'GET', '/api/bridge/state')).body.collections.menuItems;
    expect(menu[0].data.recipe).toEqual(latte.recipe);
    expect(menu[0].data.variants).toEqual(latte.variants);
    expect(menu[0].data.addons).toEqual(latte.addons);
  });

  it('buys ingredients in kg and litres with VAT, at cost excluding VAT', async () => {
    await commit(owner, ok(processPurchase(st, {
      id: 'pu-1', invoiceNumber: 'S-1', supplierId: 's-1', supplierName: 'محمصة', warehouseId: WH, date: NOW, paymentMethod: 'cash',
      items: [
        { inventoryItemId: 'i-coffee', quantity: 5, cost: 115, total: 575 },
        { inventoryItemId: 'i-milk', quantity: 20, cost: 5.75, total: 115 },
        { inventoryItemId: 'i-cup', quantity: 100, cost: 0.575, total: 57.5 },
      ],
      totalAmount: 747.5, vat: 97.5,
    } as any, options(owner))));
    expect(await stock('i-coffee')).toBe(5);
    expect(st.inventory.map((i) => i.costPerUnit)).toEqual([100, 5, 0.5]);
    expect(await balance(ACC.INVENTORY)).toBe(650);
    expect(await balance(ACC.VAT_INPUT)).toBe(97.5);
  });

  let cashSale: Order;
  let shiftId: string;

  it('cashier opens a shift and sells for cash and card; the recipe leaves stock in the stock unit', async () => {
    shiftId = 'SH-1';
    const shift = { id: shiftId, userId: 'cashier1', userName: 'cashier1', startTime: NOW, startBalance: 100, totalSales: 0, status: 'open' };
    expect((await push(cashier, {}, { values: { activeShift: shift } })).rejected).toEqual([]);

    cashSale = newOrder([line(2, true, true)], 'cash', shiftId);
    await commit(cashier, ok(processSale(st, cashSale, options(cashier))));
    expect(await stock('i-coffee')).toBe(4.964);
    expect(await stock('i-milk')).toBe(19.6);
    expect(await stock('i-cup')).toBe(98);

    await commit(cashier, ok(processSale(st, newOrder([line(1, false, false)], 'card', shiftId), options(cashier))));
    expect(await stock('i-cup')).toBe(97);
    // 3 lattes x (18 g x 100 + 200 ml x 5 + 1 cup x 0.5) = 9.90
    expect(await balance(ACC.COGS)).toBe(9.9);
    expect(await balance(ACC.CASH)).toBe(-703.5); // -747.50 purchase + 44 sale
    expect(await balance(ACC.BANK)).toBe(15);
  });

  it('an open table bill (held order) goes to the kitchen without touching stock or the till', async () => {
    const before = await stock('i-cup');
    const sent = sendToTable(table, [line(1, false, false)], NOW, 'b-1');
    expect(sent.ok).toBe(true);
    table = (sent as { value: Table }).value;
    expect((await push(cashier, { tables: { upsert: [{ id: table.id, seq: ++seq, data: table }] } })).rejected).toEqual([]);
    expect((await call(cashier, 'PUT', '/api/bridge/kv/pos_held_orders', { value: JSON.stringify([{ id: 'h1', items: [line(1, false, false)] }]) })).status).toBe(200);

    table = setBatchStatus(table, 'b-1', 'ready');
    expect((await push(barista, { tables: { upsert: [{ id: table.id, seq: ++seq, data: table }] } })).rejected).toEqual([]);
    expect(await stock('i-cup')).toBe(before);
    expect((await serverState()).tables[0].data.tab.batches[0].status).toBe('ready');
  });

  it('barista moves the order through the kitchen but cannot change its money or the till', async () => {
    for (const status of ['preparing', 'ready', 'completed'] as const) {
      const next = { ...st, orders: st.orders.map((o) => (o.id === cashSale.id ? { ...o, status } : o)) };
      await commit(barista, next);
      expect((await serverState()).orders.find((o) => o.id === cashSale.id)!.data.status).toBe(status);
    }
    const saved = st.orders.find((o) => o.id === cashSale.id)!;
    const tampered = await push(barista, {
      orders: { upsert: [{ id: saved.id, seq: ++seq, data: { ...saved, total: 1 } }] },
      treasury: { upsert: [{ id: 'TX-fake', seq: ++seq, data: { id: 'TX-fake', type: 'income', amount: 500, referenceId: saved.id } }] },
    });
    expect(tampered.rejected.map((r) => r.id)).toContain(saved.id);
    expect((await serverState()).orders.find((o) => o.id === saved.id)!.data.total).toBe(44);
  });

  it('cashier may not cancel an invoice', async () => {
    const saved = st.orders.find((o) => o.id === cashSale.id)!;
    const r = await push(cashier, { orders: { upsert: [{ id: saved.id, seq: ++seq, data: { ...saved, status: 'cancelled' } }] } });
    expect(r.rejected).toEqual([expect.objectContaining({ collection: 'orders', code: 'FORBIDDEN' })]);
  });

  it('owner cancels a sale: ingredients, till and journal come back', async () => {
    const cups = await stock('i-cup');
    const coffee = await stock('i-coffee');
    const cogs = await balance(ACC.COGS);
    const order = newOrder([line(3, false, true)], 'cash', shiftId);
    await commit(cashier, ok(processSale(st, order, options(cashier))));
    expect(await stock('i-cup')).toBe(cups - 3);
    await commit(owner, ok(cancelSale(st, order.id, 'خطأ في الطلب', options(owner))));
    expect(await stock('i-cup')).toBe(cups);
    expect(await stock('i-coffee')).toBe(coffee);
    expect(await balance(ACC.COGS)).toBe(cogs);
    expect((await serverState()).orders.find((o) => o.id === order.id)!.data.status).toBe('cancelled');
  });

  it('owner returns one of the two lattes: half the money, stock and COGS come back', async () => {
    await commit(owner, ok(returnSaleItems(st, cashSale.id, [{ id: latte.id, quantity: 1 }], 'المشروب بارد', options(owner))));
    expect(await stock('i-coffee')).toBe(4.964);
    expect(await stock('i-milk')).toBe(19.6);
    expect(await stock('i-cup')).toBe(98);
    expect(st.orders.find((o) => o.id === cashSale.id)!.refunded).toMatchObject({ total: 22, cogs: 3.3 });
    expect(await balance(ACC.COGS)).toBe(6.6);
  });

  it('cashier closes the shift with a shortage; books balance and match the stock on hand', async () => {
    // drawer: 100 opening + 44 cash + 66 cash sale - 66 cancelled - 22 returned = 122; counted 120
    const cashMoves = st.treasury.filter((t) => t.paymentMethod === 'cash' && t.shiftId === shiftId);
    const expected = 100 + cashMoves.reduce((n, t) => n + (t.type === 'income' ? t.amount : -t.amount), 0);
    expect(expected).toBe(122);
    const variance = ok(processShiftVariance(st, { id: shiftId, userName: 'cashier1', variance: 120 - expected }, options(cashier)));
    await commit(cashier, variance, { values: { activeShift: null } });
    const closed = { id: shiftId, userId: 'cashier1', userName: 'cashier1', startTime: NOW, endTime: NOW, startBalance: 100, endBalance: 120, expectedBalance: expected, variance: -2, status: 'closed' };
    expect((await push(cashier, { shiftHistory: { upsert: [{ id: shiftId, seq: ++seq, data: closed }] } })).rejected).toEqual([]);

    const collections = await serverState();
    expect(collections.shiftHistory.map((s) => s.data.variance)).toEqual([-2]);

    const kv = (await call(owner, 'GET', '/api/bridge/kv')).body.data;
    const entries = JSON.parse(kv.journal_entries) as { lines: { debit: number; credit: number }[] }[];
    expect(entries).toHaveLength(st.ledger.entries.length);
    for (const e of entries) {
      expect(e.lines.reduce((n, l) => n + Math.round((l.debit - l.credit) * 100), 0)).toBe(0);
    }
    const valueOnHand = collections.inventory.reduce((n, r) => n + r.data.warehouseQuantities[WH] * r.data.costPerUnit, 0);
    expect(await balance(ACC.INVENTORY)).toBeCloseTo(valueOnHand, 2);
    expect(await balance(ACC.INVENTORY)).toBe(643.4);
  });
});

// V1: expiry batches are consumed first-expired-first-out by the sales that arrive through the bridge sync,
// put back by cancellations / returns / deletions, and never consumed twice.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { calculateTotals, lineTotal } from '../../services/totals';
import { newOrderId } from '../../services/numbering';
import { localToday } from '../../services/pos/promotions';

const PW = 'Owner-Pass-2026';
const CASHIER_PW = 'Cashier-Pass-2026';
const day = (offset: number) => localToday(new Date(Date.now() + offset * 86_400_000));

// Set TEST_PG_ADMIN_URL to run against real Postgres too (real row locks).
const real = process.env.TEST_PG_ADMIN_URL
  ? { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `bc${Date.now().toString(36)}_` }
  : undefined;

describe('expiry batch consumption', () => {
  let h: Harness;
  let root: Client;
  let owner: Client;
  let cashier: Client;
  let tenantId = '';
  let n = 0;

  const login = async (slug: string, username: string, password: string) => {
    const c = h.client();
    const r = await c.request('POST', '/api/auth/login', { tenant: slug, username, password });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return c;
  };

  beforeAll(async () => {
    h = await startHarness({ real });
    root = h.client();
    expect((await root.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);
    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket', slug: 'fefo-market', name: 'سوبرماركت الصلاحية', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    tenantId = created.body.data.id;
    owner = await login('fefo-market', 'owner', PW);
    const branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    await owner.request('POST', '/api/admin/users', {
      username: 'till1', displayName: 'كاشير', password: CASHIER_PW, roles: ['cashier'], branchIds: [branch], mustChangePassword: false,
    });
    cashier = await login('fefo-market', 'till1', CASHIER_PW);
  }, 180_000);

  afterAll(async () => { await h?.close(); }, 120_000);

  // ---------------- helpers
  const item = async (extra: Record<string, unknown> = {}) => {
    const r = await owner.request('POST', '/api/data/items', { nameAr: `صنف ${++n}`, price: 10, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data.id as string;
  };
  const batch = async (itemId: string, expiresOn: string, quantity: number) => {
    const r = await owner.request('POST', '/api/data/batches', { itemId, expiresOn, quantity, batchNo: `B${++n}` });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data.id as string;
  };
  const qty = async (id: string) => Number((await owner.request('GET', `/api/data/batches/${id}`)).body.data.quantity);
  const order = (lines: [string, number][], extra: Record<string, unknown> = {}) => {
    const items = lines.map(([id, quantity]) => ({ id, nameAr: 'x', quantity, totalItemPrice: 10, basePrice: 10, selectedAddons: [] }));
    const t = calculateTotals({ itemsGross: items.reduce((s, i) => s + lineTotal(10, i.quantity), 0), taxRate: 0.15 });
    const id = newOrderId();
    return {
      id, items, subtotal: t.subtotal, discount: 0, tax: t.tax, serviceCharge: 0, total: t.total,
      paymentMethod: 'cash', type: 'takeaway', status: 'completed', createdAt: new Date().toISOString(), ...extra,
    } as Record<string, any>;
  };
  const push = async (c: Client, ...orders: Record<string, any>[]) => {
    const r = await c.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: orders.map((o, i) => ({ id: o.id, seq: i + 1, data: o })) } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.rejected).toEqual([]);
  };

  it('takes from the batch that expires first, skips expired ones, and never takes twice', async () => {
    const milk = await item();
    const later = await batch(milk, day(30), 10);
    const expired = await batch(milk, day(-1), 5);
    const soon = await batch(milk, day(2), 10);
    const o = order([[milk, 8], [milk, 4]]);
    await push(cashier, o);
    expect([await qty(expired), await qty(soon), await qty(later)]).toEqual([5, 0, 8]);

    await push(cashier, o); // the outbox re-sends the same batch
    await push(owner, { ...o, status: 'preparing' });
    expect([await qty(expired), await qty(soon), await qty(later)]).toEqual([5, 0, 8]);
  });

  it('puts the quantity back to the same batches on partial return, cancellation and deletion', async () => {
    const yogurt = await item();
    const soon = await batch(yogurt, day(3), 10);
    const later = await batch(yogurt, day(40), 10);
    const o = order([[yogurt, 12]]);
    await push(owner, o);
    expect([await qty(soon), await qty(later)]).toEqual([0, 8]);

    const returned = { ...o, returnedQty: { [yogurt]: 3 } };
    await push(owner, returned);
    await push(owner, returned);
    expect([await qty(soon), await qty(later)]).toEqual([1, 10]);

    await push(owner, { ...returned, status: 'cancelled' });
    await push(owner, { ...returned, status: 'cancelled' });
    expect([await qty(soon), await qty(later)]).toEqual([10, 10]);

    const o2 = order([[yogurt, 4]]);
    await push(owner, o2);
    expect(await qty(soon)).toBe(6);
    const del = await owner.request('POST', '/api/bridge/sync', { collections: { orders: { delete: [o2.id] } } });
    expect(del.status).toBe(200);
    expect(await qty(soon)).toBe(10);
  });

  it('accepts a sale larger than the batches, and returns only what was taken', async () => {
    const bread = await item();
    const only = await batch(bread, day(1), 2);
    const o = order([[bread, 5]]);
    await push(cashier, o);
    expect(await qty(only)).toBe(0);
    // the 3 that no batch covered are returned first
    await push(owner, { ...o, returnedQty: { [bread]: 3 } });
    expect(await qty(only)).toBe(0);
    await push(owner, { ...o, returnedQty: { [bread]: 4 } });
    expect(await qty(only)).toBe(1);
    // a later batch is not consumed by re-sending the old sale
    const fresh = await batch(bread, day(9), 7);
    await push(owner, { ...o, returnedQty: { [bread]: 4 } });
    expect(await qty(fresh)).toBe(7);
  });

  it('keeps three decimals for weighted items and leaves items without batches alone', async () => {
    const cheese = await item({ isWeighted: true });
    const plain = await item();
    const b = await batch(cheese, day(5), 2.5);
    const o = order([[cheese, 0.84], [cheese, 0.375], [plain, 3]]);
    await push(owner, o);
    expect(await qty(b)).toBe(1.285);
    await push(owner, { ...o, returnedQty: { [cheese]: 0.215, [plain]: 1 } });
    expect(await qty(b)).toBe(1.5);
    // a batch added for the plain item afterwards is not touched by returning the old sale
    const lateBatch = await batch(plain, day(5), 4);
    await push(owner, { ...o, returnedQty: { [cheese]: 0.215, [plain]: 2 } });
    expect(await qty(lateBatch)).toBe(4);
  });

  it('does not consume for invoices that were stored before the batch existed', async () => {
    const rice = await item();
    const o = order([[rice, 2]]);
    await push(owner, o);
    const b = await batch(rice, day(20), 10);
    await push(owner, { ...o, status: 'ready' });
    expect(await qty(b)).toBe(10);
  });

  it('two concurrent sales of the last batch take it once and both succeed', async () => {
    const egg = await item();
    const b = await batch(egg, day(4), 5);
    const a = order([[egg, 4]]);
    const c = order([[egg, 4]]);
    await Promise.all([push(owner, a), push(cashier, c)]);
    expect(await qty(b)).toBe(0);
    await push(owner, { ...a, status: 'cancelled' }, { ...c, status: 'cancelled' });
    expect(await qty(b)).toBe(5);
  });

  it('blocks at the till only items whose remaining stock in batches is all expired, for cashiers too', async () => {
    const mixed = await item();
    await batch(mixed, day(-2), 3);
    const good = await batch(mixed, day(5), 1);
    const bad = await item();
    await batch(bad, day(-2), 3);
    const blocked = async (c: Client) => {
      const r = await c.request('GET', '/api/pos/expired-items');
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.data as string[];
    };
    // the management list is not open to a cashier, so the till needs its own answer
    expect((await cashier.request('GET', '/api/data/batches')).status).toBe(403);
    expect(await blocked(cashier)).toContain(bad);
    expect(await blocked(cashier)).not.toContain(mixed);

    await push(cashier, order([[mixed, 1]])); // the last valid unit
    expect(await qty(good)).toBe(0);
    expect(await blocked(cashier)).toContain(mixed);
  });

  it('summarises what expired and what expires soon, with remaining quantity and value at cost', async () => {
    const oil = await item({ nameAr: 'زيت', costPrice: 4 });
    const gone = await batch(oil, day(-3), 2);
    const near = await batch(oil, day(6), 1.5);
    await batch(oil, day(200), 9);
    await batch(oil, day(7), 0);
    const get = async (c: Client, days: number) => c.request('GET', `/api/pos/expiry-summary?days=${days}`);

    const r = await get(owner, 30);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const mine = (r.body.data.rows as any[]).filter((x) => x.itemId === oil);
    expect(mine.map((x) => [x.batchId, x.expired, x.quantity, x.value])).toEqual([[gone, true, 2, 8], [near, false, 1.5, 6]]);
    expect(mine[0].nameAr).toBe('زيت');
    expect(r.body.data.expiredValue).toBeGreaterThanOrEqual(8);
    expect((await get(cashier, 30)).status).toBe(403);

    // the average cost kept by purchases wins over the item card
    await owner.request('POST', '/api/bridge/sync', {
      collections: { inventory: { upsert: [{ id: oil, seq: 1, data: { id: oil, nameAr: 'زيت', costPerUnit: 5, warehouseQuantities: {} } }] } },
    });
    const after = await get(owner, 3);
    const rows = (after.body.data.rows as any[]).filter((x) => x.itemId === oil);
    expect(rows.map((x) => [x.batchId, x.value])).toEqual([[gone, 10]]);
  });

  it('does nothing when the store has the expiry module off', async () => {
    const soda = await item();
    const b = await batch(soda, day(4), 5);
    const off = await root.request('PUT', `/api/platform/tenants/${tenantId}/modules`, { modules: { expiry: false } });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    await push(owner, order([[soda, 2]]));
    expect((await root.request('PUT', `/api/platform/tenants/${tenantId}/modules`, { modules: { expiry: true } })).status).toBe(200);
    expect(await qty(b)).toBe(5);
  });
});

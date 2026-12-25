// R6: two devices working from different copies must end with the same stock, balances, cash and journal.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { calculateTotals } from '../../services/totals';

const PW = 'Owner-Pass-2026';
const A = { 'x-client-id': 'device-aaaa-0001' };
const B = { 'x-client-id': 'device-bbbb-0002' };
const NOW = () => new Date().toISOString();
let n = 0;

const order = (id: string, price: number, extra: Record<string, unknown> = {}, taxRate = 0.15) => {
  const t = calculateTotals({ itemsGross: price, taxRate, pricesIncludeTax: true });
  return { id, invoiceNumber: `INV-${id}`, items: [{ id: 'w', nameAr: 'ماء', totalItemPrice: price, quantity: 1 }], subtotal: t.subtotal, discount: 0, serviceCharge: 0, tax: t.tax, total: t.total, paymentMethod: 'cash', type: 'takeaway', status: 'completed', createdAt: NOW(), ...extra };
};
const up = (...rows: Record<string, unknown>[]) => ({ upsert: rows.map((data) => ({ id: String(data.id), seq: ++n, data })) });
const item = (id: string, qty: number, extra = {}) => ({ id, nameAr: id, nameEn: id, unit: 'pcs', minLevel: 1, costPerUnit: 2, warehouseQuantities: { w1: qty }, ...extra });
const move = (id: string, itemId: string, type: string, quantity: number) => ({ id, itemId, warehouseId: 'w1', type, quantity, date: NOW() });
const entry = (id: string, sourceId: string, lines: [string, number, number][], extra = {}) => ({
  id, entryNumber: `JE-${id}`, date: NOW().slice(0, 10), description: id, status: 'posted', sourceType: 'sale', sourceId, createdAt: NOW(),
  lines: lines.map(([c, debit, credit]) => ({ accountId: c, accountCode: c, accountName: c, debit, credit })), ...extra,
});

describe('R6 integrity between devices', () => {
  let h: Harness;
  let owner: Client;
  const sync = async (body: Record<string, unknown>, headers: Record<string, string>) => {
    const r = await owner.request('POST', '/api/bridge/sync', body, headers);
    expect(r.status).toBe(200);
    return r.body as { rejected: { collection: string; id: string; code: string }[]; rev: number };
  };
  const state = async () => (await owner.request('GET', '/api/bridge/state')).body;
  const rec = async (collection: string, id: string) =>
    ((await state()).collections[collection] ?? []).find((r: any) => r.id === id)?.data;
  const changes = async (since: number, headers: Record<string, string>) => (await owner.request('GET', `/api/bridge/changes?since=${since}`, undefined, headers)).body;
  const journal = async () => JSON.parse((await owner.request('GET', '/api/bridge/kv')).body.data.journal_entries ?? '[]') as any[];

  beforeAll(async () => {
    h = await startHarness();
    const root = h.client();
    await root.request('POST', '/api/platform/auth/login', ADMIN);
    const r = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket', slug: 'r6-market', name: 'r6', planId: 'enterprise', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(r.status).toBe(201);
    owner = h.client();
    await owner.request('POST', '/api/auth/login', { tenant: 'r6-market', username: 'owner', password: PW });
  }, 120_000);
  afterAll(async () => { await h?.close(); });

  it('two sales from the same starting stock both leave the stock, and a retry changes nothing', async () => {
    await sync({ collections: { inventory: up(item('water', 10)), stockMovements: up(move('OPEN-water-w1', 'water', 'adjustment', 10)) } }, A);
    expect((await rec('inventory', 'water')).warehouseQuantities.w1).toBe(10); // opening is not added twice
    const saleA = { collections: { orders: up(order('ord-a1', 23)), inventory: up(item('water', 7)), stockMovements: up(move('ord-a1-water-w1-sale', 'water', 'sale', 3)) } };
    const saleB = { collections: { orders: up(order('ord-b1', 23)), inventory: up(item('water', 6)), stockMovements: up(move('ord-b1-water-w1-sale', 'water', 'sale', 4)) } };
    const first = await sync(saleA, A);
    await sync(saleB, B);
    expect((await rec('inventory', 'water')).warehouseQuantities.w1).toBe(3);
    await sync(saleB, B);
    expect((await rec('inventory', 'water')).warehouseQuantities.w1).toBe(3);
    // device B sent 6: it is told the real quantity
    const back = await changes(first.rev, B);
    expect(back.collections.inventory.upsert.find((u: any) => u.id === 'water').data.warehouseQuantities.w1).toBe(3);
  });

  it('an old copy of an item card cannot overwrite the card or its cost through a sale, and moves count without the card', async () => {
    await sync({ collections: { inventory: up(item('milk', 10, { costPerUnit: 5 })) } }, A);
    await sync({ collections: { inventory: up(item('milk', 10, { costPerUnit: 6, nameAr: 'حليب' })) } }, A);
    await sync({ collections: { inventory: up(item('milk', 9, { costPerUnit: 5 })), stockMovements: up(move('ord-m1-milk-w1-sale', 'milk', 'sale', 1)) } }, B);
    expect(await rec('inventory', 'milk')).toMatchObject({ nameAr: 'حليب', costPerUnit: 6, warehouseQuantities: { w1: 9 } });
    await sync({ collections: { stockMovements: up(move('ord-m2-milk-w1-sale', 'milk', 'sale', 2)) } }, B);
    expect((await rec('inventory', 'milk')).warehouseQuantities.w1).toBe(7);
    // a purchase brings its new average cost
    await sync({ collections: { inventory: up(item('milk', 17, { costPerUnit: 5.5, nameAr: 'حليب' })), stockMovements: up(move('p1-milk-w1-purchase', 'milk', 'purchase', 10)) } }, A);
    expect(await rec('inventory', 'milk')).toMatchObject({ costPerUnit: 5.5, warehouseQuantities: { w1: 17 } });
  });

  it('credit sales of two devices add up on the customer; a direct balance edit is ignored', async () => {
    await sync({ collections: { customers: up({ id: 'c1', name: 'سعد', phone: '', balance: 100 }) }, journalEntries: [entry('je-open', 'c1', [['1130', 100, 0], ['3110', 0, 100]], { sourceType: 'opening_party', partyType: 'customer', partyId: 'c1' })] }, A);
    expect((await rec('customers', 'c1')).balance).toBe(100);
    const credit = (id: string, amount: number, balance: number) => ({
      collections: { orders: up(order(id, amount, { paymentMethod: 'credit', customerId: 'c1' })), customers: up({ id: 'c1', name: 'سعد', phone: '', balance }) },
      journalEntries: [entry(`je-${id}`, id, [['1130', amount, 0], ['4110', 0, amount]], { partyType: 'customer', partyId: 'c1' })],
    });
    await sync(credit('ord-c1', 50, 150), A);
    await sync(credit('ord-c2', 30, 130), B);
    await sync(credit('ord-c2', 30, 130), B);
    expect((await rec('customers', 'c1')).balance).toBe(180);
    await sync({ collections: { customers: up({ id: 'c1', name: 'سعد', phone: '', balance: 0 }) } }, B);
    expect((await rec('customers', 'c1')).balance).toBe(180);
  });

  it('a second return made from an old copy is refused with all its rows', async () => {
    const o = order('ord-r1', 46);
    await sync({ collections: { orders: up(o), inventory: up(item('bread', 5)) } }, A);
    const ret = (dev: string) => ({
      collections: {
        orders: up({ ...o, returnedQty: { w: 1 }, refunded: { total: 23 }, returnIds: [`ord-r1-R${dev}`] }),
        treasury: up({ id: `TX-R-ord-r1-R${dev}`, type: 'expense', category: 'sales', amount: 23, date: NOW(), description: 'x', referenceId: 'ord-r1' }),
        stockMovements: up(move(`ret-ord-r1-R${dev}-bread-w1-adjustment`, 'bread', 'adjustment', 1)),
      },
      journalEntries: [entry(`je-ret-${dev}`, `ord-r1-R${dev}`, [['4110', 23, 0], ['1110', 0, 23]], { sourceType: 'sale_return' })],
    });
    expect((await sync(ret('01'), A)).rejected).toEqual([]);
    const r = await sync(ret('02'), B);
    expect(r.rejected.map((x) => [x.collection, x.code])).toEqual([['orders', 'STALE_DOCUMENT'], ['journal_entries', 'SOURCE_REJECTED']]);
    const s = await state();
    expect(s.collections.treasury.filter((t: any) => t.data.referenceId === 'ord-r1')).toHaveLength(1);
    expect((await rec('inventory', 'bread')).warehouseQuantities.w1).toBe(6);
    // a kitchen status update from the old copy keeps the return
    await sync({ collections: { orders: up({ ...o, status: 'ready' }) } }, B);
    expect(await rec('orders', 'ord-r1')).toMatchObject({ status: 'ready', refunded: { total: 23 }, returnIds: ['ord-r1-R01'] });
    // and a cancelled invoice stays cancelled
    await sync({ collections: { orders: up({ ...(await rec('orders', 'ord-r1')), status: 'cancelled', refunded: { total: 46 }, returnIds: ['ord-r1-R01', 'ord-r1-C01'] }) } }, A);
    await sync({ collections: { orders: up({ ...o, status: 'completed' }) } }, B);
    expect((await rec('orders', 'ord-r1')).status).toBe('cancelled');
  });

  it('a refused printed invoice leaves no trace in the books and waits for the manager', async () => {
    const bad = { ...order('ord-x1', 100), total: 10 };
    await sync({ collections: { inventory: up(item('tea', 5)) } }, A);
    const r = await sync({
      collections: {
        treasury: up({ id: 'TX-S-ord-x1', type: 'income', category: 'sales', amount: 10, date: NOW(), description: 'x', referenceId: 'ord-x1' }),
        inventory: up(item('tea', 4)), stockMovements: up(move('ord-x1-tea-w1-sale', 'tea', 'sale', 1)), orders: up(bad),
      },
      journalEntries: [entry('je-x1', 'ord-x1', [['1110', 10, 0], ['4110', 0, 10]])],
    }, A);
    expect(r.rejected.map((x) => x.code).sort()).toEqual(['ORDER_TOTALS_MISMATCH', 'SOURCE_REJECTED']);
    const s = await state();
    expect(s.collections.treasury.some((t: any) => t.id === 'TX-S-ord-x1')).toBe(false);
    expect((await rec('inventory', 'tea')).warehouseQuantities.w1).toBe(5);
    expect((await journal()).some((e) => e.id === 'je-x1')).toBe(false);

    const list = (await owner.request('GET', '/api/bridge/sales-review')).body.data;
    expect(list).toEqual([expect.objectContaining({ orderId: 'ord-x1', invoiceNumber: 'INV-ord-x1', total: 10, code: 'ORDER_TOTALS_MISMATCH', status: 'open', userName: 'المالك' })]);
    expect((await owner.request('POST', `/api/bridge/sales-review/${list[0].id}`, {})).status).toBe(422);
    expect((await owner.request('POST', `/api/bridge/sales-review/${list[0].id}`, { note: 'أعيد إصدارها' })).status).toBe(200);
    const after = (await owner.request('GET', '/api/bridge/sales-review')).body.data;
    expect(after[0]).toMatchObject({ status: 'reviewed', note: 'أعيد إصدارها', reviewerName: 'المالك' });
  });

  it('the open shift total is the sum of its invoices, and a closed shift does not reopen', async () => {
    const shift = { id: 'sh1', userId: 'u', userName: 'u', startTime: NOW(), startBalance: 0, totalSales: 0 };
    await sync({ values: { activeShift: shift } }, A);
    await sync({ collections: { orders: up(order('ord-s1', 23, { shiftId: 'sh1' })) }, values: { activeShift: { ...shift, totalSales: 23 } } }, A);
    await sync({ collections: { orders: up(order('ord-s2', 46, { shiftId: 'sh1' })) }, values: { activeShift: { ...shift, totalSales: 46 } } }, B);
    expect((await state()).values.activeShift.totalSales).toBe(69);
    await sync({ collections: { shiftHistory: up({ ...shift, totalSales: 69, endTime: NOW() }) }, values: { activeShift: null } }, A);
    await sync({ values: { activeShift: { ...shift, totalSales: 46 } } }, B);
    expect((await state()).values.activeShift).toBeNull();
  });

  it('invoices issued offline with the rate in force then are accepted after the store changes VAT', async () => {
    await sync({ values: { settings: { taxRate: 0.05, serviceRate: 0 } } }, A);
    const r = await sync({ collections: { orders: up(order('ord-v1', 115), order('ord-v2', 105, {}, 0.05), order('ord-v3', 110, {}, 0.1)) } }, B);
    expect(r.rejected.map((x) => x.id)).toEqual(['ord-v3']);
    await sync({ values: { settings: { taxRate: 0.15, serviceRate: 0 } } }, A);
  });

  it('a draft entry can be deleted on every device; a posted one cannot', async () => {
    const since = (await sync({ journalEntries: [entry('je-d1', '', [['5110', 5, 0], ['1110', 0, 5]], { status: 'draft', sourceId: undefined }), entry('je-p1', '', [['5110', 5, 0], ['1110', 0, 5]], { sourceId: undefined })] }, A)).rev;
    const r = await sync({ journalDeletes: ['je-d1', 'je-p1'] }, A);
    expect(r.rejected).toEqual([expect.objectContaining({ id: 'je-p1', code: 'IMMUTABLE_ENTRY' })]);
    expect((await changes(since, B)).journalDeletes).toEqual(['je-d1']);
    await sync({ journalEntries: [entry('je-d1', '', [['5110', 5, 0], ['1110', 0, 5]], { status: 'draft', sourceId: undefined })] }, B);
    const ids = (await journal()).map((e) => e.id);
    expect(ids).toContain('je-p1');
    expect(ids).not.toContain('je-d1');
  });
});

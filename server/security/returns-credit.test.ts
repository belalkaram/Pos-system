// Partial returns need the return permission, and the credit limit is enforced by the server, not only the till.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '../testing/harness';
import { sale, startKit, upsert, type Kit } from './testKit';

describe('security: returns and credit limit', () => {
  let k: Kit;
  let cashier: Client;
  let manager: Client;
  const sync = (c: Client, collections: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    c.request('POST', '/api/bridge/sync', { collections, ...extra });
  const one = async (col: string, id: string) =>
    ((await k.owner.request('GET', '/api/bridge/state')).body.collections[col] as { id: string; data: any }[] | undefined)?.find((r) => r.id === id)?.data;
  const credit = (id: string, price: number, customerId: string) => sale(id, price, { paymentMethod: 'credit', customerId });

  const entry = (order: string, amount: number) => ({
    id: `je-${order}`, entryNumber: `JE-${order}`, date: '2026-12-01', status: 'posted', sourceType: 'sale', sourceId: order, partyType: 'customer', partyId: 'lim',
    lines: [{ accountId: '1130', accountCode: '1130', debit: amount, credit: 0 }, { accountId: '4110', accountCode: '4110', debit: 0, credit: amount }],
  });

  beforeAll(async () => {
    k = await startKit();
    cashier = await k.staff('cashier', 'till1');
    manager = await k.staff('branch_manager', 'boss1');
    const seed = await sync(k.owner, {
      customers: upsert([{ id: 'lim', name: 'محدود', creditLimit: 100, balance: 40 }, { id: 'free', name: 'بدون حد', creditLimit: 0, balance: 0 }]),
      purchases: upsert([{ id: 'pu1', totalAmount: 100, paymentMethod: 'cash' }]),
    });
    expect(seed.body.rejected).toEqual([]);
  }, 240_000);
  afterAll(async () => { await k?.close(); }, 120_000);

  it('a cashier cannot record a partial return on a stored invoice; a manager can', async () => {
    await sync(cashier, { orders: upsert([sale('r1', 100)]) });
    const o = await one('orders', 'r1');
    const returned = { ...o, returnedQty: { x: 1 }, refunded: { total: 50, subtotal: 43.48, tax: 6.52, serviceCharge: 0, cogs: 0 } };
    const bad = await sync(cashier, { orders: upsert([returned]) });
    expect(bad.body.rejected.map((x: any) => x.code)).toEqual(['FORBIDDEN']);
    expect((await one('orders', 'r1')).refunded).toBeUndefined();
    expect((await sync(manager, { orders: upsert([returned]) })).body.rejected).toEqual([]);
    expect((await one('orders', 'r1')).refunded.total).toBe(50);
  });

  it('recording a purchase return needs the purchase returns permission', async () => {
    const role = await k.owner.request('POST', '/api/admin/roles', {
      slug: 'receiver', nameAr: 'مستلم', nameEn: 'Receiver', grants: ['view', 'create'].map((action) => ({ resource: 'purchase_invoices', action })),
    });
    expect(role.status, JSON.stringify(role.body)).toBe(201);
    const receiver = await k.staff('receiver', 'recv1');
    const p = await one('purchases', 'pu1');
    const returned = { ...p, refunded: 40, returnedQty: { x: 1 } };
    const bad = await sync(receiver, { purchases: upsert([returned]) });
    expect(bad.body.rejected.map((x: any) => x.code)).toEqual(['FORBIDDEN']);
    expect((await one('purchases', 'pu1')).refunded).toBeUndefined();
    expect((await sync(manager, { purchases: upsert([returned]) })).body.rejected).toEqual([]);
  });

  it('refuses a new credit invoice over the customer limit, and keeps the balance right', async () => {
    // the till sends the raised balance together with the invoices
    const r = await sync(cashier, {
      orders: upsert([credit('ok', 50, 'lim'), credit('over', 30, 'lim')]),
      customers: upsert([{ id: 'lim', name: 'محدود', creditLimit: 100, balance: 120 }]),
    }, { journalEntries: [entry('ok', 50), entry('over', 30)] });
    expect(r.body.rejected.map((x: any) => [x.id, x.code])).toEqual([['over', 'CREDIT_LIMIT'], ['je-over', 'SOURCE_REJECTED']]);
    expect(await one('orders', 'ok')).toBeDefined();
    expect(await one('orders', 'over')).toBeUndefined();
    expect((await one('customers', 'lim')).balance).toBe(90);
    // re-sending the stored invoice is not a new sale
    expect((await sync(cashier, { orders: upsert([await one('orders', 'ok')]) })).body.rejected).toEqual([]);
  });

  it('no limit means no refusal, and a new customer keeps the limit it is created with', async () => {
    expect((await sync(cashier, { orders: upsert([credit('big', 5000, 'free')]) })).body.rejected).toEqual([]);
    const r = await sync(k.owner, {
      customers: upsert([{ id: 'new', name: 'جديد', creditLimit: 10, balance: 20 }]), orders: upsert([credit('new1', 20, 'new')]),
    });
    expect(r.body.rejected.map((x: any) => x.code)).toEqual(['CREDIT_LIMIT']);
    expect((await one('customers', 'new')).balance).toBe(0);
  });
});

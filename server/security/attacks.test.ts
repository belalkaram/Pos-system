// Isolation (tenant, branch, session) and tampering through the bridge and admin APIs.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '../testing/harness';
import { sale, STAFF_PW, SLUG, startKit, upsert, type Kit } from './testKit';

const cash = (id: string, referenceId: string | undefined, amount: number, extra: Record<string, unknown> = {}) =>
  ({ id, type: 'income', category: 'sales', amount, date: '2026-12-02', description: id, referenceId, ...extra });

describe('security: isolation and tampering', () => {
  let k: Kit;
  let cashier: Client;
  let manager: Client;
  let manager2: Client;
  let shift: Record<string, unknown>;

  const sync = (c: Client, collections: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    c.request('POST', '/api/bridge/sync', { collections, ...extra });
  const del = (...ids: string[]) => ({ delete: ids });
  const all = async () => (await k.owner.request('GET', '/api/bridge/state')).body.collections as Record<string, { id: string; data: any }[]>;
  const one = async (col: string, id: string) => (await all())[col]?.find((r) => r.id === id)?.data;

  beforeAll(async () => {
    k = await startKit();
    cashier = await k.staff('cashier', 'till1');
    manager = await k.staff('branch_manager', 'boss1', [k.main]);
    manager2 = await k.staff('branch_manager', 'boss2', [k.second]);
    shift = { id: 'sh-till1', userId: 'till1', userName: 'till1', startTime: '2026-12-02T08:00:00Z', startBalance: 100, totalSales: 0, status: 'open' };
  }, 240_000);
  afterAll(async () => { await k?.close(); }, 120_000);

  // ---------------- what must keep working ----------------
  it('a cashier completes sales, adds a customer, runs and closes a shift', async () => {
    let r = await sync(cashier, {}, { values: { activeShift: shift } });
    expect(r.body.rejected).toEqual([]);
    r = await sync(cashier, {
      orders: upsert([sale('o1', 115)]), customers: upsert([{ id: 'c1', name: 'عميل جديد', phone: '0500000000' }]),
      treasury: upsert([cash('TX-S-o1', 'o1', 115, { shiftId: 'sh-till1' })]),
    });
    expect(r.body.rejected).toEqual([]);
    r = await sync(cashier, {
      orders: upsert([sale('o2', 50, { paymentMethod: 'split', splitPayment: { cash: 20, card: 30 } })]),
      treasury: upsert([cash('TX-S-o2-C', 'o2', 20, { shiftId: 'sh-till1' }), cash('TX-S-o2-B', 'o2', 30, { paymentMethod: 'bank' })]),
    });
    expect(r.body.rejected).toEqual([]);
    r = await sync(cashier, {
      shiftHistory: upsert([{ ...shift, status: 'closed', endTime: '2026-12-02T16:00:00Z', totalSales: 165, variance: -5 }]),
      treasury: upsert([cash('VAR-sh-till1', 'sh-till1', 5, { type: 'expense', category: 'general', shiftId: 'sh-till1' })]),
    }, { values: { activeShift: null } });
    expect(r.body.rejected).toEqual([]);
    const mine = (await cashier.request('GET', '/api/bridge/state')).body.collections;
    expect(mine.treasury.map((t: any) => t.id).sort()).toEqual(['TX-S-o1', 'TX-S-o2-B', 'TX-S-o2-C', 'VAR-sh-till1']);
    expect(mine.shiftHistory.map((t: any) => t.id)).toEqual(['sh-till1']);
  });

  it('a branch manager still returns a sale and cancels one', async () => {
    await sync(cashier, { orders: upsert([sale('o3', 40)]), treasury: upsert([cash('TX-S-o3', 'o3', 40)]) });
    const o3 = await one('orders', 'o3');
    const r = await sync(manager, {
      orders: upsert([{ ...o3, status: 'cancelled', cancelReason: 'خطأ' }]),
      treasury: upsert([cash('TX-R-C1', 'o3', 40, { type: 'expense' })]),
    });
    expect(r.body.rejected).toEqual([]);
    expect((await one('orders', 'o3')).status).toBe('cancelled');
  });

  it('a waiter sells, and a purchasing officer buys for cash and returns part of it', async () => {
    const waiter = await k.staff('waiter', 'waiter1');
    const buyer = await k.staff('purchasing_officer', 'buyer1');
    const sold = await sync(waiter, { treasury: upsert([cash('TX-S-w1', 'w1', 23)]), orders: upsert([sale('w1', 23)]) });
    expect(sold.body.rejected).toEqual([]);
    const bought = await sync(buyer, {
      purchases: upsert([{ id: 'p1', totalAmount: 200, paymentMethod: 'cash' }]),
      treasury: upsert([cash('TX-P-p1', 'p1', 200, { type: 'expense', category: 'purchases' })]),
    });
    expect(bought.body.rejected).toEqual([]);
    const back = await sync(buyer, { treasury: upsert([cash('TX-PR-r1', 'p1', 50, { category: 'purchases' })]) });
    expect(back.body.rejected).toEqual([]);
  });

  it('a printed invoice refused for its number waits for review with its cash movement, outside the books', async () => {
    await sync(cashier, { orders: upsert([sale('n1', 10, { invoiceNumber: 'INV-9' })]) });
    const r = await sync(cashier, { orders: upsert([sale('n2', 10, { invoiceNumber: 'INV-9' })]), treasury: upsert([cash('TX-S-n2', 'n2', 10)]) });
    expect(r.body.rejected.map((x: any) => x.code)).toEqual(['DUPLICATE_NUMBER']);
    expect(await one('treasury', 'TX-S-n2')).toBeUndefined();
    const review = (await k.owner.request('GET', '/api/bridge/sales-review')).body.data;
    expect(review).toContainEqual(expect.objectContaining({ orderId: 'n2', code: 'DUPLICATE_NUMBER', status: 'open' }));
  });

  // ---------------- tampering ----------------
  it('a rejected invoice does not leave its money in the treasury', async () => {
    const r = await sync(cashier, { treasury: upsert([cash('TX-S-bad', 'bad', 9999)]), orders: upsert([{ ...sale('bad', 10), total: 9999 }]) });
    expect(r.body.rejected.map((x: any) => x.collection).sort()).toEqual(['orders']); // its rows are dropped with it
    expect(await one('treasury', 'TX-S-bad')).toBeUndefined();
  });

  it.each([
    ['no document', cash('TX-S-ghost', 'ghost', 500)],
    ['manual cash', cash('CASH-1', undefined, 500)],
    ['made-up id with a real order', cash('gift-1', 'o1', 500)],
    ['more than the invoice', cash('TX-S-o1-X', 'o1', 500)],
    ['expense to hide a shortage', cash('TX-S-o1-E', 'o1', 100, { type: 'expense' })],
    ['negative amount', cash('TX-S-o1-N', 'o1', -100)],
    ['absurd amount', cash('TX-S-o1-A', 'o1', 1e15)],
  ])('a cashier cannot add treasury money: %s', async (_name, row) => {
    const r = await sync(cashier, { treasury: upsert([row]) });
    expect(r.body.rejected).toHaveLength(1);
    expect(await one('treasury', row.id)).toBeUndefined();
  });

  it('a cashier cannot change or delete treasury rows, orders or closed shifts', async () => {
    const t = await one('treasury', 'TX-S-o1');
    const o = await one('orders', 'o1');
    const s = await one('shiftHistory', 'sh-till1');
    const r = await sync(cashier, {
      treasury: { ...upsert([{ ...t, amount: 1 }]), ...del('VAR-sh-till1') },
      orders: { ...upsert([{ ...sale('o1', 1), invoiceNumber: o.invoiceNumber }]), ...del('o2') },
      shiftHistory: { ...upsert([{ ...s, variance: 0 }]), ...del('sh-till1') },
    });
    expect(r.body.rejected.every((x: any) => x.code === 'FORBIDDEN'), JSON.stringify(r.body.rejected)).toBe(true);
    expect((await one('treasury', 'TX-S-o1')).amount).toBe(115);
    expect(await one('treasury', 'VAR-sh-till1')).toBeDefined();
    expect((await one('orders', 'o1')).total).toBe(115);
    expect(await one('orders', 'o2')).toBeDefined();
    expect((await one('shiftHistory', 'sh-till1')).variance).toBe(-5);
  });

  it('a cashier cannot void: neither an existing invoice nor a new one born cancelled', async () => {
    const o = await one('orders', 'o1');
    const r = await sync(cashier, { orders: upsert([{ ...o, status: 'cancelled' }, { ...sale('born-void', 10), status: 'cancelled' }]) });
    expect(r.body.rejected).toHaveLength(2);
    expect(await one('orders', 'born-void')).toBeUndefined();
  });

  it('nobody but the owner deletes invoices or stock movements', async () => {
    await sync(manager, { stockMovements: upsert([{ id: 'mv1', itemId: 'x', quantity: -1, type: 'sale' }]) });
    const r = await sync(manager, { orders: del('o1'), stockMovements: del('mv1') });
    expect(r.body.rejected).toHaveLength(2);
    expect(await one('orders', 'o1')).toBeDefined();
    expect(await one('stockMovements', 'mv1')).toBeDefined();
  });

  it('a cashier cannot rewrite or wipe the returns log, the cancelled-invoice log or the invoice counters', async () => {
    await k.owner.request('PUT', '/api/bridge/kv/sales_returns', { value: '[{"id":"R1","total":40}]' });
    await k.owner.request('PUT', '/api/bridge/kv/deleted_invoices', { value: '[{"id":"cd-1","total":99}]' });
    await k.owner.request('PUT', '/api/bridge/kv/invoice_counters', { value: '{"sale":7}' });
    expect((await cashier.request('PUT', '/api/bridge/kv/sales_returns', { value: '[]' })).status).toBe(403);
    for (const key of ['deleted_invoices', 'invoice_counters', 'journal_entries', 'sales_returns']) {
      expect((await cashier.request('DELETE', `/api/bridge/kv/${key}`)).status, key).toBe(403);
    }
    await cashier.request('PUT', '/api/bridge/kv/deleted_invoices', { value: '[{"id":"cd-1","total":0},{"id":"cd-2","total":1}]' });
    const kv = (await k.owner.request('GET', '/api/bridge/kv')).body.data;
    expect(JSON.parse(kv.deleted_invoices)).toEqual([{ id: 'cd-1', total: 99 }, { id: 'cd-2', total: 1 }]);
  });

  it('object prototype names are refused cleanly, not with a server error', async () => {
    for (const key of ['constructor', '__proto__', 'toString']) {
      for (const c of [cashier, k.owner]) {
        expect((await c.request('PUT', `/api/bridge/kv/${key}`, { value: '[]' })).status, key).toBeLessThan(500);
        expect((await c.request('DELETE', `/api/bridge/kv/${key}`)).status, key).toBeLessThan(500);
      }
      expect((await cashier.request('GET', '/api/bridge/kv')).status).toBe(200);
      expect((await cashier.request('GET', `/api/data/${key}`)).status).toBeLessThan(500);
    }
    const r = await cashier.request('POST', '/api/bridge/sync', '{"collections":{"__proto__":{"upsert":[]}}}');
    expect(r.status).toBe(422);
  });

  // ---------------- branch isolation ----------------
  it('a branch-2 manager neither sees, changes, deletes nor receives branch-1 records', async () => {
    const s = (await manager2.request('GET', '/api/bridge/state')).body.collections;
    const ch = (await manager2.request('GET', '/api/bridge/changes?since=0')).body.collections;
    for (const col of ['orders', 'treasury', 'shiftHistory']) {
      expect(s[col] ?? []).toEqual([]);
      expect(ch[col]?.upsert ?? []).toEqual([]);
    }
    const o = await one('orders', 'o1');
    const t = await one('treasury', 'TX-S-o1');
    const r = await sync(manager2, {
      orders: upsert([{ ...o, branchId: undefined, status: 'cancelled' }]),
      treasury: { ...upsert([{ ...t, branchId: k.second, amount: 1 }]), ...del('VAR-sh-till1') },
    });
    // the changed cash row belongs to the refused invoice and is dropped with it
    expect(r.body.rejected).toHaveLength(2);
    expect(await one('orders', 'o1')).toMatchObject({ status: 'pending', branchId: k.main });
    expect(await one('treasury', 'TX-S-o1')).toMatchObject({ amount: 115, branchId: k.main });
    expect(await one('treasury', 'VAR-sh-till1')).toBeDefined();
  });

  it('nobody stamps a record with a branch that is not theirs', async () => {
    const r = await sync(cashier, { orders: upsert([sale('foreign', 10, { branchId: k.second })]) });
    expect(r.body.rejected).toHaveLength(1);
    expect(await one('orders', 'foreign')).toBeUndefined();
    const api = await manager.request('POST', '/api/admin/users', { username: 'spy', displayName: 'spy', password: STAFF_PW, roles: ['cashier'], branchIds: [k.second] });
    expect(api.status).toBe(403);
  });

  it('employee salaries of another branch are not sent to a branch manager', async () => {
    await sync(k.owner, { employees: upsert([{ id: 'e2', nameAr: 'فرع٢', salary: 6543, branchId: k.second }]) });
    expect(JSON.stringify((await manager.request('GET', '/api/bridge/state')).body)).not.toContain('6543');
    const r = await sync(manager, { employees: upsert([{ id: 'e2', nameAr: 'فرع٢', salary: 1, branchId: k.second }]) });
    expect(r.body.rejected).toHaveLength(1);
  });

  // ---------------- users and roles ----------------
  it('a user-manager role cannot take over, disable or re-role someone with more rights', async () => {
    const role = await k.owner.request('POST', '/api/admin/roles', {
      slug: 'hr_clerk', nameAr: 'موظف شؤون', nameEn: 'HR clerk',
      grants: ['view', 'create', 'update'].map((action) => ({ resource: 'users', action })),
    });
    expect(role.status, JSON.stringify(role.body)).toBe(201);
    const clerk = await k.staff('hr_clerk', 'clerk');
    const users = (await k.owner.request('GET', '/api/admin/users')).body.data as { id: string; username: string }[];
    const boss = users.find((u) => u.username === 'boss1')!;
    expect((await clerk.request('POST', `/api/admin/users/${boss.id}/password`, { password: 'Stolen-Pass-2026' })).status).toBe(403);
    expect((await clerk.request('PATCH', `/api/admin/users/${boss.id}`, { isActive: false })).status).toBe(403);
    expect((await manager.request('GET', '/api/me')).status).toBe(200);
  });

  // ---------------- tenants and sessions ----------------
  it('tenant B never sees tenant A, whatever the headers or ids say', async () => {
    const b = await k.ownerB.request('GET', '/api/bridge/state', undefined, { 'x-tenant-id': k.tenantId, 'x-tenant': SLUG });
    expect(b.body.collections).toEqual({});
    const forged = await k.ownerB.request('GET', '/api/bridge/state', undefined, { 'x-expect-session': `${k.tenantId}:whoever` });
    expect(forged.status).toBe(409);
    const usersA = (await k.owner.request('GET', '/api/admin/users')).body.data;
    expect((await k.ownerB.request('PATCH', `/api/admin/users/${usersA[1].id}`, { displayName: 'hacked' })).status).toBe(404);
    expect((await k.ownerB.request('GET', `/api/platform/tenants/${k.tenantId}`)).status).toBe(401);
    expect((await k.platform.request('GET', '/api/bridge/state')).status).toBe(401);
  });

  it('role change applies at once; password reset, deactivation and suspension end access', async () => {
    const c = await k.staff('cashier', 'temp1');
    const u = ((await k.owner.request('GET', '/api/admin/users')).body.data as any[]).find((x) => x.username === 'temp1');
    await k.owner.request('PATCH', `/api/admin/users/${u.id}`, { roles: ['chef'] });
    expect((await c.request('GET', '/api/me')).body.user.roles).toEqual(['chef']);
    await k.owner.request('POST', `/api/admin/users/${u.id}/password`, { password: 'Another-Pass-2026' });
    expect((await c.request('GET', '/api/me')).status).toBe(401);
    const c2 = await k.login(SLUG, 'temp1', 'Another-Pass-2026');
    await k.owner.request('PATCH', `/api/admin/users/${u.id}`, { isActive: false });
    expect((await c2.request('GET', '/api/me')).status).toBe(401);
    for (const status of ['suspended', 'cancelled']) {
      expect((await k.platform.request('POST', `/api/platform/tenants/${k.tenantB}/status`, { status })).status).toBe(200);
      expect((await k.ownerB.request('GET', '/api/bridge/state')).status).toBe(403);
    }
  });

  // Needs an owner decision / a server pricing engine (price lists, customer prices, variants, scale labels).
  it.skip('a line price below the catalogue is refused for a role without pos:price_override', async () => {
    const r = await sync(cashier, { orders: upsert([sale('cheap', 0.01)]) });
    expect(r.body.rejected).toHaveLength(1);
  });
  it.skip('a discount without a matching promotion or customer discount is refused without pos:discount', async () => {
    const r = await sync(cashier, { orders: upsert([sale('disc', 100, { discount: 99, total: 1, subtotal: 0.87, tax: 0.13 })]) });
    expect(r.body.rejected).toHaveLength(1);
  });
  // Belongs with R6 (balances computed on the server): today the browser sends the new balance.
  it('a cashier cannot lower a customer balance without a receipt or a return', async () => {
    await sync(k.owner, { customers: upsert([{ id: 'debtor', name: 'مدين', balance: 500 }]) });
    await sync(cashier, { customers: upsert([{ id: 'debtor', name: 'مدين', balance: 0 }]) });
    expect((await one('customers', 'debtor')).balance).toBe(500);
  });
});

// R7: promotions (managed on /api/data, read by the sales screen) and expiry batches.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';

const PW = 'Owner-Pass-2026';
const STAFF_PW = 'Staff-Pass-2026';
const H = { 'x-client-id': 'promo-tab-0001' };

const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `p${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`promotions and expiry on ${backend.name}`, () => {
    let h: Harness;
    let root: Client;
    let owner: Client;
    let cashier: Client;
    let tenantId = '';

    const login = async (tenant: string, username: string, password: string) => {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant, username, password });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return c;
    };

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      root = h.client();
      await root.request('POST', '/api/platform/auth/login', ADMIN);
      const r = await root.request('POST', '/api/platform/tenants', {
        vertical: 'supermarket', slug: 'promo-mkt', name: 'promo', planId: 'pro', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
      });
      expect(r.status).toBe(201);
      tenantId = r.body.data.id;
      owner = await login('promo-mkt', 'owner', PW);
      const branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
      const u = await owner.request('POST', '/api/admin/users', { username: 'cash1', displayName: 'كاشير', password: STAFF_PW, roles: ['cashier'], branchIds: [branch], mustChangePassword: false });
      expect(u.status, JSON.stringify(u.body)).toBe(201);
      cashier = await login('promo-mkt', 'cash1', STAFF_PW);
      // an item saved by the old item card (legacy id), as the POS knows it
      const s = await owner.request('POST', '/api/bridge/sync', {
        collections: { menuItems: { upsert: [{ id: 'ITEM-COLA', seq: 1, data: { id: 'ITEM-COLA', nameAr: 'كولا', basePrice: 3, cost: 2 } }] } },
      }, H);
      expect(s.status).toBe(200);
    }, 120_000);
    afterAll(async () => { await h?.close(); }, 120_000);

    it('the owner creates a buy-2-get-1 on an item; the cashier sees it with the POS item id but cannot manage it', async () => {
      const item = (await owner.request('GET', '/api/data/items?q=كولا')).body.data[0];
      const c = await owner.request('POST', '/api/data/promotions', { name: 'كولا 2+1', kind: 'buy_get', buyQty: 2, getQty: 1, itemId: item.id, startsOn: '2026-01-01', endsOn: '2099-12-31', isActive: true });
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      expect((await h.client().request('GET', '/api/pos/promotions')).status).toBe(401);
      const pos = await cashier.request('GET', '/api/pos/promotions');
      expect(pos.status).toBe(200);
      expect(pos.body.data).toEqual([expect.objectContaining({ name: 'كولا 2+1', kind: 'buy_get', buyQty: 2, getQty: 1, itemId: 'ITEM-COLA', isActive: true })]);
      expect((await cashier.request('POST', '/api/data/promotions', { name: 'خصم مزيف', kind: 'percent', value: 90 })).status).toBe(403);
      expect((await cashier.request('PATCH', `/api/data/promotions/${c.body.data.id}`, { value: 90, version: 1 })).status).toBe(403);
    });

    it('inactive promotions are not sent to the POS; bad input is refused with field errors', async () => {
      const off = await owner.request('POST', '/api/data/promotions', { name: 'موقوف', kind: 'percent', value: 50, isActive: false });
      expect(off.status).toBe(201);
      expect((await cashier.request('GET', '/api/pos/promotions')).body.data.map((p: any) => p.name)).not.toContain('موقوف');
      expect((await owner.request('POST', '/api/data/promotions', { name: 'x', kind: 'gift', value: 1 })).status).toBe(422);
      expect((await owner.request('POST', '/api/data/promotions', { name: 'تاريخ', kind: 'percent', value: 5, startsOn: '2026-13-45' })).status).toBe(422);
      const badRef = await owner.request('POST', '/api/data/promotions', { name: 'مرجع', kind: 'percent', value: 5, itemId: '00000000-0000-0000-0000-000000000000' });
      expect(badRef.status).toBe(422);
      expect(badRef.body.error.code).toBe('INVALID_REFERENCE');
    });

    it('expiry batches: recorded per item, listed by expiry date, quantity cannot go negative', async () => {
      const item = (await owner.request('GET', '/api/data/items?q=كولا')).body.data[0];
      for (const [no, exp] of [['B-2', '2027-03-01'], ['B-1', '2026-01-15']]) {
        const r = await owner.request('POST', '/api/data/batches', { itemId: item.id, batchNo: no, expiresOn: exp, quantity: 24 });
        expect(r.status, JSON.stringify(r.body)).toBe(201);
      }
      const list = (await owner.request('GET', '/api/data/batches?sort=expiresOn&dir=asc')).body.data;
      expect(list.map((b: any) => b.batchNo)).toEqual(['B-1', 'B-2']);
      expect((await owner.request('POST', '/api/data/batches', { itemId: item.id, expiresOn: '2027-01-01', quantity: -1 })).status).toBe(422);
      expect((await owner.request('POST', '/api/data/batches', { itemId: item.id, quantity: 5 })).status).toBe(422);
    });

    it('with the promotions module switched off the POS gets none and the screens are closed', async () => {
      const m = await root.request('PUT', `/api/platform/tenants/${tenantId}/modules`, { modules: { promotions: false } });
      expect(m.status, JSON.stringify(m.body)).toBe(200);
      const fresh = await login('promo-mkt', 'cash1', STAFF_PW);
      expect((await fresh.request('GET', '/api/pos/promotions')).body.data).toEqual([]);
      const own = await login('promo-mkt', 'owner', PW);
      expect((await own.request('GET', '/api/data/promotions')).status).toBe(403);
    });
  });
}

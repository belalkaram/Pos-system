// Web bridge (ADR-0008): isolation, per-collection permissions, secrets, multi-device changes, limits.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { bridgeAccess, projectEmployee } from '../../core/bridge/collections';
import { compilePermissions } from '../../core/permissions/engine';
import { ROLE_TEMPLATES } from '../../core/roles/templates';
import { calculateTotals } from '../../services/totals';

/** A takeaway cash sale whose totals are what the POS computes (VAT 15% inclusive): the server checks them. */
const sale = (id: string, price: number, extra: Record<string, unknown> = {}) => {
  const t = calculateTotals({ itemsGross: price, taxRate: 0.15, pricesIncludeTax: true });
  return { id, items: [{ name: 'برجر', totalItemPrice: price, quantity: 1 }], subtotal: t.subtotal, discount: 0, serviceCharge: 0, tax: t.tax, total: t.total, paymentMethod: 'cash', type: 'takeaway', status: 'pending', ...extra };
};

const OWNER_PW = 'Owner-Pass-2026';
const STAFF_PW = 'Staff-Pass-2026';
const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `b${Date.now().toString(36)}_` } });

describe('bridge access rules (pure)', () => {
  it('cashier reads/writes sales, never purchases or treasury reports; chef works the kitchen', () => {
    const cashier = bridgeAccess(compilePermissions([ROLE_TEMPLATES.cashier]));
    expect([...cashier.write]).toEqual(expect.arrayContaining(['orders', 'tables', 'customers', 'nextOrderNumber', 'activeShift', 'inventory', 'notifications']));
    expect(cashier.read.has('purchases')).toBe(false);
    expect(cashier.write.has('purchases')).toBe(false);
    expect(cashier.write.has('settings')).toBe(false);
    expect(cashier.read.has('settings')).toBe(true);
    const chef = bridgeAccess(compilePermissions([ROLE_TEMPLATES.chef]));
    expect(chef.read.has('orders')).toBe(true);
    expect(chef.read.has('treasury')).toBe(false);
  });
  it('disabled modules remove access', () => {
    const owner = compilePermissions([ROLE_TEMPLATES.owner]);
    expect(bridgeAccess(owner).write.has('tables')).toBe(true);
    expect(bridgeAccess(owner, (r) => r !== 'tables' && r !== 'pos').write.has('tables')).toBe(false);
  });
  it('employees: identity for everyone, details for HR, secrets for nobody', () => {
    const emp = { id: 'e1', nameAr: 'سالم', role: 'cashier', salary: 5000, password: 'x', nationalId: '1' };
    expect(projectEmployee(compilePermissions([ROLE_TEMPLATES.cashier]), emp)).toEqual({ id: 'e1', nameAr: 'سالم', role: 'cashier' });
    expect(projectEmployee(compilePermissions([ROLE_TEMPLATES.owner]), emp)).toEqual({ id: 'e1', nameAr: 'سالم', role: 'cashier', salary: 5000, nationalId: '1' });
  });
});

for (const backend of backends) {
  describe(`web bridge on ${backend.name}`, () => {
    let h: Harness;
    let platform: Client;
    let owner: Client;
    let ownerB: Client;
    let tenantId: string;
    let branch: string;

    async function login(slug: string, username: string, password: string) {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: slug, username, password });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return c;
    }
    async function staff(role: string, username: string) {
      const r = await owner.request('POST', '/api/admin/users', { username, displayName: username, password: STAFF_PW, roles: [role], branchIds: [branch], mustChangePassword: false });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return login('bridge-rest', username, STAFF_PW);
    }
    const H = (clientId: string) => ({ 'x-client-id': clientId });

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      platform = h.client();
      expect((await platform.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);
      for (const slug of ['bridge-rest', 'other-rest']) {
        const r = await platform.request('POST', '/api/platform/tenants', {
          vertical: 'restaurant', slug, name: `مطعم ${slug}`, planId: 'enterprise', status: 'active',
          owner: { username: 'owner', displayName: 'المالك', password: OWNER_PW, mustChangePassword: false },
        });
        expect(r.status).toBe(201);
        if (slug === 'bridge-rest') tenantId = r.body.data.id;
      }
      owner = await login('bridge-rest', 'owner', OWNER_PW);
      ownerB = await login('other-rest', 'owner', OWNER_PW);
      branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    }, 120_000);

    afterAll(async () => { await h?.close(); }, 120_000);

    it('a fresh tenant gets empty collections and settings derived from its profile', async () => {
      const s = await owner.request('GET', '/api/bridge/state');
      expect(s.status).toBe(200);
      expect(s.body.collections).toEqual({});
      expect(s.body.values.settings).toMatchObject({ restaurantNameAr: 'مطعم bridge-rest', taxRate: 0.15, currencyEn: 'SAR' });
      expect(s.body.access.write).toEqual(expect.arrayContaining(['orders', 'purchases', 'settings', 'employees']));
    });

    it('stores diffs in order, strips secrets both ways and keeps tenants isolated', async () => {
      const r = await owner.request('POST', '/api/bridge/sync', {
        collections: {
          menuItems: { upsert: [{ id: 'm2', seq: 2, data: { id: 'm2', nameAr: 'شاورما', price: 12 } }, { id: 'm1', seq: 1, data: { id: 'm1', nameAr: 'برجر', price: 25 } }] },
          employees: { upsert: [{ id: 'e1', seq: 0, data: { id: 'e1', nameAr: 'سالم', role: 'cashier', salary: 4000, password: 'plain-text!' } }] },
        },
        values: { settings: { restaurantNameAr: 'مطعمي', adminPassword: 'leak' }, nextOrderNumber: 7 },
      }, H('owner-tab-0001'));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.denied).toEqual([]);
      const s = (await owner.request('GET', '/api/bridge/state')).body;
      expect(s.collections.menuItems.map((x: any) => x.id)).toEqual(['m1', 'm2']);
      expect(s.collections.employees[0].data).toEqual({ id: 'e1', nameAr: 'سالم', role: 'cashier', salary: 4000 });
      expect(s.values.settings).toEqual({ restaurantNameAr: 'مطعمي' });
      expect(s.values.nextOrderNumber).toBe(7);
      // nothing secret reached the database at all
      const db = await h.topo.tenant(tenantId, 'restaurant');
      const raw = await db.query<{ t: string }>("SELECT string_agg(data::text, ' ') AS t FROM bridge_records");
      expect(raw.rows[0].t).not.toContain('plain-text!');
      // the other restaurant sees none of it
      expect((await ownerB.request('GET', '/api/bridge/state')).body.collections).toEqual({});
    });

    it('a cashier syncs sales but its purchase / settings changes are denied, and it sees only employee identity', async () => {
      const cashier = await staff('cashier', 'cash1');
      const s = (await cashier.request('GET', '/api/bridge/state')).body;
      expect(s.collections.employees[0].data).toEqual({ id: 'e1', nameAr: 'سالم', role: 'cashier' });
      expect(s.collections.purchases).toBeUndefined();
      expect(s.access.write).not.toContain('purchases');
      const r = await cashier.request('POST', '/api/bridge/sync', {
        collections: {
          orders: { upsert: [{ id: 'o1', seq: 1, data: sale('o1', 37) }] },
          purchases: { upsert: [{ id: 'p1', seq: 1, data: { id: 'p1', total: 1 } }] },
        },
        values: { settings: { restaurantNameAr: 'مخترق' } },
      }, H('cashier-tab-01'));
      expect(r.status).toBe(200);
      expect(r.body.denied.sort()).toEqual(['purchases', 'settings']);
      const after = (await owner.request('GET', '/api/bridge/state')).body;
      expect(after.collections.orders.map((o: any) => o.id)).toEqual(['o1']);
      expect(after.collections.purchases).toBeUndefined();
      expect(after.values.settings.restaurantNameAr).toBe('مطعمي');
    });

    it('delivers changes from other devices (POS → kitchen), never echoes your own, and propagates deletes', async () => {
      const chef = await staff('chef', 'chef1');
      const start = (await chef.request('GET', '/api/bridge/state')).body.rev;
      const pos = await login('bridge-rest', 'cash1', STAFF_PW);
      await pos.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: 'o2', seq: 2, data: sale('o2', 25) }] } } }, H('pos-device-01'));
      const ch = (await chef.request('GET', `/api/bridge/changes?since=${start}`, undefined, H('kitchen-dev-01'))).body;
      expect(ch.collections.orders.upsert.map((o: any) => o.id)).toContain('o2');
      const own = (await pos.request('GET', `/api/bridge/changes?since=${start}`, undefined, H('pos-device-01'))).body;
      expect(own.collections.orders?.upsert?.map((o: any) => o.id) ?? []).not.toContain('o2');
      // kitchen marks it ready, POS sees it
      const k = await chef.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: 'o2', seq: 2, data: sale('o2', 25, { status: 'ready' }) }] } } }, H('kitchen-dev-01'));
      expect(k.body.denied).toEqual([]);
      const back = (await pos.request('GET', `/api/bridge/changes?since=${start}`, undefined, H('pos-device-01'))).body;
      expect(back.collections.orders.upsert.find((o: any) => o.id === 'o2').data.status).toBe('ready');
      await owner.request('POST', '/api/bridge/sync', { collections: { orders: { delete: ['o2'] } } }, H('owner-tab-0001'));
      const del = (await chef.request('GET', `/api/bridge/changes?since=${start}`, undefined, H('kitchen-dev-01'))).body;
      expect(del.collections.orders.delete).toContain('o2');
    });

    it('keeps the open shift per user, not per store', async () => {
      const a = await staff('cashier', 'shift-a');
      const b = await staff('cashier', 'shift-b');
      await a.request('POST', '/api/bridge/sync', { values: { activeShift: { id: 'S-A', cashier: 'shift-a' } } }, H('shift-a-tab-1'));
      expect((await a.request('GET', '/api/bridge/state')).body.values.activeShift).toEqual({ id: 'S-A', cashier: 'shift-a' });
      expect((await b.request('GET', '/api/bridge/state')).body.values.activeShift).toBeUndefined();
    });

    it('rejects malformed, unknown and oversized input', async () => {
      expect((await owner.request('POST', '/api/bridge/sync', { collections: { secrets: { upsert: [] } } })).status).toBe(422);
      expect((await owner.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: '', seq: 1, data: {} }] } } })).status).toBe(422);
      expect((await owner.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: 'x', seq: 'NaN', data: {} }] } } })).status).toBe(422);
      expect((await owner.request('POST', '/api/bridge/sync', { values: { isAdmin: true } })).status).toBe(422);
      const big = { id: 'big', note: 'x'.repeat(300 * 1024) };
      expect((await owner.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: 'big', seq: 1, data: big }] } } })).status).toBe(413);
      expect((await owner.request('GET', '/api/bridge/changes?since=-1')).status).toBe(422);
    });

    it('kv store for localStorage-based modules', async () => {
      expect((await owner.request('PUT', '/api/bridge/kv/journal_entries', { value: '[{"id":1}]' })).status).toBe(200);
      expect((await owner.request('GET', '/api/bridge/kv')).body.data).toEqual({ journal_entries: '[{"id":1}]' });
      expect((await ownerB.request('GET', '/api/bridge/kv')).body.data).toEqual({});
      expect((await owner.request('PUT', '/api/bridge/kv/bad key!', { value: 'x' })).status).toBe(422);
      expect((await owner.request('PUT', '/api/bridge/kv/k1', { value: { not: 'a string' } })).status).toBe(422);
      expect((await owner.request('DELETE', '/api/bridge/kv/journal_entries')).status).toBe(204);
      expect((await owner.request('GET', '/api/bridge/kv')).body.data).toEqual({});
    });

    it('switching a module off for the tenant removes its collections', async () => {
      const t = await platform.request('PUT', `/api/platform/tenants/${tenantId}/modules`, { modules: { hr: false } });
      expect(t.status, JSON.stringify(t.body)).toBe(200);
      const s = (await owner.request('GET', '/api/bridge/state')).body;
      expect(s.access.read).not.toContain('attendance');
      expect(s.access.read).not.toContain('loans');
      expect(s.access.write).not.toContain('employees');
      await platform.request('PUT', `/api/platform/tenants/${tenantId}/modules`, { modules: { hr: null } });
    });

    it('requires a session and an allowed origin', async () => {
      expect((await h.client().request('GET', '/api/bridge/state')).status).toBe(401);
      expect((await owner.request('POST', '/api/bridge/sync', {}, { origin: 'https://evil.example' })).status).toBe(403);
    });
  });
}

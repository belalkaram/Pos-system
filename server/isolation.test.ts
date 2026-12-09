// Hard separation between organizations (tenants), and between the platform (Super Admin) and the stores.
// Every test uses two stores of the same vertical (same hub) and one of another vertical: nothing may cross.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from './testing/harness';

const PW = 'Owner-Pass-2026';
const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `i${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`organization isolation on ${backend.name}`, () => {
    let h: Harness;
    let platform: Client;
    const t: Record<string, { id: string; owner: Client; me: any }> = {};

    async function login(slug: string, username = 'owner', password = PW) {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: slug, username, password });
      return { c, r };
    }

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      platform = h.client();
      expect((await platform.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);
      for (const [vertical, slug] of [['restaurant', 'rest-a'], ['restaurant', 'rest-b'], ['cafe', 'cafe-c']] as const) {
        const r = await platform.request('POST', '/api/platform/tenants', {
          vertical, slug, name: `متجر ${slug}`, planId: 'enterprise', status: 'active',
          owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
        });
        expect(r.status, JSON.stringify(r.body)).toBe(201);
        const { c, r: lr } = await login(slug);
        expect(lr.status).toBe(200);
        t[slug] = { id: r.body.data.id, owner: c, me: (await c.request('GET', '/api/me')).body };
      }
    }, 180_000);
    afterAll(async () => { await h?.close(); }, 120_000);

    it('every store has its own database; identical usernames and passwords stay separate accounts', async () => {
      const names = await h.topo.cluster('main').listDatabases(h.topo.prefix);
      expect(names.filter((n) => n.includes('_t_')).length).toBe(3);
      expect(t['rest-a'].me.user.id).not.toBe(t['rest-b'].me.user.id);
      expect(t['rest-a'].me.tenant.slug).toBe('rest-a');
      expect(t['rest-b'].me.tenant.slug).toBe('rest-b');
    });

    it('a user created in one store cannot sign in to another store', async () => {
      const branch = (await t['rest-a'].owner.request('GET', '/api/admin/branches')).body.data[0].id;
      const u = await t['rest-a'].owner.request('POST', '/api/admin/users', { username: 'only-a', displayName: 'موظف أ', password: 'Staff-Pass-2026', roles: ['cashier'], branchIds: [branch], mustChangePassword: false });
      expect(u.status).toBe(201);
      expect((await login('rest-a', 'only-a', 'Staff-Pass-2026')).r.status).toBe(200);
      expect((await login('rest-b', 'only-a', 'Staff-Pass-2026')).r.status).toBe(401);
      expect((await login('cafe-c', 'only-a', 'Staff-Pass-2026')).r.status).toBe(401);
      // and B cannot see, edit or reset A's user by id
      const b = t['rest-b'].owner;
      expect((await b.request('GET', '/api/admin/users')).body.data.find((x: any) => x.id === u.body.data.id)).toBeUndefined();
      expect((await b.request('PATCH', `/api/admin/users/${u.body.data.id}`, { isActive: false })).status).toBe(404);
      expect((await b.request('POST', `/api/admin/users/${u.body.data.id}/password`, { password: 'Hijack-Pass-2026' })).status).toBe(404);
    });

    it('roles, branches and audit logs belong to one store only', async () => {
      const a = t['rest-a'].owner; const b = t['rest-b'].owner;
      const role = await a.request('POST', '/api/admin/roles', { slug: 'a_only', nameAr: 'دور أ', nameEn: 'A only', grants: [{ resource: 'reports', action: 'view', scope: 'all' }], fieldRules: [] });
      expect(role.status, JSON.stringify(role.body)).toBe(201);
      expect((await b.request('GET', '/api/admin/roles')).body.data.some((r: any) => r.slug === 'a_only')).toBe(false);
      expect((await b.request('PUT', `/api/admin/roles/${role.body.data.id}`, { nameAr: 'مخترق' })).status).toBe(404);
      expect((await b.request('DELETE', `/api/admin/roles/${role.body.data.id}`)).status).toBe(404);
      const branchA = (await a.request('GET', '/api/admin/branches')).body.data[0].id;
      expect((await b.request('PATCH', `/api/admin/branches/${branchA}`, { name: 'مخترق' })).status).toBe(404);
      const auditB = (await b.request('GET', '/api/admin/audit')).body.data;
      expect(auditB.some((e: any) => e.record_id === role.body.data.id)).toBe(false);
    });

    it('bridge data and the key-value store never cross stores, even with the same record ids', async () => {
      const a = t['rest-a'].owner; const b = t['rest-b'].owner; const c = t['cafe-c'].owner;
      const rec = (name: string) => ({ collections: { menuItems: { upsert: [{ id: 'same-id', seq: 1, data: { id: 'same-id', nameAr: name, price: 10 } }] } }, values: {} });
      expect((await a.request('POST', '/api/bridge/sync', rec('صنف أ'))).status).toBe(200);
      expect((await b.request('POST', '/api/bridge/sync', rec('صنف ب'))).status).toBe(200);
      const items = async (cl: Client) => ((await cl.request('GET', '/api/bridge/state')).body.collections.menuItems ?? []).map((x: any) => x.data.nameAr);
      expect(await items(a)).toEqual(['صنف أ']);
      expect(await items(b)).toEqual(['صنف ب']);
      expect(await items(c)).toEqual([]);
      // B deleting "same-id" deletes only its own record
      expect((await b.request('POST', '/api/bridge/sync', { collections: { menuItems: { delete: ['same-id'] } }, values: {} })).status).toBe(200);
      expect(await items(a)).toEqual(['صنف أ']);
      expect((await b.request('GET', '/api/bridge/changes?since=0')).body.collections.menuItems?.upsert ?? []).toEqual([]);
      // kv
      expect((await a.request('PUT', '/api/bridge/kv/journal_entries', { value: '[{"id":"A"}]' })).status).toBe(200);
      expect((await b.request('GET', '/api/bridge/kv')).body.data.journal_entries).toBeUndefined();
      expect((await c.request('GET', '/api/bridge/kv')).body.data.journal_entries).toBeUndefined();
    });

    it('typed data API: a record id from another store is simply not found', async () => {
      const a = t['rest-a'].owner; const c = t['cafe-c'].owner;
      const cust = await a.request('POST', '/api/data/customers', { name: 'عميل أ', phone: '0551112222' });
      expect(cust.status, JSON.stringify(cust.body)).toBe(201);
      for (const [m, body] of [['GET', undefined], ['PATCH', { name: 'x y' }], ['DELETE', undefined]] as const) {
        expect((await c.request(m, `/api/data/customers/${cust.body.data.id}`, body)).status).toBe(404);
      }
    });

    it('a tab bound to store A cannot write after the browser signed in to store B (SESSION_CHANGED)', async () => {
      const expectA = `${t['rest-a'].me.tenant.id}:${t['rest-a'].me.user.id}`;
      // the cookie now belongs to rest-b (another tab signed in there), but this tab still expects rest-a
      const b = t['rest-b'].owner;
      const sync = await b.request('POST', '/api/bridge/sync', { collections: { menuItems: { upsert: [{ id: 'leak', seq: 9, data: { id: 'leak', nameAr: 'بيانات أ', price: 1 } }] } }, values: {} }, { 'x-expect-session': expectA });
      expect(sync.status).toBe(409);
      expect(sync.body.error.code).toBe('SESSION_CHANGED');
      const state = (await b.request('GET', '/api/bridge/state')).body.collections.menuItems ?? [];
      expect(state.some((x: any) => x.id === 'leak')).toBe(false);
      for (const p of ['/api/admin/users', '/api/data/customers', '/api/bridge/kv', '/api/me']) {
        expect((await b.request('GET', p, undefined, { 'x-expect-session': expectA })).status, p).toBe(409);
      }
      // the matching expectation passes
      const expectB = `${t['rest-b'].me.tenant.id}:${t['rest-b'].me.user.id}`;
      expect((await b.request('GET', '/api/bridge/state', undefined, { 'x-expect-session': expectB })).status).toBe(200);
    });

    it('platform and store sessions are separate worlds', async () => {
      // a store owner (even a superuser inside the store) has no platform access
      for (const p of ['/api/platform/tenants', '/api/platform/verticals', '/api/platform/audit']) {
        expect((await t['rest-a'].owner.request('GET', p)).status, p).toBe(401);
      }
      // the platform admin session is not a store session
      for (const p of ['/api/me', '/api/admin/users', '/api/bridge/state', '/api/data/customers']) {
        expect((await platform.request('GET', p)).status, p).toBe(401);
      }
      // a store token presented as a platform bearer token (and vice versa) is rejected
      const tenantLogin = await h.client().request('POST', '/api/auth/login', { tenant: 'rest-a', username: 'owner', password: PW });
      const tenantToken = decodeURIComponent(/erp_session=([^;]+)/.exec(tenantLogin.headers.get('set-cookie') ?? '')![1]);
      expect((await h.client().request('GET', '/api/platform/tenants', undefined, { authorization: `Bearer ${tenantToken}` })).status).toBe(401);
      const platLogin = await h.client().request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password });
      const platToken = decodeURIComponent(/erp_platform=([^;]+)/.exec(platLogin.headers.get('set-cookie') ?? '')![1]);
      expect((await h.client().request('GET', '/api/me', undefined, { authorization: `Bearer ${platToken}` })).status).toBe(401);
    });

    it('suspending one store does not affect another store of the same vertical', async () => {
      expect((await platform.request('POST', `/api/platform/tenants/${t['rest-b'].id}/status`, { status: 'suspended', reason: 'اختبار' })).status).toBe(200);
      expect((await t['rest-b'].owner.request('GET', '/api/me')).status).toBe(403);
      expect((await t['rest-a'].owner.request('GET', '/api/me')).status).toBe(200);
      expect((await platform.request('POST', `/api/platform/tenants/${t['rest-b'].id}/status`, { status: 'active' })).status).toBe(200);
      expect((await t['rest-b'].owner.request('GET', '/api/me')).status).toBe(200);
    });

    it('module switches apply to one store only', async () => {
      expect((await platform.request('PUT', `/api/platform/tenants/${t['rest-a'].id}/modules`, { modules: { hr: false } })).status).toBe(200);
      expect((await t['rest-a'].owner.request('GET', '/api/me')).body.modules).not.toContain('hr');
      expect((await t['rest-b'].owner.request('GET', '/api/me')).body.modules).toContain('hr');
      expect((await platform.request('PUT', `/api/platform/tenants/${t['rest-a'].id}/modules`, { modules: { hr: null } })).status).toBe(200);
    });

    it('owners created by the platform must replace the temporary password before touching data', async () => {
      const r = await platform.request('POST', '/api/platform/tenants', {
        vertical: 'cafe', slug: 'cafe-new', name: 'كافيه جديد', planId: 'basic', status: 'trial',
        owner: { username: 'owner', displayName: 'المالك', password: 'Temp-Pass-2026' },
      });
      expect(r.status).toBe(201);
      const { c } = await login('cafe-new', 'owner', 'Temp-Pass-2026');
      expect((await c.request('GET', '/api/me')).body.user.mustChangePassword).toBe(true);
      for (const p of ['/api/bridge/state', '/api/admin/users', '/api/data/customers']) {
        const x = await c.request('GET', p);
        expect(x.status, p).toBe(403);
        expect(x.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      }
      expect((await c.request('POST', '/api/me/password', { oldPassword: 'Temp-Pass-2026', newPassword: 'Mine-Pass-2026' })).status).toBe(200);
      const again = await login('cafe-new', 'owner', 'Mine-Pass-2026');
      expect((await again.c.request('GET', '/api/bridge/state')).status).toBe(200);
    });
  });
}

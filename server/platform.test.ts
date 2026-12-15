// End-to-end tests of the multi-database platform through the real HTTP API.
// Runs on PGlite always, and additionally on a real Postgres server when TEST_PG_ADMIN_URL is set.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, ORIGIN, startHarness, type Client, type Harness } from './testing/harness';
import { migrate, MigrationChecksumError } from './db/migrate';
import { DIRECTORY_MIGRATIONS, TENANT_MIGRATIONS } from './db/migrations';
import { bootstrapPlatform } from './platform/bootstrap';
import { hashPassword } from './auth/passwords';
import { TenantDbUnavailable } from './db/topology';

const OWNER_PW = 'Owner-Pass-2026';
const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `t${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`platform on ${backend.name}`, () => {
    let h: Harness;
    let platform: Client;
    const tenants: Record<string, { id: string; slug: string }> = {};

    async function newTenant(vertical: string, slug: string, planId = 'enterprise') {
      const r = await platform.request('POST', '/api/platform/tenants', {
        vertical, slug, name: `متجر ${slug}`, planId, status: 'active',
        owner: { username: 'owner', displayName: 'المالك', password: OWNER_PW, mustChangePassword: false },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      tenants[slug] = { id: r.body.data.id, slug };
      return r.body.data;
    }

    async function login(slug: string, username = 'owner', password = OWNER_PW) {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: slug, username, password });
      return { c, r };
    }

    /** Insert a staff user with one of the seeded roles straight into the tenant DB. */
    async function addStaff(slug: string, vertical: 'supermarket' | 'restaurant' | 'cafe', username: string, role: string) {
      const db = await h.topo.tenant(tenants[slug].id, vertical);
      const u = await db.query<{ id: string }>('INSERT INTO users (username, display_name, password_hash) VALUES ($1, $1, $2) RETURNING id',
        [username, await hashPassword('Staff-Pass-2026')]);
      await db.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE slug = $2', [u.rows[0].id, role]);
      await db.query("INSERT INTO user_branches (user_id, branch_id) SELECT $1, id FROM branches WHERE code = 'MAIN'", [u.rows[0].id]);
      return (await login(slug, username, 'Staff-Pass-2026')).c;
    }

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      platform = h.client();
      const r = await platform.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password });
      expect(r.status).toBe(200);
      await newTenant('supermarket', 'market-one');
      await newTenant('restaurant', 'grill-house');
    }, 120_000);

    afterAll(async () => { await h?.close(); }, 120_000);

    describe('topology', () => {
      it('creates a directory, three vertical hubs and one database per tenant', async () => {
        const names = await h.topo.cluster('main').listDatabases(h.topo.prefix);
        const p = h.topo.prefix;
        expect(names).toEqual(expect.arrayContaining([`${p}platform_directory`, `${p}hub_supermarket`, `${p}hub_restaurant`, `${p}hub_cafe`]));
        expect(names.filter((n) => n.startsWith(`${p}t_sm_`))).toHaveLength(1);
        expect(names.filter((n) => n.startsWith(`${p}t_rs_`))).toHaveLength(1);
      });

      it('each hub only knows the tenants of its own vertical', async () => {
        const sm = await (await h.topo.hub('supermarket')).query<{ slug: string }>('SELECT slug FROM tenants');
        const rs = await (await h.topo.hub('restaurant')).query<{ slug: string }>('SELECT slug FROM tenants');
        expect(sm.rows.map((r) => r.slug)).toEqual(['market-one']);
        expect(rs.rows.map((r) => r.slug)).toEqual(['grill-house']);
      });

      it('bootstrap is idempotent and applied migrations cannot be edited', async () => {
        const again = await bootstrapPlatform(h.topo);
        expect(again.every((r) => r.applied.length === 0)).toBe(true);
        const tampered = DIRECTORY_MIGRATIONS.map((m) => ({ ...m, sql: m.sql + '\n-- edited' }));
        await expect(migrate(h.topo.directory(), 'directory', tampered)).rejects.toBeInstanceOf(MigrationChecksumError);
      });

      it('seeds vertical-specific roles and Saudi defaults into the tenant database', async () => {
        const sm = await h.topo.tenant(tenants['market-one'].id, 'supermarket');
        const rs = await h.topo.tenant(tenants['grill-house'].id, 'restaurant');
        const smRoles = (await sm.query<{ slug: string }>('SELECT slug FROM roles')).rows.map((r) => r.slug);
        const rsRoles = (await rs.query<{ slug: string }>('SELECT slug FROM roles')).rows.map((r) => r.slug);
        expect(smRoles).not.toContain('waiter');
        expect(rsRoles).toContain('waiter');
        const s = await sm.query<{ key: string; value: unknown }>("SELECT key, value FROM settings WHERE key IN ('currency','vatRate','posMode')");
        expect(Object.fromEntries(s.rows.map((r) => [r.key, r.value]))).toEqual({ currency: 'SAR', vatRate: 15, posMode: 'retail' });
      });

      it('a tenant DB that does not carry the expected identity is refused', async () => {
        // simulate a mis-routed location: grill-house's row points at a database that belongs to someone else
        const id = tenants['grill-house'].id;
        const hub = await h.topo.hub('restaurant');
        const fake = `${h.topo.prefix}t_rs_ffffffffffff`;
        const cluster = h.topo.cluster('main');
        await cluster.createDatabase(fake);
        const fdb = cluster.connect(fake);
        await migrate(fdb, 'tenant', TENANT_MIGRATIONS);
        await fdb.query("INSERT INTO tenant_info (id, tenant_id, vertical) VALUES (1, '00000000-0000-4000-8000-000000000001', 'restaurant')");
        await fdb.close();
        const orig = await hub.query<{ db_name: string }>('SELECT db_name FROM tenant_databases WHERE tenant_id = $1', [id]);
        await h.topo.evictTenant(id, 'restaurant');
        await hub.query('UPDATE tenant_databases SET db_name = $2 WHERE tenant_id = $1', [id, fake]);
        try {
          await expect(h.topo.tenant(id, 'restaurant')).rejects.toMatchObject({ reason: 'IDENTITY_MISMATCH' });
        } finally {
          await hub.query('UPDATE tenant_databases SET db_name = $2 WHERE tenant_id = $1', [id, orig.rows[0].db_name]);
        }
        expect(await h.topo.tenant(id, 'restaurant')).toBeTruthy();
      });
    });

    describe('provisioning API', () => {
      it('rejects duplicate slugs, weak owner passwords and unknown plans', async () => {
        const dup = await platform.request('POST', '/api/platform/tenants', { vertical: 'cafe', slug: 'market-one', name: 'x y', planId: 'basic', owner: { username: 'owner', displayName: 'مالك', password: OWNER_PW } });
        expect(dup.status).toBe(409);
        const weak = await platform.request('POST', '/api/platform/tenants', { vertical: 'cafe', slug: 'cafe-weak', name: 'كافيه', planId: 'basic', owner: { username: 'owner', displayName: 'مالك', password: '123456' } });
        expect(weak.status).toBe(422);
        expect(weak.body.error.fields['owner.password']).toBeTruthy();
        const plan = await platform.request('POST', '/api/platform/tenants', { vertical: 'cafe', slug: 'cafe-plan', name: 'كافيه', planId: 'nope', owner: { username: 'owner', displayName: 'مالك', password: OWNER_PW } });
        expect(plan.status).toBe(422);
        const bad = await platform.request('POST', '/api/platform/tenants', { vertical: 'cafe', slug: '../../etc', name: 'x', planId: 'basic', owner: {} });
        expect(bad.status).toBe(422);
      });

      it('platform endpoints require a platform session (tenant sessions do not count)', async () => {
        const anon = await h.client().request('GET', '/api/platform/tenants');
        expect(anon.status).toBe(401);
        const { c } = await login('market-one');
        expect((await c.request('GET', '/api/platform/tenants')).status).toBe(401);
      });

      it('lists tenants across all hubs', async () => {
        const r = await platform.request('GET', '/api/platform/tenants');
        expect(r.body.data.map((t: any) => t.slug).sort()).toEqual(['grill-house', 'market-one']);
        expect(r.body.data.every((t: any) => t.database.status === 'ready')).toBe(true);
      });
    });

    describe('authentication', () => {
      it('logs in with an httpOnly SameSite=Strict cookie and returns the user, modules and navigation', async () => {
        const { c, r } = await login('market-one');
        expect(r.status).toBe(200);
        expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Strict/);
        const me = await c.request('GET', '/api/me');
        expect(me.status).toBe(200);
        expect(me.body.tenant).toMatchObject({ slug: 'market-one', vertical: 'supermarket', posMode: 'retail' });
        expect(me.body.modules).not.toContain('tables');
        expect(me.body.permissions.superuser).toBe(true);
      });

      it('same error for unknown store, unknown user and wrong password', async () => {
        for (const body of [{ tenant: 'nope-store', username: 'owner', password: OWNER_PW }, { tenant: 'market-one', username: 'ghost', password: OWNER_PW }, { tenant: 'market-one', username: 'owner', password: 'wrong-pass-1' }]) {
          const r = await h.client().request('POST', '/api/auth/login', body);
          expect(r.status).toBe(401);
          expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
        }
      });

      it('locks an account after 5 failed attempts (stored in the tenant DB)', async () => {
        await addStaff('grill-house', 'restaurant', 'locky', 'cashier');
        for (let i = 0; i < 5; i++) await h.client().request('POST', '/api/auth/login', { tenant: 'grill-house', username: 'locky', password: 'bad-pass-xx' });
        const r = await h.client().request('POST', '/api/auth/login', { tenant: 'grill-house', username: 'locky', password: 'Staff-Pass-2026' });
        expect(r.status).toBe(423);
      });

      it('changing the password revokes existing sessions', async () => {
        const c = await addStaff('market-one', 'supermarket', 'rotator', 'cashier');
        const c2 = (await login('market-one', 'rotator', 'Staff-Pass-2026')).c;
        expect((await c.request('POST', '/api/me/password', { oldPassword: 'Staff-Pass-2026', newPassword: 'Rotated-Pass-2026' })).status).toBe(200);
        expect((await c2.request('GET', '/api/me')).status).toBe(401);
        expect((await login('market-one', 'rotator', 'Rotated-Pass-2026')).r.status).toBe(200);
      });

      it('rejects state-changing requests from foreign origins', async () => {
        const { c } = await login('market-one');
        const r = await c.request('POST', '/api/data/customers', { name: 'x y' }, { origin: 'https://evil.example' });
        expect(r.status).toBe(403);
        expect(r.body.error.code).toBe('BAD_ORIGIN');
      });

      it('rejects cookie-authenticated writes that carry no Origin/Referer, accepts a matching Referer', async () => {
        const { c } = await login('market-one');
        const none = await c.request('POST', '/api/data/customers', { name: 'x y' }, { origin: null });
        expect(none.status).toBe(403);
        expect(none.body.error.code).toBe('BAD_ORIGIN');
        const foreignRef = await c.request('POST', '/api/data/customers', { name: 'x y' }, { origin: null, referer: 'https://evil.example/page' });
        expect(foreignRef.status).toBe(403);
        const ref = await c.request('POST', '/api/data/customers', { name: 'عميل بالمرجع' }, { origin: null, referer: ORIGIN + '/customers' });
        expect(ref.status).not.toBe(403);
        // without a session cookie there is nothing to forge: login from a non-browser client still works
        const anon = await h.client().request('POST', '/api/auth/login', { tenant: 'market-one', username: 'nobody', password: 'whatever-123' }, { origin: null });
        expect(anon.status).toBe(401);
      });

      it('rejects forged / tampered tokens', async () => {
        const r = await h.client().request('GET', '/api/me', undefined, { authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJ1aWQiOiJ4In0.' });
        expect(r.status).toBe(401);
      });
    });

    describe('tenant isolation', () => {
      it("a tenant never sees or touches another tenant's records", async () => {
        const a = (await login('market-one')).c;
        const b = (await login('grill-house')).c;
        const created = await a.request('POST', '/api/data/customers', { name: 'عميل السوبرماركت', phone: '0551234567' });
        expect(created.status, JSON.stringify(created.body)).toBe(201);
        const id = created.body.data.id;
        const listB = await b.request('GET', '/api/data/customers');
        expect(listB.body.data.find((x: any) => x.id === id)).toBeUndefined();
        expect((await b.request('GET', `/api/data/customers/${id}`)).status).toBe(404);
        expect((await b.request('PATCH', `/api/data/customers/${id}`, { name: 'hacked' })).status).toBe(404);
        expect((await b.request('DELETE', `/api/data/customers/${id}`)).status).toBe(404);
        expect((await a.request('GET', `/api/data/customers/${id}`)).body.data.name).toBe('عميل السوبرماركت');
      });
    });

    describe('permissions (enforced by the server)', () => {
      let owner: Client;
      let cashier: Client;
      let itemId: string;
      beforeAll(async () => {
        owner = (await login('market-one')).c;
        cashier = await addStaff('market-one', 'supermarket', 'cash1', 'cashier');
        const r = await owner.request('POST', '/api/data/items', { nameAr: 'حليب', barcode: '6281000000001', price: '5.50', costPrice: 4.25 });
        expect(r.status, JSON.stringify(r.body)).toBe(201);
        itemId = r.body.data.id;
      });

      it('money round-trips exactly (stored in halalas)', async () => {
        const r = await owner.request('GET', `/api/data/items/${itemId}`);
        expect(r.body.data).toMatchObject({ price: 5.5, costPrice: 4.25, taxRate: 15 });
      });

      it('cashier: sees items without the cost price, cannot edit or delete them', async () => {
        const list = await cashier.request('GET', '/api/data/items');
        expect(list.status).toBe(200);
        const item = list.body.data.find((x: any) => x.id === itemId);
        expect(item.price).toBe(5.5);
        expect('costPrice' in item).toBe(false);
        expect((await cashier.request('PATCH', `/api/data/items/${itemId}`, { price: 1 })).status).toBe(403);
        expect((await cashier.request('DELETE', `/api/data/items/${itemId}`)).status).toBe(403);
      });

      it('cashier: can add customers but not set a credit limit, and cannot delete them', async () => {
        const ok = await cashier.request('POST', '/api/data/customers', { name: 'عميل جديد' });
        expect(ok.status).toBe(201);
        const limit = await cashier.request('POST', '/api/data/customers', { name: 'عميل آجل', creditLimit: 1000 });
        expect(limit.status).toBe(403);
        expect(limit.body.error.code).toBe('FIELD_FORBIDDEN');
        expect((await cashier.request('DELETE', `/api/data/customers/${ok.body.data.id}`)).status).toBe(403);
      });

      it('cashier has no access to resources outside the role', async () => {
        expect((await cashier.request('POST', '/api/data/categories', { nameAr: 'x' })).status).toBe(403);
      });

      it('validation: Arabic field errors, unknown and read-only fields rejected, __proto__ never written', async () => {
        const bad = await owner.request('POST', '/api/data/customers', { name: 'ع', vatNumber: '123' });
        expect(bad.status).toBe(422);
        expect(Object.keys(bad.body.error.fields).sort()).toEqual(['name', 'vatNumber']);
        expect((await owner.request('POST', '/api/data/customers', { name: 'عميل', balance: 1e6 })).status).toBe(422);
        expect((await owner.request('POST', '/api/data/customers', { name: 'عميل', isAdmin: true })).status).toBe(422);
        const proto = await owner.request('POST', '/api/data/customers', '{"name":"عميل","__proto__":{"polluted":true}}');
        expect(proto.status).toBe(422);
        expect(({} as any).polluted).toBeUndefined();
      });

      it('optimistic concurrency: a stale version is rejected', async () => {
        const v1 = (await owner.request('GET', `/api/data/items/${itemId}`)).body.data.version;
        expect((await owner.request('PATCH', `/api/data/items/${itemId}`, { price: 6, version: v1 })).status).toBe(200);
        const stale = await owner.request('PATCH', `/api/data/items/${itemId}`, { price: 7, version: v1 });
        expect(stale.status).toBe(409);
      });

      it('every write lands in the audit log', async () => {
        const db = await h.topo.tenant(tenants['market-one'].id, 'supermarket');
        const { rows } = await db.query<{ action: string }>("SELECT action FROM audit_log WHERE resource = 'items' AND record_id = $1 ORDER BY id", [itemId]);
        expect(rows.map((r) => r.action)).toEqual(['create', 'update']);
      });

      it('SQL injection in search / sort / ids is inert', async () => {
        const r = await owner.request('GET', "/api/data/customers?q=%27%3B%20DROP%20TABLE%20customers%3B--&sort=name%3BDROP&dir=asc");
        expect(r.status).toBe(200);
        expect((await owner.request('GET', "/api/data/customers/1%20OR%201=1")).status).toBe(404);
        expect((await owner.request('GET', '/api/data/customers')).body.total).toBeGreaterThan(0);
      });
    });

    describe('super admin controls', () => {
      it('suspending a tenant cuts live sessions immediately; reactivating restores access', async () => {
        const { c } = await login('grill-house');
        expect((await c.request('GET', '/api/me')).status).toBe(200);
        const id = tenants['grill-house'].id;
        expect((await platform.request('POST', `/api/platform/tenants/${id}/status`, { status: 'suspended', reason: 'unpaid' })).status).toBe(200);
        const blocked = await c.request('GET', '/api/me');
        expect(blocked.status).toBe(403);
        expect(blocked.body.error.code).toBe('TENANT_SUSPENDED');
        expect((await h.client().request('POST', '/api/auth/login', { tenant: 'grill-house', username: 'owner', password: OWNER_PW })).status).toBe(403);
        await platform.request('POST', `/api/platform/tenants/${id}/status`, { status: 'active' });
        expect((await c.request('GET', '/api/me')).status).toBe(200);
      });

      it('the owner of the platform decides which modules each tenant gets', async () => {
        const id = tenants['grill-house'].id;
        const off = await platform.request('PUT', `/api/platform/tenants/${id}/modules`, { modules: { tables: false, 'mobile-sales': true }, acceptCascades: true });
        expect(off.status).toBe(200);
        expect(off.body.data.modules).not.toContain('tables');
        expect(off.body.data.modules).toContain('mobile-sales');
        const { c } = await login('grill-house');
        const me = await c.request('GET', '/api/me');
        const navModules = me.body.navigation.flatMap((g: any) => g.modules.map((m: any) => m.id));
        expect(navModules).not.toContain('tables');
        expect(navModules).toContain('mobile-sales');
        expect((await platform.request('PUT', `/api/platform/tenants/${id}/modules`, { modules: { 'basic-data': false } })).status).toBe(422);
        await platform.request('PUT', `/api/platform/tenants/${id}/modules`, { modules: { tables: null, 'mobile-sales': null } });
      });

      it('changing the plan changes the default module set', async () => {
        const id = tenants['market-one'].id;
        await platform.request('PUT', `/api/platform/tenants/${id}/plan`, { planId: 'basic' });
        const t = await platform.request('GET', `/api/platform/tenants/${id}`);
        expect(t.body.data.modules).not.toContain('accounting');
        await platform.request('PUT', `/api/platform/tenants/${id}/plan`, { planId: 'enterprise' });
      });

      it('platform actions are audited', async () => {
        const r = await platform.request('GET', '/api/platform/audit');
        const actions = r.body.data.map((a: any) => a.action);
        expect(actions).toEqual(expect.arrayContaining(['tenant.suspended', 'tenant.active', 'tenant.modules', 'tenant.plan', 'auth.login']));
      });
    });

    it('unknown tenant databases are reported as unavailable', async () => {
      await expect(h.topo.tenant('00000000-0000-4000-8000-000000000000', 'cafe')).rejects.toBeInstanceOf(TenantDbUnavailable);
    });
  });
}

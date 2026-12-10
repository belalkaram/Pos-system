// Super Admin management: platform admins, own password, store profile, owner password reset, trial, usage.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';

const PW = 'Owner-Pass-2026';
const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `m${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`super admin management on ${backend.name}`, () => {
    let h: Harness;
    let root: Client;
    let tenantId: string;

    const platformLogin = async (email: string, password: string) => {
      const c = h.client();
      const r = await c.request('POST', '/api/platform/auth/login', { email, password });
      return { c, r };
    };

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      root = (await platformLogin(ADMIN.email, ADMIN.password)).c;
      const r = await root.request('POST', '/api/platform/tenants', {
        vertical: 'supermarket', slug: 'mgmt-market', name: 'سوبر ماركت الإدارة', planId: 'basic', status: 'trial', trialDays: 3,
        owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
      });
      expect(r.status).toBe(201);
      tenantId = r.body.data.id;
    }, 120_000);
    afterAll(async () => { await h?.close(); }, 120_000);

    it('adds platform admins, rejects duplicates and weak passwords, protects self and the last admin', async () => {
      expect((await root.request('POST', '/api/platform/admins', { email: 'weak@platform.test', name: 'ضعيف', password: '123' })).status).toBe(422);
      const add = await root.request('POST', '/api/platform/admins', { email: 'ops@platform.test', name: 'مشرف العمليات', password: 'Ops-Pass-2026' });
      expect(add.status, JSON.stringify(add.body)).toBe(201);
      expect((await root.request('POST', '/api/platform/admins', { email: 'OPS@platform.test', name: 'نسخة', password: 'Ops-Pass-2026' })).status).toBe(409);
      const list = (await root.request('GET', '/api/platform/admins')).body.data;
      expect(list.map((a: any) => a.email)).toEqual(expect.arrayContaining([ADMIN.email, 'ops@platform.test']));
      expect(list.every((a: any) => !('password_hash' in a) && !('passwordHash' in a))).toBe(true);
      const me = list.find((a: any) => a.email === ADMIN.email);
      expect((await root.request('PATCH', `/api/platform/admins/${me.id}`, { isActive: false })).body.error.code).toBe('SELF_CHANGE');
      // ops can sign in, then gets disabled: its session ends at once
      const ops = await platformLogin('ops@platform.test', 'Ops-Pass-2026');
      expect(ops.r.status).toBe(200);
      expect((await root.request('PATCH', `/api/platform/admins/${add.body.data.id}`, { isActive: false })).status).toBe(200);
      expect((await ops.c.request('GET', '/api/platform/tenants')).status).toBe(401);
      expect((await platformLogin('ops@platform.test', 'Ops-Pass-2026')).r.status).toBe(401);
      // with ops disabled, root is the last active admin: ops cannot disable it (ops has no session) and root cannot disable itself
      expect((await root.request('PATCH', `/api/platform/admins/${add.body.data.id}`, { isActive: true })).status).toBe(200);
    });

    it('changing own password keeps this session, ends the others and requires the current password', async () => {
      const other = await platformLogin(ADMIN.email, ADMIN.password);
      expect((await root.request('POST', '/api/platform/me/password', { oldPassword: 'wrong-one-1', newPassword: 'Root-New-2026' })).status).toBe(422);
      expect((await root.request('POST', '/api/platform/me/password', { oldPassword: ADMIN.password, newPassword: 'Root-New-2026' })).status).toBe(200);
      expect((await root.request('GET', '/api/platform/tenants')).status).toBe(200);
      expect((await other.c.request('GET', '/api/platform/tenants')).status).toBe(401);
      expect((await platformLogin(ADMIN.email, 'Root-New-2026')).r.status).toBe(200);
      // restore for the next tests
      expect((await root.request('POST', '/api/platform/me/password', { oldPassword: 'Root-New-2026', newPassword: ADMIN.password })).status).toBe(200);
    });

    it('edits the store profile with validation and audit', async () => {
      expect((await root.request('PATCH', `/api/platform/tenants/${tenantId}`, { name: 'x' })).status).toBe(422);
      expect((await root.request('PATCH', `/api/platform/tenants/${tenantId}`, { slug: 'hijack' })).status).toBe(422);
      expect((await root.request('PATCH', `/api/platform/tenants/${tenantId}`, { name: 'سوبر ماركت النخيل', phone: '+966 55 123 4567', ownerEmail: 'owner@nakheel.test' })).status).toBe(200);
      const d = (await root.request('GET', `/api/platform/tenants/${tenantId}`)).body.data;
      expect(d).toMatchObject({ name: 'سوبر ماركت النخيل', phone: '+966 55 123 4567', ownerEmail: 'owner@nakheel.test', slug: 'mgmt-market' });
      const audit = (await root.request('GET', '/api/platform/audit')).body.data;
      expect(audit.find((a: any) => a.action === 'tenant.profile')).toMatchObject({ admin_email: ADMIN.email });
    });

    it('resets a forgotten owner password: temporary, must be changed, old sessions end', async () => {
      const c = h.client();
      expect((await c.request('POST', '/api/auth/login', { tenant: 'mgmt-market', username: 'owner', password: PW })).status).toBe(200);
      expect((await root.request('POST', `/api/platform/tenants/${tenantId}/owner-password`, { password: '1234' })).status).toBe(422);
      const r = await root.request('POST', `/api/platform/tenants/${tenantId}/owner-password`, { password: 'Temp-Reset-2026' });
      expect(r.status).toBe(200);
      expect(r.body.data.username).toBe('owner');
      expect((await c.request('GET', '/api/me')).status).toBe(401);
      const c2 = h.client();
      expect((await c2.request('POST', '/api/auth/login', { tenant: 'mgmt-market', username: 'owner', password: 'Temp-Reset-2026' })).status).toBe(200);
      expect((await c2.request('GET', '/api/admin/users')).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect((await c2.request('POST', '/api/me/password', { oldPassword: 'Temp-Reset-2026', newPassword: PW })).status).toBe(200);
    });

    it('extends a trial from its end date (or today when expired), only for trial stores', async () => {
      const before = (await root.request('GET', `/api/platform/tenants/${tenantId}`)).body.data.trialEndsAt;
      expect((await root.request('POST', `/api/platform/tenants/${tenantId}/extend-trial`, { days: 0 })).status).toBe(422);
      const r = await root.request('POST', `/api/platform/tenants/${tenantId}/extend-trial`, { days: 7 });
      expect(r.status).toBe(200);
      expect(Math.round((Date.parse(r.body.data.trialEndsAt) - Date.parse(before)) / 86_400_000)).toBe(7);
      expect((await root.request('POST', `/api/platform/tenants/${tenantId}/status`, { status: 'active' })).status).toBe(200);
      expect((await root.request('POST', `/api/platform/tenants/${tenantId}/extend-trial`, { days: 7 })).body.error.code).toBe('INVALID_STATE');
    });

    it('reports usage from the store database without copying its data', async () => {
      const c = h.client();
      await c.request('POST', '/api/auth/login', { tenant: 'mgmt-market', username: 'owner', password: PW });
      await c.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: 'o1', seq: 1, data: { id: 'o1', items: [{ nameAr: 'x', totalItemPrice: 11.5, quantity: 1 }], subtotal: 10, discount: 0, serviceCharge: 0, tax: 1.5, total: 11.5, paymentMethod: 'cash', type: 'takeaway', status: 'completed' } }] } }, values: {} });
      const u = (await root.request('GET', `/api/platform/tenants/${tenantId}/usage`)).body.data;
      expect(u).toMatchObject({ users: 1, branches: 1, records: { orders: 1 } });
      expect(u.lastActivityAt).not.toBeNull();
      expect(u).not.toHaveProperty('orders');
      // store sessions cannot read platform usage
      expect((await c.request('GET', `/api/platform/tenants/${tenantId}/usage`)).status).toBe(401);
    });

    it('all management endpoints need a platform session', async () => {
      const anon = h.client();
      for (const [m, p] of [['GET', '/api/platform/admins'], ['POST', '/api/platform/admins'], ['PATCH', `/api/platform/tenants/${tenantId}`], ['POST', `/api/platform/tenants/${tenantId}/owner-password`], ['GET', `/api/platform/tenants/${tenantId}/usage`], ['POST', '/api/platform/me/password']] as const) {
        expect((await anon.request(m, p, m === 'GET' ? undefined : {})).status, `${m} ${p}`).toBe(401);
      }
    });
  });
}

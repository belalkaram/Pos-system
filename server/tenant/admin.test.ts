// Tenant self-administration: users / roles / branches, anti-escalation and plan limits.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { canGrantRole } from './admin';
import { compilePermissions } from '../../core/permissions/engine';
import { ROLE_TEMPLATES } from '../../core/roles/templates';

const OWNER_PW = 'Owner-Pass-2026';
const STAFF_PW = 'Staff-Pass-2026';
const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `a${Date.now().toString(36)}_` } });

describe('canGrantRole (pure)', () => {
  const cashier = compilePermissions([ROLE_TEMPLATES.cashier]);
  it('allows granting a subset with equal or narrower scope', () => {
    expect(canGrantRole(cashier, { grants: [{ resource: 'pos', action: 'view' }] }).ok).toBe(true);
    expect(canGrantRole(cashier, { grants: [{ resource: 'shifts', action: 'view', scope: 'own' }] }).ok).toBe(true);
  });
  it('refuses wider scope, foreign grants, wildcards, superuser and field widening', () => {
    expect(canGrantRole(cashier, { grants: [{ resource: 'shifts', action: 'view', scope: 'all' }] }).ok).toBe(false);
    expect(canGrantRole(cashier, { grants: [{ resource: 'cash', action: 'view' }] }).ok).toBe(false);
    expect(canGrantRole(cashier, { grants: [{ resource: '*', action: '*' }] }).ok).toBe(false);
    expect(canGrantRole(cashier, { grants: [], superuser: true }).ok).toBe(false);
    // cashier sees items but not their cost: a role that views items without the cost rule would widen it
    expect(canGrantRole(cashier, { grants: [{ resource: 'items', action: 'view' }] }).ok).toBe(false);
    expect(canGrantRole(cashier, { grants: [{ resource: 'items', action: 'view' }], fieldRules: ROLE_TEMPLATES.cashier.fieldRules }).ok).toBe(true);
  });
});

for (const backend of backends) {
  describe(`tenant administration on ${backend.name}`, () => {
    let h: Harness;
    let owner: Client;
    let mainBranch: string;

    async function login(slug: string, username: string, password: string) {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: slug, username, password });
      return { c, r };
    }

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      const platform = h.client();
      expect((await platform.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);
      for (const [slug, planId] of [['admin-shop', 'enterprise'], ['tiny-shop', 'trial']]) {
        const r = await platform.request('POST', '/api/platform/tenants', {
          vertical: 'cafe', slug, name: `متجر ${slug}`, planId, status: 'active',
          owner: { username: 'owner', displayName: 'المالك', password: OWNER_PW, mustChangePassword: false },
        });
        expect(r.status, JSON.stringify(r.body)).toBe(201);
      }
      owner = (await login('admin-shop', 'owner', OWNER_PW)).c;
      mainBranch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    }, 120_000);

    afterAll(async () => { await h?.close(); }, 120_000);

    it('owner sees users, roles, branches and the permission catalog of enabled modules', async () => {
      const users = await owner.request('GET', '/api/admin/users');
      expect(users.status).toBe(200);
      expect(users.body.data).toHaveLength(1);
      expect(users.body.data[0]).toMatchObject({ username: 'owner', isOwner: true, roles: ['owner'] });
      expect(users.body.data[0]).not.toHaveProperty('password_hash');
      const roles = await owner.request('GET', '/api/admin/roles');
      expect(roles.body.data.map((r: any) => r.slug)).toEqual(expect.arrayContaining(['owner', 'cashier', 'barista']));
      const catalog = await owner.request('GET', '/api/admin/catalog');
      const ids = catalog.body.data.map((m: any) => m.id);
      expect(ids).toContain('pos');
      expect(ids).not.toContain('platform');
      const items = catalog.body.data.flatMap((m: any) => m.resources).find((r: any) => r.id === 'items');
      expect(items.fields.map((f: any) => f.name)).toContain('costPrice');
    });

    it('creates a custom role and a user with it; the user must change the admin-set password', async () => {
      const role = await owner.request('POST', '/api/admin/roles', {
        slug: 'night_cashier', nameAr: 'كاشير ليلي', nameEn: 'Night cashier',
        grants: [{ resource: 'pos', action: 'view' }, { resource: 'pos', action: 'create' }, { resource: 'items', action: 'view' }],
        fieldRules: [{ resource: 'items', field: 'costPrice', access: 'hidden' }],
      });
      expect(role.status, JSON.stringify(role.body)).toBe(201);
      const user = await owner.request('POST', '/api/admin/users', {
        username: 'Night1', displayName: 'موظف الليل', password: STAFF_PW, roles: ['night_cashier'], branchIds: [mainBranch],
      });
      expect(user.status, JSON.stringify(user.body)).toBe(201);
      expect(user.body.data).toMatchObject({ username: 'night1', roles: ['night_cashier'], mustChangePassword: true });
      const { c, r } = await login('admin-shop', 'night1', STAFF_PW);
      expect(r.body.mustChangePassword).toBe(true);
      const me = await c.request('GET', '/api/me');
      expect(me.body.permissions.grants['pos:create']).toBe('all');
      expect(me.body.permissions.grants['cash:view']).toBeUndefined();
      expect((await c.request('GET', '/api/data/items')).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect((await c.request('POST', '/api/me/password', { oldPassword: STAFF_PW, newPassword: 'Night-Shift-2026' })).status).toBe(200);
      const fresh = (await login('admin-shop', 'night1', 'Night-Shift-2026')).c;
      expect((await fresh.request('GET', '/api/data/items')).status).toBe(200);
      expect((await fresh.request('GET', '/api/admin/users')).status).toBe(403);
    });

    it('validates input with Arabic field errors and rejects unknown fields and duplicates', async () => {
      const bad = await owner.request('POST', '/api/admin/users', { username: 'x', displayName: 'a', password: '123', roles: ['nope'], branchIds: [] });
      expect(bad.status).toBe(422);
      expect(Object.keys(bad.body.error.fields)).toEqual(expect.arrayContaining(['username', 'displayName', 'password']));
      const dup = await owner.request('POST', '/api/admin/users', { username: 'night1', displayName: 'مكرر', password: STAFF_PW, roles: ['cashier'], branchIds: [mainBranch] });
      expect(dup.status).toBe(409);
      const unknownRole = await owner.request('POST', '/api/admin/roles', { slug: 'r2', nameAr: 'دور', nameEn: 'Role', grants: [{ resource: 'nuclear', action: 'view' }] });
      expect(unknownRole.status).toBe(422);
      const extra = await owner.request('POST', '/api/admin/roles', { slug: 'r3', nameAr: 'دور', nameEn: 'Role', grants: [], superuser: true });
      expect(extra.status).toBe(422);
      expect(extra.body.error.code).toBe('UNKNOWN_FIELDS');
    });

    describe('anti-escalation', () => {
      let admin: Client;
      beforeAll(async () => {
        // a delegated admin: may manage users and roles, but only holds cashier-level business permissions
        const role = await owner.request('POST', '/api/admin/roles', {
          slug: 'staff_admin', nameAr: 'مسؤول موظفين', nameEn: 'Staff admin',
          grants: [
            ...ROLE_TEMPLATES.cashier.grants,
            ...['view', 'create', 'update'].map((action) => ({ resource: 'users', action })),
            ...['view', 'create', 'update'].map((action) => ({ resource: 'roles', action })),
          ],
          fieldRules: ROLE_TEMPLATES.cashier.fieldRules,
        });
        expect(role.status, JSON.stringify(role.body)).toBe(201);
        const u = await owner.request('POST', '/api/admin/users', {
          username: 'delegate', displayName: 'مسؤول', password: STAFF_PW, roles: ['staff_admin'], branchIds: [mainBranch], mustChangePassword: false,
        });
        expect(u.status, JSON.stringify(u.body)).toBe(201);
        admin = (await login('admin-shop', 'delegate', STAFF_PW)).c;
      });

      it('can hand out what it holds (cashier) but not more', async () => {
        const ok = await admin.request('POST', '/api/admin/users', { username: 'cash2', displayName: 'كاشير ٢', password: STAFF_PW, roles: ['cashier'], branchIds: [mainBranch] });
        expect(ok.status, JSON.stringify(ok.body)).toBe(201);
        const asOwner = await admin.request('POST', '/api/admin/users', { username: 'boss2', displayName: 'مالك مزيف', password: STAFF_PW, roles: ['owner'], branchIds: [mainBranch] });
        expect(asOwner.status).toBe(403);
        expect(asOwner.body.error.code).toBe('ESCALATION');
        const treasury = await admin.request('POST', '/api/admin/roles', { slug: 'cash_peek', nameAr: 'خزينة', nameEn: 'Peek', grants: [{ resource: 'cash', action: 'view' }] });
        expect(treasury.status).toBe(403);
        const costs = await admin.request('POST', '/api/admin/roles', { slug: 'cost_peek', nameAr: 'تكلفة', nameEn: 'Cost', grants: [{ resource: 'items', action: 'view' }] });
        expect(costs.status).toBe(403);
        expect(costs.body.error.message).toContain('costPrice');
      });

      it('cannot edit its own role, its own roles, or the owner', async () => {
        const roles = (await owner.request('GET', '/api/admin/roles')).body.data;
        const mine = roles.find((r: any) => r.slug === 'staff_admin');
        const self = await admin.request('PUT', `/api/admin/roles/${mine.id}`, { nameAr: 'مسؤول معدّل' });
        expect(self.status).toBe(403);
        expect(self.body.error.code).toBe('OWN_ROLE');
        const users = (await owner.request('GET', '/api/admin/users')).body.data;
        const me = users.find((u: any) => u.username === 'delegate');
        expect((await admin.request('PATCH', `/api/admin/users/${me.id}`, { roles: ['cashier'] })).body.error.code).toBe('SELF_CHANGE');
        const boss = users.find((u: any) => u.isOwner);
        expect((await admin.request('PATCH', `/api/admin/users/${boss.id}`, { displayName: 'مخترق' })).body.error.code).toBe('OWNER_PROTECTED');
        expect((await admin.request('POST', `/api/admin/users/${boss.id}/password`, { password: 'Hijack-Pass-2026' })).body.error.code).toBe('OWNER_PROTECTED');
        // owner role itself is locked
        const ownerRole = roles.find((r: any) => r.slug === 'owner');
        expect((await owner.request('PUT', `/api/admin/roles/${ownerRole.id}`, { grants: [] })).body.error.code).toBe('ROLE_LOCKED');
      });
    });

    it('deactivation and password reset end the user sessions immediately', async () => {
      const u = await owner.request('POST', '/api/admin/users', { username: 'temp', displayName: 'مؤقت', password: STAFF_PW, roles: ['cashier'], branchIds: [mainBranch], mustChangePassword: false });
      const id = u.body.data.id;
      const s1 = (await login('admin-shop', 'temp', STAFF_PW)).c;
      expect((await s1.request('GET', '/api/me')).status).toBe(200);
      expect((await owner.request('POST', `/api/admin/users/${id}/password`, { password: 'Reset-Pass-2026' })).status).toBe(200);
      expect((await s1.request('GET', '/api/me')).status).toBe(401);
      const s2 = await login('admin-shop', 'temp', 'Reset-Pass-2026');
      expect(s2.r.body.mustChangePassword).toBe(true);
      expect((await owner.request('PATCH', `/api/admin/users/${id}`, { isActive: false })).status).toBe(200);
      expect((await s2.c.request('GET', '/api/me')).status).toBe(401);
      expect((await login('admin-shop', 'temp', 'Reset-Pass-2026')).r.status).toBe(401);
    });

    it('roles: system roles and roles in use cannot be deleted; unused custom roles can', async () => {
      const roles = (await owner.request('GET', '/api/admin/roles')).body.data;
      expect((await owner.request('DELETE', `/api/admin/roles/${roles.find((r: any) => r.slug === 'cashier').id}`)).body.error.code).toBe('ROLE_SYSTEM');
      expect((await owner.request('DELETE', `/api/admin/roles/${roles.find((r: any) => r.slug === 'night_cashier').id}`)).body.error.code).toBe('ROLE_IN_USE');
      const spare = await owner.request('POST', '/api/admin/roles', { slug: 'spare', nameAr: 'احتياطي', nameEn: 'Spare', grants: [{ resource: 'pos', action: 'view' }] });
      expect((await owner.request('DELETE', `/api/admin/roles/${spare.body.data.id}`)).status).toBe(204);
    });

    it('branches: create, rename, refuse deactivating the last branch', async () => {
      const b = await owner.request('POST', '/api/admin/branches', { code: 'north', name: 'فرع الشمال' });
      expect(b.status, JSON.stringify(b.body)).toBe(201);
      expect(b.body.data.code).toBe('NORTH');
      expect((await owner.request('POST', '/api/admin/branches', { code: 'NORTH', name: 'مكرر' })).status).toBe(409);
      expect((await owner.request('PATCH', `/api/admin/branches/${b.body.data.id}`, { name: 'فرع الشمال الجديد' })).body.data.name).toBe('فرع الشمال الجديد');
      expect((await owner.request('PATCH', `/api/admin/branches/${b.body.data.id}`, { isActive: false })).status).toBe(200);
      expect((await owner.request('PATCH', `/api/admin/branches/${mainBranch}`, { isActive: false })).body.error.code).toBe('LAST_BRANCH');
    });

    it('enforces plan limits (trial: 3 users, 1 branch)', async () => {
      const tiny = (await login('tiny-shop', 'owner', OWNER_PW)).c;
      const branch = (await tiny.request('GET', '/api/admin/branches')).body.data[0].id;
      const mk = (n: number) => tiny.request('POST', '/api/admin/users', { username: `u${n}x`, displayName: `موظف ${n}`, password: STAFF_PW, roles: ['cashier'], branchIds: [branch] });
      expect((await mk(1)).status).toBe(201);
      expect((await mk(2)).status).toBe(201);
      const over = await mk(3);
      expect(over.status).toBe(403);
      expect(over.body.error.code).toBe('PLAN_LIMIT');
      expect((await tiny.request('POST', '/api/admin/branches', { code: 'B2', name: 'فرع ثاني' })).body.error.code).toBe('PLAN_LIMIT');
    });

    it('records every administrative change in the audit log', async () => {
      const log = await owner.request('GET', '/api/admin/audit?limit=200');
      expect(log.status).toBe(200);
      const actions = log.body.data.map((e: any) => `${e.resource}:${e.action}`);
      expect(actions).toEqual(expect.arrayContaining(['roles:create', 'users:create', 'users:reset_password', 'users:update', 'roles:delete', 'branches:create']));
    });
  });
}

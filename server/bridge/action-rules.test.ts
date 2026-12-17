// A role with "add" only must not be able to edit or delete through the API, whatever the screen shows.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';

const PW = 'Staff-Pass-2026';

describe('bridge enforces add / edit / delete separately', () => {
  let h: Harness;
  let owner: Client;
  let adder: Client;

  beforeAll(async () => {
    h = await startHarness({});
    const platform = h.client();
    await platform.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password });
    const t = await platform.request('POST', '/api/platform/tenants', {
      vertical: 'restaurant', slug: 'acts-shop', name: 'acts-shop', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const login = async (username: string) => {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: 'acts-shop', username, password: PW });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return c;
    };
    owner = await login('owner');
    const grants = ['categories', 'banks'].flatMap((resource) => ['view', 'create'].map((action) => ({ resource, action, scope: 'all' })));
    const role = await owner.request('POST', '/api/admin/roles', { slug: 'adder', nameAr: 'إضافة فقط', nameEn: 'Add only', grants, fieldRules: [] });
    expect(role.status, JSON.stringify(role.body)).toBe(201);
    const branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    const u = await owner.request('POST', '/api/admin/users', { username: 'adder', displayName: 'adder', password: PW, roles: ['adder'], branchIds: [branch], mustChangePassword: false });
    expect(u.status, JSON.stringify(u.body)).toBe(201);
    adder = await login('adder');
  }, 120_000);

  afterAll(async () => { await h?.close(); }, 120_000);

  const names = async () => ((await owner.request('GET', '/api/bridge/state')).body.collections.categories ?? []).map((c: any) => c.data.name).sort();
  const sync = (c: Client, categories: object) => c.request('POST', '/api/bridge/sync', { collections: { categories } });
  const cat = (id: string, name: string) => ({ id, seq: 1, data: { id, name, nameAr: name } });

  it('collections: adds are stored, edits and deletes are refused', async () => {
    expect((await sync(owner, { upsert: [cat('c1', 'original')] })).status).toBe(200);
    const added = await sync(adder, { upsert: [cat('c2', 'added')] });
    expect(added.body.rejected).toEqual([]);
    const edited = await sync(adder, { upsert: [cat('c1', 'hacked')] });
    expect(edited.body.rejected.map((r: any) => r.code)).toEqual(['FORBIDDEN']);
    const removed = await sync(adder, { delete: ['c1'] });
    expect(removed.body.rejected.map((r: any) => r.code)).toEqual(['FORBIDDEN']);
    expect(await names()).toEqual(['added', 'original']);
    expect((await sync(owner, { delete: ['c1'] })).body.rejected).toEqual([]);
    expect(await names()).toEqual(['added']);
  });

  it('list documents: the same rules apply', async () => {
    const put = (c: Client, list: object[]) => c.request('PUT', '/api/bridge/kv/banks_list', { value: JSON.stringify(list) });
    expect((await put(owner, [{ id: 'b1', name: 'a' }])).status).toBe(200);
    expect((await put(adder, [{ id: 'b1', name: 'a' }, { id: 'b2', name: 'b' }])).status).toBe(200);
    expect((await put(adder, [{ id: 'b1', name: 'z' }, { id: 'b2', name: 'b' }])).status).toBe(403);
    expect((await put(adder, [{ id: 'b2', name: 'b' }])).status).toBe(403);
    expect((await adder.request('DELETE', '/api/bridge/kv/banks_list')).status).toBe(403);
  });

  it('a waiter cannot open a shift; a cashier can', async () => {
    const branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    const open = async (role: string) => {
      const u = await owner.request('POST', '/api/admin/users', { username: `${role}1`, displayName: role, password: PW, roles: [role], branchIds: [branch], mustChangePassword: false });
      expect(u.status, JSON.stringify(u.body)).toBe(201);
      const c = h.client();
      expect((await c.request('POST', '/api/auth/login', { tenant: 'acts-shop', username: `${role}1`, password: PW })).status).toBe(200);
      return (await c.request('POST', '/api/bridge/sync', { values: { activeShift: { id: `s-${role}`, totalSales: 0 } } })).body.rejected.map((r: any) => r.code);
    };
    expect(await open('waiter')).toEqual(['FORBIDDEN']);
    expect(await open('cashier')).toEqual([]);
  });
});


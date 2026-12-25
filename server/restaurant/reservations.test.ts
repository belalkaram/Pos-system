// Reservations: no double booking (also when two devices save at once), roles, module off, and the rollout.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { rolloutModuleMigrationSql } from '../db/migrations/rollout';
import { HUB_MIGRATIONS, TENANT_MIGRATIONS } from '../db/migrations';

const PW = 'Owner-Pass-2026';
const day = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const at = (time: string) => `${day}T${time}:00.000Z`;
const range = `from=${day}T00:00:00.000Z&to=${day}T23:59:59.000Z`;

describe('reservations', () => {
  let h: Harness;
  let root: Client;
  let owner: Client;
  let waiter: Client;
  let chef: Client;
  let tenantId = '';

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    await root.request('POST', '/api/platform/auth/login', ADMIN);
    const t = await root.request('POST', '/api/platform/tenants', {
      vertical: 'restaurant', slug: 'book-shop', name: 'book', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    tenantId = t.body.data.id;
    const login = async (username: string) => {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: 'book-shop', username, password: PW });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return c;
    };
    owner = await login('owner');
    const seed = await owner.request('POST', '/api/bridge/sync', {
      collections: { tables: { upsert: ['T1', 'T2'].map((id, i) => ({ id, seq: i + 1, data: { id, name: id, capacity: 4, status: 'available' } })) } },
    });
    expect(seed.body.rejected).toEqual([]);
    const branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    for (const role of ['waiter', 'chef']) {
      const u = await owner.request('POST', '/api/admin/users', { username: `${role}1`, displayName: role, password: PW, roles: [role], branchIds: [branch], mustChangePassword: false });
      expect(u.status, JSON.stringify(u.body)).toBe(201);
    }
    waiter = await login('waiter1');
    chef = await login('chef1');
  }, 180_000);
  afterAll(async () => { await h?.close(); }, 120_000);

  const book = (c: Client, p: Record<string, unknown>) => c.request('POST', '/api/pos/reservations', { name: 'أحمد', guests: 3, tableId: 'T1', startsAt: at('18:00'), durationMinutes: 90, ...p });

  it('a waiter books; overlapping times on the same table are refused, back to back and other tables are not', async () => {
    const a = await book(waiter, {});
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.data).toMatchObject({ name: 'أحمد', tableId: 'T1', status: 'booked', version: 1 });
    const clash = await book(waiter, { startsAt: at('19:00') });
    expect([clash.status, clash.body.error.code]).toEqual([409, 'RESERVATION_OVERLAP']);
    expect((await book(waiter, { startsAt: at('19:30') })).status).toBe(201);
    expect((await book(waiter, { tableId: 'T2', startsAt: at('18:30') })).status).toBe(201);
    expect((await book(waiter, { tableId: 'NOPE', startsAt: at('12:00') })).status).toBe(422);
    expect((await book(waiter, { guests: 0, startsAt: at('12:00') })).status).toBe(422);
  });

  it('two devices booking the same time at once: one wins', async () => {
    const [x, y] = await Promise.all([book(owner, { startsAt: at('08:00') }), book(waiter, { startsAt: at('08:30') })]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
  });

  it('editing into a taken time is refused; cancelling frees the time; reopening checks it again', async () => {
    const list = (await owner.request('GET', `/api/pos/reservations?${range}`)).body.data;
    const six = list.find((r: any) => r.startsAt === at('18:00') && r.tableId === 'T1');
    const half = list.find((r: any) => r.startsAt === at('19:30') && r.tableId === 'T1');
    expect((await owner.request('PATCH', `/api/pos/reservations/${half.id}`, { startsAt: at('18:30') })).status).toBe(409);
    expect((await waiter.request('PATCH', `/api/pos/reservations/${six.id}`, { status: 'cancelled', version: six.version })).status).toBe(200);
    expect((await waiter.request('PATCH', `/api/pos/reservations/${six.id}`, { status: 'seated', version: six.version })).status).toBe(409);
    expect((await owner.request('PATCH', `/api/pos/reservations/${half.id}`, { startsAt: at('18:30') })).status).toBe(200);
    expect((await owner.request('PATCH', `/api/pos/reservations/${six.id}`, { status: 'booked' })).status).toBe(409);
  });

  it('a chef sees nothing and another store sees nothing', async () => {
    expect((await chef.request('GET', `/api/pos/reservations?${range}`)).status).toBe(403);
    expect((await book(chef, { startsAt: at('12:00') })).status).toBe(403);
    const made = await root.request('POST', '/api/platform/tenants', { vertical: 'restaurant', slug: 'other-book', name: 'other', planId: 'enterprise', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const other = h.client();
    const li = await other.request('POST', '/api/auth/login', { tenant: 'other-book', username: 'owner', password: PW });
    expect(li.status, JSON.stringify(li.body)).toBe(200);
    expect((await other.request('GET', `/api/pos/reservations?${range}`)).body.data).toEqual([]);
  });

  it('module off: no new bookings or edits, an open one can still be closed', async () => {
    const open = (await owner.request('GET', `/api/pos/reservations?${range}`)).body.data.find((r: any) => r.status === 'booked');
    expect((await root.request('PUT', `/api/platform/tenants/${tenantId}/modules`, { modules: { reservations: false } })).status).toBe(200);
    expect((await book(owner, { startsAt: at('12:00') })).status).toBe(403);
    expect((await owner.request('PATCH', `/api/pos/reservations/${open.id}`, { name: 'x' })).status).toBe(403);
    expect((await owner.request('PATCH', `/api/pos/reservations/${open.id}`, { status: 'no_show' })).status).toBe(200);
  });

  it('rollout: existing stores get it switched off, and existing system roles get the grants', async () => {
    const sql = HUB_MIGRATIONS.find((m) => m.id === '0005_rollout_delivery_reservations')!.sql;
    expect(sql).toContain(rolloutModuleMigrationSql('reservations'));
    const hub = await h.topo.hub('restaurant');
    await hub.query('DELETE FROM tenant_modules WHERE tenant_id = $1', [tenantId]);
    await hub.query(rolloutModuleMigrationSql('reservations'));
    const detail = (await root.request('GET', `/api/platform/tenants/${tenantId}`)).body.data;
    expect(detail.modules).not.toContain('reservations');
    expect(detail.features.reasons['module:reservations']).toBe('rollout');
    expect(TENANT_MIGRATIONS.find((m) => m.id === '0018_reservations')!.sql).toContain("r.slug IN ('branch_manager', 'cashier', 'waiter')");
  });
});

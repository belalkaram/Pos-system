// G1 order display: the endpoint leaks nothing but number / status / type / time, the display role reads no
// orders anywhere else, and stores that existed before the launch do not get the section by themselves.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { HUB_MIGRATIONS, TENANT_MIGRATIONS } from '../db/migrations';

const PW = 'Owner-Pass-2026';
const STAFF_PW = 'Staff-Pass-2026';
const H = { 'x-client-id': 'display-test-01' };

describe('order display (G1)', () => {
  let h: Harness;
  let root: Client;
  let owner: Client;
  let screen: Client;
  let cashier: Client;
  let tenantId: string;
  let seq = 0;

  const provision = async (slug: string) => {
    const r = await root.request('POST', '/api/platform/tenants', {
      vertical: 'cafe', slug, name: slug, planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data as { id: string; modules: string[] };
  };
  const signIn = async (username: string, password: string) => {
    const c = h.client();
    expect((await c.request('POST', '/api/auth/login', { tenant: 'display-cafe', username, password })).status).toBe(200);
    return c;
  };
  const order = (id: string, extra: Record<string, unknown>) => ({
    id, seq: ++seq,
    data: {
      id, orderNumber: `01-000${seq}`, items: [{ nameAr: 'قهوة', totalItemPrice: 11.5, quantity: 1 }], subtotal: 10, discount: 0, tax: 1.5, serviceCharge: 0, total: 11.5,
      paymentMethod: 'cash', type: 'takeaway', status: 'preparing', customerId: 'cust-secret', customerName: 'اسم سري', phone: '0500000000', createdAt: new Date().toISOString(), ...extra,
    },
  });
  const push = async (records: ReturnType<typeof order>[], values?: Record<string, unknown>) => {
    const r = await owner.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: records } }, values }, H);
    expect(r.body.rejected).toEqual([]);
  };
  const shown = async () => {
    const r = await screen.request('GET', '/api/pos/order-display');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.data as { number: string; status: string; type: string; updatedAt: string }[];
  };

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    await root.request('POST', '/api/platform/auth/login', ADMIN);
    tenantId = (await provision('display-cafe')).id;
    owner = await signIn('owner', PW);
    const branchId = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    for (const [username, role] of [['screen1', 'order_display'], ['cashier1', 'cashier']]) {
      const u = await owner.request('POST', '/api/admin/users', {
        username, displayName: username, password: STAFF_PW, roles: [role], branchIds: [branchId], mustChangePassword: false,
      });
      expect(u.status, JSON.stringify(u.body)).toBe(201);
    }
    screen = await signIn('screen1', STAFF_PW);
    cashier = await signIn('cashier1', STAFF_PW);
  }, 180_000);

  afterAll(async () => { await h?.close(); }, 120_000);

  it('returns only number, status, type and time of waiting takeaway orders', async () => {
    await push([
      order('o-prep', {}),
      order('o-ready', { status: 'ready' }),
      order('o-pending', { status: 'pending' }),
      order('o-done', { status: 'completed' }),
      order('o-hall', { type: 'dine-in', tableId: 't1' }),
      order('o-deliv', { type: 'delivery' }),
      order('o-legacy-9f3a', { orderNumber: undefined, status: 'ready' }),
    ]);
    const list = await shown();
    expect(list.map((o) => [o.number, o.status]).sort()).toEqual([['#01-0001', 'preparing'], ['#01-0002', 'ready'], ['#9f3a', 'ready']].sort());
    for (const o of list) expect(Object.keys(o).sort()).toEqual(['number', 'status', 'type', 'updatedAt']);
    expect(JSON.stringify(list)).not.toMatch(/سري|0500000000|11\.5|cust-secret|قهوة/);
  });

  it('lists delivery only when the store turns it on', async () => {
    expect((await shown()).some((o) => o.type === 'delivery')).toBe(false);
    await push([], { settings: { taxRate: 0.15, serviceRate: 0, orderDisplayDelivery: true } });
    expect((await shown()).some((o) => o.type === 'delivery')).toBe(true);
  });

  it('drops orders nobody touched for more than twelve hours', async () => {
    const hub = await h.topo.hub('cafe');
    const loc = (await hub.query<{ db_name: string; server_key: string }>('SELECT db_name, server_key FROM tenant_databases WHERE tenant_id = $1', [tenantId])).rows[0];
    const db = h.topo.cluster(loc.server_key).connect(loc.db_name, { max: 1 });
    try {
      await db.query("UPDATE bridge_records SET updated_at = now() - interval '13 hours' WHERE collection = 'orders' AND id = 'o-prep'");
    } finally {
      await db.close();
    }
    expect((await shown()).map((o) => o.number)).not.toContain('#01-0001');
  });

  it('the display role reads no orders, stock or money anywhere else and writes nothing', async () => {
    const state = (await screen.request('GET', '/api/bridge/state')).body;
    for (const name of ['orders', 'inventory', 'menuItems', 'treasury', 'customers', 'suppliers', 'tables', 'purchases', 'shiftHistory']) {
      expect(state.collections[name], name).toBeUndefined();
    }
    const changes = (await screen.request('GET', '/api/bridge/changes?since=0', undefined, H)).body;
    expect(changes.collections.orders).toBeUndefined();
    expect(changes.journalEntries).toEqual([]);
    expect((await screen.request('GET', '/api/data/customers')).status).toBe(403);
    const write = await screen.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [order('o-hack', {})] } } }, H);
    expect(write.body.denied).toContain('orders');
    expect((await shown()).map((o) => o.number)).not.toContain(`#01-000${seq}`);
  });

  it('refuses users without the grant', async () => {
    expect((await cashier.request('GET', '/api/pos/order-display')).status).toBe(403);
    expect((await h.client().request('GET', '/api/pos/order-display')).status).toBe(401);
  });

  it('rollout: an existing store stays off with reason rollout, a new store follows its plan', async () => {
    const hub = await h.topo.hub('cafe');
    await hub.query(HUB_MIGRATIONS.find((m) => m.id === '0004_cafe_modules_rollout')!.sql.split(';')[0]);
    const old = await root.request('GET', `/api/platform/tenants/${tenantId}`);
    expect(old.body.data.modules).not.toContain('order-display');
    expect(old.body.data.features.reasons['module:order-display']).toBe('rollout');
    const off = await screen.request('GET', '/api/pos/order-display');
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('FEATURE_DISABLED');
    expect((await provision('display-new')).modules).toContain('order-display');
  });

  it('tenant migration adds the display role to a food store that already exists, and only view access', async () => {
    const hub = await h.topo.hub('cafe');
    const loc = (await hub.query<{ db_name: string; server_key: string }>('SELECT db_name, server_key FROM tenant_databases WHERE tenant_id = $1', [tenantId])).rows[0];
    const db = h.topo.cluster(loc.server_key).connect(loc.db_name, { max: 1 });
    try {
      await db.query("DELETE FROM user_roles WHERE role_id IN (SELECT id FROM roles WHERE slug = 'order_display')");
      await db.query("DELETE FROM roles WHERE slug = 'order_display'");
      for (const sql of TENANT_MIGRATIONS.find((m) => m.id === '0015_order_display_role')!.sql.split(';').filter((s) => s.trim())) await db.query(sql);
      const grants = await db.query<{ slug: string; action: string }>(
        "SELECT r.slug, g.action FROM role_grants g JOIN roles r ON r.id = g.role_id WHERE g.resource = 'order_display' ORDER BY r.slug");
      expect(grants.rows).toEqual([{ slug: 'branch_manager', action: 'view' }, { slug: 'order_display', action: 'view' }]);
    } finally {
      await db.close();
    }
  });
});

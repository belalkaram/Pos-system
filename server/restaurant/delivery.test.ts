// Delivery: the invoice creates the delivery once, the fee keeps totals and VAT right, statuses and cash
// settlement, return by cancelling the invoice, roles, module off, and the rollout.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { rolloutModuleMigrationSql } from '../db/migrations/rollout';
import { HUB_MIGRATIONS } from '../db/migrations';
import { deliveryFeeLine } from '../../services/delivery';

const PW = 'Owner-Pass-2026';

describe('delivery', () => {
  let h: Harness;
  let root: Client;
  let owner: Client;
  let cashier: Client;
  let waiter: Client;
  let tenantId = '';
  let zone = '';
  let driver = '';
  let seq = 0;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    await root.request('POST', '/api/platform/auth/login', ADMIN);
    const t = await root.request('POST', '/api/platform/tenants', {
      vertical: 'restaurant', slug: 'ride-shop', name: 'ride', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    tenantId = t.body.data.id;
    const login = async (username: string) => {
      const c = h.client();
      const r = await c.request('POST', '/api/auth/login', { tenant: 'ride-shop', username, password: PW });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return c;
    };
    owner = await login('owner');
    const branch = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    for (const role of ['cashier', 'waiter']) {
      const u = await owner.request('POST', '/api/admin/users', { username: `${role}1`, displayName: role, password: PW, roles: [role], branchIds: [branch], mustChangePassword: false });
      expect(u.status, JSON.stringify(u.body)).toBe(201);
    }
    cashier = await login('cashier1');
    waiter = await login('waiter1');
    const meal = await owner.request('POST', '/api/bridge/sync', { collections: { menuItems: { upsert: [{ id: 'm1', seq: 1, data: { id: 'm1', nameAr: 'وجبة', basePrice: 100 } }] } } });
    expect(meal.body.rejected).toEqual([]);
    const z = await owner.request('POST', '/api/data/delivery_zones', { name: 'النخيل', fee: 15 });
    expect(z.status, JSON.stringify(z.body)).toBe(201);
    zone = z.body.data.id;
    expect(z.body.data.fee).toBe(15);
    const d = await owner.request('POST', '/api/data/drivers', { name: 'سالم', phone: '0500000000' });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    driver = d.body.data.id;
  }, 180_000);
  afterAll(async () => { await h?.close(); }, 120_000);

  // a 100 SAR meal (VAT inclusive) + the 15 SAR fee: 115 gross, 100 net, 15 VAT
  const invoice = (id: string, extra: Record<string, unknown> = {}) => ({
    id, orderNumber: `#${id}`, invoiceNumber: `INV-${id}`, type: 'delivery', status: 'pending', paymentMethod: 'cash',
    createdAt: new Date().toISOString(), subtotal: 100, discount: 0, serviceCharge: 0, tax: 15, total: 115, amountReceived: 115, changeAmount: 0,
    items: [{ id: 'm1', nameAr: 'وجبة', nameEn: 'Meal', quantity: 1, totalItemPrice: 100, selectedAddons: [] }, deliveryFeeLine(15)],
    delivery: { name: 'نورة', phone: '0555555555', address: 'حي النخيل، شارع 1', zoneId: zone },
    ...extra,
  });
  const push = async (c: Client, id: string, data: Record<string, unknown>) => {
    const r = await c.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id, seq: ++seq, data }] } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.rejected).toEqual([]);
  };
  const board = async (c: Client = owner) => (await c.request('GET', '/api/pos/delivery')).body.data as any[];
  const row = async (ref: string) => (await board()).find((d) => d.orderRef === ref);
  const patch = (c: Client, id: string, body: unknown) => c.request('PATCH', `/api/pos/delivery/${id}`, body);

  it('the synced invoice creates one delivery; sending it again does not add another', async () => {
    await push(cashier, 'o1', invoice('o1'));
    await push(cashier, 'o1', invoice('o1'));
    await push(cashier, 'o1', invoice('o1', { status: 'completed' }));
    const rows = (await board()).filter((d) => d.orderRef === 'o1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'pending', name: 'نورة', phone: '0555555555', zoneName: 'النخيل', fee: 15, cashDue: 115, driverId: '' });
    // takeaway orders and delivery orders without customer data create nothing
    await push(cashier, 'o2', invoice('o2', { delivery: undefined }));
    await push(owner, 'o3', invoice('o3', { type: 'takeaway' }));
    expect((await board()).map((d) => d.orderRef)).toEqual(['o1']);
  });

  it('driver, statuses and cash settlement', async () => {
    const o1 = await row('o1');
    expect((await patch(cashier, o1.id, { status: 'assigned' })).status).toBe(422);
    expect((await patch(cashier, o1.id, { status: 'delivered' })).status).toBe(422);
    expect((await patch(cashier, o1.id, { status: 'returned' })).status).toBe(422);
    const a = await patch(cashier, o1.id, { status: 'assigned', driverId: driver, version: o1.version });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.data).toMatchObject({ status: 'assigned', driverName: 'سالم' });
    expect((await patch(cashier, o1.id, { status: 'out', version: o1.version })).status).toBe(409);
    // not delivered yet: nothing to settle
    expect((await cashier.request('POST', '/api/pos/delivery/settle', { ids: [o1.id] })).body.data).toEqual({ settled: 0, amount: 0 });
    expect((await patch(cashier, o1.id, { status: 'out' })).status).toBe(200);
    expect((await patch(cashier, o1.id, { status: 'delivered' })).status).toBe(200);
    expect((await cashier.request('GET', '/api/pos/delivery/outstanding')).body.data).toEqual({ open: 0, unsettled: 1, amount: 115 });
    expect((await cashier.request('POST', '/api/pos/delivery/settle', { ids: [o1.id] })).body.data).toEqual({ settled: 1, amount: 115 });
    expect((await cashier.request('POST', '/api/pos/delivery/settle', { ids: [o1.id] })).body.data).toEqual({ settled: 0, amount: 0 });
    expect((await cashier.request('GET', '/api/pos/delivery/outstanding')).body.data).toEqual({ open: 0, unsettled: 0, amount: 0 });
  });

  it('returned from the road = the invoice is cancelled', async () => {
    await push(cashier, 'o4', invoice('o4'));
    const o4 = await row('o4');
    await patch(cashier, o4.id, { status: 'assigned', driverId: driver });
    await push(owner, 'o4', invoice('o4', { status: 'cancelled' }));
    expect(await row('o4')).toMatchObject({ status: 'returned', cashDue: 0 });
    expect((await patch(owner, o4.id, { status: 'out' })).status).toBe(422);
  });

  it('the waiter has no access to deliveries, zones or drivers', async () => {
    expect((await waiter.request('GET', '/api/pos/delivery')).status).toBe(403);
    expect((await waiter.request('POST', '/api/data/drivers', { name: 'x' })).status).toBe(403);
    expect((await cashier.request('POST', '/api/data/delivery_zones', { name: 'x', fee: 1 })).status).toBe(403);
  });

  it('module off: the sale still syncs without a delivery, and open deliveries can be finished', async () => {
    await push(cashier, 'o5', invoice('o5'));
    expect((await root.request('PUT', `/api/platform/tenants/${tenantId}/modules`, { modules: { delivery: false } })).status).toBe(200);
    await push(cashier, 'o6', invoice('o6'));
    expect((await board()).map((d) => d.orderRef)).not.toContain('o6');
    expect((await cashier.request('GET', '/api/pos/delivery/options')).body.data).toMatchObject({ enabled: false, zones: [] });
    const o5 = await row('o5');
    expect((await patch(cashier, o5.id, { status: 'assigned', driverId: driver })).status).toBe(200);
    expect((await patch(cashier, o5.id, { status: 'out' })).status).toBe(200);
    expect((await patch(cashier, o5.id, { status: 'delivered' })).status).toBe(200);
    expect((await cashier.request('POST', '/api/pos/delivery/settle', { ids: [o5.id] })).body.data.settled).toBe(1);
    expect((await owner.request('POST', '/api/data/drivers', { name: 'x' })).status).toBe(403);
  });

  it('rollout: existing stores get it switched off', async () => {
    expect(HUB_MIGRATIONS.find((m) => m.id === '0005_rollout_delivery_reservations')!.sql).toContain(rolloutModuleMigrationSql('delivery'));
    const hub = await h.topo.hub('restaurant');
    await hub.query('DELETE FROM tenant_modules WHERE tenant_id = $1', [tenantId]);
    await hub.query(rolloutModuleMigrationSql('delivery'));
    const detail = (await root.request('GET', `/api/platform/tenants/${tenantId}`)).body.data;
    expect(detail.modules).not.toContain('delivery');
    expect(detail.features.reasons['module:delivery']).toBe('rollout');
  });
});

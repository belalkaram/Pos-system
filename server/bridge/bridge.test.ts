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
  return { id, items: [{ id: 'burger', name: 'برجر', totalItemPrice: price, quantity: 1 }], subtotal: t.subtotal, discount: 0, serviceCharge: 0, tax: t.tax, total: t.total, paymentMethod: 'cash', type: 'takeaway', status: 'pending', ...extra };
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
      const menu = { menuItems: { upsert: [{ id: 'burger', seq: 1, data: { id: 'burger', nameAr: 'برجر', basePrice: 1 } }] } };
      expect((await owner.request('POST', '/api/bridge/sync', { collections: menu })).body.rejected).toEqual([]);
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

    it('delivers kv deltas in /changes and enforces key-level kv RBAC', async () => {
      const chef = await staff('chef', 'kv-chef');
      const cashier = await staff('cashier', 'kv-cashier');
      const accountant = await staff('accountant', 'kv-acc');

      // Chef (kitchen-only) cannot write financial, accounting, or HR kv keys
      for (const key of ['journal_entries', 'invoice_counters', 'deleted_invoices', 'chart_of_accounts', 'accounting_lock', 'payroll_records', 'employee_loans', 'attendance_records']) {
        expect((await chef.request('PUT', `/api/bridge/kv/${key}`, { value: '[]' })).status, `chef PUT ${key}`).toBe(403);
        expect((await chef.request('DELETE', `/api/bridge/kv/${key}`)).status, `chef DELETE ${key}`).toBe(403);
      }

      // Cashier can write operational POS kv keys, but not accounting config or HR keys
      expect((await cashier.request('PUT', '/api/bridge/kv/invoice_counters', { value: '{"sale":5}' })).status).toBe(200);
      expect((await cashier.request('PUT', '/api/bridge/kv/chart_of_accounts', { value: '[]' })).status).toBe(403);
      expect((await cashier.request('PUT', '/api/bridge/kv/accounting_lock', { value: '{}' })).status).toBe(403);
      expect((await cashier.request('PUT', '/api/bridge/kv/payroll_records', { value: '[]' })).status).toBe(403);

      // Accountant can write accounting config, HR payroll/loans, and journal entries
      const start = (await cashier.request('GET', '/api/bridge/state')).body.rev;
      expect((await accountant.request('PUT', '/api/bridge/kv/chart_of_accounts', { value: '[{"code":"1110"}]' })).status).toBe(200);
      expect((await accountant.request('PUT', '/api/bridge/kv/payroll_records', { value: '[{"id":"pr1"}]' })).status).toBe(200);
      expect((await accountant.request('PUT', '/api/bridge/kv/journal_entries', { value: '[{"id":"je1"}]' })).status).toBe(200);

      // The journal, accounting config and HR keys are not sent to the till (security audit: the books are not for front-line staff)
      const ch = (await cashier.request('GET', `/api/bridge/changes?since=${start}`)).body;
      expect(ch.kv).toEqual({});

      // Chef polling /changes sees neither journal_entries nor payroll_records
      const chefCh = (await chef.request('GET', `/api/bridge/changes?since=${start}`)).body;
      expect(chefCh.kv).toEqual({});

      // Accountant polling /changes sees all three
      const accCh = (await accountant.request('GET', `/api/bridge/changes?since=${start}`)).body;
      expect(accCh.kv).toMatchObject({
        chart_of_accounts: '[{"code":"1110"}]',
        payroll_records: '[{"id":"pr1"}]',
        journal_entries: '[{"id":"je1"}]',
      });

      // Clean up
      for (const key of ['invoice_counters', 'chart_of_accounts', 'payroll_records', 'journal_entries']) {
        expect((await owner.request('DELETE', `/api/bridge/kv/${key}`)).status).toBe(204);
      }
    });

    it('denies unknown kv keys for non-superusers and enforces module-scoped kv allowlists', async () => {
      const cashier = await staff('cashier', 'kv-scope-cash');
      const manager = await staff('branch_manager', 'kv-scope-mgr');
      const chef = await staff('chef', 'kv-scope-chef');

      // Unknown KV keys are default-denied for non-superusers
      for (const cl of [cashier, manager, chef]) {
        expect((await cl.request('PUT', '/api/bridge/kv/unknown_evil_key', { value: '{}' })).status).toBe(403);
        expect((await cl.request('PUT', '/api/bridge/kv/k1', { value: 'x' })).status).toBe(403);
      }

      // Cashier can write POS / sales_returns keys, not treasury checks, BOM, stock_orders, or purchases
      expect((await cashier.request('PUT', '/api/bridge/kv/pos_held_orders', { value: '[]' })).status).toBe(200);
      expect((await cashier.request('PUT', '/api/bridge/kv/sales_returns', { value: '[]' })).status).toBe(200);
      expect((await cashier.request('PUT', '/api/bridge/kv/smart-pos-cart-storage-v2', { value: '{}' })).status).toBe(200);
      for (const forbidden of ['checks', 'banks_list', 'bom_recipes', 'stock_orders', 'purchase_returns', 'mobile_sales_vehicles', 'sales_agents_list', 'price_lists']) {
        expect((await cashier.request('PUT', `/api/bridge/kv/${forbidden}`, { value: '[]' })).status, `cashier PUT ${forbidden}`).toBe(403);
      }

      // Branch manager can write BOM, stock orders, price lists, agents, returns, but not treasury checks
      for (const allowed of ['bom_recipes', 'stock_orders', 'price_lists', 'sales_agents_list', 'purchase_returns']) {
        expect((await manager.request('PUT', `/api/bridge/kv/${allowed}`, { value: '[]' })).status, `manager PUT ${allowed}`).toBe(200);
      }
      expect((await manager.request('PUT', '/api/bridge/kv/checks', { value: '[]' })).status).toBe(403);

      // Chef cannot write sales_returns or bom_recipes (chef has bom:view only)
      expect((await chef.request('PUT', '/api/bridge/kv/sales_returns', { value: '[]' })).status).toBe(403);
      expect((await chef.request('PUT', '/api/bridge/kv/bom_recipes', { value: '[]' })).status).toBe(403);

      // Clean up
      for (const key of ['pos_held_orders', 'sales_returns', 'smart-pos-cart-storage-v2', 'bom_recipes', 'stock_orders', 'price_lists', 'sales_agents_list', 'purchase_returns']) {
        expect((await owner.request('DELETE', `/api/bridge/kv/${key}`)).status).toBe(204);
      }
    });

    it('atomically merges journal_entries, deleted_invoices, and invoice_counters in kvSet', async () => {
      const cashier = await staff('cashier', 'kv-merge-cash');
      const accountant = await staff('accountant', 'kv-merge-acc');

      // journal_entries: merge by id, preserving concurrent entries and updating matching IDs
      expect((await accountant.request('PUT', '/api/bridge/kv/journal_entries', { value: JSON.stringify([{ id: 'je-1', amount: 10 }, { id: 'je-2', amount: 20 }]) })).status).toBe(200);
      expect((await cashier.request('PUT', '/api/bridge/kv/journal_entries', { value: JSON.stringify([{ id: 'je-2', amount: 25 }, { id: 'je-3', amount: 30 }]) })).status).toBe(200);
      const jeRows = JSON.parse((await accountant.request('GET', '/api/bridge/kv')).body.data.journal_entries);
      expect(jeRows).toEqual([{ id: 'je-1', amount: 10 }, { id: 'je-2', amount: 25 }, { id: 'je-3', amount: 30 }]);

      // deleted_invoices: merge by id
      expect((await accountant.request('PUT', '/api/bridge/kv/deleted_invoices', { value: JSON.stringify([{ id: 'del-1', total: 50 }]) })).status).toBe(200);
      expect((await cashier.request('PUT', '/api/bridge/kv/deleted_invoices', { value: JSON.stringify([{ id: 'del-2', total: 80 }]) })).status).toBe(200);
      const delRows = JSON.parse((await accountant.request('GET', '/api/bridge/kv')).body.data.deleted_invoices);
      expect(delRows).toEqual([{ id: 'del-1', total: 50 }, { id: 'del-2', total: 80 }]);

      // invoice_counters: Math.max per counter key
      expect((await accountant.request('PUT', '/api/bridge/kv/invoice_counters', { value: JSON.stringify({ sale: 10, purchase: 4 }) })).status).toBe(200);
      expect((await cashier.request('PUT', '/api/bridge/kv/invoice_counters', { value: JSON.stringify({ sale: 7, purchase: 9, journal: 2 }) })).status).toBe(200);
      const counters = JSON.parse((await accountant.request('GET', '/api/bridge/kv')).body.data.invoice_counters);
      expect(counters).toEqual({ sale: 10, purchase: 9, journal: 2 });

      for (const key of ['journal_entries', 'deleted_invoices', 'invoice_counters']) {
        expect((await owner.request('DELETE', `/api/bridge/kv/${key}`)).status).toBe(204);
      }
    });

    it('scopes orders, purchases, treasury, and shiftHistory by branchId while keeping legacy records visible', async () => {
      const b2Res = await owner.request('POST', '/api/admin/branches', { name: 'الفرع الثاني', code: 'B2' });
      expect(b2Res.status, JSON.stringify(b2Res.body)).toBe(201);
      const branch2 = b2Res.body.data.id;

      const u1Res = await owner.request('POST', '/api/admin/users', { username: 'br1-cash', displayName: 'br1', password: STAFF_PW, roles: ['cashier'], branchIds: [branch], mustChangePassword: false });
      const u2Res = await owner.request('POST', '/api/admin/users', { username: 'br2-cash', displayName: 'br2', password: STAFF_PW, roles: ['cashier'], branchIds: [branch2], mustChangePassword: false });
      expect(u1Res.status).toBe(201);
      expect(u2Res.status).toBe(201);
      const br1 = await login('bridge-rest', 'br1-cash', STAFF_PW);
      const br2 = await login('bridge-rest', 'br2-cash', STAFF_PW);

      const revBefore = (await br2.request('GET', '/api/bridge/state')).body.rev;

      // Branch 1 cashier writes an order without branchId -> server stamps branch
      const s1 = await br1.request('POST', '/api/bridge/sync', {
        collections: { orders: { upsert: [{ id: 'ord-br1', seq: 10, data: sale('ord-br1', 30) }] } },
      }, H('br1-tab-01'));
      expect(s1.status).toBe(200);

      // Owner creates a legacy order with no branchId
      const sLeg = await owner.request('POST', '/api/bridge/sync', {
        collections: { orders: { upsert: [{ id: 'ord-legacy', seq: 11, data: sale('ord-legacy', 20) }] } },
      }, H('owner-tab-0001'));
      expect(sLeg.status).toBe(200);

      const st1 = (await br1.request('GET', '/api/bridge/state')).body.collections.orders.map((o: any) => o.id);
      const st2 = (await br2.request('GET', '/api/bridge/state')).body.collections.orders.map((o: any) => o.id);
      const stOwner = (await owner.request('GET', '/api/bridge/state')).body.collections.orders.map((o: any) => o.id);

      expect(st1).toContain('ord-br1');
      expect(st1).toContain('ord-legacy');
      expect(st2).not.toContain('ord-br1');
      expect(st2).toContain('ord-legacy');
      expect(stOwner).toContain('ord-br1');
      expect(stOwner).toContain('ord-legacy');

      const ch2 = (await br2.request('GET', `/api/bridge/changes?since=${revBefore}`, undefined, H('br2-tab-01'))).body;
      const ch2Ids = (ch2.collections.orders?.upsert ?? []).map((o: any) => o.id);
      expect(ch2Ids).not.toContain('ord-br1');
      expect(ch2Ids).toContain('ord-legacy');

      await owner.request('POST', '/api/bridge/sync', { collections: { orders: { delete: ['ord-br1', 'ord-legacy'] } } }, H('owner-tab-0001'));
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

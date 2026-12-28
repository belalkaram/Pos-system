// Role x surface matrix: what the server really allows must be what the role's grants say. Generated from the
// registry (roles, bridge collections/values, /api/data tables) so new resources are covered automatically.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '../testing/harness';
import { ROLE_TEMPLATES } from '../../core/roles/templates';
import { BRIDGE_COLLECTIONS, BRIDGE_VALUES, type BridgeEntry } from '../../core/bridge/collections';
import { RESOURCE_MODULE } from '../../core/modules/registry';
import { can, compilePermissions, fieldAccess, type Action, type PermissionSet } from '../../core/permissions/engine';
import { TABLES } from '../entities/crud';
import { KV_OWNER, MODULE_KV_RESOURCES } from '../bridge/service';
import { sale, startKit, upsert, type Kit } from './testKit';

const ROLES = Object.keys(ROLE_TEMPLATES).filter((r) => r !== 'owner');
const WRITE: Action[] = ['create', 'update', 'delete', 'void', 'refund', 'approve', 'manage'];
const NO_ID = '00000000-0000-0000-0000-000000000000';

describe('role matrix (every role template as a real user)', () => {
  let k: Kit;
  let modules: Set<string>;
  const users = new Map<string, { c: Client; p: PermissionSet }>();
  const on = (resource: string) => modules.has(RESOURCE_MODULE.get(resource) ?? '');
  const allows = (p: PermissionSet, resources: readonly string[], actions: Action[]) =>
    !resources.length || resources.some((r) => on(r) && actions.some((a) => can(p, r, a)));
  // the kitchen marks preparation statuses on tables (server/restaurant/kitchenWrites.ts limits it to that)
  const mayWrite = (p: PermissionSet, e: BridgeEntry) => allows(p, e.write, WRITE)
    || (e === BRIDGE_COLLECTIONS.tables && on('pos') && on('kitchen') && can(p, 'kitchen', 'update'));
  const mayRead = (p: PermissionSet, e: BridgeEntry) => mayWrite(p, e) || allows(p, e.read, ['view']);

  beforeAll(async () => {
    k = await startKit();
    modules = new Set<string>((await k.owner.request('GET', '/api/me')).body.modules);
    for (const [i, role] of ROLES.entries()) {
      users.set(role, { c: await k.staff(role, `u${i}_${role}`), p: compilePermissions([ROLE_TEMPLATES[role]]) });
    }
    const seed = await k.owner.request('POST', '/api/bridge/sync', {
      collections: {
        orders: upsert([sale('seed-o', 115, { cogs: 40, items: [{ name: 'برجر', totalItemPrice: 115, quantity: 1, cost: 40 }] })]),
        menuItems: upsert([{ id: 'seed-m', nameAr: 'برجر', basePrice: 23, cost: 9 }]),
        inventory: upsert([{ id: 'seed-i', nameAr: 'لحم', unit: 'kg', costPerUnit: 33, minLevel: 0 }]),
        treasury: upsert([{ id: 'CASH-seed', type: 'income', category: 'general', amount: 5000, date: '2026-12-01', description: 'رصيد المالك' }]),
        suppliers: upsert([{ id: 'seed-supp', name: 'مورد', balance: 900 }]),
        customers: upsert([{ id: 'seed-c', name: 'عميل', balance: 50 }]),
        purchases: upsert([{ id: 'seed-p', supplierId: 'seed-supp', totalAmount: 100, paymentMethod: 'cash' }]),
        employees: upsert([{ id: 'seed-e', nameAr: 'سالم', role: 'cashier', salary: 7777, nationalId: '1010101010' }]),
        loans: upsert([{ id: 'seed-l', employeeId: 'seed-e', amount: 300 }]),
        shiftHistory: upsert([{ id: 'seed-sh', userId: 'someone-else', userName: 'x', totalSales: 8888, status: 'closed' }]),
      },
      journalEntries: [{ id: 'seed-je', entryNumber: 'JE-000001', date: '2026-12-01', description: 'سري', status: 'posted', lines: [{ accountCode: '1110', debit: 10, credit: 0 }, { accountCode: '4100', debit: 0, credit: 10 }] }],
    });
    expect(seed.body.rejected, JSON.stringify(seed.body)).toEqual([]);
    for (const [key, value] of Object.entries({ payroll_records: '[{"id":"pr1","net":7777}]', chart_of_accounts: '[{"code":"1110"}]', deleted_invoices: '[{"id":"cd-1","total":99}]', sales_returns: '[]' })) {
      expect((await k.owner.request('PUT', `/api/bridge/kv/${key}`, { value })).status, key).toBe(200);
    }
  }, 240_000);
  afterAll(async () => { await k?.close(); }, 120_000);

  it.each(ROLES)('%s: bridge read/write access matches the grants', async (role) => {
    const { c, p } = users.get(role)!;
    const s = (await c.request('GET', '/api/bridge/state')).body;
    const all = Object.entries({ ...BRIDGE_COLLECTIONS, ...BRIDGE_VALUES });
    expect(s.access.read).toEqual(all.filter(([, e]) => mayRead(p, e)).map(([n]) => n).sort());
    expect(s.access.write).toEqual(all.filter(([, e]) => mayWrite(p, e)).map(([n]) => n).sort());
    // nothing outside the read set is ever delivered, on /state or /changes
    const ch = (await c.request('GET', '/api/bridge/changes?since=0')).body;
    for (const body of [s, ch]) {
      for (const name of [...Object.keys(body.collections), ...Object.keys(body.values)]) expect(s.access.read, `${role} got ${name}`).toContain(name);
    }
  });

  it.each(ROLES)('%s: writes to a collection outside the grants are refused', async (role) => {
    const { c, p } = users.get(role)!;
    const names = Object.keys(BRIDGE_COLLECTIONS).filter((n) => !mayWrite(p, BRIDGE_COLLECTIONS[n]));
    const r = await c.request('POST', '/api/bridge/sync', { collections: Object.fromEntries(names.map((n) => [n, upsert([{ id: `x-${role}-${n}`, name: 'x' }])])) });
    expect(r.status).toBe(200);
    expect([...r.body.denied].sort()).toEqual(names.sort());
    const state = (await k.owner.request('GET', '/api/bridge/state')).body.collections;
    expect(JSON.stringify(state)).not.toContain(`x-${role}-`);
  });

  it.each(ROLES)('%s: /api/data actions match the grants', async (role) => {
    const { c, p } = users.get(role)!;
    for (const resource of Object.keys(TABLES)) {
      const calls: [Action, string, string, unknown?][] = [
        ['view', 'GET', `/api/data/${resource}`], ['create', 'POST', `/api/data/${resource}`, {}],
        ['update', 'PATCH', `/api/data/${resource}/${NO_ID}`, {}], ['delete', 'DELETE', `/api/data/${resource}/${NO_ID}`],
      ];
      for (const [action, method, path, body] of calls) {
        const r = await c.request(method, path, body);
        const allowed = on(resource) && can(p, resource, action);
        expect(r.status === 403, `${role} ${action} ${resource} -> ${r.status}`).toBe(!allowed);
      }
      const list = await c.request('GET', `/api/data/${resource}`);
      for (const row of list.body?.data ?? []) {
        for (const field of Object.keys(row)) expect(fieldAccess(p, resource, field), `${role} sees ${resource}.${field}`).not.toBe('hidden');
      }
    }
  });

  it.each(ROLES)('%s: administration, audit and platform endpoints match the grants', async (role) => {
    const { c, p } = users.get(role)!;
    const cases: [boolean, string, string, unknown?][] = [
      [can(p, 'users', 'view'), 'GET', '/api/admin/users'], [can(p, 'users', 'create'), 'POST', '/api/admin/users', {}],
      [can(p, 'users', 'update'), 'PATCH', `/api/admin/users/${NO_ID}`, {}], [can(p, 'users', 'update'), 'POST', `/api/admin/users/${NO_ID}/password`, {}],
      [can(p, 'roles', 'view'), 'GET', '/api/admin/roles'], [can(p, 'roles', 'view'), 'GET', '/api/admin/catalog'],
      [can(p, 'roles', 'create'), 'POST', '/api/admin/roles', {}], [can(p, 'roles', 'update'), 'PUT', `/api/admin/roles/${NO_ID}`, {}],
      [can(p, 'roles', 'delete'), 'DELETE', `/api/admin/roles/${NO_ID}`], [can(p, 'branches', 'create'), 'POST', '/api/admin/branches', {}],
      [can(p, 'branches', 'update'), 'PATCH', `/api/admin/branches/${NO_ID}`, {}], [can(p, 'audit_log', 'view'), 'GET', '/api/admin/audit'],
    ];
    for (const [allowed, method, path, body] of cases) {
      const r = await c.request(method, path, body);
      expect(r.status === 403, `${role} ${method} ${path} -> ${r.status}`).toBe(!allowed);
    }
    expect((await c.request('GET', '/api/platform/tenants')).status).toBe(401);
    expect((await c.request('POST', `/api/platform/tenants/${k.tenantId}/backups`)).status).toBe(401);
    const settings = await c.request('POST', '/api/bridge/sync', { values: { settings: { taxRate: 0 } } });
    expect(settings.body.denied.includes('settings')).toBe(!can(p, 'system_settings', 'update'));
  });

  it.each(ROLES)('%s: kv keys can be written only with a matching write grant', async (role) => {
    const { c, p } = users.get(role)!;
    const owners = [...new Set(Object.keys(KV_OWNER))].filter((key) => MODULE_KV_RESOURCES[key]);
    for (const key of owners) {
      if (MODULE_KV_RESOURCES[key].some((r) => WRITE.some((a) => can(p, r, a)))) continue;
      expect((await c.request('PUT', `/api/bridge/kv/${key}`, { value: '[]' })).status, `${role} wrote ${key}`).toBe(403);
      expect((await c.request('DELETE', `/api/bridge/kv/${key}`)).status, `${role} removed ${key}`).toBe(403);
    }
  });

  // ---- the data a shop owner would not expect front-line staff to see ----
  const FRONT = ['cashier', 'waiter', 'chef', 'barista'];

  it.each(FRONT)('%s never receives salaries, suppliers, purchases, the journal, payroll or other people\'s cash', async (role) => {
    const { c } = users.get(role)!;
    const everything = JSON.stringify([
      (await c.request('GET', '/api/bridge/state')).body,
      (await c.request('GET', '/api/bridge/changes?since=0')).body,
      (await c.request('GET', '/api/bridge/kv')).body,
    ]);
    expect(everything, 'salary / national id').not.toMatch(/7777|1010101010/);
    expect(everything, 'supplier balance').not.toContain('seed-supp');
    expect(everything, 'purchases').not.toContain('seed-p');
    expect(everything, 'journal').not.toContain('seed-je');
    expect(everything, 'chart of accounts').not.toContain('chart_of_accounts');
    expect(everything, 'cancelled invoices log').not.toContain('cd-1');
    expect(everything, 'owner treasury').not.toContain('CASH-seed');
    expect(everything, 'another cashier shift').not.toContain('seed-sh');
  });

  it('chef (cannot sell) receives no cost prices, and a kitchen update keeps them', async () => {
    const { c } = users.get('chef')!;
    const s = (await c.request('GET', '/api/bridge/state')).body;
    expect(JSON.stringify(s)).not.toMatch(/"(cost|costPerUnit|cogs)":/);
    const order = s.collections.orders.find((o: any) => o.id === 'seed-o');
    const r = await c.request('POST', '/api/bridge/sync', { collections: { orders: upsert([{ ...order.data, status: 'ready' }]) } });
    expect(r.body.rejected).toEqual([]);
    const after = (await k.owner.request('GET', '/api/bridge/state')).body.collections.orders.find((o: any) => o.id === 'seed-o').data;
    expect(after).toMatchObject({ status: 'ready', cogs: 40 });
    expect(after.items[0].cost).toBe(40);
  });

  // Needs an owner decision: the till computes the cost of goods sold in the browser (services/business.ts
  // processSale), so hiding cost prices from a role that sells would post sales without COGS.
  it.skip('cashier/waiter/barista receive no cost prices on the bridge (needs server-side COGS posting)', async () => {
    const { c } = users.get('cashier')!;
    expect(JSON.stringify((await c.request('GET', '/api/bridge/state')).body)).not.toMatch(/"(cost|costPerUnit|cogs)":/);
  });
});

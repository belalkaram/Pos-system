// Feature visibility server & API enforcement (F4) + Round 1 Review fixes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { KV_OWNER, MODULE_KV_RESOURCES } from '../bridge/service';

const PW = 'Owner-Pass-2026';

describe('tenant feature visibility on pglite (F4)', () => {
  let h: Harness;
  let root: Client;
  let tenantA: string;
  let tenantB: string;
  let ownerA: Client;
  let ownerB: Client;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    const login = await root.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password });
    expect(login.status).toBe(200);

    const rA = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket', slug: 'feat-a', name: 'متجر أ', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك أ', password: PW, mustChangePassword: false },
    });
    expect(rA.status).toBe(201);
    tenantA = rA.body.data.id;

    const rB = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket', slug: 'feat-b', name: 'متجر ب', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك ب', password: PW, mustChangePassword: false },
    });
    expect(rB.status).toBe(201);
    tenantB = rB.body.data.id;

    ownerA = h.client();
    expect((await ownerA.request('POST', '/api/auth/login', { tenant: 'feat-a', username: 'owner', password: PW })).status).toBe(200);

    ownerB = h.client();
    expect((await ownerB.request('POST', '/api/auth/login', { tenant: 'feat-b', username: 'owner', password: PW })).status).toBe(200);
  }, 120_000);

  afterAll(async () => {
    await h?.close();
  }, 120_000);

  it('serves feature catalog and previews without mutating DB', async () => {
    const cat = await root.request('GET', '/api/platform/catalog/features');
    expect(cat.status).toBe(200);
    expect(cat.body.data.capabilities.length).toBe(7);

    const prev = await root.request('POST', `/api/platform/tenants/${tenantA}/features/preview`, {
      changes: [{ key: 'page:basic-data.agents', enabled: false }],
    });
    expect(prev.status).toBe(200);
    expect(prev.body.data.ok).toBe(true);
    expect(prev.body.data.cascades.map((c: any) => c.key)).toContain('module:sales-team');

    // Preview wrote nothing
    const t = await root.request('GET', `/api/platform/tenants/${tenantA}`);
    expect(t.body.data.features.disabledPages).not.toContain('basic-data.agents');
    expect(t.body.data.features.overrides).toEqual({});
  });

  it('enforces blocked (422) and acceptCascades (409), then persists and audits cascades', async () => {
    const blocked = await root.request('PUT', `/api/platform/tenants/${tenantA}/features`, {
      changes: [{ key: 'page:invoices.sales', enabled: false }],
      acceptCascades: true,
    });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('FEATURE_BLOCKED');

    const noAccept = await root.request('PUT', `/api/platform/tenants/${tenantA}/features`, {
      changes: [{ key: 'page:basic-data.customers', enabled: false }],
      acceptCascades: false,
    });
    expect(noAccept.status).toBe(409);
    expect(noAccept.body.error.code).toBe('CASCADE_NOT_ACCEPTED');

    const ok = await root.request('PUT', `/api/platform/tenants/${tenantA}/features`, {
      changes: [
        { key: 'page:basic-data.customers', enabled: false },
        { key: 'page:basic-data.price-lists', enabled: false },
      ],
      acceptCascades: true,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.features.disabledPages).toContain('basic-data.customers');
    expect(ok.body.data.features.capabilities).not.toContain('pos.credit_sale');
    expect(ok.body.data.features.capabilities).not.toContain('pos.price_list_select');

    const audit = await root.request('GET', `/api/platform/audit?entityId=${tenantA}`);
    expect(audit.status).toBe(200);
    expect(audit.body.data.some((e: any) => e.action === 'tenant.features')).toBe(true);
  });

  it('isolates tenants, hides disabled resources in catalog, blocks writes (403 FEATURE_DISABLED) while keeping dependent reads', async () => {
    const meA = await ownerA.request('GET', '/api/me');
    expect(meA.status).toBe(200);
    expect(meA.body.disabledPages).toContain('basic-data.customers');
    expect(meA.body.capabilities).not.toContain('pos.credit_sale');

    const meB = await ownerB.request('GET', '/api/me');
    expect(meB.status).toBe(200);
    expect(meB.body.disabledPages).not.toContain('basic-data.customers');
    expect(meB.body.capabilities).toContain('pos.credit_sale');

    const catA = await ownerA.request('GET', '/api/admin/catalog');
    expect(catA.status).toBe(200);
    const basicResA = catA.body.data.find((m: any) => m.id === 'basic-data')?.resources.map((r: any) => r.id) ?? [];
    expect(basicResA).not.toContain('customers');
    expect(basicResA).not.toContain('price_lists');
    expect(basicResA).toContain('items');

    // Write to disabled resource -> 403 FEATURE_DISABLED
    const createA = await ownerA.request('POST', '/api/data/customers', { name: 'عميل مرفوض' });
    expect(createA.status).toBe(403);
    expect(createA.body.error.code).toBe('FEATURE_DISABLED');

    // Read remains allowed for dependent modules (POS)
    const listA = await ownerA.request('GET', '/api/data/customers');
    expect(listA.status).toBe(200);

    // Tenant B can still create customers
    const createB = await ownerB.request('POST', '/api/data/customers', { name: 'عميل مسموح' });
    expect(createB.status).toBe(201);

    // KV write on disabled resource (price_lists) is denied with FEATURE_DISABLED
    const kvA = await ownerA.request('PUT', '/api/bridge/kv/price_lists', { value: '[]' });
    expect(kvA.status).toBe(403);
    expect(kvA.body.error.code).toBe('FEATURE_DISABLED');
  });

  it('R1-1 & R1-2: blocks record-level bridge sync for disabled customers/suppliers/manual treasury while allowing balance & doc writes, and blocks all 15 KV keys with FEATURE_DISABLED', async () => {
    // Every key in MODULE_KV_RESOURCES must have an explicit KV_OWNER entry
    for (const k of Object.keys(MODULE_KV_RESOURCES)) {
      expect(KV_OWNER[k], `missing KV_OWNER for ${k}`).toBeDefined();
    }

    // Seed an existing customer and supplier on tenantB first, then disable their pages
    const seedB = await ownerB.request('POST', '/api/bridge/sync', {
      collections: {
        customers: { upsert: [{ id: 'c-1', seq: 1, data: { id: 'c-1', name: 'عميل قديم', phone: '0500000000', balance: 0 } }] },
        suppliers: { upsert: [{ id: 's-1', seq: 1, data: { id: 's-1', name: 'مورد قديم', phone: '0501111111', balance: 0 } }] },
      },
    });
    expect(seedB.status).toBe(200);

    const disableB = await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [
        { key: 'page:basic-data.customers', enabled: false },
        { key: 'page:basic-data.suppliers', enabled: false },
        { key: 'page:treasury.cash', enabled: false },
        { key: 'page:basic-data.banks', enabled: false },
        { key: 'page:customers.pricing', enabled: false },
        { key: 'page:suppliers.discounts', enabled: false },
        { key: 'page:inventory.orders', enabled: false },
        { key: 'page:manufacturing.orders', enabled: false },
        { key: 'page:sales-team.targets', enabled: false },
        { key: 'page:sales-team.commissions', enabled: false },
        { key: 'page:mobile-sales.routes', enabled: false },
        { key: 'page:mobile-sales.settlements', enabled: false },
        { key: 'page:treasury.installments', enabled: false },
        { key: 'page:treasury.transfers', enabled: false },
        { key: 'page:treasury.reconciliation', enabled: false },
        { key: 'page:treasury.checks', enabled: false },
        { key: 'page:invoices.sales-returns', enabled: false },
        { key: 'page:invoices.purchase-returns', enabled: false },
      ],
      acceptCascades: true,
    });
    expect(disableB.status).toBe(200);

    // 1. New customer, new supplier, manual treasury -> rejected with FEATURE_DISABLED
    const badSync = await ownerB.request('POST', '/api/bridge/sync', {
      collections: {
        customers: { upsert: [{ id: 'c-new', seq: 2, data: { id: 'c-new', name: 'عميل جديد', balance: 0 } }] },
        suppliers: { upsert: [{ id: 's-new', seq: 2, data: { id: 's-new', name: 'مورد جديد', balance: 0 } }] },
        treasury: { upsert: [{ id: 'tx-manual', seq: 1, data: { id: 'tx-manual', type: 'expense', amount: 50, category: 'other' } }] },
      },
    });
    expect(badSync.body.rejected.map((r: any) => [r.collection, r.id, r.code])).toEqual(expect.arrayContaining([
      ['customers', 'c-new', 'FEATURE_DISABLED'],
      ['suppliers', 's-new', 'FEATURE_DISABLED'],
      ['treasury', 'tx-manual', 'FEATURE_DISABLED'],
    ]));

    // 2. Balance-only update on existing customer/supplier + document-backed treasury -> allowed
    const okSync = await ownerB.request('POST', '/api/bridge/sync', {
      collections: {
        customers: { upsert: [{ id: 'c-1', seq: 3, data: { id: 'c-1', name: 'عميل قديم', phone: '0500000000', balance: 120 } }] },
        suppliers: { upsert: [{ id: 's-1', seq: 3, data: { id: 's-1', name: 'مورد قديم', phone: '0501111111', balance: 80 } }] },
        treasury: { upsert: [{ id: 'TX-S-o1', seq: 2, data: { id: 'TX-S-o1', type: 'income', amount: 120, category: 'sales', referenceId: 'o1' } }] },
      },
    });
    expect(okSync.status).toBe(200);
    expect(okSync.body.rejected).toEqual([]);

    // 3. KV keys for disabled pages return 403 FEATURE_DISABLED (except checks when suppliers.payments is active)
    for (const k of [
      'banks_list', 'customer_prices', 'supplier_earned_discounts', 'stock_orders',
      'sales_targets', 'sales_commissions_paid', 'sales_routes', 'vehicle_settlements',
      'installments', 'internal_transfers', 'bank_reconciliation', 'sales_returns', 'purchase_returns',
    ]) {
      const res = await ownerB.request('PUT', `/api/bridge/kv/${k}`, { value: '[]' });
      expect(res.status, k).toBe(403);
      expect(res.body.error.code, k).toBe('FEATURE_DISABLED');
    }
    // checks is allowed while suppliers.payments is active (§5.14 #8)
    await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [{ key: 'page:basic-data.suppliers', enabled: null }, { key: 'module:suppliers', enabled: null }],
      acceptCascades: true,
    });
    const chk = await ownerB.request('PUT', '/api/bridge/kv/checks', { value: '[]' });
    expect(chk.status).toBe(200);

    // checks is blocked once suppliers.payments is also disabled
    await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [{ key: 'page:suppliers.payments', enabled: false }],
      acceptCascades: true,
    });
    const chkBlocked = await ownerB.request('PUT', '/api/bridge/kv/checks', { value: '[]' });
    expect(chkBlocked.status).toBe(403);
    expect(chkBlocked.body.error.code).toBe('FEATURE_DISABLED');
  });

  it('R1-3..R1-6: preserves existing salesRep/priceList, allows cancelling old credit purchase, rolls back sync atomically on FEATURE_DISABLED, and enforces acceptCascades on PUT /modules', async () => {
    // Re-enable suppliers & purchases on tenantB so we can seed an order & credit purchase
    await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [
        { key: 'page:basic-data.suppliers', enabled: null },
        { key: 'module:suppliers', enabled: null },
        { key: 'cap:purchases.credit', enabled: null },
        { key: 'page:basic-data.agents', enabled: null },
        { key: 'page:basic-data.price-lists', enabled: null },
      ],
      acceptCascades: true,
    });

    const sampleOrder = {
      id: 'ord-r13',
      items: [{ id: 'i1', nameAr: 'صنف', totalItemPrice: 115, quantity: 1 }],
      subtotal: 100, discount: 0, serviceCharge: 0, tax: 15, total: 115,
      paymentMethod: 'cash', type: 'takeaway', status: 'pending',
      salesRepId: 'A1', salesRepName: 'أحمد', priceListId: 'pl1',
    };
    const seed = await ownerB.request('POST', '/api/bridge/sync', {
      collections: {
        orders: { upsert: [{ id: 'ord-r13', seq: 1, data: sampleOrder }] },
        purchases: { upsert: [{ id: 'pur-r14', seq: 1, data: { id: 'pur-r14', paymentMethod: 'credit', supplierId: 's-1', totalAmount: 100, status: 'completed' } }] },
        inventory: { upsert: [{ id: 'inv-r15', seq: 1, data: { id: 'inv-r15', itemId: 'i1', quantity: 5 } }] },
      },
    });
    expect(seed.status).toBe(200);
    expect(seed.body.rejected).toEqual([]);

    // Disable agent_select, price_list_select, purchases.credit
    const lock = await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [
        { key: 'cap:pos.agent_select', enabled: false },
        { key: 'cap:pos.price_list_select', enabled: false },
        { key: 'cap:purchases.credit', enabled: false },
      ],
      acceptCascades: true,
    });
    expect(lock.status).toBe(200);

    // R1-3: updating existing order status preserves salesRepId, salesRepName, priceListId; new order strips them
    const updOrd = await ownerB.request('POST', '/api/bridge/sync', {
      collections: {
        orders: {
          upsert: [
            { id: 'ord-r13', seq: 2, data: { ...sampleOrder, status: 'completed' } },
            { id: 'ord-new', seq: 3, data: { ...sampleOrder, id: 'ord-new' } },
          ],
        },
      },
    });
    expect(updOrd.status).toBe(200);
    const state1 = await ownerB.request('GET', '/api/bridge/state');
    const savedOld = state1.body.collections.orders.find((r: any) => r.id === 'ord-r13').data;
    const savedNew = state1.body.collections.orders.find((r: any) => r.id === 'ord-new').data;
    expect(savedOld.salesRepId).toBe('A1');
    expect(savedOld.salesRepName).toBe('أحمد');
    expect(savedOld.priceListId).toBe('pl1');
    expect(savedNew.salesRepId).toBeUndefined();
    expect(savedNew.salesRepName).toBeUndefined();
    expect(savedNew.priceListId).toBeUndefined();

    // R1-4: cancelling existing credit purchase succeeds even when purchases.credit is disabled
    const cancelOldPur = await ownerB.request('POST', '/api/bridge/sync', {
      collections: {
        purchases: { upsert: [{ id: 'pur-r14', seq: 2, data: { id: 'pur-r14', paymentMethod: 'credit', supplierId: 's-1', totalAmount: 100, status: 'cancelled' } }] },
      },
    });
    expect(cancelOldPur.status).toBe(200);
    expect(cancelOldPur.body.rejected).toEqual([]);

    // R1-5: rejecting a new credit purchase rolls back the ENTIRE sync tx (inventory stays 5, not 999)
    const badBatch = await ownerB.request('POST', '/api/bridge/sync', {
      collections: {
        purchases: { upsert: [{ id: 'pur-new', seq: 3, data: { id: 'pur-new', paymentMethod: 'credit', supplierId: 's-1', totalAmount: 200, status: 'completed' } }] },
        inventory: { upsert: [{ id: 'inv-r15', seq: 2, data: { id: 'inv-r15', itemId: 'i1', quantity: 999 } }] },
      },
    });
    expect(badBatch.status).toBe(200);
    expect(badBatch.body.rejected.some((r: any) => r.id === 'pur-new' && r.code === 'FEATURE_DISABLED')).toBe(true);
    const state2 = await ownerB.request('GET', '/api/bridge/state');
    const invRow = state2.body.collections.inventory.find((r: any) => r.id === 'inv-r15').data;
    expect(invRow.quantity).toBe(5);

    // R1-6: PUT /modules without acceptCascades returns 409 when cascades exist
    const rRest = await root.request('POST', '/api/platform/tenants', {
      vertical: 'restaurant', slug: 'feat-rest', name: 'مطعم الاختبار', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'مالك', password: PW, mustChangePassword: false },
    });
    expect(rRest.status).toBe(201);
    const modNoAccept = await root.request('PUT', `/api/platform/tenants/${rRest.body.data.id}/modules`, {
      modules: { tables: false },
    });
    expect(modNoAccept.status).toBe(409);
    expect(modNoAccept.body.error.code).toBe('CASCADE_NOT_ACCEPTED');
  });

  it('R1-7, R1-8, R1-9: module cascade re-enable suggestion, role grant preservation, and promotions.list hiding', async () => {
    // R1-7: lock basic-data.agents -> sales-team disabled with cascade reason -> preview re-enable suggests module:sales-team
    const lockAgents = await root.request('PUT', `/api/platform/tenants/${tenantA}/features`, {
      changes: [{ key: 'page:basic-data.agents', enabled: false }],
      acceptCascades: true,
    });
    expect(lockAgents.status).toBe(200);
    expect(lockAgents.body.data.modules).not.toContain('sales-team');

    const prevReenable = await root.request('POST', `/api/platform/tenants/${tenantA}/features/preview`, {
      changes: [{ key: 'page:basic-data.agents', enabled: null }],
    });
    expect(prevReenable.status).toBe(200);
    expect(prevReenable.body.data.reenableSuggestions.map((s: any) => s.key)).toContain('module:sales-team');

    // R1-8: create a role with suppliers + items grants, disable suppliers, update the role without suppliers, then re-enable suppliers -> suppliers grant is preserved!
    const createdRole = await ownerB.request('POST', '/api/admin/roles', {
      slug: 'buyer_r18', nameAr: 'مشتري', nameEn: 'Buyer',
      grants: [
        { resource: 'suppliers', action: 'view', scope: 'all' },
        { resource: 'items', action: 'view', scope: 'all' },
      ],
      fieldRules: [],
    });
    expect(createdRole.status).toBe(201);
    const roleId = createdRole.body.data.id;

    await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [{ key: 'page:basic-data.suppliers', enabled: false }],
      acceptCascades: true,
    });
    // Store owner edits the role while suppliers is hidden from catalog
    const updRole = await ownerB.request('PUT', `/api/admin/roles/${roleId}`, {
      nameAr: 'مشتري معدل',
      grants: [{ resource: 'items', action: 'view', scope: 'all' }],
    });
    expect(updRole.status).toBe(200);

    // Re-enable suppliers and verify the hidden grant survived
    await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [{ key: 'page:basic-data.suppliers', enabled: null }, { key: 'module:suppliers', enabled: null }],
      acceptCascades: true,
    });
    const rolesAfter = await ownerB.request('GET', '/api/admin/roles');
    const roleAfter = rolesAfter.body.data.find((r: any) => r.id === roleId);
    expect(roleAfter.grants.some((g: any) => g.resource === 'suppliers' && g.action === 'view')).toBe(true);

    // R1-9: promotions.list disabled -> GET /api/pos/promotions returns []
    const promo = await ownerB.request('POST', '/api/data/promotions', {
      name: 'عرض 10%', kind: 'percent', value: 10, isActive: true,
    });
    expect(promo.status).toBe(201);
    expect((await ownerB.request('GET', '/api/pos/promotions')).body.data.length).toBe(1);

    await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [{ key: 'page:promotions.list', enabled: false }],
      acceptCascades: true,
    });
    expect((await ownerB.request('GET', '/api/pos/promotions')).body.data).toEqual([]);

    // R1-12: featuresVersion in /api/bridge/changes changes when a feature is toggled
    const ch1 = await ownerB.request('GET', '/api/bridge/changes?since=0');
    expect(ch1.status).toBe(200);
    const v1 = ch1.body.featuresVersion;
    expect(typeof v1).toBe('string');

    await root.request('PUT', `/api/platform/tenants/${tenantB}/features`, {
      changes: [{ key: 'page:promotions.list', enabled: null }],
      acceptCascades: true,
    });
    const ch2 = await ownerB.request('GET', '/api/bridge/changes?since=0');
    expect(ch2.body.featuresVersion).not.toBe(v1);
  });
});

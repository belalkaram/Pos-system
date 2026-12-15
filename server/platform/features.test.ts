// Feature visibility server & API enforcement (F4).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';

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

    // KV write on disabled resource (price_lists) is denied
    const kvA = await ownerA.request('PUT', '/api/bridge/kv/price_lists', { value: '[]' });
    expect(kvA.status).toBe(403);
  });
});

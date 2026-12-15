import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { analyzeFeatureChange, type TenantConfig, type TenantStatus } from '../../core/tenancy/tenancy';

const PW = 'Owner-Pass-2026';

describe('tenant feature reasons in platform tenant detail (R2-8)', () => {
  let h: Harness;
  let root: Client;
  let tenantId: string;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    const login = await root.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password });
    expect(login.status).toBe(200);

    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket',
      slug: 'reasons-test',
      name: 'متجر الأسباب',
      planId: 'enterprise',
      status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(created.status).toBe(201);
    tenantId = created.body.data.id;
  }, 120_000);

  afterAll(async () => {
    await h?.close();
  }, 120_000);

  it('includes module cascade reasons in GET /api/platform/tenants/:id so reenableSuggestions work', async () => {
    const res = await root.request('PUT', `/api/platform/tenants/${tenantId}/features`, {
      changes: [{ key: 'page:basic-data.agents', enabled: false }],
      acceptCascades: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.moduleOverrides.disable).toContain('sales-team');

    const detailRes = await root.request('GET', `/api/platform/tenants/${tenantId}`);
    expect(detailRes.status).toBe(200);
    const tenant = detailRes.body.data;

    expect(tenant.features.reasons).toBeDefined();
    expect(tenant.features.reasons['module:sales-team']).toBe('cascade:page:basic-data.agents');

    // Mirror TenantFeaturesPanel.tsx TenantConfig construction
    const featureOverrides: Record<string, boolean> = {};
    const featureReasons: Record<string, string> = { ...(tenant.features?.reasons ?? {}) };
    for (const [k, v] of Object.entries(tenant.features?.overrides ?? {}) as [string, { enabled: boolean; reason: string | null }][]) {
      featureOverrides[k] = v.enabled;
      if (v.reason) featureReasons[k] = v.reason;
    }
    const tenantConfig: TenantConfig = {
      id: tenant.id,
      vertical: tenant.vertical,
      planId: tenant.planId,
      status: tenant.status as TenantStatus,
      trialEndsAt: tenant.trialEndsAt,
      moduleOverrides: tenant.moduleOverrides,
      featureOverrides,
      featureReasons,
    };

    const analysis = analyzeFeatureChange(tenantConfig, [{ key: 'page:basic-data.agents', enabled: true }]);
    expect(analysis.next.modules.has('sales-team')).toBe(false);
    expect(analysis.reenableSuggestions.map((s) => s.key)).toContain('module:sales-team');
    expect(analysis.reenableSuggestions.find((s) => s.key === 'module:sales-team')?.causeKey).toBe('page:basic-data.agents');
  });
});

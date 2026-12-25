import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { rolloutModuleMigrationSql } from '../db/migrations/rollout';

const PW = 'Owner-Pass-2026';

describe('G0 rollout & planned-module guards', () => {
  let h: Harness;
  let root: Client;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    const login = await root.request('POST', '/api/platform/auth/login', {
      email: ADMIN.email,
      password: ADMIN.password,
    });
    expect(login.status).toBe(200);
  }, 120_000);

  afterAll(async () => {
    await h?.close();
  }, 120_000);

  async function provisionStore(vertical: 'supermarket' | 'restaurant' | 'cafe', slug: string) {
    const res = await root.request('POST', '/api/platform/tenants', {
      vertical,
      slug,
      name: `Store ${slug}`,
      planId: 'enterprise',
      status: 'active',
      owner: { username: 'owner', displayName: 'Owner', password: PW, mustChangePassword: false },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data as { id: string; modules: string[] };
  }

  it('rejects planned module (online-orders) on both PUT /features and PUT /modules with 422', async () => {
    const store = await provisionStore('restaurant', 'g0-planned-guard');

    const featuresRes = await root.request('PUT', `/api/platform/tenants/${store.id}/features`, {
      changes: [{ key: 'module:online-orders', enabled: true }],
    });
    expect(featuresRes.status).toBe(422);

    const modulesRes = await root.request('PUT', `/api/platform/tenants/${store.id}/modules`, {
      modules: { 'online-orders': true },
    });
    expect(modulesRes.status).toBe(422);
  });

  it('G0 exit gate: rolloutModuleMigrationSql holds back existing store A while new store B gets module per plan', async () => {
    const storeA = await provisionStore('supermarket', 'g0-store-a');
    expect(storeA.modules).toContain('promotions');

    const hub = await h.topo.hub('supermarket');
    await hub.query(rolloutModuleMigrationSql('promotions'));

    const detailA = await root.request('GET', `/api/platform/tenants/${storeA.id}`);
    expect(detailA.status).toBe(200);
    expect(detailA.body.data.modules).not.toContain('promotions');
    expect(detailA.body.data.features.reasons['module:promotions']).toBe('rollout');

    const storeB = await provisionStore('supermarket', 'g0-store-b');
    expect(storeB.modules).toContain('promotions');
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgliteCluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { bootstrapPlatform, createPlatformAdmin } from '../platform/bootstrap';
import { MCP_LIMITS } from './config';
import { cleanupUnusedDcrClients } from './oauth/clients';
import {
  consumeAuthCode,
  createGrant,
  getGrant,
  issueAuthCode,
  issueRefreshToken,
  revokeAllGrantsForTenant,
  revokeByRefreshToken,
  revokeGrant,
  rotateRefreshToken,
  verifyActiveGrant,
} from './oauth/grants';

describe('MCP OAuth grants, auth codes, and refresh token rotation', () => {
  let topo: Topology;
  let adminId: string;

  beforeAll(async () => {
    const main = await pgliteCluster('main');
    topo = new Topology({ clusters: { main }, prefix: 'grants_test_', maxTenantPools: 2 });
    await bootstrapPlatform(topo);
    await createPlatformAdmin(topo, { email: 'admin@test.local', name: 'Admin', password: 'Strong-Password-2026' });
    const { rows } = await topo.directory().query<{ id: string }>('SELECT id FROM platform_admins LIMIT 1');
    adminId = rows[0].id;
  });

  afterAll(async () => {
    await topo.close();
  });

  it('enforces max 10 active grants per tenant and allows creating after revocation', async () => {
    const dir = topo.directory();
    const tenantId = randomUUID();
    const userId = randomUUID();
    const grantIds: string[] = [];

    for (let i = 0; i < MCP_LIMITS.maxActiveGrantsPerTenant; i++) {
      const g = await createGrant(dir, {
        realm: 'tenant',
        tenantId,
        vertical: 'supermarket',
        userId,
        clientId: `c_${i}`,
        clientName: `Client ${i}`,
        scope: 'erp:read',
        sessionVersion: 1,
      });
      grantIds.push(g.id);
    }

    await expect(
      createGrant(dir, {
        realm: 'tenant',
        tenantId,
        vertical: 'supermarket',
        userId,
        clientId: 'c_overflow',
        clientName: 'Overflow',
        scope: 'erp:read',
        sessionVersion: 1,
      }),
    ).rejects.toThrow();

    expect(await revokeGrant(dir, { grantId: grantIds[0], realm: 'tenant', tenantId, revokedBy: userId, reason: 'test' })).toBe(true);
    expect(await verifyActiveGrant(dir, grantIds[0], { realm: 'tenant', tenantId, userId })).toBeNull();

    const replacement = await createGrant(dir, {
      realm: 'tenant',
      tenantId,
      vertical: 'supermarket',
      userId,
      clientId: 'c_replacement',
      clientName: 'Replacement',
      scope: 'erp:read',
      sessionVersion: 1,
    });
    expect(await verifyActiveGrant(dir, replacement.id, { realm: 'tenant', tenantId, userId })).not.toBeNull();
  });

  it('consumes auth codes atomically once and revokes the grant on reuse', async () => {
    const dir = topo.directory();
    const tenantId = randomUUID();
    const userId = randomUUID();
    const grant = await createGrant(dir, {
      realm: 'tenant',
      tenantId,
      vertical: 'cafe',
      userId,
      clientId: 'client_1',
      clientName: 'Claude',
      scope: 'erp:read',
      sessionVersion: 1,
    });

    const code = await issueAuthCode(dir, {
      grantId: grant.id,
      clientId: 'client_1',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      resource: 'https://app.test/api/mcp',
      codeChallenge: 'a'.repeat(43),
    });

    const first = await consumeAuthCode(dir, code);
    expect(first.status).toBe('ok');

    // Reusing the code revokes the grant immediately
    const second = await consumeAuthCode(dir, code);
    expect(second).toEqual({ status: 'reused', grantId: grant.id });

    const reloaded = await getGrant(dir, grant.id);
    expect(reloaded?.revoked_at).not.toBeNull();
    expect(reloaded?.revoke_reason).toBe('auth_code_reuse');
  });

  it('rotates refresh tokens with 30s grace window and revokes grant on replay outside grace window', async () => {
    const dir = topo.directory();
    const grant = await createGrant(dir, {
      realm: 'platform',
      adminId,
      clientId: 'client_plat',
      clientName: 'Claude',
      scope: 'platform:read',
      sessionVersion: 1,
    });

    const rt1 = await issueRefreshToken(dir, grant.id, grant.expires_at);
    const r1 = await rotateRefreshToken(dir, rt1);
    expect(r1.status).toBe('ok');
    if (r1.status !== 'ok') return;

    // Within 30s grace window, replaying rt1 succeeds without revoking the grant
    const rGrace = await rotateRefreshToken(dir, rt1);
    expect(rGrace.status).toBe('ok');
    expect(await verifyActiveGrant(dir, grant.id, { realm: 'platform', adminId })).not.toBeNull();

    // Age rt1 rotated_at beyond 30s and replay -> revokes the entire grant
    await dir.query(`UPDATE mcp_refresh_tokens SET rotated_at = now() - interval '45 seconds' WHERE grant_id = $1 AND rotated_at IS NOT NULL`, [grant.id]);
    const rReplay = await rotateRefreshToken(dir, rt1);
    expect(rReplay).toEqual({ status: 'reused', grantId: grant.id });
    expect(await verifyActiveGrant(dir, grant.id, { realm: 'platform', adminId })).toBeNull();
  });

  it('revokes grants by refresh token or revokeAllGrantsForTenant', async () => {
    const dir = topo.directory();
    const tenantId = randomUUID();
    const userId = randomUUID();
    const g1 = await createGrant(dir, {
      realm: 'tenant',
      tenantId,
      vertical: 'restaurant',
      userId,
      clientId: 'c1',
      clientName: 'C1',
      scope: 'erp:read',
      sessionVersion: 1,
    });
    const rt = await issueRefreshToken(dir, g1.id, g1.expires_at);
    expect(await revokeByRefreshToken(dir, rt)).toBe(true);
    expect(await verifyActiveGrant(dir, g1.id, { realm: 'tenant', tenantId, userId })).toBeNull();

    const g2 = await createGrant(dir, {
      realm: 'tenant',
      tenantId,
      vertical: 'restaurant',
      userId,
      clientId: 'c2',
      clientName: 'C2',
      scope: 'erp:read',
      sessionVersion: 1,
    });
    const revokedCount = await revokeAllGrantsForTenant(dir, tenantId, adminId, 'admin_panic');
    expect(revokedCount).toBe(1);
    expect(await verifyActiveGrant(dir, g2.id, { realm: 'tenant', tenantId, userId })).toBeNull();
  });

  it('cleans up unused DCR clients older than 30 days', async () => {
    const dir = topo.directory();
    await dir.query(
      `INSERT INTO mcp_clients (kind, client_id, name, redirect_uris, auth_method, created_at, last_used_at)
       VALUES
         ('dcr', 'old_unused', 'Old', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, 'none', now() - interval '35 days', NULL),
         ('dcr', 'old_used', 'Used', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, 'none', now() - interval '35 days', now() - interval '1 day'),
         ('dcr', 'fresh_unused', 'Fresh', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, 'none', now() - interval '5 days', NULL)`,
    );

    const deleted = await cleanupUnusedDcrClients(dir);
    expect(deleted).toBe(1);
    const { rows } = await dir.query<{ client_id: string }>(`SELECT client_id FROM mcp_clients WHERE client_id IN ('old_unused','old_used','fresh_unused') ORDER BY client_id`);
    expect(rows.map((r) => r.client_id)).toEqual(['fresh_unused', 'old_used']);
  });

  it('keeps every grace-window child usable until one is used, then treats the others as reuse', async () => {
    const dir = topo.directory();
    const g = await createGrant(dir, {
      realm: 'tenant',
      tenantId: randomUUID(),
      vertical: 'restaurant',
      userId: randomUUID(),
      clientId: 'grace-client',
      clientName: 'Grace Client',
      scope: 'erp:read',
      sessionVersion: 1,
    });
    const rt0 = await issueRefreshToken(dir, g.id, g.expires_at);
    const r1 = await rotateRefreshToken(dir, rt0);
    expect(r1.status).toBe('ok');
    if (r1.status !== 'ok') return;

    // Concurrent retry with rt0 inside 30s grace window
    const r2 = await rotateRefreshToken(dir, rt0);
    expect(r2.status).toBe('ok');
    if (r2.status !== 'ok') return;

    const age = () =>
      dir.query(`UPDATE mcp_refresh_tokens SET rotated_at = rotated_at - interval '30 minutes' WHERE grant_id = $1 AND rotated_at IS NOT NULL`, [g.id]);

    // The client may have kept the FIRST answer; half an hour later it must still refresh
    await age();
    const r3 = await rotateRefreshToken(dir, r1.refreshToken);
    expect(r3.status).toBe('ok');
    if (r3.status !== 'ok') return;

    // The sibling nobody kept is retired: using it later means two holders, so the grant ends
    await age();
    expect(await rotateRefreshToken(dir, r2.refreshToken)).toEqual({ status: 'reused', grantId: g.id });
    expect((await rotateRefreshToken(dir, r3.refreshToken)).status).toBe('invalid');
  });

  it('rejects verifyActiveGrant when tid does not match grant.tenant_id even if gid and userId match', async () => {
    const dir = topo.directory();
    const tenantId = randomUUID();
    const otherTenantId = randomUUID();
    const userId = randomUUID();
    const g = await createGrant(dir, {
      realm: 'tenant',
      tenantId,
      vertical: 'restaurant',
      userId,
      clientId: 'tid-client',
      clientName: 'Tid Client',
      scope: 'erp:read',
      sessionVersion: 1,
    });

    expect(await verifyActiveGrant(dir, g.id, { realm: 'tenant', tenantId, userId })).not.toBeNull();
    expect(await verifyActiveGrant(dir, g.id, { realm: 'tenant', tenantId: otherTenantId, userId })).toBeNull();
  });
});

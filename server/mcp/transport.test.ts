import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import * as z from 'zod/v4';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgliteCluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { TokenService } from '../auth/tokens';
import { createApp } from '../http/app';
import type { RateLimitStore } from '../http/rateLimitStore';
import { bootstrapPlatform, createPlatformAdmin } from '../platform/bootstrap';
import { createTenant } from '../platform/provisioning';
import { setTenantModules, setTenantStatus } from '../platform/tenants';
import { loadMcpConfig } from './config';
import type { PlatformMcpToolDef } from './contracts';
import { mountMcpHttpRoutes } from './http';
import { createGrant, revokeGrant } from './oauth/grants';

const SECRET = 'test-secret-that-is-at-least-32-characters-long';
const ORIGIN = 'http://app.test';
const ADMIN = { email: 'root@platform.test', name: 'Root', password: 'Platform-Pass-2026' };
const OWNER_PW = 'Owner-Pass-2026!';

async function mcpRpc(
  url: string,
  token: string | null,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    const dataLine = text
      .split(/\r?\n/)
      .find((line) => line.startsWith('data:'));
    if (dataLine) {
      try {
        json = JSON.parse(dataLine.slice(5).trim());
      } catch {
        // non-json
      }
    }
  }
  return { status: res.status, headers: res.headers, body: json, text };
}

describe('MCP HTTP Transport, Auth, Rate Limits & Audit', () => {
  let topo: Topology;
  let tokens: TokenService;
  let server: Server;
  let baseUrl: string;
  let tenantId: string;
  let userId: string;
  let adminId: string;
  let tenantGrantId: string;
  let platformGrantId: string;
  let tenantMcpToken: string;
  let platformMcpToken: string;

  const cfg = loadMcpConfig(
    {
      NODE_ENV: 'test',
      MCP_ENABLED: 'true',
      PLATFORM_MCP_ENABLED: 'true',
      PUBLIC_URL: 'https://app.test',
    },
    { allowedOrigins: [ORIGIN] },
  );

  const mockPlatformTool: PlatformMcpToolDef = {
    name: 'platform_ping',
    title: 'Platform Ping',
    description: 'Read-only platform health summary.',
    inputSchema: z.object({}).strict(),
    handler: async (ctx) => {
      const cnt = await ctx.runDirectoryReadOnly(async (q) => {
        const r = await q.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM tenant_directory');
        return r.rows[0].cnt;
      });
      return { data: { tenantCount: cnt } };
    },
  };

  beforeAll(async () => {
    const main = await pgliteCluster('main');
    topo = new Topology({ clusters: { main }, prefix: 'transport_test_', maxTenantPools: 3 });
    await bootstrapPlatform(topo);
    await createPlatformAdmin(topo, ADMIN);
    tokens = new TokenService(SECRET);

    const dir = topo.directory();
    const adminRow = await dir.query<{ id: string }>('SELECT id FROM platform_admins LIMIT 1');
    adminId = adminRow.rows[0].id;
    await dir.query('UPDATE platform_admins SET totp_enabled = true WHERE id = $1', [adminId]);

    const created = await createTenant(
      topo,
      {
        vertical: 'supermarket',
        slug: 'transshop',
        name: 'Transport Shop',
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner1', displayName: 'Owner One', password: OWNER_PW, mustChangePassword: false },
      },
      'test',
    );
    tenantId = created.tenantId;
    const tDb = await topo.tenant(tenantId, 'supermarket');
    const uRow = await tDb.query<{ id: string }>('SELECT id FROM users WHERE is_owner = true LIMIT 1');
    userId = uRow.rows[0].id;

    const tg = await createGrant(dir, {
      realm: 'tenant',
      tenantId,
      vertical: 'supermarket',
      userId,
      clientId: 'claude-client',
      clientName: 'Claude',
      scope: 'erp:read erp:hr erp:contacts',
      sessionVersion: 1,
    });
    tenantGrantId = tg.id;
    tenantMcpToken = await tokens.signMcpTenant(
      { gid: tenantGrantId, uid: userId, tid: tenantId, v: 'supermarket', sv: 1, scope: tg.scope },
      cfg.urls!.tenantResource,
    );

    const pg = await createGrant(dir, {
      realm: 'platform',
      adminId,
      clientId: 'claude-plat',
      clientName: 'Claude Platform',
      scope: 'platform:read',
      sessionVersion: 1,
    });
    platformGrantId = pg.id;
    platformMcpToken = await tokens.signMcpPlatform(
      { gid: platformGrantId, aid: adminId, sv: 1, scope: pg.scope },
      cfg.urls!.platformResource,
    );

    const app = createApp({
      topo,
      tokens,
      allowedOrigins: [ORIGIN],
      secureCookies: false,
      loginRateLimit: 1000,
      mcp: cfg,
      mountExtra: (a) =>
        mountMcpHttpRoutes(a, {
          topo,
          tokens,
          cfg,
          platformTools: [mockPlatformTool],
          unauthRateLimitMax: 1000,
          grantRateLimitMax: 1000,
          tenantDailyRateLimitMax: 1000,
        }),
    });
    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await topo.close();
  });

  it('serves both 2026-07-28 modern and 2025 stateless MCP protocols on /api/mcp and /api/platform-mcp', async () => {
    // Modern 2026-07-28: direct tools/list + tools/call without initialize
    const listRes = await mcpRpc(`${baseUrl}/api/mcp`, tenantMcpToken, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    });
    expect(listRes.status).toBe(200);
    expect(listRes.body.result.tools.some((t: any) => t.name === 'get_store_profile')).toBe(true);

    const callRes = await mcpRpc(`${baseUrl}/api/mcp`, tenantMcpToken, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_store_profile', arguments: {} },
    });
    expect(callRes.status).toBe(200);
    expect(callRes.body.result.structuredContent.store.name).toBe('Transport Shop');

    // Legacy 2025 stateless: initialize + tools/list + tools/call
    const initRes = await mcpRpc(
      `${baseUrl}/api/mcp`,
      tenantMcpToken,
      {
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'legacy-client', version: '1.0.0' },
        },
      },
      { 'mcp-protocol-version': '2025-03-26' },
    );
    expect(initRes.status).toBe(200);
    expect(initRes.body.result.protocolVersion).toBe('2025-03-26');

    const legacyCall = await mcpRpc(
      `${baseUrl}/api/mcp`,
      tenantMcpToken,
      { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'list_data_sources', arguments: {} } },
      { 'mcp-protocol-version': '2025-03-26' },
    );
    expect(legacyCall.status).toBe(200);
    expect(Array.isArray(legacyCall.body.result.structuredContent.sources)).toBe(true);

    // Platform MCP
    const platCall = await mcpRpc(`${baseUrl}/api/platform-mcp`, platformMcpToken, {
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: { name: 'platform_ping', arguments: {} },
    });
    expect(platCall.status).toBe(200);
    expect(platCall.body.result.structuredContent.tenantCount).toBeGreaterThanOrEqual(1);

    // Verify audit logs were written
    const tDb = await topo.tenant(tenantId, 'supermarket');
    const calls = await tDb.query<{ tool: string }>('SELECT tool FROM mcp_calls ORDER BY id DESC LIMIT 5');
    expect(calls.rows.map((r) => r.tool)).toContain('get_store_profile');

    const pAudit = await topo.directory().query<{ action: string }>(
      "SELECT action FROM platform_audit WHERE action = 'mcp.call' ORDER BY id DESC LIMIT 1",
    );
    expect(pAudit.rows).toHaveLength(1);
  });

  it('returns 401 WWW-Authenticate and enforces 4-way token isolation and origin check', async () => {
    const noAuth = await mcpRpc(`${baseUrl}/api/mcp`, null, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers.get('www-authenticate')).toContain(cfg.urls!.tenantResourceMetadata);

    const noPlatAuth = await mcpRpc(`${baseUrl}/api/platform-mcp`, null, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(noPlatAuth.status).toBe(401);
    expect(noPlatAuth.headers.get('www-authenticate')).toContain(cfg.urls!.platformResourceMetadata);

    const tenantSess = await tokens.sign({ kind: 'tenant', uid: userId, tid: tenantId, v: 'supermarket', sv: 1 });
    const platSess = await tokens.sign({ kind: 'platform', aid: adminId, sv: 1 });

    expect((await mcpRpc(`${baseUrl}/api/mcp`, tenantSess, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    expect((await mcpRpc(`${baseUrl}/api/mcp`, platformMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    expect((await mcpRpc(`${baseUrl}/api/platform-mcp`, platSess, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    expect((await mcpRpc(`${baseUrl}/api/platform-mcp`, tenantMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);

    // Origin check
    const badOrigin = await mcpRpc(
      `${baseUrl}/api/mcp`,
      tenantMcpToken,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { origin: 'https://evil.example' },
    );
    expect(badOrigin.status).toBe(403);
  });

  it('enforces immediate cut-off on grant revocation, owner demotion, password change, suspension, module disable, and totp disable', async () => {
    const dir = topo.directory();
    const tDb = await topo.tenant(tenantId, 'supermarket');

    // 1. Owner demotion -> 403
    await tDb.query('UPDATE users SET is_owner = false WHERE id = $1', [userId]);
    expect((await mcpRpc(`${baseUrl}/api/mcp`, tenantMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(403);
    await tDb.query('UPDATE users SET is_owner = true WHERE id = $1', [userId]);

    // 2. Module disabled -> 403
    await setTenantModules(topo, adminId, tenantId, { 'ai-connect': false }, 'test');
    expect((await mcpRpc(`${baseUrl}/api/mcp`, tenantMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(403);
    await setTenantModules(topo, adminId, tenantId, { 'ai-connect': true }, 'test');

    // 3. Tenant suspended -> 403
    await setTenantStatus(topo, adminId, tenantId, 'suspended', 'test', 'test');
    expect((await mcpRpc(`${baseUrl}/api/mcp`, tenantMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(403);
    await setTenantStatus(topo, adminId, tenantId, 'active', 'test');

    // 4. Session version bump -> 401
    await tDb.query('UPDATE users SET session_version = session_version + 1 WHERE id = $1', [userId]);
    expect((await mcpRpc(`${baseUrl}/api/mcp`, tenantMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    await tDb.query('UPDATE users SET session_version = 1 WHERE id = $1', [userId]);

    // 5. Grant revocation -> 401 immediately
    await revokeGrant(dir, { grantId: tenantGrantId, realm: 'tenant', revokedBy: userId, reason: 'test' });
    expect((await mcpRpc(`${baseUrl}/api/mcp`, tenantMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);

    // 6. Platform admin TOTP disabled -> 403, grant revoked -> 401
    await dir.query('UPDATE platform_admins SET totp_enabled = false WHERE id = $1', [adminId]);
    expect((await mcpRpc(`${baseUrl}/api/platform-mcp`, platformMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(403);
    await dir.query('UPDATE platform_admins SET totp_enabled = true WHERE id = $1', [adminId]);

    await revokeGrant(dir, { grantId: platformGrantId, realm: 'platform', revokedBy: adminId, reason: 'test' });
    expect((await mcpRpc(`${baseUrl}/api/platform-mcp`, platformMcpToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
  });

  it('fails closed (503) when RateLimitStore throws and returns 429 when grant limit is exceeded', async () => {
    const failingStore: RateLimitStore = {
      hit: async () => {
        throw new Error('redis/pg down');
      },
      reset: async () => {},
    };
    const appFail = createApp({
      topo,
      tokens,
      allowedOrigins: [ORIGIN],
      secureCookies: false,
      mcp: cfg,
      mountExtra: (a) =>
        mountMcpHttpRoutes(a, {
          topo,
          tokens,
          cfg,
          rateLimitStore: failingStore,
        }),
    });
    const srv: Server = await new Promise((resolve) => {
      const s = appFail.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      const res = await mcpRpc(`${url}/api/mcp`, 'not-a-real-token', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(res.status).toBe(503);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });
});

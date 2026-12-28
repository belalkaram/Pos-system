import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgliteCluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { TokenService } from '../auth/tokens';
import { createApp } from '../http/app';
import { bootstrapPlatform, createPlatformAdmin } from '../platform/bootstrap';
import { createTenant } from '../platform/provisioning';
import { loadMcpConfig } from './config';
import { mountMcpHttpRoutes } from './http';
import { createGrant } from './oauth/grants';

const SECRET = 'test-secret-that-is-at-least-32-characters-long';
const ORIGIN = 'http://app.test';
const ADMIN = { email: 'root@platform.test', name: 'Root', password: 'Platform-Pass-2026' };
const OWNER_PW = 'Owner-Pass-2026!';

const CANARY_A = 'CANARY_ALPHA_STORE_A_9911';
const CANARY_B = 'CANARY_BETA_STORE_B_8822';
const CANARY_C = 'CANARY_GAMMA_STORE_C_7733';

async function rpc(url: string, token: string, body: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      const dataLine = text.split(/\r?\n/).find((line) => line.startsWith('data:'));
      if (dataLine) parsed = JSON.parse(dataLine.slice(5).trim());
    }
  }
  return { status: res.status, body: parsed };
}

function buildToolArgs(toolName: string, recordId: string): Record<string, unknown> {
  switch (toolName) {
    case 'describe_data_source':
    case 'query_records':
      return { source: 'customers' };
    case 'aggregate_records':
      return { source: 'customers', op: 'count' };
    case 'get_record':
      return { source: 'customers', id: recordId };
    case 'search_store':
      return { query: 'CANARY' };
    case 'party_statement':
      return { partyType: 'customer', partyId: recordId };
    default:
      return {};
  }
}

describe('MCP Multi-Tenant Isolation (§11-أ)', () => {
  let topo: Topology;
  let tokens: TokenService;
  let server: Server;
  let baseUrl: string;

  let tenantA: string;
  let tenantB: string;
  let tenantC: string;
  let userA: string;
  let userB: string;
  let grantA: string;
  let tokenA: string;
  let tokenB: string;
  let customerBId: string;

  const cfg = loadMcpConfig(
    {
      NODE_ENV: 'test',
      MCP_ENABLED: 'true',
      PLATFORM_MCP_ENABLED: 'true',
      PUBLIC_URL: 'https://app.test',
    },
    { allowedOrigins: [ORIGIN] },
  );

  beforeAll(async () => {
    const main = await pgliteCluster('main');
    topo = new Topology({ clusters: { main }, prefix: 'iso_test_', maxTenantPools: 3 });
    await bootstrapPlatform(topo);
    await createPlatformAdmin(topo, ADMIN);
    tokens = new TokenService(SECRET);

    // Two supermarket stores (A, B) and one restaurant store (C), all with owner username 'owner'
    const a = await createTenant(
      topo,
      {
        vertical: 'supermarket',
        slug: 'iso-a',
        name: `Alpha ${CANARY_A}`,
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner', displayName: 'Owner A', password: OWNER_PW, mustChangePassword: false },
      },
      'test',
    );
    const b = await createTenant(
      topo,
      {
        vertical: 'supermarket',
        slug: 'iso-b',
        name: `Beta ${CANARY_B}`,
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner', displayName: 'Owner B', password: OWNER_PW, mustChangePassword: false },
      },
      'test',
    );
    const c = await createTenant(
      topo,
      {
        vertical: 'restaurant',
        slug: 'iso-c',
        name: `Gamma ${CANARY_C}`,
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner', displayName: 'Owner C', password: OWNER_PW, mustChangePassword: false },
      },
      'test',
    );

    tenantA = a.tenantId;
    tenantB = b.tenantId;
    tenantC = c.tenantId;

    const dbA = await topo.tenant(tenantA, 'supermarket');
    const dbB = await topo.tenant(tenantB, 'supermarket');
    const dbC = await topo.tenant(tenantC, 'restaurant');

    userA = (await dbA.query<{ id: string }>('SELECT id FROM users WHERE is_owner = true LIMIT 1')).rows[0].id;
    userB = (await dbB.query<{ id: string }>('SELECT id FROM users WHERE is_owner = true LIMIT 1')).rows[0].id;

    // Seed canary customers & items in each store
    const custAId = randomUUID();
    customerBId = randomUUID();
    const custCId = randomUUID();

    await dbA.query('INSERT INTO customers (id, name, phone, balance) VALUES ($1, $2, $3, 1000)', [
      custAId,
      `Cust ${CANARY_A}`,
      '0500000001',
    ]);
    await dbB.query('INSERT INTO customers (id, name, phone, balance) VALUES ($1, $2, $3, 2000)', [
      customerBId,
      `Cust ${CANARY_B}`,
      '0500000002',
    ]);
    await dbC.query('INSERT INTO customers (id, name, phone, balance) VALUES ($1, $2, $3, 3000)', [
      custCId,
      `Cust ${CANARY_C}`,
      '0500000003',
    ]);

    const dir = topo.directory();
    const gA = await createGrant(dir, {
      realm: 'tenant',
      tenantId: tenantA,
      vertical: 'supermarket',
      userId: userA,
      clientId: 'iso-client-a',
      clientName: 'Claude A',
      scope: 'erp:read erp:hr erp:contacts',
      sessionVersion: 1,
    });
    const gB = await createGrant(dir, {
      realm: 'tenant',
      tenantId: tenantB,
      vertical: 'supermarket',
      userId: userB,
      clientId: 'iso-client-b',
      clientName: 'Claude B',
      scope: 'erp:read erp:hr erp:contacts',
      sessionVersion: 1,
    });
    grantA = gA.id;

    tokenA = await tokens.signMcpTenant(
      { gid: gA.id, uid: userA, tid: tenantA, v: 'supermarket', sv: 1, scope: gA.scope },
      cfg.urls!.tenantResource,
    );
    tokenB = await tokens.signMcpTenant(
      { gid: gB.id, uid: userB, tid: tenantB, v: 'supermarket', sv: 1, scope: gB.scope },
      cfg.urls!.tenantResource,
    );

    const app = createApp({
      topo,
      tokens,
      allowedOrigins: [ORIGIN],
      secureCookies: false,
      loginRateLimit: 1000,
      mcp: cfg,
      mountExtra: (appInst) =>
        mountMcpHttpRoutes(appInst, {
          topo,
          tokens,
          cfg,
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

  it('dynamically invokes EVERY tool from tools/list with Store A token and asserts zero B/C canaries and zero tenant/store inputs', async () => {
    const listRes = await rpc(`${baseUrl}/api/mcp`, tokenA, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    });
    expect(listRes.status).toBe(200);
    const tools: Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }> =
      listRes.body.result.tools;
    expect(tools.length).toBeGreaterThanOrEqual(20);

    // Assert no tool accepts tenant/store/tenantId/store_id as input (S1)
    for (const tool of tools) {
      const props = Object.keys(tool.inputSchema?.properties ?? {});
      for (const p of props) {
        expect(p.toLowerCase()).not.toMatch(/tenant|store_id|storeid/);
      }
    }

    // Invoke every registered tool with Store A's token
    for (let i = 0; i < tools.length; i++) {
      const tool = tools[i];
      const args = buildToolArgs(tool.name, customerBId);
      const res = await rpc(`${baseUrl}/api/mcp`, tokenA, {
        jsonrpc: '2.0',
        id: 100 + i,
        method: 'tools/call',
        params: { name: tool.name, arguments: args },
      });
      expect(res.status).toBe(200);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain(CANARY_B);
      expect(serialized).not.toContain(CANARY_C);
    }

    // Explicit get_record for Store B's customer ID using Store A's token -> not found
    const getB = await rpc(`${baseUrl}/api/mcp`, tokenA, {
      jsonrpc: '2.0',
      id: 999,
      method: 'tools/call',
      params: { name: 'get_record', arguments: { source: 'customers', id: customerBId } },
    });
    expect(getB.status).toBe(200);
    expect(getB.body.result.isError).toBe(true);
    expect(JSON.stringify(getB.body)).not.toContain(CANARY_B);
  });

  it('rejects tampered tid or cross-store grant/token mismatch with 401', async () => {
    // Tampered tid
    const parts = tokenA.split('.');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    payload.tid = tenantB;
    const tampered = `${parts[0]}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${parts[2]}`;
    expect((await rpc(`${baseUrl}/api/mcp`, tampered, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);

    // Validly signed token with grantA + tenantB tid -> 401 (grant belongs to A)
    const mismatched = await tokens.signMcpTenant(
      { gid: grantA, uid: userB, tid: tenantB, v: 'supermarket', sv: 1, scope: 'erp:read' },
      cfg.urls!.tenantResource,
    );
    expect((await rpc(`${baseUrl}/api/mcp`, mismatched, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
  });

  it('handles 50 concurrent requests across Store A and Store B with maxTenantPools: 3 without cross-contamination', async () => {
    const tasks = Array.from({ length: 50 }, (_, i) => {
      const isA = i % 2 === 0;
      const token = isA ? tokenA : tokenB;
      return rpc(`${baseUrl}/api/mcp`, token, {
        jsonrpc: '2.0',
        id: 1000 + i,
        method: 'tools/call',
        params: { name: 'query_records', arguments: { source: 'customers' } },
      }).then((r) => ({ isA, r }));
    });

    const results = await Promise.all(tasks);
    for (const { isA, r } of results) {
      expect(r.status).toBe(200);
      const text = JSON.stringify(r.body);
      if (isA) {
        expect(text).toContain(CANARY_A);
        expect(text).not.toContain(CANARY_B);
      } else {
        expect(text).toContain(CANARY_B);
        expect(text).not.toContain(CANARY_A);
      }
    }
  });

  it('ensures tenant MCP source files never import from server/mcp/platform/', () => {
    const mcpDir = __dirname;
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const out: string[] = [];
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === 'platform') continue;
          out.push(...walk(full));
        } else if (e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) {
          out.push(full);
        }
      }
      return out;
    };

    const platformMcpDir = path.join(mcpDir, 'platform') + path.sep;
    const importRe = /(?:from|import)\s+['"](\.[^'"]+)['"]/g;
    for (const file of walk(mcpDir)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const m of content.matchAll(importRe)) {
        const resolved = path.resolve(path.dirname(file), m[1]);
        expect(resolved.startsWith(platformMcpDir)).toBe(false);
      }
    }
  });
});

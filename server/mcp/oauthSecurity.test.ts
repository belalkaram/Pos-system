// Regression tests for the independent review: client ownership, session binding, refresh rotation, and IP limits.
import { createHash, createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TokenService } from '../auth/tokens';
import { pgliteCluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { createApp } from '../http/app';
import { bootstrapPlatform, createPlatformAdmin } from '../platform/bootstrap';
import { createTenant } from '../platform/provisioning';
import { setTenantModules } from '../platform/tenants';
import { loadMcpConfig, MCP_LIMITS } from './config';
import { cleanupExpiredOauth } from './oauth/cleanup';
import { createGrant, issueRefreshToken } from './oauth/grants';

const SECRET = 'test-secret-that-is-at-least-32-characters-long';
const ORIGIN = 'http://app.test';
const ADMIN = { email: 'root@platform.test', name: 'Root', password: 'Platform-Pass-2026' };
const PW = 'Owner-Pass-2026!';
const VERIFIER = 'verifier-that-is-at-least-43-characters-long-12345';
const CHALLENGE = createHash('sha256').update(VERIFIER, 'ascii').digest('base64url');
const REDIRECT = 'https://tool.example/cb';

type Session = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;

describe('MCP OAuth security regressions', () => {
  let topo: Topology;
  let server: Server;
  let base: string;
  let adminId: string;
  const tenantIds: Record<string, string> = {};
  const tokens = new TokenService(SECRET);
  const cfg = loadMcpConfig(
    { NODE_ENV: 'test', MCP_ENABLED: 'true', PLATFORM_MCP_ENABLED: 'true', PUBLIC_URL: 'https://app.test' },
    { allowedOrigins: [ORIGIN] },
  );

  function session(): Session {
    let cookie = '';
    return async (method, path, body) => {
      const res = await fetch(base + path, {
        method,
        headers: { 'content-type': 'application/json', origin: ORIGIN, ...(cookie ? { cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
  }

  async function owner(slug: string, password = PW): Promise<Session> {
    const s = session();
    expect((await s('POST', '/api/auth/login', { tenant: slug, username: 'owner1', password })).status).toBe(200);
    return s;
  }

  async function authorize(clientId: string, resource = cfg.urls!.tenantResource, redirectUri = REDIRECT) {
    const qs = new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
      code_challenge: CHALLENGE, code_challenge_method: 'S256', resource,
    });
    const res = await fetch(`${base}/api/oauth/authorize?${qs}`, { redirect: 'manual' });
    const loc = res.headers.get('location');
    return { status: res.status, requestId: loc ? new URL(loc.replace('/#/', '/')).searchParams.get('request')! : '' };
  }

  async function token(params: Record<string, string>) {
    const res = await fetch(`${base}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  async function mcp(path: string, accessToken: string) {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    await res.text();
    return res.status;
  }

  async function manualClient(s: Session, name = 'Claude') {
    const res = await s('POST', '/api/mcp-connect/clients', { name, redirectUris: [REDIRECT] });
    expect(res.status).toBe(201);
    return { rowId: res.body.client.id as string, id: res.body.client.clientId as string, secret: res.body.clientSecret as string };
  }

  async function connect(s: Session, client: { id: string; secret: string }, password = PW) {
    const { requestId } = await authorize(client.id);
    const ok = await s('POST', `/api/mcp-connect/requests/${requestId}/approve`, { password, scopes: ['erp:read'] });
    expect(ok.status).toBe(200);
    const code = new URL(ok.body.redirectTo).searchParams.get('code')!;
    const tok = await token({
      grant_type: 'authorization_code', client_id: client.id, client_secret: client.secret,
      code, redirect_uri: REDIRECT, code_verifier: VERIFIER,
    });
    expect(tok.status).toBe(200);
    return { access: tok.body.access_token as string, refresh: tok.body.refresh_token as string };
  }

  beforeAll(async () => {
    topo = new Topology({ clusters: { main: await pgliteCluster('main') }, prefix: 'oauthsec_', maxTenantPools: 4 });
    await bootstrapPlatform(topo);
    await createPlatformAdmin(topo, ADMIN);
    adminId = (await topo.directory().query<{ id: string }>('SELECT id FROM platform_admins LIMIT 1')).rows[0].id;
    for (const slug of ['shop-a', 'shop-b']) {
      const t = await createTenant(topo, {
        vertical: 'supermarket', slug, name: slug, planId: 'pro', status: 'active',
        owner: { username: 'owner1', displayName: 'Owner One', password: PW, mustChangePassword: false },
      }, 'test');
      tenantIds[slug] = t.tenantId;
      await setTenantModules(topo, adminId, t.tenantId, { 'ai-connect': true });
    }
    const app = createApp({
      topo, tokens, allowedOrigins: [ORIGIN], secureCookies: false, loginRateLimit: 1000, mcp: cfg,
    });
    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await topo.close();
  });

  describe('manual client ownership', () => {
    it("refuses another store's manual client on view, approve and deny, and creates no grant", async () => {
      const attacker = await owner('shop-a');
      const victim = await owner('shop-b');
      const client = await manualClient(attacker);
      const { requestId } = await authorize(client.id);

      for (const [method, path, body] of [
        ['GET', '', undefined],
        ['POST', '/approve', { password: PW, scopes: ['erp:read'] }],
        ['POST', '/deny', {}],
      ] as const) {
        const res = await victim(method, `/api/mcp-connect/requests/${requestId}${path}`, body);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('CLIENT_NOT_ALLOWED');
      }
      const { rows } = await topo.directory().query('SELECT 1 FROM mcp_grants WHERE tenant_id = $1', [tenantIds['shop-b']]);
      expect(rows).toHaveLength(0);

      // the store that created it still can, and sees where the data goes
      const view = await attacker('GET', `/api/mcp-connect/requests/${requestId}`);
      expect(view.status).toBe(200);
      expect(view.body).toMatchObject({ clientKind: 'manual', redirectHost: 'tool.example' });
    });

    it('refuses a refresh when the client no longer belongs to the grant store', async () => {
      const a = await owner('shop-a');
      const client = await manualClient(a, 'Moved');
      const t = await connect(a, client);
      await topo.directory().query('UPDATE mcp_clients SET tenant_id = $2 WHERE client_id = $1', [client.id, tenantIds['shop-b']]);
      const res = await token({ grant_type: 'refresh_token', client_id: client.id, client_secret: client.secret, refresh_token: t.refresh });
      expect(res.status).toBe(400);
      expect(await mcp('/api/mcp', t.access)).toBe(401);
    });

    it('keeps store clients off the platform realm, audits create/delete, and caps the count', async () => {
      const a = await owner('shop-a');
      const client = await manualClient(a, 'Audited');
      expect((await authorize(client.id, cfg.urls!.platformResource)).status).toBe(400);
      expect((await a('DELETE', `/api/mcp-connect/clients/${client.rowId}`)).status).toBe(200);
      const db = await topo.tenant(tenantIds['shop-a'], 'supermarket');
      const { rows } = await db.query<{ action: string }>('SELECT action FROM audit_log WHERE record_id = $1 ORDER BY id', [client.rowId]);
      expect(rows.map((r) => r.action)).toEqual(['mcp.client.created', 'mcp.client.deleted']);

      const b = await owner('shop-b');
      await topo.directory().query('DELETE FROM mcp_clients WHERE tenant_id = $1', [tenantIds['shop-b']]);
      for (let i = 0; i < MCP_LIMITS.maxManualClientsPerOwner; i++) await manualClient(b, `C${i}`);
      const over = await b('POST', '/api/mcp-connect/clients', { name: 'over', redirectUris: [REDIRECT] });
      expect(over.status).toBe(409);
      expect(over.body.error.code).toBe('MAX_CLIENTS_REACHED');
      await topo.directory().query('DELETE FROM mcp_clients WHERE tenant_id = $1', [tenantIds['shop-b']]);
    });
  });

  describe('password change ends the connection', () => {
    const NEW_PW = 'Brand-New-Pass-2027!';

    it('store owner: old access token 401, refresh 400, grant revoked', async () => {
      const a = await owner('shop-a');
      const client = await manualClient(a, 'PwChange');
      const viaRefresh = await connect(a, client);
      const viaAccess = await connect(a, client);
      expect(await mcp('/api/mcp', viaRefresh.access)).toBe(200);
      expect((await a('POST', '/api/me/password', { oldPassword: PW, newPassword: NEW_PW })).status).toBe(200);

      const creds = { grant_type: 'refresh_token', client_id: client.id, client_secret: client.secret };
      const refreshed = await token({ ...creds, refresh_token: viaRefresh.refresh });
      expect(refreshed.status).toBe(400);
      expect(refreshed.body.error).toBe('invalid_grant');
      expect(await mcp('/api/mcp', viaAccess.access)).toBe(401);
      expect((await token({ ...creds, refresh_token: viaAccess.refresh })).status).toBe(400);
      const { rows } = await topo.directory().query(
        "SELECT 1 FROM mcp_grants WHERE client_id = $1 AND revoke_reason = 'session_changed'", [client.id]);
      expect(rows).toHaveLength(2);

      const again = await connect(await owner('shop-a', NEW_PW), client, NEW_PW);
      expect(await mcp('/api/mcp', again.access)).toBe(200);
      // a grant from before the session_version column counts as ended
      await topo.directory().query('UPDATE mcp_grants SET session_version = NULL WHERE client_id = $1', [client.id]);
      expect(await mcp('/api/mcp', again.access)).toBe(401);
      expect((await token({ ...creds, refresh_token: again.refresh })).status).toBe(400);

      const back = await owner('shop-a', NEW_PW);
      expect((await back('POST', '/api/me/password', { oldPassword: NEW_PW, newPassword: PW })).status).toBe(200);
    });

    it('platform admin: refresh and access both stop', async () => {
      const dir = topo.directory();
      await dir.query('UPDATE platform_admins SET totp_enabled = true WHERE id = $1', [adminId]);
      const { rows: clientRows } = await dir.query<{ client_id: string }>(
        `INSERT INTO mcp_clients (kind, client_id, name, redirect_uris) VALUES ('dcr', 'dcr_platform', 'P', '["https://claude.ai/cb"]'::jsonb) RETURNING client_id`);
      const clientId = clientRows[0].client_id;
      const grant = await createGrant(dir, { realm: 'platform', adminId, clientId, clientName: 'P', scope: 'platform:read', sessionVersion: 1 });
      const refresh = await issueRefreshToken(dir, grant.id, grant.expires_at);
      const first = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refresh });
      expect(first.status).toBe(200);
      expect(await mcp('/api/platform-mcp', first.body.access_token)).toBe(200);
      await dir.query('UPDATE platform_admins SET session_version = session_version + 1 WHERE id = $1', [adminId]);
      expect((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: first.body.refresh_token })).status).toBe(400);
      expect(await mcp('/api/platform-mcp', first.body.access_token)).toBe(401);
    });
  });

  it('deletes expired requests, codes and refresh tokens, and keeps live and just-expired ones (C5)', async () => {
    const dir = topo.directory();
    const { id: grantId } = await createGrant(dir, {
      realm: 'platform', adminId, clientId: 'cleanup-client', clientName: 'x', scope: 'platform:read', sessionVersion: 1,
    });
    for (const [name, days] of [['old', -30], ['recent', -0.5], ['live', 1]] as const) {
      const at = [name, days];
      await dir.query(
        `INSERT INTO mcp_auth_requests (client_id, client_name, redirect_uri, scope, resource, realm, code_challenge, expires_at)
         VALUES ('cleanup', $1, 'https://x', 's', 'r', 'tenant', 'c', now() + $2::float8 * interval '1 day')`, at);
      await dir.query(
        `INSERT INTO mcp_codes (code_hash, grant_id, client_id, redirect_uri, resource, code_challenge, expires_at)
         VALUES ($1, '${grantId}', 'cleanup', 'https://x', 'r', 'c', now() + $2::float8 * interval '1 day')`, at);
      await dir.query(
        `INSERT INTO mcp_refresh_tokens (token_hash, grant_id, expires_at)
         VALUES ($1, '${grantId}', now() + $2::float8 * interval '1 day')`, at);
    }
    expect(await cleanupExpiredOauth(dir)).toMatchObject({ authRequests: 1, codes: 1, refreshTokens: 1 });
    const left = async (sql: string) => (await dir.query<{ n: string }>(sql)).rows.map((r) => r.n).sort();
    expect(await left(`SELECT client_name AS n FROM mcp_auth_requests WHERE client_id = 'cleanup'`)).toEqual(['live', 'recent']);
    expect(await left(`SELECT code_hash AS n FROM mcp_codes WHERE client_id = 'cleanup'`)).toEqual(['live', 'recent']);
    expect(await left(`SELECT token_hash AS n FROM mcp_refresh_tokens WHERE grant_id = '${grantId}'`)).toEqual(['live', 'recent']);
    expect((await dir.query('SELECT 1 FROM mcp_grants WHERE id = $1', [grantId])).rows).toHaveLength(1);
  });

  it('allows one manual metrics refresh per 10 minutes (C3)', async () => {
    await topo.directory().query('UPDATE platform_admins SET totp_enabled = false WHERE id = $1', [adminId]); // set by an earlier test
    const admin = session();
    expect((await admin('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);
    const first = await admin('POST', '/api/platform/mcp-connect/metrics/refresh');
    expect([first.status, first.body.result.skipped]).toEqual([200, false]);
    const second = await admin('POST', '/api/platform/mcp-connect/metrics/refresh');
    expect([second.status, second.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect(second.body.error.message).toContain('10');
  });

  describe('shared provider IP', () => {
    it('never blocks genuine clients, and answers 429 to repeated guesses', async () => {
      const dir = topo.directory();
      await dir.query(`INSERT INTO mcp_clients (kind, client_id, name, redirect_uris) VALUES ('dcr', 'dcr_shared', 'S', '["https://claude.ai/cb"]'::jsonb)`);
      const uid = (slug: string) => topo.tenant(tenantIds[slug], 'supermarket').then(async (db) =>
        (await db.query<{ id: string; session_version: number }>('SELECT id, session_version FROM users WHERE is_owner')).rows[0]);
      const users = { 'shop-a': await uid('shop-a'), 'shop-b': await uid('shop-b') };
      const refresh = async (raw: string) => token({ grant_type: 'refresh_token', client_id: 'dcr_shared', refresh_token: raw });
      const newRefresh = async (slug: 'shop-a' | 'shop-b') => {
        const g = await createGrant(dir, {
          realm: 'tenant', tenantId: tenantIds[slug], vertical: 'supermarket', userId: users[slug].id,
          clientId: 'dcr_shared', clientName: 'S', scope: 'erp:read', sessionVersion: users[slug].session_version,
        });
        return { grantId: g.id, raw: await issueRefreshToken(dir, g.id, g.expires_at) };
      };

      let ok = 0;
      const held = { 'shop-a': await newRefresh('shop-a'), 'shop-b': await newRefresh('shop-b') };
      for (let i = 0; i < 100; i++) {
        const slug = i % 2 ? 'shop-a' : 'shop-b';
        const res = await refresh(held[slug].raw);
        if (res.status === 200) { ok++; held[slug].raw = res.body.refresh_token; }
      }
      expect(ok).toBe(100);

      // genuine but expired access tokens keep getting 401 (which tells the client to refresh), never 429
      const expired = await new SignJWT({ gid: held['shop-a'].grantId, uid: users['shop-a'].id, tid: tenantIds['shop-a'], v: 'supermarket', sv: 1, scope: 'erp:read' })
        .setProtectedHeader({ alg: 'HS256' }).setIssuer('smart-erp').setAudience(cfg.urls!.tenantResource)
        .setIssuedAt(1).setExpirationTime(2)
        .sign(new Uint8Array(createHmac('sha256', SECRET).update('mcp-access-v1').digest()));
      for (let i = 0; i < 70; i++) expect(await mcp('/api/mcp', expired)).toBe(401);

      const guesses: number[] = [];
      for (let i = 0; i < MCP_LIMITS.unauthRequestsPerIpPer15Min + 5; i++) guesses.push(await mcp('/api/mcp', `guess-${i}`));
      expect(guesses[0]).toBe(401);
      expect(guesses.at(-1)).toBe(429);
      const guessedRefresh: number[] = [];
      for (let i = 0; i < MCP_LIMITS.unauthRequestsPerIpPer15Min + 5; i++) guessedRefresh.push((await refresh(`guess-${i}`)).status);
      expect(guessedRefresh.at(-1)).toBe(429);

      // the address is now over the limit for failures, and real stores still work from it
      const still = await refresh(held['shop-b'].raw);
      expect(still.status).toBe(200);
      expect(await mcp('/api/mcp', still.body.access_token)).toBe(200);
      expect(await mcp('/api/mcp', expired)).toBe(401);
    });
  });
});

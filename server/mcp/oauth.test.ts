import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgliteCluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { TokenService } from '../auth/tokens';
import { codeAt, stepOf } from '../auth/totp';
import { createApp } from '../http/app';
import { bootstrapPlatform, createPlatformAdmin } from '../platform/bootstrap';
import { createTenant } from '../platform/provisioning';
import { loadMcpConfig } from './config';
import { mountMcpOauthAndConnect } from './oauth';
import type { FetchLike } from './oauth/clients';

const SECRET = 'test-secret-that-is-at-least-32-characters-long';
const ORIGIN = 'http://app.test';
const ADMIN = { email: 'root@platform.test', name: 'Root', password: 'Platform-Pass-2026' };
const OWNER_PW = 'Owner-Pass-2026!';
const STAFF_PW = 'Staff-Pass-2026!';

function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

function makeCookieClient(baseUrl: string) {
  let cookie = '';
  return {
    async request(method: string, path: string, body?: unknown, headers: Record<string, string | null> = {}) {
      const res = await fetch(baseUrl + path, {
        method,
        redirect: 'manual',
        headers: Object.fromEntries(
          Object.entries({
            'content-type': 'application/json',
            origin: ORIGIN,
            ...(cookie ? { cookie } : {}),
            ...headers,
          }).filter(([, v]) => v !== null),
        ) as Record<string, string>,
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        // keep text
      }
      return { status: res.status, body: parsed as any, headers: res.headers };
    },
  };
}

describe('MCP OAuth 2.1 + Connect Routes (§11-ب & §11-د)', () => {
  let topo: Topology;
  let tokens: TokenService;
  let server: Server;
  let baseUrl: string;
  let tenantId: string;
  let staffUserId: string;
  let cimdCalls: Array<{ url: string; redirect?: RequestRedirect }> = [];

  const cfg = loadMcpConfig({
    NODE_ENV: 'test',
    MCP_ENABLED: 'true',
    PLATFORM_MCP_ENABLED: 'true',
    PUBLIC_URL: 'https://app.test',
  });

  const mockFetch: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    cimdCalls.push({ url, redirect: init?.redirect });

    if (url === 'https://claude.ai/oauth/client.json') {
      return new Response(
        JSON.stringify({
          client_id: 'https://claude.ai/oauth/client.json',
          client_name: 'Claude CIMD',
          redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url === 'https://chatgpt.com/bad-id.json') {
      return new Response(
        JSON.stringify({
          client_id: 'https://chatgpt.com/other.json',
          client_name: 'Mismatch',
          redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url === 'https://chatgpt.com/huge.json') {
      return new Response('x'.repeat(70 * 1024), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  beforeAll(async () => {
    const main = await pgliteCluster('main');
    topo = new Topology({ clusters: { main }, prefix: 'oauth_test_', maxTenantPools: 3 });
    await bootstrapPlatform(topo);
    await createPlatformAdmin(topo, ADMIN);
    tokens = new TokenService(SECRET);

    const created = await createTenant(
      topo,
      {
        vertical: 'supermarket',
        slug: 'myshop',
        name: 'My Shop',
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner1', displayName: 'Owner One', password: OWNER_PW, mustChangePassword: false },
      },
      'test',
    );
    tenantId = created.tenantId;

    // Create a non-owner user with the built-in superuser role (S3 check!)
    const tDb = await topo.tenant(tenantId, 'supermarket');
    const { hashPassword } = await import('../auth/passwords');
    const staffRes = await tDb.query<{ id: string }>(
      `INSERT INTO users (username, display_name, password_hash, is_owner, must_change_password)
       VALUES ('staff_super', 'Staff Superuser', $1, false, false)
       RETURNING id`,
      [await hashPassword(STAFF_PW)],
    );
    staffUserId = staffRes.rows[0].id;
    const roleRes = await tDb.query<{ id: string }>('SELECT id FROM roles WHERE superuser = true LIMIT 1');
    if (roleRes.rows[0]) {
      await tDb.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [staffUserId, roleRes.rows[0].id]);
    }

    const app = createApp({
      topo,
      tokens,
      allowedOrigins: [ORIGIN],
      secureCookies: false,
      loginRateLimit: 1000,
      mcp: cfg,
      mountExtra: (a) =>
        mountMcpOauthAndConnect(a, {
          topo,
          tokens,
          cfg,
          unauthRateLimitMax: 1000,
          passwordRateLimitMax: 1000,
          fetchFn: mockFetch,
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

  it('serves RFC 9728 and RFC 8414 metadata', async () => {
    const resMeta = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/api/mcp`);
    expect(resMeta.status).toBe(200);
    const body = await resMeta.json();
    expect(body.resource).toBe('https://app.test/api/mcp');
    expect(body.authorization_servers).toEqual(['https://app.test']);

    const platMeta = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/api/platform-mcp`);
    expect(platMeta.status).toBe(200);
    expect((await platMeta.json()).resource).toBe('https://app.test/api/platform-mcp');

    const asMeta = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    expect(asMeta.status).toBe(200);
    const asJson = await asMeta.json();
    expect(asJson.issuer).toBe('https://app.test');
    expect(asJson.code_challenge_methods_supported).toEqual(['S256']);
    expect(asJson.client_id_metadata_document_supported).toBe(true);
    expect(asJson.authorization_response_iss_parameter_supported).toBe(true);
  });

  it('enforces DCR redirect_uri allowlist and SSRF-safe CIMD', async () => {
    // Disallowed DCR redirect_uri
    const badDcr = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Evil', redirect_uris: ['https://evil.example/cb'] }),
    });
    expect(badDcr.status).toBe(400);
    expect((await badDcr.json()).error).toBe('invalid_redirect_uri');

    // Allowed DCR redirect_uri (Claude + loopback)
    const goodDcr = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Gemini CLI',
        redirect_uris: ['http://localhost:54321/oauth/callback'],
      }),
    });
    expect(goodDcr.status).toBe(201);
    const dcrClient = await goodDcr.json();
    expect(dcrClient.client_id).toMatch(/^mcp_dcr_/);

    // CIMD SSRF checks: internal/disallowed hosts NEVER trigger fetchFn
    cimdCalls = [];
    for (const badClientId of [
      'http://169.254.169.254/latest/meta-data',
      'https://127.0.0.1/meta.json',
      'https://evil.example/client.json',
    ]) {
      const r = await fetch(
        `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(badClientId)}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&response_type=code&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
        { redirect: 'manual' },
      );
      expect(r.status).toBe(400);
      expect(r.headers.get('location')).toBeNull();
    }
    expect(cimdCalls).toHaveLength(0);

    // CIMD mismatched client_id or >64KB rejected
    for (const badUrl of ['https://chatgpt.com/bad-id.json', 'https://chatgpt.com/huge.json']) {
      const r = await fetch(
        `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(badUrl)}&redirect_uri=${encodeURIComponent('https://chatgpt.com/connector_platform_oauth_redirect')}&response_type=code&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
        { redirect: 'manual' },
      );
      expect(r.status).toBe(400);
    }

    // Valid CIMD works with redirect: 'error'
    cimdCalls = [];
    const okCimd = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent('https://claude.ai/oauth/client.json')}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&response_type=code&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      { redirect: 'manual' },
    );
    expect(okCimd.status).toBe(302);
    expect(cimdCalls[0]).toEqual({ url: 'https://claude.ai/oauth/client.json', redirect: 'error' });
    expect(okCimd.headers.get('location')).toContain('/#/connect/authorize?request=');
  });

  it('rejects bad PKCE, redirect_uri, resource, and non-owner superuser (S2, S3)', async () => {
    const reg = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Loopback App',
        redirect_uris: ['http://localhost:4000/oauth/callback'],
      }),
    });
    const { client_id: clientId } = await reg.json();

    // Non-redirecting 400 on redirect_uri mismatch
    const badRedir = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&response_type=code&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      { redirect: 'manual' },
    );
    expect(badRedir.status).toBe(400);
    expect(badRedir.headers.get('location')).toBeNull();

    // Reject plain, short, or missing PKCE, and wrong resource
    for (const qs of [
      `code_challenge=${'a'.repeat(43)}&code_challenge_method=plain&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      `code_challenge=short&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      `code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&resource=${encodeURIComponent('https://app.test/wrong')}`,
    ]) {
      const r = await fetch(
        `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent('http://localhost:51111/oauth/callback')}&response_type=code&${qs}`,
        { redirect: 'manual' },
      );
      expect(r.status).toBe(400);
      expect(r.headers.get('location')).toBeNull();
    }

    // Valid authorize with different loopback port succeeds
    const authRes = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent('http://localhost:51111/oauth/callback')}&response_type=code&code_challenge=${s256('verifier-that-is-at-least-43-characters-long-12345')}&code_challenge_method=S256&state=xyz&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      { redirect: 'manual' },
    );
    expect(authRes.status).toBe(302);
    const reqId = new URL(authRes.headers.get('location')!.replace('/#/', '/')).searchParams.get('request')!;

    // Staff user with superuser role (is_owner=false) is rejected with 403 OWNER_ONLY
    const staffClient = makeCookieClient(baseUrl);
    expect((await staffClient.request('POST', '/api/auth/login', { tenant: 'myshop', username: 'staff_super', password: STAFF_PW })).status).toBe(200);
    expect((await staffClient.request('GET', '/api/mcp-connect/status')).status).toBe(403);
    expect((await staffClient.request('GET', `/api/mcp-connect/requests/${reqId}`)).status).toBe(403);
    expect((await staffClient.request('POST', `/api/mcp-connect/requests/${reqId}/approve`, { password: STAFF_PW, scopes: ['erp:read'] })).status).toBe(403);
  });

  it('completes full tenant OAuth flow, enforces PKCE/realm/revocation, and handles manual clients', async () => {
    const ownerClient = makeCookieClient(baseUrl);
    expect((await ownerClient.request('POST', '/api/auth/login', { tenant: 'myshop', username: 'owner1', password: OWNER_PW })).status).toBe(200);

    // Create manual client
    const manualRes = await ownerClient.request('POST', '/api/mcp-connect/clients', {
      name: 'Gemini Enterprise',
      redirectUris: ['https://vertexaisearch.cloud.google.com/oauth-redirect'],
    });
    expect(manualRes.status).toBe(201);
    const manualClientId = manualRes.body.client.clientId;
    const manualClientSecret = manualRes.body.clientSecret;
    expect(manualClientSecret).toBeTruthy();

    const verifier = 'my-super-secret-pkce-verifier-with-43-plus-characters';
    const redirectUri = 'https://vertexaisearch.cloud.google.com/oauth-redirect';
    const authRes = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(manualClientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${s256(verifier)}&code_challenge_method=S256&state=st1&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      { redirect: 'manual' },
    );
    expect(authRes.status).toBe(302);
    const reqId = new URL(authRes.headers.get('location')!.replace('/#/', '/')).searchParams.get('request')!;

    // Wrong password does not consume request
    const badPw = await ownerClient.request('POST', `/api/mcp-connect/requests/${reqId}/approve`, {
      password: 'WrongPassword!',
      scopes: ['erp:read'],
    });
    expect(badPw.status).toBe(401);

    // Correct password approves and returns redirectTo
    const okApprove = await ownerClient.request('POST', `/api/mcp-connect/requests/${reqId}/approve`, {
      password: OWNER_PW,
      scopes: ['erp:read', 'erp:hr'],
    });
    expect(okApprove.status).toBe(200);
    const redirectUrl = new URL(okApprove.body.redirectTo);
    expect(redirectUrl.searchParams.get('state')).toBe('st1');
    expect(redirectUrl.searchParams.get('iss')).toBe(cfg.urls!.issuer);
    const code = redirectUrl.searchParams.get('code')!;

    // Wrong client_secret -> 401
    const badSecret = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: manualClientId,
        client_secret: 'wrong',
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
    expect(badSecret.status).toBe(401);

    // Wrong PKCE verifier -> 400 (and consumes code)
    const badPkce = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${manualClientId}:${manualClientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: 'wrong-verifier-that-is-also-at-least-43-characters-long',
      }),
    });
    expect(badPkce.status).toBe(400);
    expect((await badPkce.json()).error).toBe('invalid_grant');

    // Authorize again for a clean token exchange + refresh test
    const authRes2 = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(manualClientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${s256(verifier)}&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      { redirect: 'manual' },
    );
    const reqId2 = new URL(authRes2.headers.get('location')!.replace('/#/', '/')).searchParams.get('request')!;
    const okApprove2 = await ownerClient.request('POST', `/api/mcp-connect/requests/${reqId2}/approve`, {
      password: OWNER_PW,
      scopes: ['erp:read'],
    });
    const code2 = new URL(okApprove2.body.redirectTo).searchParams.get('code')!;

    const tokRes = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${manualClientId}:${manualClientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code2,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
    expect(tokRes.status).toBe(200);
    expect(tokRes.headers.get('cache-control')).toBe('no-store');
    const tokBody = await tokRes.json();
    expect(await tokens.verifyMcpTenant(tokBody.access_token, cfg.urls!.tenantResource)).not.toBeNull();
    expect(await tokens.verifyMcpPlatform(tokBody.access_token, cfg.urls!.platformResource)).toBeNull();

    // Tenant refresh token NEVER issues a platform token even if platformResource is requested (§11-د)
    const crossRealmRefresh = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: manualClientId,
        client_secret: manualClientSecret,
        refresh_token: tokBody.refresh_token,
        resource: cfg.urls!.platformResource,
      }),
    });
    expect(crossRealmRefresh.status).toBe(400);
    expect((await crossRealmRefresh.json()).error).toBe('invalid_target');

    // Valid refresh succeeds
    const goodRefresh = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: manualClientId,
        client_secret: manualClientSecret,
        refresh_token: tokBody.refresh_token,
      }),
    });
    expect(goodRefresh.status).toBe(200);
    const refreshed = await goodRefresh.json();

    // Revoke via /api/oauth/revoke -> subsequent refresh fails immediately
    const revRes = await fetch(`${baseUrl}/api/oauth/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshed.refresh_token }),
    });
    expect(revRes.status).toBe(200);

    const afterRevoke = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: manualClientId,
        client_secret: manualClientSecret,
        refresh_token: refreshed.refresh_token,
      }),
    });
    expect(afterRevoke.status).toBe(400);
  });

  it('enforces platform 2FA on consent, realm isolation, and platform tenant oversight (§11-د)', async () => {
    const platClient = makeCookieClient(baseUrl);
    expect((await platClient.request('POST', '/api/platform/auth/login', ADMIN)).status).toBe(200);

    const reg = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Platform Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      }),
    });
    const { client_id: clientId } = await reg.json();
    const verifier = 'platform-pkce-verifier-with-43-plus-characters-12345';

    const authRes = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&response_type=code&code_challenge=${s256(verifier)}&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.platformResource)}`,
      { redirect: 'manual' },
    );
    expect(authRes.status).toBe(302);
    expect(authRes.headers.get('location')).toContain('/#/platform/connect?request=');
    const platReqId = new URL(authRes.headers.get('location')!.replace('/#/', '/')).searchParams.get('request')!;

    // Tenant session cannot view or approve platform request
    const ownerClient = makeCookieClient(baseUrl);
    expect((await ownerClient.request('POST', '/api/auth/login', { tenant: 'myshop', username: 'owner1', password: OWNER_PW })).status).toBe(200);
    expect((await ownerClient.request('GET', `/api/mcp-connect/requests/${platReqId}`)).status).toBe(403);
    expect((await ownerClient.request('POST', `/api/mcp-connect/requests/${platReqId}/approve`, { password: OWNER_PW, scopes: ['erp:read'] })).status).toBe(403);

    // Admin without 2FA enabled is rejected
    const no2fa = await platClient.request('POST', `/api/platform/mcp-connect/requests/${platReqId}/approve`, {
      password: ADMIN.password,
      code: '123456',
      scopes: ['platform:read'],
    });
    expect(no2fa.status).toBe(403);
    expect(no2fa.body.error.code).toBe('TOTP_SETUP_REQUIRED');

    // Enable 2FA for platform admin
    const start2fa = await platClient.request('POST', '/api/platform/me/2fa/setup', {});
    expect(start2fa.status).toBe(200);
    const totpSecret = start2fa.body.data.secret;
    const validTotp1 = codeAt(totpSecret, stepOf(Date.now()) - 1);
    expect((await platClient.request('POST', '/api/platform/me/2fa/enable', { code: validTotp1 })).status).toBe(200);

    // Wrong TOTP code rejected
    const badCode = await platClient.request('POST', `/api/platform/mcp-connect/requests/${platReqId}/approve`, {
      password: ADMIN.password,
      code: '000000',
      scopes: ['platform:read'],
    });
    expect(badCode.status).toBe(401);
    expect(badCode.body.error.code).toBe('TOTP_INVALID');

    // Fresh TOTP code approves platform consent
    const validTotp2 = codeAt(totpSecret, stepOf(Date.now()));
    const okPlat = await platClient.request('POST', `/api/platform/mcp-connect/requests/${platReqId}/approve`, {
      password: ADMIN.password,
      code: validTotp2,
      scopes: ['platform:read'],
    });
    expect(okPlat.status).toBe(200);
    const platCode = new URL(okPlat.body.redirectTo).searchParams.get('code')!;

    // Exchange for mcp-platform token
    const tokRes = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: platCode,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: verifier,
      }),
    });
    expect(tokRes.status).toBe(200);
    const tokBody = await tokRes.json();
    const verified = await tokens.verifyMcpPlatform(tokBody.access_token, cfg.urls!.platformResource);
    expect(verified).not.toBeNull();
    expect((verified as any).tid).toBeUndefined();
    expect(await tokens.verifyMcpTenant(tokBody.access_token, cfg.urls!.tenantResource)).toBeNull();

    // Platform oversight for tenant
    const oversight = await platClient.request('GET', `/api/platform/tenants/${tenantId}/mcp`);
    expect(oversight.status).toBe(200);
    expect(typeof oversight.body.activeGrants).toBe('number');

    const revokeAll = await platClient.request('POST', `/api/platform/tenants/${tenantId}/mcp/revoke-all`);
    expect(revokeAll.status).toBe(200);
    expect(revokeAll.body.ok).toBe(true);
  });

  it('does not rotate refresh token on wrong client_id or resource, and rejects disallowed cached CIMD', async () => {
    const dir = topo.directory();
    await dir.query(
      `INSERT INTO mcp_clients (kind, client_id, name, redirect_uris, auth_method)
       VALUES ('cimd', 'https://evil-removed.example/oauth.json', 'Removed CIMD', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, 'none')
       ON CONFLICT (client_id) DO NOTHING`,
    );
    const badCimdAuth = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent('https://evil-removed.example/oauth.json')}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&response_type=code&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256`,
      { redirect: 'manual' },
    );
    expect(badCimdAuth.status).toBe(400);

    // Issue a real manual client token and verify wrong client probe does not burn the refresh token
    const ownerClient = makeCookieClient(baseUrl);
    expect((await ownerClient.request('POST', '/api/auth/login', { tenant: 'myshop', username: 'owner1', password: OWNER_PW })).status).toBe(200);
    const man = await ownerClient.request('POST', '/api/mcp-connect/clients', {
      name: 'Probe Test',
      redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
    });
    expect(man.status).toBe(201);
    const c1Id = man.body.client.clientId;
    const c1Sec = man.body.clientSecret;

    const reg2 = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Other Client', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }),
    });
    const { client_id: c2Id } = await reg2.json();

    const verifier = 'probe-pkce-verifier-with-43-plus-characters-123456789';
    const authRes = await fetch(
      `${baseUrl}/api/oauth/authorize?client_id=${encodeURIComponent(c1Id)}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&response_type=code&code_challenge=${s256(verifier)}&code_challenge_method=S256&resource=${encodeURIComponent(cfg.urls!.tenantResource)}`,
      { redirect: 'manual' },
    );
    expect(authRes.status).toBe(302);
    const reqId = new URL(authRes.headers.get('location')!.replace('/#/', '/')).searchParams.get('request')!;
    const approved = await ownerClient.request('POST', `/api/mcp-connect/requests/${reqId}/approve`, {
      password: OWNER_PW,
      scopes: ['erp:read'],
    });
    const code = new URL(approved.body.redirectTo).searchParams.get('code')!;
    const tokRes = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: c1Id,
        client_secret: c1Sec,
        code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: verifier,
      }),
    });
    const tokBody = await tokRes.json();

    // Probe with wrong client_id -> 400, must NOT rotate or revoke c1's refresh token
    const probeWrongClient = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: c2Id,
        refresh_token: tokBody.refresh_token,
      }),
    });
    expect(probeWrongClient.status).toBe(400);

    // Probe with wrong resource -> 400, must NOT rotate c1's refresh token
    const probeWrongResource = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: c1Id,
        client_secret: c1Sec,
        refresh_token: tokBody.refresh_token,
        resource: cfg.urls!.platformResource,
      }),
    });
    expect(probeWrongResource.status).toBe(400);

    // Legitimate client can still use the original refresh_token!
    const validRefresh = await fetch(`${baseUrl}/api/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: c1Id,
        client_secret: c1Sec,
        refresh_token: tokBody.refresh_token,
      }),
    });
    expect(validRefresh.status).toBe(200);
  });
});

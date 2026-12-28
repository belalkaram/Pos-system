// Playwright E2E tests for M6 (Tenant AI Connect + OAuth Consent) and M9 (Platform AI Connect + Oversight).
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import { test, expect, type Page } from '@playwright/test';
import { hashPassword } from '../server/auth/passwords';
import { TokenService } from '../server/auth/tokens';
import { codeAt, stepOf } from '../server/auth/totp';
import { pgliteCluster } from '../server/db/cluster';
import { Topology } from '../server/db/topology';
import { createApp, WEB_CSP } from '../server/http/app';
import { loadMcpConfig } from '../server/mcp/config';
import { bootstrapPlatform, createPlatformAdmin } from '../server/platform/bootstrap';
import { enableTwoFactor, startTwoFactor } from '../server/platform/management';
import { createTenant } from '../server/platform/provisioning';

const SECRET = 'e2e-test-secret-that-is-at-least-32-chars';
const OWNER_PW = 'Owner-Pass-2026!';
const STAFF_PW = 'Staff-Pass-2026!';
const ADMIN = { email: 'admin@platform.test', name: 'Super Admin', password: 'Platform-Pass-2026!' };

function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') return reject(new Error('No port'));
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function loginStore(page: Page, store: string, username: string, password: string, baseUrl: string) {
  await page.goto(`${baseUrl}/#/login`);
  const inputs = page.locator('form input');
  await inputs.nth(2).waitFor();
  await inputs.nth(0).fill(store);
  await inputs.nth(1).fill(username);
  await inputs.nth(2).fill(password);
  await page.locator('form button:not([type="button"])').first().click();
  await page.waitForURL((u) => !u.hash.includes('/login'));
}

test.describe('MCP Connect & Platform AI Connect E2E (M6 + M9)', () => {
  let topo: Topology;
  let server: Server;
  let baseUrl: string;
  let tenantId: string;
  let totpSecret: string;

  test.beforeAll(async () => {
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const cfg = loadMcpConfig({
      NODE_ENV: 'test',
      MCP_ENABLED: 'true',
      PLATFORM_MCP_ENABLED: 'true',
      PUBLIC_URL: baseUrl,
    });

    const main = await pgliteCluster('main');
    topo = new Topology({ clusters: { main }, prefix: 'mcp_e2e_', maxTenantPools: 3 });
    await bootstrapPlatform(topo);
    await createPlatformAdmin(topo, ADMIN);
    const tokens = new TokenService(SECRET);
    const admRes = await topo.directory().query<{ id: string }>(
      'SELECT id FROM platform_admins WHERE email = $1',
      [ADMIN.email],
    );
    const adminId = admRes.rows[0].id;

    // Enable 2FA on the platform admin for Platform MCP approval (use -30s step so login & consent don't collide)
    const setup = await startTwoFactor(topo, tokens.box, adminId);
    totpSecret = setup.secret;
    await enableTwoFactor(topo, tokens.box, adminId, codeAt(totpSecret, stepOf(Date.now() - 30_000)));

    const created = await createTenant(
      topo,
      {
        vertical: 'supermarket',
        slug: 'e2e-shop',
        name: 'متجر التجربة',
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner', displayName: 'Owner', password: OWNER_PW, mustChangePassword: false },
      },
      'e2e',
    );
    tenantId = created.tenantId;

    // Create branch_manager and cashier non-owner users
    const tDb = await topo.tenant(tenantId, 'supermarket');
    for (const [uname, roleSlug] of [
      ['manager1', 'branch_manager'],
      ['cashier1', 'cashier'],
    ] as const) {
      const uRes = await tDb.query<{ id: string }>(
        `INSERT INTO users (username, display_name, password_hash, is_owner, must_change_password)
         VALUES ($1, $2, $3, false, false) RETURNING id`,
        [uname, uname, await hashPassword(STAFF_PW)],
      );
      const rRes = await tDb.query<{ id: string }>('SELECT id FROM roles WHERE slug = $1 LIMIT 1', [roleSlug]);
      if (rRes.rows[0]) {
        await tDb.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [uRes.rows[0].id, rRes.rows[0].id]);
      }
    }

    const app = createApp({
      topo,
      tokens,
      allowedOrigins: [baseUrl],
      secureCookies: false,
      loginRateLimit: 1000,
      mcp: cfg,
    });
    // Worktree lives under `.claude/`, which Express `send` rejects unless `dotfiles: 'allow'` is set.
    const distDir = path.resolve(__dirname, '../dist');
    app.use('/assets', express.static(path.join(distDir, 'assets'), { dotfiles: 'allow', index: false }));
    app.get(/^\/(?!api\/|\.well-known\/).*/, (req, res, next) => {
      if (req.path.includes('.')) return next();
      res.setHeader('Content-Security-Policy', WEB_CSP);
      res.sendFile(path.join(distDir, 'index.html'), { dotfiles: 'allow' }, (err) => {
        if (err) next(err);
      });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(port, '127.0.0.1', () => resolve());
    });
  });

  test.afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (topo) await topo.close();
  });

  test('Owner links via PKCE consent, creates manual client, and disconnects in /#/settings/ai-connect (AR desktop + EN mobile)', async ({
    page,
  }) => {
    // 1. Register DCR client and start /api/oauth/authorize
    const reg = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude E2E',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      }),
    });
    expect(reg.status).toBe(201);
    const { client_id } = (await reg.json()) as { client_id: string };

    const authParams = new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      scope: 'erp:read erp:hr erp:contacts',
      state: 'e2e-state-1',
      resource: `${baseUrl}/api/mcp`,
      code_challenge: s256('e2e-verifier-123456789012345678901234567890'),
      code_challenge_method: 'S256',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      if (!localStorage.getItem('app_language')) localStorage.setItem('app_language', 'ar');
    });

    // Intercept external callback so Playwright stays local
    let callbackUrl = '';
    await page.route('https://claude.ai/**', async (route) => {
      callbackUrl = route.request().url();
      await route.fulfill({ status: 200, body: 'OK' });
    });

    await page.goto(`${baseUrl}/api/oauth/authorize?${authParams.toString()}`);
    await page.waitForURL(/#\/connect\/authorize\?request=/);

    // Inline login as owner
    const loginInputs = page.locator('form input');
    await loginInputs.nth(0).fill('e2e-shop');
    await loginInputs.nth(1).fill('owner');
    await loginInputs.nth(2).fill(OWNER_PW);
    await page.locator('form button[type="submit"]').click();

    // Consent view appears
    await expect(page.getByText('Claude E2E')).toBeVisible();
    await expect(page.getByText(/ما تسأل عنه يُرسل/)).toBeVisible();
    await page.locator('input[type="password"]').fill(OWNER_PW);
    await page.locator('button[type="submit"]').click();

    await expect.poll(() => callbackUrl).toContain('https://claude.ai/api/mcp/auth_callback?code=');

    // 2. Navigate to /#/settings/ai-connect (AR desktop)
    await page.goto(`${baseUrl}/#/settings/ai-connect`);
    await expect(page.getByText(`${baseUrl}/api/mcp`)).toBeVisible();
    await expect(page.getByText('Claude E2E')).toBeVisible();

    // Create manual client in Advanced section
    await page.getByRole('button', { name: 'إظهار' }).click();
    await page.locator('input[placeholder*="Gemini"]').fill('Gemini E2E');
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText('Client Secret', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'تم الحفظ' }).click();

    // 3. Switch to EN + mobile viewport (375x812) and disconnect grant
    await page.evaluate(() => localStorage.setItem('app_language', 'en'));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(page.getByText('AI Connect (MCP)')).toBeVisible();
    await expect(page.getByText('Claude E2E')).toBeVisible();
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(page.getByText('No active connections yet.')).toBeVisible();
  });

  test('branch_manager and cashier are blocked from AI Connect UI, consent, and API (403)', async ({ page }) => {
    // Create a pending auth request for consent check
    const reg = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Staff Probe',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const authRes = await fetch(
      `${baseUrl}/api/oauth/authorize?` +
        new URLSearchParams({
          response_type: 'code',
          client_id,
          redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
          scope: 'erp:read',
          state: 's',
          resource: `${baseUrl}/api/mcp`,
          code_challenge: s256('staff-probe-verifier-12345678901234567890'),
          code_challenge_method: 'S256',
        }).toString(),
      { redirect: 'manual' },
    );
    const consentHash = new URL(authRes.headers.get('location')!, baseUrl).hash;

    for (const staffUser of ['manager1', 'cashier1']) {
      await page.context().clearCookies();
      await page.addInitScript(() => {
      if (!localStorage.getItem('app_language')) localStorage.setItem('app_language', 'ar');
    });
      await loginStore(page, 'e2e-shop', staffUser, STAFF_PW, baseUrl);

      // Sidebar must not contain AI Connect
      await expect(page.locator('a[href*="ai-connect"]')).toHaveCount(0);

      // Direct navigation to /#/settings/ai-connect is blocked
      await page.goto(`${baseUrl}/#/settings/ai-connect`);
      await expect(page).not.toHaveURL(/#\/settings\/ai-connect$/);

      // Direct consent URL shows owner-only error
      await page.goto(`${baseUrl}/${consentHash}`);
      await expect(page.getByText('الربط متاح لمالك المتجر فقط')).toBeVisible();

      // Direct API call returns 403
      const apiStatus = await page.evaluate(async () => {
        const r = await fetch('/api/mcp-connect/status', { credentials: 'same-origin' });
        return r.status;
      });
      expect(apiStatus).toBe(403);
    }
  });

  test('Super Admin manages Platform AI Connect, approves 2FA OAuth consent, and oversees store grants', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('app_language')) localStorage.setItem('app_language', 'ar');
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${baseUrl}/#/platform`);

    // Login to Platform Console (email + password -> TOTP)
    await page.locator('input[type="email"]').fill(ADMIN.email);
    await page.locator('input[type="password"]').fill(ADMIN.password);
    await page.locator('button[type="submit"]').click();
    const totpInput = page.locator('input[inputmode="numeric"]');
    await totpInput.waitFor();
    await totpInput.fill(codeAt(totpSecret, stepOf(Date.now())));
    await page.locator('button[type="submit"]').click();

    // Navigate to Platform AI Connect
    await page.getByRole('link', { name: 'الربط بالذكاء الاصطناعي' }).click();
    await expect(page.getByText(`${baseUrl}/api/platform-mcp`)).toBeVisible();

    // Register client and approve platform OAuth consent with password + TOTP
    const reg = await fetch(`${baseUrl}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Platform Claude E2E',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };

    let platformCallback = '';
    await page.route('https://claude.ai/**', async (route) => {
      platformCallback = route.request().url();
      await route.fulfill({ status: 200, body: 'OK' });
    });

    const pAuth = new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      scope: 'platform:read platform:contacts',
      state: 'plat-1',
      resource: `${baseUrl}/api/platform-mcp`,
      code_challenge: s256('plat-verifier-123456789012345678901234567890'),
      code_challenge_method: 'S256',
    });
    await page.goto(`${baseUrl}/api/oauth/authorize?${pAuth.toString()}`);
    await page.waitForURL(/#\/platform\/connect\?request=/);

    await page.locator('input[type="password"]').fill(ADMIN.password);
    await page.locator('input[inputmode="numeric"]').fill(codeAt(totpSecret, stepOf(Date.now() + 30_000)));
    await page.locator('button[type="submit"]').click();
    await expect.poll(() => platformCallback).toContain('https://claude.ai/api/mcp/auth_callback?code=');

    // Verify grant in Platform AI Connect & disconnect on mobile EN
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${baseUrl}/#/platform/ai-connect`);
    await page.evaluate(() => localStorage.setItem('app_language', 'en'));
    await page.reload();
    await expect(page.getByText('Platform Claude E2E')).toBeVisible();
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(page.getByText('No active connections yet.')).toBeVisible();

    // Check store detail MCP oversight card
    await page.goto(`${baseUrl}/#/platform/tenants/${tenantId}`);
    await expect(page.getByText('AI Connections (MCP)')).toBeVisible();
  });
});

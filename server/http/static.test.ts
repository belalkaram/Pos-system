// The API server can host the built web app on the same origin (STATIC_DIR) with a strict CSP.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { createApp, WEB_CSP } from './app';
import { TokenService } from '../auth/tokens';

let server: Server;
let base = '';
let dir = '';

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webapp-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>app</title>');
  fs.writeFileSync(path.join(dir, 'assets', 'main-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET=1');
  const app = createApp({ topo: {} as any, tokens: new TokenService('x'.repeat(40)), allowedOrigins: ['http://app.test'], secureCookies: false, staticDir: dir });
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => { server?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('static web app hosting', () => {
  it('serves the SPA with a strict CSP and no caching', async () => {
    for (const p of ['/', '/platform', '/some/deep/route']) {
      const r = await fetch(base + p);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain('<title>app</title>');
      expect(r.headers.get('content-security-policy')).toBe(WEB_CSP);
      expect(r.headers.get('cache-control')).toBe('no-cache');
    }
    expect(WEB_CSP).toContain("script-src 'self'");
    expect(WEB_CSP).toContain("frame-ancestors 'none'");
  });
  it('serves hashed assets as immutable and 404s missing ones (no SPA fallback)', async () => {
    const ok = await fetch(`${base}/assets/main-abc123.js`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${base}/missing.png`)).status).toBe(404);
  });
  it('never serves dotfiles and keeps /api as JSON 404', async () => {
    expect((await fetch(`${base}/.env`)).status).toBe(404);
    const api = await fetch(`${base}/api/does-not-exist`);
    expect(api.status).toBe(404);
    expect((await api.json()).error.code).toBe('NOT_FOUND');
  });
});

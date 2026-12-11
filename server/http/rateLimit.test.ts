// Rate limiting: memory store, shared Postgres store, and two API instances sharing one counter.
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgCluster, pgliteCluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { bootstrapPlatform } from '../platform/bootstrap';
import { TokenService } from '../auth/tokens';
import { createApp } from './app';
import { memoryRateLimitStore, postgresRateLimitStore } from './rateLimitStore';
import { TEST_SECRET } from '../testing/harness';

describe('memory rate-limit store', () => {
  it('counts per key and starts a new window after it ends', async () => {
    const s = memoryRateLimitStore();
    expect((await s.hit('a', 50)).hits).toBe(1);
    expect((await s.hit('a', 50)).hits).toBe(2);
    expect((await s.hit('b', 50)).hits).toBe(1);
    await new Promise((r) => setTimeout(r, 70));
    expect((await s.hit('a', 50)).hits).toBe(1);
    await s.reset('b');
    expect((await s.hit('b', 50)).hits).toBe(1);
  });
});

const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `r${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`shared rate limit on ${backend.name}`, () => {
    let topo: Topology;
    const servers: Server[] = [];
    const urls: string[] = [];

    beforeAll(async () => {
      const main = backend.real ? pgCluster('main', backend.real.adminUrl) : await pgliteCluster('main');
      topo = new Topology({ clusters: { main }, prefix: backend.real?.prefix ?? 'rl_' });
      await bootstrapPlatform(topo);
      // two independent API instances (separate express apps, separate stores objects) on one database
      for (let i = 0; i < 2; i++) {
        const app = createApp({ topo, tokens: new TokenService(TEST_SECRET), allowedOrigins: ['http://app.test'], secureCookies: false, loginRateLimit: 5, rateLimitStore: postgresRateLimitStore(topo.directory()) });
        const s: Server = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
        servers.push(s);
        urls.push(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
      }
    }, 120_000);
    afterAll(async () => {
      for (const s of servers) await new Promise((r) => s.close(r));
      if (backend.real) for (const db of await topo.cluster('main').listDatabases(topo.prefix)) await topo.cluster('main').dropDatabase(db);
      await topo.close();
    }, 120_000);

    it('the Postgres store is atomic under concurrent hits and resets after the window', async () => {
      const s = postgresRateLimitStore(topo.directory());
      const results = await Promise.all(Array.from({ length: 20 }, () => s.hit('concurrent', 60_000)));
      expect(results.map((r) => r.hits).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
      expect((await s.hit('short', 300)).hits).toBe(1);
      await new Promise((r) => setTimeout(r, 400));
      expect((await s.hit('short', 300)).hits).toBe(1);
    });

    it('login attempts are counted across both API instances', async () => {
      const login = (url: string) => fetch(`${url}/api/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://app.test' },
        body: JSON.stringify({ tenant: 'nobody', username: 'x', password: 'wrong-password-1' }),
      });
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) statuses.push((await login(urls[i % 2])).status);
      // 5 allowed in total (not 5 per instance), the 6th is refused whichever instance gets it
      expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
      const last = await login(urls[1]);
      expect(statuses[5]).toBe(429);
      expect(last.status).toBe(429);
      expect(Number(last.headers.get('retry-after'))).toBeGreaterThan(0);
      // a different limiter (platform login uses the same 'login' name: shared IP budget) and the password limiter are separate
      const { rows } = await topo.directory().query<{ key: string }>("SELECT key FROM rate_limits WHERE key LIKE 'login:%'");
      expect(rows.length).toBe(1);
    });
  });
}

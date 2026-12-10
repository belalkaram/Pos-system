// Test harness: a full platform (directory + 3 hubs) on PGlite or on a real Postgres server,
// with the HTTP app listening on a random port.
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { pgCluster, pgliteCluster, type Cluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { TokenService } from '../auth/tokens';
import { bootstrapPlatform, createPlatformAdmin } from '../platform/bootstrap';
import { createApp } from '../http/app';

export const TEST_SECRET = 'test-secret-that-is-at-least-32-characters-long';
export const ADMIN = { email: 'root@platform.test', name: 'Root', password: 'Platform-Pass-2026' };
export const ORIGIN = 'http://app.test';

export interface Harness {
  topo: Topology;
  url: string;
  close(): Promise<void>;
  /** fetch with a simple cookie jar per "client" */
  client(): Client;
}

export interface Client {
  request(method: string, path: string, body?: unknown, headers?: Record<string, string | null>): Promise<{ status: number; body: any; headers: Headers }>;
}

export async function startHarness(opts: { real?: { adminUrl: string; prefix: string }; backupDir?: string } = {}): Promise<Harness> {
  let main: Cluster;
  if (opts.real) main = pgCluster('main', opts.real.adminUrl);
  else main = await pgliteCluster('main');
  const topo = new Topology({ clusters: { main }, prefix: opts.real?.prefix ?? 'test_', maxTenantPools: 3 });
  await bootstrapPlatform(topo);
  await createPlatformAdmin(topo, ADMIN);
  const app = createApp({ topo, tokens: new TokenService(TEST_SECRET), allowedOrigins: [ORIGIN], secureCookies: false, loginRateLimit: 1000, backupDir: opts.backupDir,
    // TEST_API_LOG=1 prints server-side errors (a 500 in a test otherwise only shows its requestId)
    log: process.env.TEST_API_LOG ? (level, msg, meta) => console.error('[api]', level, msg, JSON.stringify(meta ?? {})) : undefined });
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    topo,
    url,
    async close() {
      await new Promise<void>((r) => server.close(() => r()));
      if (opts.real) {
        // close pools first, then drop every database this run created
        const prefix = topo.prefix;
        await topo.close();
        const admin = pgCluster('cleanup', opts.real.adminUrl);
        for (const name of await admin.listDatabases(prefix)) await admin.dropDatabase(name);
        await admin.dispose();
      } else {
        await topo.close();
      }
    },
    client() {
      let cookie = '';
      return {
        async request(method, path, body, headers = {}) {
          const res = await fetch(url + path, {
            method,
            // a null header value removes a default header (e.g. origin: null)
            headers: Object.fromEntries(Object.entries({ 'content-type': 'application/json', origin: ORIGIN, ...(cookie ? { cookie } : {}), ...headers }).filter(([, v]) => v !== null)) as Record<string, string>,
            body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
          });
          const set = res.headers.get('set-cookie');
          if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
          const text = await res.text();
          let parsed: unknown = text;
          try { parsed = text ? JSON.parse(text) : null; } catch { /* keep text */ }
          return { status: res.status, body: parsed, headers: res.headers };
        },
      };
    },
  };
}

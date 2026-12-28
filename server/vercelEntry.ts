// Vercel Function source (bundled by esbuild into dist-server/vercel.cjs, loaded by api/index.js): the whole Express API behind /api/* (vercel.json rewrites every /api/... path here and Express
// still sees the original URL). The web app itself is static and served by Vercel; cookies stay same-origin.
// Environment (Vercel project settings): DATABASE_URL (Neon DIRECT url), DB_MAINTENANCE_DB=neondb, JWT_SECRET,
// ALLOWED_ORIGINS, optional PG_POOL_MAX (default 2 here), RUN_MIGRATIONS_ON_START=false to skip the cold-start check.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadConfig } from './config';
import { Topology } from './db/topology';
import { TokenService } from './auth/tokens';
import { bootstrapPlatform } from './platform/bootstrap';
import { createApp } from './http/app';
import { memoryRateLimitStore, postgresRateLimitStore } from './http/rateLimitStore';
import type { Logger } from './http/errors';

const log: Logger = (level, msg, meta) => {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...meta }) + '\n');
};

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let ready: Promise<Handler> | undefined;

/** Built once per warm instance. A failed start is not cached, so the next request retries. */
function getApp(): Promise<Handler> {
  ready ??= (async () => {
    process.env.PG_POOL_MAX ??= '2';
    const cfg = loadConfig();
    const topo = new Topology({ clusters: cfg.clusters, prefix: cfg.prefix, maxTenantPools: 5 });
    if (process.env.RUN_MIGRATIONS_ON_START !== 'false') await bootstrapPlatform(topo);
    const app = createApp({
      topo, tokens: new TokenService(cfg.jwtSecret), allowedOrigins: cfg.allowedOrigins, secureCookies: cfg.production,
      trustProxyHops: cfg.trustProxyHops, log,
      rateLimitStore: cfg.rateLimitStore === 'postgres' ? postgresRateLimitStore(topo.directory()) : memoryRateLimitStore(),
    });
    return app as unknown as Handler;
  })().catch((e) => { ready = undefined; throw e; });
  return ready;
}

async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    (await getApp())(req, res);
  } catch (e: any) {
    log('error', 'api startup failed', { error: String(e?.message ?? e) });
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'unavailable', message: 'Service unavailable' } }));
  }
}

export default handler;
export { verifyMcpSdkRuntime } from './mcp/runtime';

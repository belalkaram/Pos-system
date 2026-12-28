// API server entrypoint: `npm run server:dev` (tsx) or `node dist-server/index.cjs` after `npm run server:build`.
import { loadConfig, resolveClusters } from './config';
import { Topology } from './db/topology';
import { TokenService } from './auth/tokens';
import { migrateAllTenants, bootstrapPlatform } from './platform/bootstrap';
import { createApp } from './http/app';
import type { Logger } from './http/errors';
import { startBackupSchedule } from './ops/backup';
import { startMetricsSchedule } from './platform/metrics';
import { startOauthCleanupSchedule } from './mcp/oauth/cleanup';
import { memoryRateLimitStore, postgresRateLimitStore } from './http/rateLimitStore';

const log: Logger = (level, msg, meta) => {
  // structured one-line JSON logs (collected by the VPS log shipper)
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...meta }) + '\n');
};

async function main() {
  const cfg = loadConfig();
  const topo = new Topology({ clusters: await resolveClusters(cfg), prefix: cfg.prefix });
  if (cfg.pgliteDir) log('warn', 'embedded database (pglite) - local development only', { dir: cfg.pgliteDir });
  const results = await bootstrapPlatform(topo);
  log('info', 'platform ready', { migrations: results.map((r) => ({ db: r.db, applied: r.applied.length })) });
  // every store database follows the code: a deploy with new tenant migrations needs no separate step (migrate-all
  // stays available). One failing store is logged and never blocks the others or the API.
  const tenants = await migrateAllTenants(topo);
  const applied = tenants.ok.filter((r) => r.applied.length);
  log(tenants.failed.length ? 'error' : 'info', 'store databases migrated', { stores: tenants.ok.length, updated: applied.length, failed: tenants.failed });
  const app = createApp({ topo, tokens: new TokenService(cfg.jwtSecret), allowedOrigins: cfg.allowedOrigins, secureCookies: cfg.production, log, staticDir: cfg.staticDir, trustProxyHops: cfg.trustProxyHops, backupDir: cfg.backup?.dir, mcp: cfg.mcp,
    rateLimitStore: cfg.rateLimitStore === 'postgres' ? postgresRateLimitStore(topo.directory()) : memoryRateLimitStore(),
  });
  const stopBackups = cfg.backup ? startBackupSchedule(topo, cfg.backup, log) : () => {};
  const stopMetrics = cfg.mcp.platformEnabled ? startMetricsSchedule(topo, {}, log) : () => {};
  const stopOauthCleanup = cfg.mcp.enabled || cfg.mcp.platformEnabled ? startOauthCleanupSchedule(() => topo.directory()) : () => {};
  const server = app.listen(cfg.port, () => log('info', `API listening on :${cfg.port}`));
  const shutdown = (sig: string) => {
    log('info', `shutting down (${sig})`);
    stopBackups();
    stopMetrics();
    stopOauthCleanup();
    server.close(() => { topo.close().finally(() => process.exit(0)); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => {
  log('error', 'startup failed', { error: String(e?.message ?? e) });
  process.exit(1);
});

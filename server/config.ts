// Environment configuration, validated once at startup. Secrets only come from the environment.
import { pgCluster, pgliteCluster, type Cluster } from './db/cluster';
import { parseMcpConfig, type McpConfig } from './mcp/config';

export interface ServerConfig {
  port: number;
  production: boolean;
  jwtSecret: string;
  allowedOrigins: string[];
  prefix: string;
  maintenanceDb: string;
  clusters: Record<string, Cluster>;
  /** built web app to serve on the same origin (e.g. ./dist); unset = API only */
  staticDir?: string;
  /** local development only: DATABASE_URL=pglite:<folder> runs an embedded Postgres (nothing to install) */
  pgliteDir?: string;
  /** where rate-limit counters live: postgres (shared by every API instance, default) or memory (one process) */
  rateLimitStore: 'postgres' | 'memory';
  /** TRUST_PROXY_HOPS: reverse proxies in front of the API (default 1) */
  trustProxyHops: number;
  /** automatic backups: folder (unset = off), every N hours, keep N days */
  backup?: { dir: string; intervalHours: number; keepDays: number };
  /** MCP server and OAuth 2.1 configuration */
  mcp: McpConfig;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const production = env.NODE_ENV === 'production';
  const problems: string[] = [];
  const jwtSecret = env.JWT_SECRET ?? '';
  if (jwtSecret.length < 32) problems.push('JWT_SECRET (>= 32 chars) is required');
  if (!env.DATABASE_URL) problems.push('DATABASE_URL is required (role with CREATEDB)');
  const pgliteDir = env.DATABASE_URL?.startsWith('pglite:') ? env.DATABASE_URL.slice('pglite:'.length) || '.data/pglite' : undefined;
  if (pgliteDir && production) problems.push('DATABASE_URL=pglite: is for local development only; use a real Postgres in production');
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? (production ? '' : 'http://localhost:3000,http://127.0.0.1:3000'))
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (production && !allowedOrigins.length) problems.push('ALLOWED_ORIGINS is required in production');
  if (env.RATE_LIMIT_STORE && !['postgres', 'memory'].includes(env.RATE_LIMIT_STORE)) problems.push('RATE_LIMIT_STORE must be postgres or memory');
  const trustProxyHops = Number(env.TRUST_PROXY_HOPS ?? 1);
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5) problems.push('TRUST_PROXY_HOPS must be an integer 0-5');
  const intervalHours = Number(env.BACKUP_INTERVAL_HOURS ?? 24);
  const keepDays = Number(env.BACKUP_KEEP_DAYS ?? 14);
  if (env.BACKUP_DIR && (!(intervalHours >= 1 && intervalHours <= 168) || !(keepDays >= 1 && keepDays <= 3650))) {
    problems.push('BACKUP_INTERVAL_HOURS must be 1-168 and BACKUP_KEEP_DAYS 1-3650');
  }
  const port = Number(env.PORT) || 8080;
  const mcpResult = parseMcpConfig(env, { production, port, allowedOrigins });
  problems.push(...mcpResult.problems);
  if (problems.length) throw new Error('Invalid configuration:\n - ' + problems.join('\n - '));

  const maintenanceDb = env.DB_MAINTENANCE_DB ?? 'postgres';
  // DATABASE_URL = server "main"; DATABASE_URL_<KEY> adds more servers (hubs / tenants can be moved there)
  const clusters: Record<string, Cluster> = pgliteDir ? {} : { main: pgCluster('main', env.DATABASE_URL!, maintenanceDb) };
  for (const [k, v] of Object.entries(env)) {
    const m = /^DATABASE_URL_([A-Z0-9]+)$/.exec(k);
    if (m && v) clusters[m[1].toLowerCase()] = pgCluster(m[1].toLowerCase(), v, maintenanceDb);
  }
  return {
    port,
    production,
    jwtSecret,
    allowedOrigins,
    prefix: env.DB_PREFIX ?? 'pos_',
    maintenanceDb,
    clusters,
    staticDir: env.STATIC_DIR || undefined,
    pgliteDir,
    trustProxyHops,
    rateLimitStore: env.RATE_LIMIT_STORE === 'memory' ? 'memory' : 'postgres',
    backup: env.BACKUP_DIR ? { dir: env.BACKUP_DIR, intervalHours, keepDays } : undefined,
    mcp: mcpResult.config,
  };
}

/** Clusters ready to use (opens the embedded database in local pglite mode). */
export async function resolveClusters(cfg: ServerConfig): Promise<Record<string, Cluster>> {
  if (!cfg.pgliteDir) return cfg.clusters;
  return { ...cfg.clusters, main: await pgliteCluster('main', cfg.pgliteDir) };
}

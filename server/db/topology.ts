// Routes every request to the right database: directory → vertical hub → tenant.
// Keeps one pool per database (LRU-bounded for tenants) and verifies a tenant DB's identity on open.
import type { Vertical } from '../../core/modules/registry';
import { VERTICAL_IDS } from '../../core/modules/registry';
import type { Cluster } from './cluster';
import type { Db } from './driver';
import { directoryDbName, hubDbName, normalizePrefix } from './identifiers';

export interface TopologyOptions {
  /** server_key -> cluster. Must contain "main" (directory lives there). */
  clusters: Record<string, Cluster>;
  prefix?: string;
  /** max open tenant pools before the least-recently-used is closed */
  maxTenantPools?: number;
}

export class TenantDbUnavailable extends Error {
  constructor(public readonly reason: 'NOT_FOUND' | 'NOT_READY' | 'IDENTITY_MISMATCH') { super(`tenant database ${reason}`); }
}

export class Topology {
  readonly prefix: string;
  private readonly clusters: Record<string, Cluster>;
  private readonly maxTenantPools: number;
  private directoryDb: Db | null = null;
  private readonly hubs = new Map<Vertical, Db>();
  private readonly tenants = new Map<string, Db>(); // insertion order = LRU order

  constructor(opts: TopologyOptions) {
    if (!opts.clusters.main) throw new Error('clusters.main is required');
    this.clusters = opts.clusters;
    this.prefix = normalizePrefix(opts.prefix);
    this.maxTenantPools = opts.maxTenantPools ?? 50;
  }

  cluster(key: string): Cluster {
    const c = this.clusters[key];
    if (!c) throw new Error(`Unknown server_key "${key}" (configure DATABASE_URL_${key.toUpperCase()})`);
    return c;
  }

  clusterKeys(): string[] { return Object.keys(this.clusters); }

  get directoryName() { return directoryDbName(this.prefix); }

  directory(): Db {
    this.directoryDb ??= this.clusters.main.connect(this.directoryName, { max: 5 });
    return this.directoryDb;
  }

  async hub(vertical: Vertical): Promise<Db> {
    if (!VERTICAL_IDS.includes(vertical)) throw new Error('unknown vertical');
    const cached = this.hubs.get(vertical);
    if (cached) return cached;
    const { rows } = await this.directory().query<{ db_name: string; server_key: string; status: string }>(
      'SELECT db_name, server_key, status FROM hubs WHERE vertical = $1', [vertical]);
    const row = rows[0] ?? { db_name: hubDbName(this.prefix, vertical), server_key: 'main', status: 'active' };
    const db = this.cluster(row.server_key).connect(row.db_name, { max: 5 });
    this.hubs.set(vertical, db);
    return db;
  }

  /** Connection to a ready tenant database (identity-checked once per pool). */
  async tenant(tenantId: string, vertical: Vertical): Promise<Db> {
    const key = `${vertical}:${tenantId}`;
    const cached = this.tenants.get(key);
    if (cached) {
      this.tenants.delete(key);
      this.tenants.set(key, cached); // mark as most recently used
      return cached;
    }
    const hub = await this.hub(vertical);
    const { rows } = await hub.query<{ db_name: string; server_key: string; status: string }>(
      'SELECT db_name, server_key, status FROM tenant_databases WHERE tenant_id = $1', [tenantId]);
    const loc = rows[0];
    if (!loc) throw new TenantDbUnavailable('NOT_FOUND');
    if (loc.status !== 'ready') throw new TenantDbUnavailable('NOT_READY');
    const db = this.cluster(loc.server_key).connect(loc.db_name, { max: 3 });
    const id = await db.query<{ tenant_id: string; vertical: string }>('SELECT tenant_id, vertical FROM tenant_info WHERE id = 1');
    if (id.rows[0]?.tenant_id !== tenantId || id.rows[0]?.vertical !== vertical) {
      await db.close();
      throw new TenantDbUnavailable('IDENTITY_MISMATCH');
    }
    this.tenants.set(key, db);
    while (this.tenants.size > this.maxTenantPools) {
      const [oldKey, oldDb] = this.tenants.entries().next().value as [string, Db];
      this.tenants.delete(oldKey);
      await oldDb.close().catch(() => {});
    }
    return db;
  }

  /** Drop a cached pool (after suspend / move / drop). */
  async evictTenant(tenantId: string, vertical: Vertical) {
    const key = `${vertical}:${tenantId}`;
    const db = this.tenants.get(key);
    this.tenants.delete(key);
    await db?.close().catch(() => {});
  }

  get openTenantPools() { return this.tenants.size; }

  async close() {
    await Promise.all([...this.tenants.values(), ...this.hubs.values(), ...(this.directoryDb ? [this.directoryDb] : [])].map((d) => d.close().catch(() => {})));
    this.tenants.clear();
    this.hubs.clear();
    this.directoryDb = null;
    await Promise.all(Object.values(this.clusters).map((c) => c.dispose().catch(() => {})));
  }
}

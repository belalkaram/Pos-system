// Creates and migrates the directory + the three vertical hubs, seeds default plans. Idempotent: safe on every boot.
import { VERTICAL_IDS, type Vertical } from '../../core/modules/registry';
import { DEFAULT_PLANS, type PlanDef } from '../../core/tenancy/tenancy';
import { migrate, type MigrateResult } from '../db/migrate';
import { DIRECTORY_MIGRATIONS, HUB_MIGRATIONS, TENANT_MIGRATIONS } from '../db/migrations';
import { hubDbName } from '../db/identifiers';
import type { Topology } from '../db/topology';
import { hashPassword, validateNewPassword } from '../auth/passwords';

/** JSON-safe limits: Infinity ⇒ null (= unlimited). */
export const limitsToJson = (l: PlanDef['limits']) =>
  Object.fromEntries(Object.entries(l).map(([k, v]) => [k, Number.isFinite(v) ? v : null]));

export async function bootstrapPlatform(topo: Topology, opts: { hubServerKeys?: Partial<Record<Vertical, string>> } = {}): Promise<MigrateResult[]> {
  const results: MigrateResult[] = [];
  const main = topo.cluster('main');
  await main.createDatabase(topo.directoryName);
  results.push(await migrate(topo.directory(), 'directory', DIRECTORY_MIGRATIONS));

  for (const v of VERTICAL_IDS) {
    const serverKey = opts.hubServerKeys?.[v] ?? 'main';
    const name = hubDbName(topo.prefix, v);
    await topo.directory().query(
      'INSERT INTO hubs (vertical, db_name, server_key) VALUES ($1, $2, $3) ON CONFLICT (vertical) DO NOTHING', [v, name, serverKey]);
    const { rows } = await topo.directory().query<{ db_name: string; server_key: string }>('SELECT db_name, server_key FROM hubs WHERE vertical = $1', [v]);
    await topo.cluster(rows[0].server_key).createDatabase(rows[0].db_name);
    const hub = await topo.hub(v);
    results.push(await migrate(hub, 'hub', HUB_MIGRATIONS));
    await hub.query('INSERT INTO hub_info (id, vertical) VALUES (1, $1) ON CONFLICT (id) DO NOTHING', [v]);
    const info = await hub.query<{ vertical: string }>('SELECT vertical FROM hub_info WHERE id = 1');
    if (info.rows[0]?.vertical !== v) throw new Error(`hub database ${rows[0].db_name} belongs to "${info.rows[0]?.vertical}", not "${v}"`);
    for (const [i, p] of DEFAULT_PLANS.entries()) {
      await hub.query(
        `INSERT INTO plans (id, name_ar, name_en, modules, limits, sort_order) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
        [p.id, p.nameAr, p.nameEn, p.modules === 'all' ? null : JSON.stringify(p.modules), JSON.stringify(limitsToJson(p.limits)), i]);
    }
  }
  return results;
}

/** Migrate every ready tenant DB of every hub. One failing tenant never stops the others. */
export async function migrateAllTenants(topo: Topology): Promise<{ ok: MigrateResult[]; failed: { tenantId: string; error: string }[] }> {
  const ok: MigrateResult[] = [];
  const failed: { tenantId: string; error: string }[] = [];
  for (const v of VERTICAL_IDS) {
    const hub = await topo.hub(v);
    const { rows } = await hub.query<{ tenant_id: string }>("SELECT tenant_id FROM tenant_databases WHERE status = 'ready' ORDER BY created_at");
    for (const { tenant_id } of rows) {
      try {
        const db = await topo.tenant(tenant_id, v);
        const r = await migrate(db, 'tenant', TENANT_MIGRATIONS);
        await hub.query('UPDATE tenant_databases SET schema_version = $2, updated_at = now() WHERE tenant_id = $1',
          [tenant_id, TENANT_MIGRATIONS[TENANT_MIGRATIONS.length - 1].id]);
        ok.push(r);
      } catch (e: any) {
        failed.push({ tenantId: tenant_id, error: String(e?.message ?? e) });
      }
    }
  }
  return { ok, failed };
}

export async function createPlatformAdmin(topo: Topology, input: { email: string; name: string; password: string }) {
  const v = validateNewPassword(input.password);
  if (!v.ok) throw Object.assign(new Error(v.reason), { code: 'WEAK_PASSWORD' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw Object.assign(new Error('invalid email'), { code: 'INVALID_EMAIL' });
  const { rows } = await topo.directory().query<{ id: string }>(
    'INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id',
    [input.email.trim().toLowerCase(), input.name.trim(), await hashPassword(input.password)]);
  return rows[0].id;
}

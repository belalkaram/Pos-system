// Tenant state as stored in a vertical hub + super-admin operations on it.
import { MODULE_BY_ID, VERTICAL_IDS, type Vertical } from '../../core/modules/registry';
import { effectiveModules, UNLIMITED, type PlanDef, type TenantConfig, type TenantStatus } from '../../core/tenancy/tenancy';
import type { Db, Queryable } from '../db/driver';
import type { Topology } from '../db/topology';
import { AppError, notFound } from '../http/errors';

export interface TenantRow {
  id: string; slug: string; name: string; status: TenantStatus | 'provisioning' | 'failed'; plan_id: string;
  trial_ends_at: string | Date | null; owner_name: string | null; owner_email: string | null; phone: string | null;
  suspended_reason: string | null; created_at: string | Date;
}

const iso = (d: string | Date | null) => (d == null ? null : new Date(d).toISOString());

export async function loadPlans(hub: Queryable): Promise<PlanDef[]> {
  const { rows } = await hub.query<{ id: string; name_ar: string; name_en: string; modules: string[] | null; limits: Record<string, number | null> }>(
    'SELECT id, name_ar, name_en, modules, limits FROM plans ORDER BY sort_order, id');
  return rows.map((r) => ({
    id: r.id, nameAr: r.name_ar, nameEn: r.name_en,
    modules: r.modules ?? 'all',
    limits: {
      maxUsers: r.limits.maxUsers ?? UNLIMITED, maxBranches: r.limits.maxBranches ?? UNLIMITED,
      maxDevices: r.limits.maxDevices ?? UNLIMITED, maxItems: r.limits.maxItems ?? UNLIMITED,
    },
  }));
}

export interface TenantState {
  row: TenantRow;
  config: TenantConfig;
  plans: PlanDef[];
  modules: Set<string>;
}

export async function loadTenantState(hub: Db, vertical: Vertical, tenantId: string): Promise<TenantState | null> {
  const t = await hub.query<TenantRow>('SELECT * FROM tenants WHERE id = $1 AND deleted_at IS NULL', [tenantId]);
  const row = t.rows[0];
  if (!row) return null;
  const mods = await hub.query<{ module_id: string; enabled: boolean }>('SELECT module_id, enabled FROM tenant_modules WHERE tenant_id = $1', [tenantId]);
  const config: TenantConfig = {
    id: row.id, vertical, planId: row.plan_id,
    status: (row.status === 'provisioning' || row.status === 'failed' ? 'suspended' : row.status) as TenantStatus,
    trialEndsAt: iso(row.trial_ends_at),
    moduleOverrides: {
      enable: mods.rows.filter((m) => m.enabled).map((m) => m.module_id),
      disable: mods.rows.filter((m) => !m.enabled).map((m) => m.module_id),
    },
  };
  const plans = await loadPlans(hub);
  return { row, config, plans, modules: effectiveModules(config, plans) };
}

export interface TenantOwnerAccount {
  username: string;
  displayName: string;
  email: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  lastLoginAt: string | null;
}

export interface TenantDatabaseInfo {
  name: string | null;
  status: string | null;
  schemaVersion: string | null;
  serverKey: string | null;
  lastError: string | null;
}

export interface TenantExtraDetails {
  ownerUsername: string | null;
  ownerAccount: TenantOwnerAccount | null;
  database: TenantDatabaseInfo | null;
}

export async function loadTenantExtraDetails(topo: Topology, vertical: Vertical, tenantId: string): Promise<TenantExtraDetails> {
  const hub = await topo.hub(vertical);
  const dbRes = await hub.query<{
    db_name: string | null; server_key: string | null; status: string | null;
    schema_version: string | null; last_error: string | null;
    pending_owner: { username?: string; displayName?: string; email?: string | null; mustChangePassword?: boolean } | null;
  }>(
    'SELECT db_name, server_key, status, schema_version, last_error, pending_owner FROM tenant_databases WHERE tenant_id = $1',
    [tenantId],
  );
  const dbRow = dbRes.rows[0];
  const database: TenantDatabaseInfo | null = dbRow ? {
    name: dbRow.db_name,
    status: dbRow.status,
    schemaVersion: dbRow.schema_version,
    serverKey: dbRow.server_key,
    lastError: dbRow.last_error,
  } : null;

  let ownerAccount: TenantOwnerAccount | null = null;
  if (dbRow?.status === 'ready') {
    try {
      const db = await topo.tenant(tenantId, vertical);
      const { rows } = await db.query<{
        username: string; display_name: string; email: string | null;
        is_active: boolean; must_change_password: boolean;
        locked_until: string | Date | null; last_login_at: string | Date | null;
      }>(
        'SELECT username, display_name, email, is_active, must_change_password, locked_until, last_login_at FROM users WHERE is_owner ORDER BY created_at LIMIT 1',
      );
      const o = rows[0];
      if (o) {
        ownerAccount = {
          username: o.username,
          displayName: o.display_name,
          email: o.email,
          isActive: !!o.is_active,
          mustChangePassword: !!o.must_change_password,
          locked: !!o.locked_until && new Date(o.locked_until).getTime() > Date.now(),
          lastLoginAt: iso(o.last_login_at),
        };
      }
    } catch {
      // Tenant database may be offline or unavailable; fall back to hub metadata.
    }
  }

  if (!ownerAccount && dbRow?.pending_owner?.username) {
    ownerAccount = {
      username: dbRow.pending_owner.username,
      displayName: dbRow.pending_owner.displayName ?? '',
      email: dbRow.pending_owner.email ?? null,
      isActive: true,
      mustChangePassword: dbRow.pending_owner.mustChangePassword !== false,
      locked: false,
      lastLoginAt: null,
    };
  }

  return {
    ownerUsername: ownerAccount?.username ?? null,
    ownerAccount,
    database,
  };
}

export function publicTenant(s: TenantState, vertical: Vertical, extra?: TenantExtraDetails) {
  return {
    id: s.row.id, slug: s.row.slug, name: s.row.name, vertical, status: s.row.status, planId: s.row.plan_id,
    trialEndsAt: iso(s.row.trial_ends_at), ownerName: s.row.owner_name, ownerEmail: s.row.owner_email, phone: s.row.phone,
    suspendedReason: s.row.suspended_reason, createdAt: iso(s.row.created_at),
    modules: [...s.modules].sort(),
    moduleOverrides: s.config.moduleOverrides,
    ...(extra ? {
      ownerUsername: extra.ownerUsername,
      ownerAccount: extra.ownerAccount,
      database: extra.database,
    } : {}),
  };
}

async function audit(topo: Topology, hub: Queryable, adminId: string, action: string, tenantId: string, meta: Record<string, unknown>, ip?: string) {
  await hub.query('INSERT INTO hub_audit (actor, action, tenant_id, meta) VALUES ($1, $2, $3, $4)', [`platform:${adminId}`, action, tenantId, JSON.stringify(meta)]);
  await topo.directory().query('INSERT INTO platform_audit (admin_id, action, entity, entity_id, meta, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [adminId, action, 'tenant', tenantId, JSON.stringify(meta), ip ?? null]);
}

export async function listTenants(topo: Topology, filter: { vertical?: Vertical; status?: string; search?: string; limit?: number } = {}) {
  const verticals = filter.vertical ? [filter.vertical] : VERTICAL_IDS;
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const out: Record<string, unknown>[] = [];
  for (const v of verticals) {
    const hub = await topo.hub(v);
    const { rows } = await hub.query<TenantRow & { db_status: string; db_name: string; schema_version: string | null }>(
      `SELECT t.*, d.status AS db_status, d.db_name, d.schema_version FROM tenants t
         LEFT JOIN tenant_databases d ON d.tenant_id = t.id
        WHERE t.deleted_at IS NULL
          AND ($1::text IS NULL OR t.status = $1)
          AND ($2::text IS NULL OR t.name ILIKE '%' || $2 || '%' OR t.slug ILIKE '%' || $2 || '%')
        ORDER BY t.created_at DESC LIMIT $3`,
      [filter.status ?? null, filter.search ? filter.search.replace(/[%_\\]/g, (c) => '\\' + c) : null, limit]);
    for (const r of rows) {
      out.push({
        id: r.id, slug: r.slug, name: r.name, vertical: v, status: r.status, planId: r.plan_id,
        trialEndsAt: iso(r.trial_ends_at), createdAt: iso(r.created_at),
        database: { name: r.db_name, status: r.db_status, schemaVersion: r.schema_version },
      });
    }
  }
  return out;
}

export async function findTenantVertical(topo: Topology, tenantId: string): Promise<Vertical> {
  const { rows } = await topo.directory().query<{ vertical: Vertical }>('SELECT vertical FROM tenant_directory WHERE tenant_id = $1', [tenantId]);
  if (!rows[0]) throw notFound();
  return rows[0].vertical;
}

export async function setTenantStatus(topo: Topology, adminId: string, tenantId: string, status: 'active' | 'suspended' | 'cancelled', reason: string | null, ip?: string) {
  const v = await findTenantVertical(topo, tenantId);
  const hub = await topo.hub(v);
  const r = await hub.query(
    `UPDATE tenants SET status = $2, suspended_reason = $3, updated_at = now()
      WHERE id = $1 AND status NOT IN ('provisioning','failed') AND deleted_at IS NULL`,
    [tenantId, status, status === 'active' ? null : reason]);
  if (!r.rowCount) throw new AppError(409, 'INVALID_STATE', 'لا يمكن تغيير حالة هذا العميل الآن');
  await audit(topo, hub, adminId, `tenant.${status}`, tenantId, { reason }, ip);
  if (status !== 'active') await topo.evictTenant(tenantId, v);
}

export async function setTenantModules(topo: Topology, adminId: string, tenantId: string, changes: Record<string, boolean | null>, ip?: string) {
  const v = await findTenantVertical(topo, tenantId);
  const hub = await topo.hub(v);
  const bad = Object.keys(changes).filter((id) => { const m = MODULE_BY_ID.get(id); return !m || m.platform || m.core; });
  if (bad.length) throw new AppError(422, 'VALIDATION_FAILED', 'موديولات غير قابلة للتعديل', Object.fromEntries(bad.map((b) => [b, 'غير مسموح'])));
  await hub.tx(async (q) => {
    for (const [moduleId, enabled] of Object.entries(changes)) {
      if (enabled === null) await q.query('DELETE FROM tenant_modules WHERE tenant_id = $1 AND module_id = $2', [tenantId, moduleId]);
      else await q.query(
        `INSERT INTO tenant_modules (tenant_id, module_id, enabled, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, module_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [tenantId, moduleId, enabled, adminId]);
    }
  });
  await audit(topo, hub, adminId, 'tenant.modules', tenantId, { changes }, ip);
  const s = await loadTenantState(hub, v, tenantId);
  return s ? publicTenant(s, v) : null;
}

export async function setTenantPlan(topo: Topology, adminId: string, tenantId: string, planId: string, trialEndsAt: string | null | undefined, ip?: string) {
  const v = await findTenantVertical(topo, tenantId);
  const hub = await topo.hub(v);
  const plan = await hub.query('SELECT 1 FROM plans WHERE id = $1 AND is_active', [planId]);
  if (!plan.rows.length) throw new AppError(422, 'VALIDATION_FAILED', 'خطة غير موجودة', { planId: 'خطة غير موجودة' });
  if (trialEndsAt !== undefined && trialEndsAt !== null && !Number.isFinite(Date.parse(trialEndsAt))) {
    throw new AppError(422, 'VALIDATION_FAILED', 'تاريخ غير صالح', { trialEndsAt: 'تاريخ غير صالح' });
  }
  await hub.query(
    `UPDATE tenants SET plan_id = $2, trial_ends_at = CASE WHEN $3::boolean THEN $4::timestamptz ELSE trial_ends_at END, updated_at = now() WHERE id = $1`,
    [tenantId, planId, trialEndsAt !== undefined, trialEndsAt ?? null]);
  await audit(topo, hub, adminId, 'tenant.plan', tenantId, { planId, trialEndsAt }, ip);
}

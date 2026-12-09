// Creates a tenant: directory slug → hub rows → CREATE DATABASE → migrations → seed → ready.
// Every step is idempotent so a failed run can be retried with retryProvisioning().
import { randomUUID } from 'node:crypto';
import { VERTICAL_IDS, type Vertical } from '../../core/modules/registry';
import { VERTICALS } from '../../core/tenancy/tenancy';
import { templatesFor } from '../../core/roles/templates';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import { SLUG, tenantDbName } from '../db/identifiers';
import type { Queryable } from '../db/driver';
import type { Topology } from '../db/topology';
import { hashPassword, validateNewPassword } from '../auth/passwords';
import { AppError } from '../http/errors';

export interface CreateTenantInput {
  vertical: Vertical;
  slug: string;
  name: string;
  planId: string;
  /** mustChangePassword: default true - the platform admin only sets a temporary password */
  owner: { username: string; displayName: string; email?: string; password: string; mustChangePassword?: boolean };
  /** default: trial for 14 days */
  status?: 'trial' | 'active';
  trialDays?: number;
  serverKey?: string;
  phone?: string;
}

export interface PendingOwner { username: string; displayName: string; email: string | null; passwordHash: string; mustChangePassword?: boolean }

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export async function createTenant(topo: Topology, input: CreateTenantInput, actor: string): Promise<{ tenantId: string; dbName: string }> {
  // ---------- validate ----------
  const errors: Record<string, string> = {};
  if (!VERTICAL_IDS.includes(input.vertical)) errors.vertical = 'فئة غير معروفة';
  const slug = String(input.slug ?? '').trim().toLowerCase();
  if (!SLUG.test(slug)) errors.slug = 'رمز المتجر: 4-32 حرفاً إنجليزياً صغيراً/أرقام/شرطة';
  const name = String(input.name ?? '').trim();
  if (name.length < 2 || name.length > 120) errors.name = 'اسم المتجر مطلوب (2-120 حرفاً)';
  const username = String(input.owner?.username ?? '').trim().toLowerCase();
  if (!USERNAME.test(username)) errors['owner.username'] = 'اسم المستخدم: 3-32 حرفاً إنجليزياً/أرقام';
  const displayName = String(input.owner?.displayName ?? '').trim();
  if (displayName.length < 2 || displayName.length > 80) errors['owner.displayName'] = 'اسم المالك مطلوب';
  const pw = validateNewPassword(String(input.owner?.password ?? ''));
  if (!pw.ok) errors['owner.password'] = pw.reason;
  const trialDays = input.trialDays ?? 14;
  if (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 365) errors.trialDays = 'مدة التجربة 1-365 يوماً';
  if (Object.keys(errors).length) throw new AppError(422, 'VALIDATION_FAILED', 'بيانات غير صالحة', errors);

  const serverKey = input.serverKey ?? 'main';
  topo.cluster(serverKey); // throws for unknown server keys
  const hub = await topo.hub(input.vertical);
  const plan = await hub.query('SELECT id FROM plans WHERE id = $1 AND is_active', [input.planId]);
  if (!plan.rows.length) throw new AppError(422, 'VALIDATION_FAILED', 'بيانات غير صالحة', { planId: 'خطة غير موجودة' });

  const tenantId = randomUUID();
  const dbName = tenantDbName(topo.prefix, input.vertical, tenantId);
  const pendingOwner: PendingOwner = {
    username, displayName, email: input.owner.email?.trim().toLowerCase() || null,
    passwordHash: await hashPassword(input.owner.password),
    mustChangePassword: input.owner.mustChangePassword !== false,
  };

  // ---------- reserve the slug globally ----------
  try {
    await topo.directory().query('INSERT INTO tenant_directory (slug, tenant_id, vertical) VALUES ($1, $2, $3)', [slug, tenantId, input.vertical]);
  } catch (e: any) {
    if (e?.code === '23505') throw new AppError(409, 'SLUG_TAKEN', 'رمز المتجر مستخدم', { slug: 'رمز المتجر مستخدم' });
    throw e;
  }

  const finalStatus = input.status ?? 'trial';
  await hub.tx(async (q) => {
    await reserveTenantRows(q);
  }).catch(async (e) => {
    // release the slug so the same store can be created again
    await topo.directory().query('DELETE FROM tenant_directory WHERE tenant_id = $1', [tenantId]).catch(() => {});
    throw e;
  });

  async function reserveTenantRows(q: Queryable) {
    await q.query(
      `INSERT INTO tenants (id, slug, name, status, plan_id, trial_ends_at, owner_name, owner_email, phone)
       VALUES ($1, $2, $3, 'provisioning', $4, $5, $6, $7, $8)`,
      [tenantId, slug, name, input.planId, finalStatus === 'trial' ? new Date(Date.now() + trialDays * 86_400_000).toISOString() : null,
        displayName, pendingOwner.email, input.phone?.trim() || null]);
    await q.query(
      `INSERT INTO tenant_databases (tenant_id, server_key, db_name, status, pending_owner) VALUES ($1, $2, $3, 'provisioning', $4)`,
      [tenantId, serverKey, dbName, JSON.stringify(pendingOwner)]);
    await q.query('INSERT INTO hub_audit (actor, action, tenant_id, meta) VALUES ($1, $2, $3, $4)',
      [actor, 'tenant.create', tenantId, JSON.stringify({ slug, plan: input.planId, dbName })]);
  }

  await runProvisioning(topo, input.vertical, tenantId, finalStatus);
  return { tenantId, dbName };
}

/** Re-run provisioning for a tenant stuck in provisioning/failed. */
export async function retryProvisioning(topo: Topology, vertical: Vertical, tenantId: string, status: 'trial' | 'active' = 'trial') {
  await runProvisioning(topo, vertical, tenantId, status);
}

async function runProvisioning(topo: Topology, vertical: Vertical, tenantId: string, finalStatus: 'trial' | 'active') {
  const hub = await topo.hub(vertical);
  const { rows } = await hub.query<{ db_name: string; server_key: string; status: string; pending_owner: PendingOwner | null; name: string }>(
    `SELECT d.db_name, d.server_key, d.status, d.pending_owner, t.name
       FROM tenant_databases d JOIN tenants t ON t.id = d.tenant_id WHERE d.tenant_id = $1`, [tenantId]);
  const loc = rows[0];
  if (!loc) throw new AppError(404, 'NOT_FOUND', 'العميل غير موجود');
  if (loc.status === 'ready') return;
  const cluster = topo.cluster(loc.server_key);
  try {
    await cluster.createDatabase(loc.db_name);
    const db = cluster.connect(loc.db_name, { max: 2 });
    try {
      await migrate(db, 'tenant', TENANT_MIGRATIONS);
      await db.tx((q) => seedTenant(q, { tenantId, vertical, businessName: loc.name, owner: loc.pending_owner }));
    } finally {
      await db.close();
    }
    await hub.tx(async (q) => {
      await q.query(
        `UPDATE tenant_databases SET status = 'ready', schema_version = $2, last_error = NULL, pending_owner = NULL, updated_at = now() WHERE tenant_id = $1`,
        [tenantId, TENANT_MIGRATIONS[TENANT_MIGRATIONS.length - 1].id]);
      await q.query(`UPDATE tenants SET status = $2, updated_at = now() WHERE id = $1 AND status IN ('provisioning','failed')`, [tenantId, finalStatus]);
    });
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 500);
    await hub.query(`UPDATE tenant_databases SET status = 'failed', last_error = $2, updated_at = now() WHERE tenant_id = $1`, [tenantId, msg]).catch(() => {});
    await hub.query(`UPDATE tenants SET status = 'failed', updated_at = now() WHERE id = $1`, [tenantId]).catch(() => {});
    throw new AppError(500, 'PROVISIONING_FAILED', 'فشل تجهيز قاعدة بيانات العميل؛ يمكن إعادة المحاولة');
  }
}

/** Initial data of a tenant database. Idempotent. */
export async function seedTenant(q: Queryable, p: { tenantId: string; vertical: Vertical; businessName: string; owner: PendingOwner | null }) {
  await q.query('INSERT INTO tenant_info (id, tenant_id, vertical) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING', [p.tenantId, p.vertical]);
  const info = await q.query<{ tenant_id: string }>('SELECT tenant_id FROM tenant_info WHERE id = 1');
  if (info.rows[0]?.tenant_id !== p.tenantId) throw new Error('tenant database belongs to another tenant');

  const v = VERTICALS[p.vertical];
  for (const role of templatesFor(v.roleTemplates)) {
    const r = await q.query<{ id: string }>(
      `INSERT INTO roles (slug, name_ar, name_en, is_system, superuser) VALUES ($1, $2, $3, true, $4)
       ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug RETURNING id`,
      [role.slug, role.nameAr, role.nameEn, !!role.superuser]);
    const roleId = r.rows[0].id;
    for (const g of role.grants) {
      await q.query('INSERT INTO role_grants (role_id, resource, action, scope) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [roleId, g.resource, g.action, g.scope ?? 'all']);
    }
    for (const f of role.fieldRules ?? []) {
      await q.query('INSERT INTO role_field_rules (role_id, resource, field, access) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [roleId, f.resource, f.field, f.access]);
    }
  }

  const branch = await q.query<{ id: string }>(
    `INSERT INTO branches (code, name) VALUES ('MAIN', 'الفرع الرئيسي') ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id`);

  const defaults: Record<string, unknown> = {
    businessName: p.businessName, currency: 'SAR', vatRate: 15, locale: 'ar', posMode: v.posMode, vertical: p.vertical,
  };
  for (const [k, val] of Object.entries(defaults)) {
    await q.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [k, JSON.stringify(val)]);
  }

  if (p.owner) {
    const u = await q.query<{ id: string }>(
      `INSERT INTO users (username, display_name, email, password_hash, is_owner, must_change_password) VALUES ($1, $2, $3, $4, true, $5)
       ON CONFLICT ((lower(username))) DO UPDATE SET username = EXCLUDED.username RETURNING id`,
      [p.owner.username, p.owner.displayName, p.owner.email, p.owner.passwordHash, p.owner.mustChangePassword !== false]);
    await q.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE slug = 'owner' ON CONFLICT DO NOTHING`, [u.rows[0].id]);
    await q.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [u.rows[0].id, branch.rows[0].id]);
  }
}

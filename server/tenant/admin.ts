// Tenant self-administration: users, roles (grants + field rules), branches, permission catalog, plan limits.
// Anti-escalation rule: an actor can only hand out what they hold themselves (scope included), can never
// create superuser roles, and only an owner may touch owner accounts.
import {
  ACTIONS, can, compilePermissions, fieldAccess, scopeOf,
  type Action, type FieldAccess, type FieldRule, type Grant, type PermissionSet, type RoleDefinition, type Scope,
} from '../../core/permissions/engine';
import { MODULES, RESOURCE_MODULE, getResource, NAV_GROUPS } from '../../core/modules/registry';
import { ENTITIES } from '../../core/forms/entities';
import { planById, withinLimit, type LimitKey } from '../../core/tenancy/tenancy';
import { sanitizeText } from '../../core/forms/schema';
import type { Queryable } from '../db/driver';
import type { TenantPrincipal } from '../auth/service';
import { hashPassword, validateNewPassword } from '../auth/passwords';
import { AppError, forbidden, notFound } from '../http/errors';

const SCOPE_RANK: Record<Scope, number> = { own: 1, branch: 2, all: 3 };
const FIELD_RANK: Record<FieldAccess, number> = { hidden: 0, read: 1, write: 2 };
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const ROLE_SLUG = /^[a-z][a-z0-9_]{1,40}$/;
const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const invalid = (fields: Record<string, string>) => new AppError(422, 'VALIDATION_FAILED', 'تحقق من البيانات المدخلة', fields);

function need(p: TenantPrincipal, resource: string, action: Action) {
  if (!can(p.permissions, resource, action)) throw forbidden();
}

async function audit(p: TenantPrincipal, action: string, resource: string, id: string, changes: Record<string, unknown>, ip?: string) {
  await p.db.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [p.userId, action, resource, id, JSON.stringify(changes), ip ?? null]);
}

// ---------------------------------------------------------------- plan limits
export async function assertWithinPlan(p: TenantPrincipal, key: LimitKey, count: () => Promise<number>) {
  const plan = planById(p.tenant.row.plan_id, p.tenant.plans);
  if (!plan) throw new AppError(403, 'PLAN_LIMIT', 'خطة الاشتراك غير معروفة');
  if (!withinLimit(plan, key, await count())) {
    const label: Record<LimitKey, string> = { maxUsers: 'المستخدمين', maxBranches: 'الفروع', maxDevices: 'الأجهزة', maxItems: 'الأصناف' };
    throw new AppError(403, 'PLAN_LIMIT', `وصلت للحد الأقصى لعدد ${label[key]} في خطتك (${plan.limits[key]})؛ تواصل معنا للترقية`);
  }
}

const countRows = (db: Queryable, sql: string) => async () => Number((await db.query<{ n: number }>(sql)).rows[0].n);

// ---------------------------------------------------------------- anti-escalation
/** Every grant of the role must be held by the actor with at least the same scope. */
export function canGrantRole(actor: PermissionSet, role: Pick<RoleDefinition, 'grants' | 'fieldRules' | 'superuser'>): { ok: boolean; reason?: string } {
  if (actor.superuser) return { ok: true };
  if (role.superuser) return { ok: false, reason: 'لا يمكن منح صلاحيات المالك الكاملة' };
  for (const g of role.grants) {
    if (g.resource === '*' || g.action === '*') return { ok: false, reason: 'الصلاحيات الشاملة (*) غير مسموحة' };
    const mine = scopeOf(actor, g.resource, g.action as Action);
    if (!mine || SCOPE_RANK[mine] < SCOPE_RANK[g.scope ?? 'all']) {
      return { ok: false, reason: `لا تملك الصلاحية ${g.resource}:${g.action} لتمنحها` };
    }
  }
  // field visibility: the role may not see/write a field more than the actor can
  const compiled = compilePermissions([{ slug: 'x', nameAr: 'x', nameEn: 'x', grants: role.grants, fieldRules: role.fieldRules }]);
  const resources = new Set(role.grants.map((g) => g.resource));
  for (const res of resources) {
    const fields = new Set<string>(ENTITIES[res]?.fields.map((f) => f.name) ?? []);
    for (const k of Object.keys(actor.fields)) if (k.startsWith(res + '.')) fields.add(k.slice(res.length + 1));
    for (const f of fields) {
      if (FIELD_RANK[fieldAccess(compiled, res, f)] > FIELD_RANK[fieldAccess(actor, res, f)]) {
        return { ok: false, reason: `لا يمكن منح وصول للحقل ${res}.${f} أعلى من وصولك` };
      }
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------- catalog
/** What can be granted in this tenant: enabled modules → resources → actions (+ fields with entity defs). */
export function permissionCatalog(p: TenantPrincipal) {
  need(p, 'roles', 'view');
  const disabled = p.tenant.features.disabledResources;
  const ownerOnlyResources = new Set(
    MODULES.flatMap((m) => m.pages.filter((pg) => pg.ownerOnly && pg.resource).map((pg) => pg.resource!)),
  );
  return MODULES
    .filter((m) => !m.platform && m.status !== 'planned' && p.tenant.modules.has(m.id))
    .map((m) => ({
      id: m.id, labelAr: m.labelAr, labelEn: m.labelEn, group: m.group, groupLabelAr: NAV_GROUPS[m.group]?.labelAr,
      resources: m.resources
        .filter((r) => !disabled.has(r.id) && !ownerOnlyResources.has(r.id))
        .map((r) => ({
          id: r.id, labelAr: r.labelAr, labelEn: r.labelEn, actions: r.actions,
          fields: (ENTITIES[r.id]?.fields ?? []).map((f) => ({ name: f.name, labelAr: f.labelAr, labelEn: f.labelEn })),
        })),
    }))
    .filter((m) => m.resources.length > 0);
}

// ---------------------------------------------------------------- roles
interface RoleRow { id: string; slug: string; name_ar: string; name_en: string; is_system: boolean; superuser: boolean }

async function loadRoleDefs(db: Queryable, where = '', params: unknown[] = []) {
  const roles = await db.query<RoleRow & { users: number }>(
    `SELECT r.*, (SELECT count(*)::int FROM user_roles ur WHERE ur.role_id = r.id) AS users FROM roles r ${where} ORDER BY r.is_system DESC, r.name_ar`, params);
  if (!roles.rows.length) return [];
  const ids = roles.rows.map((r) => r.id);
  const g = await db.query<{ role_id: string; resource: string; action: Action; scope: Scope }>('SELECT * FROM role_grants WHERE role_id = ANY($1::uuid[])', [ids]);
  const f = await db.query<{ role_id: string; resource: string; field: string; access: FieldAccess }>('SELECT * FROM role_field_rules WHERE role_id = ANY($1::uuid[])', [ids]);
  return roles.rows.map((r) => ({
    id: r.id, slug: r.slug, nameAr: r.name_ar, nameEn: r.name_en, isSystem: r.is_system, superuser: r.superuser, users: r.users,
    grants: g.rows.filter((x) => x.role_id === r.id).map((x) => ({ resource: x.resource, action: x.action, scope: x.scope })),
    fieldRules: f.rows.filter((x) => x.role_id === r.id).map((x) => ({ resource: x.resource, field: x.field, access: x.access })),
  }));
}

export async function listRoles(p: TenantPrincipal) {
  need(p, 'roles', 'view');
  return loadRoleDefs(p.db);
}

function parseRoleInput(input: any, mode: 'create' | 'update') {
  const errors: Record<string, string> = {};
  const out: { slug?: string; nameAr?: string; nameEn?: string; grants?: Grant[]; fieldRules?: FieldRule[] } = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid({ _: 'بيانات غير صالحة' });
  const allowed = new Set(['slug', 'nameAr', 'nameEn', 'grants', 'fieldRules']);
  const unknown = Object.keys(input).filter((k) => !allowed.has(k));
  if (unknown.length) throw new AppError(422, 'UNKNOWN_FIELDS', 'حقول غير معروفة', Object.fromEntries(unknown.map((k) => [k, 'حقل غير معروف'])));

  if (mode === 'create' || input.slug !== undefined) {
    if (typeof input.slug !== 'string' || !ROLE_SLUG.test(input.slug)) errors.slug = 'المعرّف: حروف إنجليزية صغيرة وأرقام و _ (2-41)';
    else out.slug = input.slug;
  }
  for (const k of ['nameAr', 'nameEn'] as const) {
    if (mode === 'create' || input[k] !== undefined) {
      const v = typeof input[k] === 'string' ? sanitizeText(input[k]) : '';
      if (v.length < 2 || v.length > 60) errors[k] = 'الاسم بين 2 و60 حرفاً';
      else out[k] = v;
    }
  }
  if (mode === 'create' || input.grants !== undefined) {
    if (!Array.isArray(input.grants) || input.grants.length > 2000) errors.grants = 'قائمة صلاحيات غير صالحة';
    else {
      const seen = new Set<string>();
      out.grants = [];
      for (const g of input.grants) {
        const res = typeof g?.resource === 'string' ? getResource(g.resource) : undefined;
        const scope: Scope = g?.scope ?? 'all';
        if (!res || !(ACTIONS as readonly string[]).includes(g.action) || !res.actions.includes(g.action) || !(scope in SCOPE_RANK)) {
          errors.grants = `صلاحية غير صالحة: ${String(g?.resource)}:${String(g?.action)}`;
          break;
        }
        const key = `${res.id}:${g.action}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.grants.push({ resource: res.id, action: g.action, scope });
      }
    }
  }
  if (mode === 'create' || input.fieldRules !== undefined) {
    const rules = input.fieldRules ?? [];
    if (!Array.isArray(rules) || rules.length > 2000) errors.fieldRules = 'قواعد الحقول غير صالحة';
    else {
      out.fieldRules = [];
      for (const r of rules) {
        if (!getResource(r?.resource) || typeof r?.field !== 'string' || !FIELD_NAME.test(r.field) || !['hidden', 'read', 'write'].includes(r?.access)) {
          errors.fieldRules = `قاعدة حقل غير صالحة: ${String(r?.resource)}.${String(r?.field)}`;
          break;
        }
        out.fieldRules.push({ resource: r.resource, field: r.field, access: r.access });
      }
    }
  }
  if (Object.keys(errors).length) throw invalid(errors);
  return out;
}

async function writeRoleChildren(q: Queryable, roleId: string, grants?: Grant[], fieldRules?: FieldRule[]) {
  if (grants) {
    await q.query('DELETE FROM role_grants WHERE role_id = $1', [roleId]);
    for (const g of grants) await q.query('INSERT INTO role_grants (role_id, resource, action, scope) VALUES ($1, $2, $3, $4)', [roleId, g.resource, g.action, g.scope ?? 'all']);
  }
  if (fieldRules) {
    await q.query('DELETE FROM role_field_rules WHERE role_id = $1', [roleId]);
    for (const f of fieldRules) {
      await q.query('INSERT INTO role_field_rules (role_id, resource, field, access) VALUES ($1, $2, $3, $4) ON CONFLICT (role_id, resource, field) DO UPDATE SET access = EXCLUDED.access',
        [roleId, f.resource, f.field, f.access]);
    }
  }
}

export async function createRole(p: TenantPrincipal, input: unknown, ip?: string) {
  need(p, 'roles', 'create');
  const v = parseRoleInput(input, 'create');
  const check = canGrantRole(p.permissions, { grants: v.grants!, fieldRules: v.fieldRules });
  if (!check.ok) throw new AppError(403, 'ESCALATION', check.reason!);
  const id = await p.db.tx(async (q) => {
    const r = await q.query<{ id: string }>('INSERT INTO roles (slug, name_ar, name_en) VALUES ($1, $2, $3) RETURNING id', [v.slug, v.nameAr, v.nameEn]);
    await writeRoleChildren(q, r.rows[0].id, v.grants, v.fieldRules);
    return r.rows[0].id;
  });
  await audit(p, 'create', 'roles', id, { slug: v.slug, grants: v.grants!.length, fieldRules: v.fieldRules!.length }, ip);
  return (await loadRoleDefs(p.db, 'WHERE r.id = $1', [id]))[0];
}

export async function updateRole(p: TenantPrincipal, id: string, input: unknown, ip?: string) {
  need(p, 'roles', 'update');
  if (!UUID.test(id)) throw notFound();
  const current = (await loadRoleDefs(p.db, 'WHERE r.id = $1', [id]))[0];
  if (!current) throw notFound();
  if (current.superuser) throw new AppError(403, 'ROLE_LOCKED', 'دور المالك لا يُعدَّل');
  const v = parseRoleInput(input, 'update');
  if (v.slug && v.slug !== current.slug) throw invalid({ slug: 'لا يمكن تغيير معرّف الدور' });
  const isHiddenResource = (res: string) => {
    const mod = RESOURCE_MODULE.get(res) ?? '';
    return !p.tenant.modules.has(mod) || p.tenant.features.disabledResources.has(res);
  };
  const hiddenGrants = current.grants.filter((g) => isHiddenResource(g.resource));
  const hiddenFields = current.fieldRules.filter((f) => isHiddenResource(f.resource));

  const visibleIncomingGrants = v.grants ? v.grants.filter((g) => !isHiddenResource(g.resource)) : undefined;
  const visibleIncomingFields = v.fieldRules ? v.fieldRules.filter((f) => !isHiddenResource(f.resource)) : undefined;

  const check = canGrantRole(p.permissions, {
    grants: visibleIncomingGrants ?? current.grants.filter((g) => !isHiddenResource(g.resource)),
    fieldRules: visibleIncomingFields ?? current.fieldRules.filter((f) => !isHiddenResource(f.resource)),
  });
  if (!check.ok) throw new AppError(403, 'ESCALATION', check.reason!);
  // you cannot edit a role you hold yourself (prevents self-escalation/lock-out via your own role)
  if (!p.permissions.superuser && p.roles.includes(current.slug)) throw new AppError(403, 'OWN_ROLE', 'لا يمكنك تعديل دور مُسند إليك');
  const nextGrants = visibleIncomingGrants ? [...visibleIncomingGrants, ...hiddenGrants] : undefined;
  const nextFields = visibleIncomingFields ? [...visibleIncomingFields, ...hiddenFields] : undefined;
  await p.db.tx(async (q) => {
    await q.query('UPDATE roles SET name_ar = COALESCE($2, name_ar), name_en = COALESCE($3, name_en), updated_at = now() WHERE id = $1', [id, v.nameAr ?? null, v.nameEn ?? null]);
    await writeRoleChildren(q, id, nextGrants, nextFields);
  });
  await audit(p, 'update', 'roles', id, { nameAr: v.nameAr, grants: v.grants?.length, fieldRules: v.fieldRules?.length }, ip);
  return (await loadRoleDefs(p.db, 'WHERE r.id = $1', [id]))[0];
}

export async function deleteRole(p: TenantPrincipal, id: string, ip?: string) {
  need(p, 'roles', 'delete');
  if (!UUID.test(id)) throw notFound();
  const role = (await loadRoleDefs(p.db, 'WHERE r.id = $1', [id]))[0];
  if (!role) throw notFound();
  if (role.isSystem) throw new AppError(409, 'ROLE_SYSTEM', 'لا يمكن حذف دور أساسي؛ يمكنك تعديل صلاحياته');
  if (role.users > 0) throw new AppError(409, 'ROLE_IN_USE', `الدور مُسند إلى ${role.users} مستخدم؛ انقلهم لدور آخر أولاً`);
  await p.db.query('DELETE FROM roles WHERE id = $1', [id]);
  await audit(p, 'delete', 'roles', id, { slug: role.slug }, ip);
}

// ---------------------------------------------------------------- users
interface UserRow {
  id: string; username: string; display_name: string; email: string | null; is_owner: boolean; is_active: boolean;
  must_change_password: boolean; locked_until: Date | string | null; last_login_at: Date | string | null; created_at: Date | string;
}

async function loadUsers(db: Queryable, where = '', params: unknown[] = []) {
  const users = await db.query<UserRow>(`SELECT id, username, display_name, email, is_owner, is_active, must_change_password, locked_until, last_login_at, created_at FROM users ${where} ORDER BY is_owner DESC, display_name`, params);
  if (!users.rows.length) return [];
  const ids = users.rows.map((u) => u.id);
  const roles = await db.query<{ user_id: string; slug: string }>('SELECT ur.user_id, r.slug FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ANY($1::uuid[])', [ids]);
  const branches = await db.query<{ user_id: string; branch_id: string }>('SELECT user_id, branch_id FROM user_branches WHERE user_id = ANY($1::uuid[])', [ids]);
  const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
  return users.rows.map((u) => ({
    id: u.id, username: u.username, displayName: u.display_name, email: u.email, isOwner: u.is_owner, isActive: u.is_active,
    mustChangePassword: u.must_change_password, locked: !!u.locked_until && new Date(u.locked_until).getTime() > Date.now(),
    lastLoginAt: iso(u.last_login_at), createdAt: iso(u.created_at),
    roles: roles.rows.filter((r) => r.user_id === u.id).map((r) => r.slug),
    branchIds: branches.rows.filter((b) => b.user_id === u.id).map((b) => b.branch_id),
  }));
}

export async function listUsers(p: TenantPrincipal) {
  need(p, 'users', 'view');
  return loadUsers(p.db);
}

async function resolveRoles(p: TenantPrincipal, q: Queryable, slugs: unknown): Promise<string[]> {
  if (!Array.isArray(slugs) || slugs.length > 20 || slugs.some((s) => typeof s !== 'string')) throw invalid({ roles: 'قائمة أدوار غير صالحة' });
  if (!slugs.length) throw invalid({ roles: 'اختر دوراً واحداً على الأقل' });
  const defs = await loadRoleDefs(q, 'WHERE r.slug = ANY($1::text[])', [slugs]);
  if (defs.length !== new Set(slugs).size) throw invalid({ roles: 'دور غير موجود' });
  for (const d of defs) {
    const check = canGrantRole(p.permissions, d);
    if (!check.ok) throw new AppError(403, 'ESCALATION', `${d.nameAr}: ${check.reason}`);
  }
  return defs.map((d) => d.id);
}

async function resolveBranches(p: TenantPrincipal, q: Queryable, ids: unknown): Promise<string[]> {
  if (!Array.isArray(ids) || ids.length > 200 || ids.some((s) => typeof s !== 'string' || !UUID.test(s))) throw invalid({ branchIds: 'قائمة فروع غير صالحة' });
  if (!ids.length) throw invalid({ branchIds: 'اختر فرعاً واحداً على الأقل' });
  const r = await q.query<{ id: string }>('SELECT id FROM branches WHERE id = ANY($1::uuid[]) AND is_active', [ids]);
  if (r.rows.length !== new Set(ids).size) throw invalid({ branchIds: 'فرع غير موجود أو غير نشط' });
  if (!p.permissions.superuser && r.rows.some((x) => !p.branchIds.includes(x.id))) {
    throw new AppError(403, 'ESCALATION', 'لا يمكنك إسناد فرع لست مسنداً إليه');
  }
  return r.rows.map((x) => x.id);
}

export async function createUser(p: TenantPrincipal, input: any, ip?: string) {
  need(p, 'users', 'create');
  if (!input || typeof input !== 'object') throw invalid({ _: 'بيانات غير صالحة' });
  const errors: Record<string, string> = {};
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  if (!USERNAME.test(username)) errors.username = 'اسم المستخدم: 3-32 حرفاً إنجليزياً صغيراً أو أرقام أو . _ -';
  const displayName = typeof input.displayName === 'string' ? sanitizeText(input.displayName) : '';
  if (displayName.length < 2 || displayName.length > 80) errors.displayName = 'الاسم بين 2 و80 حرفاً';
  const email = input.email == null || input.email === '' ? null : String(input.email).trim().toLowerCase();
  if (email && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(email)) errors.email = 'بريد إلكتروني غير صالح';
  const pw = validateNewPassword(typeof input.password === 'string' ? input.password : '');
  if (!pw.ok) errors.password = pw.reason ?? 'كلمة مرور ضعيفة';
  if (Object.keys(errors).length) throw invalid(errors);

  await assertWithinPlan(p, 'maxUsers', countRows(p.db, 'SELECT count(*)::int AS n FROM users WHERE is_active'));
  const hash = await hashPassword(input.password);
  const id = await p.db.tx(async (q) => {
    const roleIds = await resolveRoles(p, q, input.roles);
    const branchIds = await resolveBranches(p, q, input.branchIds);
    const dup = await q.query('SELECT 1 FROM users WHERE lower(username) = $1', [username]);
    if (dup.rows.length) throw new AppError(409, 'USERNAME_TAKEN', 'اسم المستخدم مستخدم بالفعل', { username: 'اسم المستخدم مستخدم بالفعل' });
    const u = await q.query<{ id: string }>(
      'INSERT INTO users (username, display_name, email, password_hash, must_change_password) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [username, displayName, email, hash, input.mustChangePassword !== false]);
    for (const r of roleIds) await q.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [u.rows[0].id, r]);
    for (const b of branchIds) await q.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2)', [u.rows[0].id, b]);
    return u.rows[0].id;
  });
  await audit(p, 'create', 'users', id, { username, roles: input.roles, branchIds: input.branchIds }, ip);
  return (await loadUsers(p.db, 'WHERE id = $1', [id]))[0];
}

async function targetUser(p: TenantPrincipal, id: string) {
  if (!UUID.test(id)) throw notFound();
  const u = (await loadUsers(p.db, 'WHERE id = $1', [id]))[0];
  if (!u) throw notFound();
  if (u.isOwner && !p.isOwner) throw new AppError(403, 'OWNER_PROTECTED', 'حساب المالك لا يعدّله إلا المالك');
  // resetting the password of someone with more rights would be a way to take those rights
  if (id !== p.userId && !p.permissions.superuser && u.roles.length) {
    for (const d of await loadRoleDefs(p.db, 'WHERE r.slug = ANY($1::text[])', [u.roles])) {
      if (!canGrantRole(p.permissions, d).ok) throw new AppError(403, 'ESCALATION', 'لا يمكنك تعديل مستخدم صلاحياته أعلى من صلاحياتك');
    }
  }
  return u;
}

export async function updateUser(p: TenantPrincipal, id: string, input: any, ip?: string) {
  need(p, 'users', 'update');
  const u = await targetUser(p, id);
  if (!input || typeof input !== 'object') throw invalid({ _: 'بيانات غير صالحة' });
  const allowed = new Set(['displayName', 'email', 'isActive', 'roles', 'branchIds']);
  const unknown = Object.keys(input).filter((k) => !allowed.has(k));
  if (unknown.length) throw new AppError(422, 'UNKNOWN_FIELDS', 'حقول غير معروفة', Object.fromEntries(unknown.map((k) => [k, 'حقل غير معروف'])));
  const self = id === p.userId;
  if (self && (input.isActive !== undefined || input.roles !== undefined || input.branchIds !== undefined)) {
    throw new AppError(403, 'SELF_CHANGE', 'لا يمكنك تغيير أدوارك أو فروعك أو إيقاف حسابك بنفسك');
  }
  if (u.isOwner && (input.isActive === false || input.roles !== undefined)) throw new AppError(403, 'OWNER_PROTECTED', 'لا يمكن إيقاف المالك أو تغيير دوره');
  const errors: Record<string, string> = {};
  const displayName = input.displayName === undefined ? undefined : sanitizeText(String(input.displayName));
  if (displayName !== undefined && (displayName.length < 2 || displayName.length > 80)) errors.displayName = 'الاسم بين 2 و80 حرفاً';
  const email = input.email === undefined ? undefined : input.email === null || input.email === '' ? null : String(input.email).trim().toLowerCase();
  if (email && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(email)) errors.email = 'بريد إلكتروني غير صالح';
  if (input.isActive !== undefined && typeof input.isActive !== 'boolean') errors.isActive = 'قيمة غير صالحة';
  if (Object.keys(errors).length) throw invalid(errors);
  if (input.isActive === true && !u.isActive) {
    await assertWithinPlan(p, 'maxUsers', countRows(p.db, 'SELECT count(*)::int AS n FROM users WHERE is_active'));
  }
  await p.db.tx(async (q) => {
    // a user who loses roles must not keep privileges the actor could not grant: removing is always allowed
    if (input.roles !== undefined) {
      const roleIds = await resolveRoles(p, q, input.roles);
      await q.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      for (const r of roleIds) await q.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [id, r]);
    }
    if (input.branchIds !== undefined) {
      const branchIds = await resolveBranches(p, q, input.branchIds);
      await q.query('DELETE FROM user_branches WHERE user_id = $1', [id]);
      for (const b of branchIds) await q.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2)', [id, b]);
    }
    await q.query(
      `UPDATE users SET display_name = COALESCE($2, display_name), email = CASE WHEN $3::boolean THEN $4 ELSE email END,
         is_active = COALESCE($5, is_active),
         session_version = session_version + CASE WHEN $5::boolean = false THEN 1 ELSE 0 END, updated_at = now() WHERE id = $1`,
      [id, displayName ?? null, email !== undefined, email ?? null, input.isActive ?? null]);
  });
  await audit(p, 'update', 'users', id, { displayName, email, isActive: input.isActive, roles: input.roles, branchIds: input.branchIds }, ip);
  return (await loadUsers(p.db, 'WHERE id = $1', [id]))[0];
}

/** Admin password reset: forces a change at next login, unlocks, and ends every session of that user. */
export async function resetUserPassword(p: TenantPrincipal, id: string, password: unknown, ip?: string) {
  need(p, 'users', 'update');
  await targetUser(p, id);
  if (id === p.userId) throw new AppError(403, 'SELF_CHANGE', 'غيّر كلمة مرورك من صفحة حسابك');
  const v = validateNewPassword(typeof password === 'string' ? password : '');
  if (!v.ok) throw invalid({ password: v.reason ?? 'كلمة مرور ضعيفة' });
  await p.db.query(
    `UPDATE users SET password_hash = $2, must_change_password = true, failed_attempts = 0, locked_until = NULL,
       session_version = session_version + 1, updated_at = now() WHERE id = $1`, [id, await hashPassword(password as string)]);
  await audit(p, 'reset_password', 'users', id, {}, ip);
}

// ---------------------------------------------------------------- branches
const BRANCH_CODE = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;

export async function listBranches(p: TenantPrincipal) {
  // every signed-in user may see the branch names (needed by most screens); management needs branches:*
  const { rows } = await p.db.query<{ id: string; code: string; name: string; is_active: boolean }>('SELECT id, code, name, is_active FROM branches ORDER BY code');
  return rows.map((b) => ({ id: b.id, code: b.code, name: b.name, isActive: b.is_active }));
}

function parseBranch(input: any, mode: 'create' | 'update') {
  if (!input || typeof input !== 'object') throw invalid({ _: 'بيانات غير صالحة' });
  const errors: Record<string, string> = {};
  const out: { code?: string; name?: string; isActive?: boolean } = {};
  if (mode === 'create' || input.code !== undefined) {
    const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
    if (!BRANCH_CODE.test(code)) errors.code = 'الكود: حروف إنجليزية كبيرة وأرقام (حتى 16)';
    else out.code = code;
  }
  if (mode === 'create' || input.name !== undefined) {
    const name = typeof input.name === 'string' ? sanitizeText(input.name) : '';
    if (name.length < 2 || name.length > 80) errors.name = 'اسم الفرع بين 2 و80 حرفاً';
    else out.name = name;
  }
  if (input.isActive !== undefined) {
    if (typeof input.isActive !== 'boolean') errors.isActive = 'قيمة غير صالحة';
    else out.isActive = input.isActive;
  }
  if (Object.keys(errors).length) throw invalid(errors);
  return out;
}

export async function createBranch(p: TenantPrincipal, input: unknown, ip?: string) {
  need(p, 'branches', 'create');
  const v = parseBranch(input, 'create');
  await assertWithinPlan(p, 'maxBranches', countRows(p.db, 'SELECT count(*)::int AS n FROM branches WHERE is_active'));
  const dup = await p.db.query('SELECT 1 FROM branches WHERE code = $1', [v.code]);
  if (dup.rows.length) throw new AppError(409, 'DUPLICATE', 'كود الفرع مستخدم', { code: 'كود الفرع مستخدم' });
  const r = await p.db.query<{ id: string }>('INSERT INTO branches (code, name) VALUES ($1, $2) RETURNING id', [v.code, v.name]);
  // the creator can work in the new branch right away
  await p.db.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [p.userId, r.rows[0].id]);
  await audit(p, 'create', 'branches', r.rows[0].id, v, ip);
  return (await listBranches(p)).find((b) => b.id === r.rows[0].id);
}

export async function updateBranch(p: TenantPrincipal, id: string, input: unknown, ip?: string) {
  need(p, 'branches', 'update');
  if (!UUID.test(id)) throw notFound();
  const v = parseBranch(input, 'update');
  const cur = await p.db.query<{ is_active: boolean; code: string }>('SELECT is_active, code FROM branches WHERE id = $1', [id]);
  if (!cur.rows[0]) throw notFound();
  if (v.code && v.code !== cur.rows[0].code) throw invalid({ code: 'لا يمكن تغيير كود الفرع' });
  if (v.isActive === false) {
    const active = await p.db.query<{ n: number }>('SELECT count(*)::int AS n FROM branches WHERE is_active AND id <> $1', [id]);
    if (!active.rows[0].n) throw new AppError(409, 'LAST_BRANCH', 'لا يمكن إيقاف آخر فرع نشط');
  }
  if (v.isActive === true && !cur.rows[0].is_active) {
    await assertWithinPlan(p, 'maxBranches', countRows(p.db, 'SELECT count(*)::int AS n FROM branches WHERE is_active'));
  }
  await p.db.query('UPDATE branches SET name = COALESCE($2, name), is_active = COALESCE($3, is_active), updated_at = now() WHERE id = $1', [id, v.name ?? null, v.isActive ?? null]);
  await audit(p, 'update', 'branches', id, v, ip);
  return (await listBranches(p)).find((b) => b.id === id);
}

// ---------------------------------------------------------------- audit log (tenant)
export async function listAudit(p: TenantPrincipal, query: { limit?: unknown; before?: unknown }) {
  need(p, 'audit_log', 'view');
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const before = Number(query.before) > 0 ? Number(query.before) : null;
  const { rows } = await p.db.query<{ id: string; at: Date; user_id: string | null; display_name: string | null; action: string; resource: string | null; record_id: string | null; changes: unknown; ip: string | null }>(
    `SELECT a.id, a.at, a.user_id, u.display_name, a.action, a.resource, a.record_id, a.changes, a.ip
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE ($1::bigint IS NULL OR a.id < $1) ORDER BY a.id DESC LIMIT $2`, [before, limit]);
  return rows.map((r) => ({ ...r, id: Number(r.id), at: new Date(r.at).toISOString() }));
}

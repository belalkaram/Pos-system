// Login + per-request principal loading for tenant users and platform (super) admins.
import { compilePermissions, type PermissionSet, type RoleDefinition, type Action, type Scope, type FieldAccess } from '../../core/permissions/engine';
import { tenantAccess } from '../../core/tenancy/tenancy';
import type { Vertical } from '../../core/modules/registry';
import type { Db, Queryable } from '../db/driver';
import { TenantDbUnavailable, type Topology } from '../db/topology';
import { AppError } from '../http/errors';
import { loadTenantState, type TenantState } from '../platform/tenants';
import { dummyHash, hashPassword, validateNewPassword, verifyPassword } from './passwords';
import type { TokenService } from './tokens';
import { hashRecovery, RECOVERY_PATTERN, verifyCode, type SecretBox } from './totp';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

const invalid = () => new AppError(401, 'INVALID_CREDENTIALS', 'بيانات الدخول غير صحيحة');
const locked = () => new AppError(423, 'ACCOUNT_LOCKED', `الحساب مقفل مؤقتاً بعد ${MAX_FAILED_ATTEMPTS} محاولات فاشلة؛ حاول بعد ${LOCK_MINUTES} دقيقة`);

export function tenantBlocked(state: TenantState): AppError | null {
  const st = state.row.status;
  if (st === 'provisioning' || st === 'failed') return new AppError(503, 'TENANT_NOT_READY', 'حساب المتجر قيد التجهيز');
  const a = tenantAccess(state.config);
  if (a.allowed) return null;
  const msg: Record<string, string> = {
    SUSPENDED: 'تم إيقاف حساب المتجر، تواصل مع الدعم', CANCELLED: 'تم إلغاء اشتراك المتجر',
    TRIAL_EXPIRED: 'انتهت الفترة التجريبية', PAST_DUE: 'الاشتراك متأخر السداد',
  };
  return new AppError(403, `TENANT_${a.reason}`, msg[a.reason]);
}

interface UserRow {
  id: string; username: string; display_name: string; password_hash: string; is_active: boolean; is_owner: boolean;
  must_change_password: boolean; failed_attempts: number; locked_until: string | Date | null; session_version: number;
}

/** Failed attempts are recorded in the tenant DB, so locks survive restarts and work across API instances. */
async function recordFailure(db: Queryable, table: 'users' | 'platform_admins', id: string) {
  await db.query(
    `UPDATE ${table} SET failed_attempts = failed_attempts + 1,
       locked_until = CASE WHEN failed_attempts + 1 >= $2 THEN now() + make_interval(mins => $3::int) ELSE locked_until END,
       updated_at = now() WHERE id = $1`, [id, MAX_FAILED_ATTEMPTS, LOCK_MINUTES]);
}

const isLocked = (lockedUntil: string | Date | null) => !!lockedUntil && new Date(lockedUntil).getTime() > Date.now();

export async function tenantLogin(topo: Topology, tokens: TokenService, input: { tenant: unknown; username?: unknown; email?: unknown; password: unknown }) {
  const slug = typeof input.tenant === 'string' ? input.tenant.trim().toLowerCase() : '';
  const rawIdent = typeof input.username === 'string' && input.username.trim() ? input.username : input.email;
  const identifier = typeof rawIdent === 'string' ? rawIdent.trim().toLowerCase() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  if (!slug || !identifier || !password || password.length > 256 || identifier.length > 254 || slug.length > 64) {
    await verifyPassword(password || 'x', await dummyHash());
    throw invalid();
  }

  const dir = await topo.directory().query<{ tenant_id: string; vertical: Vertical }>('SELECT tenant_id, vertical FROM tenant_directory WHERE slug = $1', [slug]);
  const entry = dir.rows[0];
  if (!entry) { await verifyPassword(password, await dummyHash()); throw invalid(); }

  const hub = await topo.hub(entry.vertical);
  const state = await loadTenantState(hub, entry.vertical, entry.tenant_id);
  if (!state) { await verifyPassword(password, await dummyHash()); throw invalid(); }
  const blocked = tenantBlocked(state);
  if (blocked) throw blocked;

  const db = await topo.tenant(entry.tenant_id, entry.vertical);
  const { rows } = await db.query<UserRow>(
    `SELECT * FROM users
      WHERE lower(username) = $1 OR (email IS NOT NULL AND lower(email) = $1)
      ORDER BY (lower(username) = $1) DESC
      LIMIT 1`,
    [identifier],
  );
  const user = rows[0];
  if (!user) { await verifyPassword(password, await dummyHash()); throw invalid(); }
  if (isLocked(user.locked_until)) throw locked();
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok || !user.is_active) {
    if (!ok) await recordFailure(db, 'users', user.id);
    throw invalid();
  }
  await db.query('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [user.id]);
  await db.query('INSERT INTO audit_log (user_id, action) VALUES ($1, $2)', [user.id, 'auth.login']);
  const token = await tokens.sign({ kind: 'tenant', uid: user.id, tid: entry.tenant_id, v: entry.vertical, sv: user.session_version });
  return { token, mustChangePassword: user.must_change_password };
}

export interface TenantPrincipal {
  kind: 'tenant';
  userId: string;
  username: string;
  displayName: string;
  isOwner: boolean;
  mustChangePassword: boolean;
  tenantId: string;
  vertical: Vertical;
  tenant: TenantState;
  db: Db;
  permissions: PermissionSet;
  branchIds: string[];
  roles: string[];
}

export async function loadRoles(db: Queryable, userId: string): Promise<RoleDefinition[]> {
  const roles = await db.query<{ id: string; slug: string; name_ar: string; name_en: string; superuser: boolean; is_system: boolean }>(
    `SELECT r.id, r.slug, r.name_ar, r.name_en, r.superuser, r.is_system FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = $1`, [userId]);
  if (!roles.rows.length) return [];
  const ids = roles.rows.map((r) => r.id);
  const grants = await db.query<{ role_id: string; resource: string; action: Action; scope: Scope }>(
    'SELECT role_id, resource, action, scope FROM role_grants WHERE role_id = ANY($1::uuid[])', [ids]);
  const fields = await db.query<{ role_id: string; resource: string; field: string; access: FieldAccess }>(
    'SELECT role_id, resource, field, access FROM role_field_rules WHERE role_id = ANY($1::uuid[])', [ids]);
  return roles.rows.map((r) => ({
    slug: r.slug, nameAr: r.name_ar, nameEn: r.name_en, isSystem: r.is_system, superuser: r.superuser,
    grants: grants.rows.filter((g) => g.role_id === r.id).map((g) => ({ resource: g.resource, action: g.action, scope: g.scope })),
    fieldRules: fields.rows.filter((f) => f.role_id === r.id).map((f) => ({ resource: f.resource, field: f.field, access: f.access })),
  }));
}

export interface TenantSessionClaims {
  uid: string;
  tid: string;
  v: Vertical;
  sv: number;
}

/** Re-validated on EVERY request: user active, session version, tenant status — revocation is immediate. */
export async function loadPrincipalByClaims(topo: Topology, claims: TenantSessionClaims): Promise<TenantPrincipal> {
  const hub = await topo.hub(claims.v);
  const state = await loadTenantState(hub, claims.v, claims.tid);
  if (!state) throw new AppError(401, 'UNAUTHENTICATED', 'انتهت الجلسة، سجّل الدخول من جديد');
  const blocked = tenantBlocked(state);
  if (blocked) throw blocked;
  let db: Db;
  try {
    db = await topo.tenant(claims.tid, claims.v);
  } catch (e) {
    if (e instanceof TenantDbUnavailable) throw new AppError(503, 'TENANT_NOT_READY', 'قاعدة بيانات المتجر غير متاحة حالياً');
    throw e;
  }
  const { rows } = await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [claims.uid]);
  const user = rows[0];
  if (!user || !user.is_active || user.session_version !== claims.sv) {
    throw new AppError(401, 'UNAUTHENTICATED', 'انتهت الجلسة، سجّل الدخول من جديد');
  }
  const roles = await loadRoles(db, user.id);
  const branches = await db.query<{ branch_id: string }>('SELECT branch_id FROM user_branches WHERE user_id = $1', [user.id]);
  return {
    kind: 'tenant', userId: user.id, username: user.username, displayName: user.display_name, isOwner: user.is_owner,
    mustChangePassword: user.must_change_password, tenantId: claims.tid, vertical: claims.v, tenant: state, db,
    permissions: compilePermissions(roles), branchIds: branches.rows.map((b) => b.branch_id), roles: roles.map((r) => r.slug),
  };
}

export async function loadTenantPrincipal(topo: Topology, tokens: TokenService, token: string): Promise<TenantPrincipal> {
  const claims = await tokens.verifyTenant(token);
  if (!claims) throw new AppError(401, 'UNAUTHENTICATED', 'انتهت الجلسة، سجّل الدخول من جديد');
  return loadPrincipalByClaims(topo, claims);
}

/** Re-verifies owner password and lockout state before approving a tenant MCP OAuth consent request. */
export async function verifyTenantOwnerPassword(db: Queryable, userId: string, password: unknown): Promise<{ sessionVersion: number }> {
  const { rows } = await db.query<UserRow>('SELECT * FROM users WHERE id = $1', [userId]);
  const user = rows[0];
  if (!user || !user.is_active) {
    await verifyPassword(typeof password === 'string' ? password : 'x', await dummyHash());
    throw invalid();
  }
  if (!user.is_owner) throw new AppError(403, 'OWNER_ONLY', 'الربط متاح لمالك المتجر فقط');
  if (user.must_change_password) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'يجب تغيير كلمة المرور أولاً');
  if (isLocked(user.locked_until)) throw locked();
  const rawPassword = typeof password === 'string' ? password : '';
  if (!rawPassword || rawPassword.length > 256) {
    await verifyPassword(rawPassword || 'x', await dummyHash());
    await recordFailure(db, 'users', user.id);
    throw invalid();
  }
  const ok = await verifyPassword(rawPassword, user.password_hash);
  if (!ok) {
    await recordFailure(db, 'users', user.id);
    throw invalid();
  }
  await db.query('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1', [user.id]);
  return { sessionVersion: user.session_version };
}

export async function changeTenantPassword(p: TenantPrincipal, oldPassword: unknown, newPassword: unknown) {
  if (typeof oldPassword !== 'string' || typeof newPassword !== 'string') throw invalid();
  const { rows } = await p.db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [p.userId]);
  if (!rows[0] || !(await verifyPassword(oldPassword, rows[0].password_hash))) throw new AppError(400, 'INVALID_PASSWORD', 'كلمة المرور الحالية غير صحيحة');
  const v = validateNewPassword(newPassword);
  if (!v.ok) throw new AppError(422, 'WEAK_PASSWORD', v.reason, { newPassword: v.reason });
  // bumping session_version logs out every other session of this user
  await p.db.query('UPDATE users SET password_hash = $2, must_change_password = false, session_version = session_version + 1, updated_at = now() WHERE id = $1',
    [p.userId, await hashPassword(newPassword)]);
}

// ---------------- platform admins ----------------
interface AdminRow {
  id: string; email: string; name: string; password_hash: string; status: string; locked_until: string | Date | null; session_version: number;
  totp_enabled?: boolean; totp_secret?: string | null; totp_last_step?: string | number | null;
}

/**
 * Second factor of a platform admin: a 6-digit authenticator code (each 30 s step usable once) or one of the
 * one-time recovery codes. Both are consumed atomically, so two parallel sign-ins cannot reuse the same code.
 */
export async function checkSecondFactor(db: Queryable, box: SecretBox, admin: AdminRow, rawCode: string): Promise<'totp' | 'recovery' | null> {
  const code = rawCode.trim().toLowerCase();
  if (RECOVERY_PATTERN.test(code)) {
    const r = await db.query<{ id: string }>(
      'UPDATE platform_admins SET recovery_codes = recovery_codes - $2::text WHERE id = $1 AND recovery_codes ? $2::text RETURNING id',
      [admin.id, hashRecovery(code)]);
    return r.rows.length ? 'recovery' : null;
  }
  const secret = box.open(admin.totp_secret);
  if (!secret) return null;
  const last = admin.totp_last_step == null ? null : Number(admin.totp_last_step);
  const step = verifyCode(secret, code, Date.now(), last);
  if (step === null) return null;
  const r = await db.query<{ id: string }>(
    'UPDATE platform_admins SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id', [admin.id, step]);
  return r.rows.length ? 'totp' : null;
}

export async function platformLogin(topo: Topology, tokens: TokenService, input: { email: unknown; password: unknown; code?: unknown }) {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  const dir = topo.directory();
  const { rows } = email && password.length <= 256
    ? await dir.query<AdminRow>('SELECT * FROM platform_admins WHERE lower(email) = $1', [email])
    : { rows: [] as AdminRow[] };
  const admin = rows[0];
  if (!admin) { await verifyPassword(password || 'x', await dummyHash()); throw invalid(); }
  if (isLocked(admin.locked_until)) throw locked();
  const ok = await verifyPassword(password, admin.password_hash);
  if (!ok || admin.status !== 'active') {
    if (!ok) await recordFailure(dir, 'platform_admins', admin.id);
    throw invalid();
  }
  let factor: 'totp' | 'recovery' | null = null;
  if (admin.totp_enabled) {
    const code = typeof input.code === 'string' ? input.code : '';
    // the password was right: ask for the second step (the code never travels without the password)
    if (!code.trim()) throw new AppError(401, 'TOTP_REQUIRED', 'أدخل رمز التحقق من تطبيق المصادقة');
    factor = code.length <= 32 ? await checkSecondFactor(dir, tokens.box, admin, code) : null;
    if (!factor) {
      await recordFailure(dir, 'platform_admins', admin.id);
      throw new AppError(401, 'TOTP_INVALID', 'رمز التحقق غير صحيح أو مستخدم من قبل');
    }
  }
  await dir.query('UPDATE platform_admins SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [admin.id]);
  await dir.query('INSERT INTO platform_audit (admin_id, action, meta) VALUES ($1, $2, $3)', [admin.id, 'auth.login', JSON.stringify({ secondFactor: factor })]);
  return { token: await tokens.sign({ kind: 'platform', aid: admin.id, sv: admin.session_version }) };
}

export interface PlatformPrincipal { kind: 'platform'; adminId: string; email: string; name: string; totpEnabled: boolean }

export async function loadPlatformAdminByClaims(topo: Topology, claims: { aid: string; sv: number }): Promise<PlatformPrincipal> {
  const { rows } = await topo.directory().query<AdminRow>('SELECT * FROM platform_admins WHERE id = $1', [claims.aid]);
  const a = rows[0];
  if (!a || a.status !== 'active' || a.session_version !== claims.sv) throw new AppError(401, 'UNAUTHENTICATED', 'انتهت الجلسة، سجّل الدخول من جديد');
  return { kind: 'platform', adminId: a.id, email: a.email, name: a.name, totpEnabled: !!a.totp_enabled };
}

export async function loadPlatformPrincipal(topo: Topology, tokens: TokenService, token: string): Promise<PlatformPrincipal> {
  const claims = await tokens.verifyPlatform(token);
  if (!claims) throw new AppError(401, 'UNAUTHENTICATED', 'انتهت الجلسة، سجّل الدخول من جديد');
  return loadPlatformAdminByClaims(topo, claims);
}

/** Re-verifies platform admin password, TOTP enrollment, and a fresh second-factor code before approving platform MCP consent. */
export async function verifyPlatformAdminApproval(
  dir: Queryable,
  box: SecretBox,
  adminId: string,
  password: unknown,
  code: unknown,
): Promise<{ sessionVersion: number; factor: 'totp' | 'recovery' }> {
  const { rows } = await dir.query<AdminRow>('SELECT * FROM platform_admins WHERE id = $1', [adminId]);
  const admin = rows[0];
  if (!admin || admin.status !== 'active') {
    await verifyPassword(typeof password === 'string' ? password : 'x', await dummyHash());
    throw invalid();
  }
  if (!admin.totp_enabled) {
    throw new AppError(403, 'TOTP_SETUP_REQUIRED', 'يجب تفعيل التحقق بخطوتين قبل ربط أداة ذكاء اصطناعي');
  }
  if (isLocked(admin.locked_until)) throw locked();
  const rawPassword = typeof password === 'string' ? password : '';
  if (!rawPassword || rawPassword.length > 256) {
    await verifyPassword(rawPassword || 'x', await dummyHash());
    await recordFailure(dir, 'platform_admins', admin.id);
    throw invalid();
  }
  const ok = await verifyPassword(rawPassword, admin.password_hash);
  if (!ok) {
    await recordFailure(dir, 'platform_admins', admin.id);
    throw invalid();
  }
  const rawCode = typeof code === 'string' ? code : '';
  if (!rawCode.trim()) throw new AppError(401, 'TOTP_REQUIRED', 'أدخل رمز التحقق من تطبيق المصادقة');
  const factor = rawCode.length <= 32 ? await checkSecondFactor(dir, box, admin, rawCode) : null;
  if (!factor) {
    await recordFailure(dir, 'platform_admins', admin.id);
    throw new AppError(401, 'TOTP_INVALID', 'رمز التحقق غير صحيح أو مستخدم من قبل');
  }
  await dir.query('UPDATE platform_admins SET failed_attempts = 0, locked_until = NULL WHERE id = $1', [admin.id]);
  return { sessionVersion: admin.session_version, factor };
}

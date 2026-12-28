// Super Admin management beyond provisioning: platform admins, own password, store profile, owner password reset,
// trial extension, usage figures. Every change is audited in platform_audit (+ the vertical hub where it applies).
import type { Topology } from '../db/topology';
import type { Queryable } from '../db/driver';
import { AppError } from '../http/errors';
import { hashPassword, validateNewPassword, verifyPassword } from '../auth/passwords';
import { checkSecondFactor } from '../auth/service';
import { hashRecovery, newRecoveryCodes, newSecret, otpauthUrl, verifyCode, type SecretBox } from '../auth/totp';
import { findTenantVertical, setTenantPlan } from './tenants';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const invalid = (fields: Record<string, string>) => new AppError(422, 'VALIDATION_FAILED', 'تحقق من البيانات المدخلة', fields);
const notFound = () => new AppError(404, 'NOT_FOUND', 'غير موجود');
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const iso = (d: unknown) => (d == null ? null : new Date(d as string).toISOString());

async function audit(topo: Topology, adminId: string, action: string, entity: string, entityId: string, meta: Record<string, unknown>, ip?: string, hub?: Queryable) {
  await topo.directory().query('INSERT INTO platform_audit (admin_id, action, entity, entity_id, meta, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [adminId, action, entity, entityId, JSON.stringify(meta), ip ?? null]);
  if (hub) await hub.query('INSERT INTO hub_audit (actor, action, tenant_id, meta) VALUES ($1, $2, $3, $4)', [`platform:${adminId}`, action, entityId, JSON.stringify(meta)]);
}

// ---------------------------------------------------------------- platform admins
interface AdminRow { id: string; email: string; name: string; status: string; last_login_at: unknown; created_at: unknown; locked_until: unknown }

export async function listPlatformAdmins(topo: Topology) {
  const { rows } = await topo.directory().query<AdminRow>('SELECT id, email, name, status, last_login_at, created_at, locked_until, totp_enabled FROM platform_admins ORDER BY created_at');
  return rows.map((a) => ({
    id: a.id, email: a.email, name: a.name, isActive: a.status === 'active', lastLoginAt: iso(a.last_login_at), createdAt: iso(a.created_at),
    locked: !!a.locked_until && new Date(a.locked_until as string).getTime() > Date.now(),
    twoFactor: !!(a as any).totp_enabled,
  }));
}

export async function addPlatformAdmin(topo: Topology, actorId: string, input: any, ip?: string) {
  const email = clean(input?.email, 254).toLowerCase();
  const name = clean(input?.name, 80);
  const errors: Record<string, string> = {};
  if (!EMAIL.test(email)) errors.email = 'بريد إلكتروني غير صالح';
  if (name.length < 2) errors.name = 'الاسم مطلوب';
  const pw = validateNewPassword(typeof input?.password === 'string' ? input.password : '');
  if (!pw.ok) errors.password = pw.reason ?? 'كلمة مرور ضعيفة';
  if (Object.keys(errors).length) throw invalid(errors);
  const dir = topo.directory();
  if ((await dir.query('SELECT 1 FROM platform_admins WHERE lower(email) = $1', [email])).rows.length) {
    throw new AppError(409, 'DUPLICATE', 'البريد مستخدم لمشرف آخر', { email: 'البريد مستخدم لمشرف آخر' });
  }
  const { rows } = await dir.query<{ id: string }>('INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id', [email, name, await hashPassword(input.password)]);
  await audit(topo, actorId, 'admin.create', 'platform_admin', rows[0].id, { email }, ip);
  return (await listPlatformAdmins(topo)).find((a) => a.id === rows[0].id);
}

export async function setPlatformAdminActive(topo: Topology, actorId: string, id: string, isActive: unknown, ip?: string) {
  if (!UUID.test(id)) throw notFound();
  if (typeof isActive !== 'boolean') throw invalid({ isActive: 'قيمة غير صالحة' });
  if (id === actorId) throw new AppError(403, 'SELF_CHANGE', 'لا يمكنك إيقاف حسابك بنفسك');
  const dir = topo.directory();
  const cur = await dir.query<{ status: string }>('SELECT status FROM platform_admins WHERE id = $1', [id]);
  if (!cur.rows[0]) throw notFound();
  if (!isActive) {
    const others = await dir.query<{ n: number }>("SELECT count(*)::int AS n FROM platform_admins WHERE status = 'active' AND id <> $1", [id]);
    if (!others.rows[0].n) throw new AppError(409, 'LAST_ADMIN', 'لا يمكن إيقاف آخر مشرف نشط');
  }
  // disabling also ends every session of that admin
  await dir.query(
    `UPDATE platform_admins SET status = $2, session_version = session_version + CASE WHEN $2 = 'disabled' THEN 1 ELSE 0 END,
       failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1`, [id, isActive ? 'active' : 'disabled']);
  await audit(topo, actorId, isActive ? 'admin.activate' : 'admin.disable', 'platform_admin', id, {}, ip);
}

/** Own password: verifies the current one, ends every other session (session_version + 1). Returns the new version. */
export async function changePlatformPassword(topo: Topology, adminId: string, input: any, ip?: string) {
  const dir = topo.directory();
  const { rows } = await dir.query<{ password_hash: string }>('SELECT password_hash FROM platform_admins WHERE id = $1', [adminId]);
  if (!rows[0]) throw notFound();
  const oldPassword = typeof input?.oldPassword === 'string' ? input.oldPassword : '';
  const newPassword = typeof input?.newPassword === 'string' ? input.newPassword : '';
  if (!(await verifyPassword(oldPassword, rows[0].password_hash))) throw invalid({ oldPassword: 'كلمة المرور الحالية غير صحيحة' });
  const v = validateNewPassword(newPassword);
  if (!v.ok) throw invalid({ newPassword: v.reason ?? 'كلمة مرور ضعيفة' });
  if (newPassword === oldPassword) throw invalid({ newPassword: 'اختر كلمة مرور مختلفة' });
  const r = await dir.query<{ session_version: number }>(
    'UPDATE platform_admins SET password_hash = $2, session_version = session_version + 1, updated_at = now() WHERE id = $1 RETURNING session_version',
    [adminId, await hashPassword(newPassword)]);
  await audit(topo, adminId, 'admin.password', 'platform_admin', adminId, {}, ip);
  return r.rows[0].session_version;
}

// ---------------------------------------------------------------- stores
export async function updateTenantProfile(topo: Topology, adminId: string, tenantId: string, input: any, ip?: string) {
  if (!UUID.test(tenantId)) throw notFound();
  const v = await findTenantVertical(topo, tenantId);
  const hub = await topo.hub(v);
  const allowed = new Set(['name', 'phone', 'ownerName', 'ownerEmail', 'ownerUsername']);
  const unknown = Object.keys(input ?? {}).filter((k) => !allowed.has(k));
  if (unknown.length) throw new AppError(422, 'UNKNOWN_FIELDS', 'حقول غير معروفة', Object.fromEntries(unknown.map((k) => [k, 'حقل غير معروف'])));
  const errors: Record<string, string> = {};
  const name = input?.name === undefined ? undefined : clean(input.name, 120);
  if (name !== undefined && name.length < 2) errors.name = 'اسم المتجر مطلوب (2-120 حرفاً)';
  const phone = input?.phone === undefined ? undefined : clean(input.phone, 20) || null;
  if (phone && !/^\+?[0-9 -]{6,20}$/.test(phone)) errors.phone = 'رقم هاتف غير صالح';
  const ownerName = input?.ownerName === undefined ? undefined : clean(input.ownerName, 80) || null;
  const ownerEmail = input?.ownerEmail === undefined ? undefined : clean(input.ownerEmail, 254).toLowerCase() || null;
  if (ownerEmail && !EMAIL.test(ownerEmail)) errors.ownerEmail = 'بريد إلكتروني غير صالح';
  const ownerUsername = input?.ownerUsername === undefined ? undefined : clean(input.ownerUsername, 32).toLowerCase();
  if (ownerUsername !== undefined && !USERNAME.test(ownerUsername)) errors.ownerUsername = 'اسم المستخدم: 3-32 حرفاً إنجليزياً/أرقام';
  if (Object.keys(errors).length) throw invalid(errors);

  // If owner fields changed, sync them to the tenant's owner account (or pending_owner before provisioning finishes)
  if (ownerUsername !== undefined || ownerName !== undefined || ownerEmail !== undefined) {
    const dbMeta = await hub.query<{ status: string; pending_owner: Record<string, unknown> | null }>(
      'SELECT status, pending_owner FROM tenant_databases WHERE tenant_id = $1',
      [tenantId],
    );
    const status = dbMeta.rows[0]?.status;
    if (status === 'ready') {
      try {
        const db = await topo.tenant(tenantId, v);
        const owner = await db.query<{ id: string; username: string }>('SELECT id, username FROM users WHERE is_owner ORDER BY created_at LIMIT 1');
        if (!owner.rows[0]) {
          if (ownerUsername !== undefined) throw new AppError(409, 'NO_OWNER', 'لا يوجد حساب مالك في هذا المتجر');
        } else {
          if (ownerUsername !== undefined) {
            const dup = await db.query('SELECT 1 FROM users WHERE lower(username) = $1 AND id <> $2', [ownerUsername, owner.rows[0].id]);
            if (dup.rows.length) {
              throw new AppError(409, 'DUPLICATE', 'اسم المستخدم مستخدم بالفعل داخل هذا المتجر', { ownerUsername: 'اسم المستخدم مستخدم بالفعل' });
            }
          }
          await db.query(
            `UPDATE users
                SET username = COALESCE($2, username),
                    display_name = CASE WHEN $3::boolean AND $4 IS NOT NULL THEN $4 ELSE display_name END,
                    email = CASE WHEN $5::boolean THEN $6 ELSE email END,
                    updated_at = now()
              WHERE id = $1`,
            [owner.rows[0].id, ownerUsername ?? null, ownerName !== undefined, ownerName ?? null, ownerEmail !== undefined, ownerEmail ?? null],
          );
        }
      } catch (err) {
        if (err instanceof AppError || ownerUsername !== undefined) throw err;
      }
    } else if (dbMeta.rows[0]?.pending_owner) {
      const nextPending = {
        ...dbMeta.rows[0].pending_owner,
        ...(ownerUsername !== undefined ? { username: ownerUsername } : {}),
        ...(ownerName !== undefined && ownerName ? { displayName: ownerName } : {}),
        ...(ownerEmail !== undefined ? { email: ownerEmail } : {}),
      };
      await hub.query('UPDATE tenant_databases SET pending_owner = $2, updated_at = now() WHERE tenant_id = $1', [tenantId, JSON.stringify(nextPending)]);
    }
  }

  const r = await hub.query(
    `UPDATE tenants SET name = COALESCE($2, name),
       phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
       owner_name = CASE WHEN $5::boolean THEN $6 ELSE owner_name END,
       owner_email = CASE WHEN $7::boolean THEN $8 ELSE owner_email END,
       updated_at = now() WHERE id = $1 AND deleted_at IS NULL`,
    [tenantId, name ?? null, phone !== undefined, phone ?? null, ownerName !== undefined, ownerName ?? null, ownerEmail !== undefined, ownerEmail ?? null]);
  if (!r.rowCount) throw notFound();
  await audit(topo, adminId, 'tenant.profile', 'tenant', tenantId, { name, phone, ownerName, ownerEmail, ownerUsername }, ip, hub);
}

/** Sets a temporary password for the store owner (forgotten password). Forces a change and ends the owner's sessions. */
export async function resetTenantOwnerPassword(topo: Topology, adminId: string, tenantId: string, password: unknown, ip?: string) {
  if (!UUID.test(tenantId)) throw notFound();
  const v = validateNewPassword(typeof password === 'string' ? password : '');
  if (!v.ok) throw invalid({ password: v.reason ?? 'كلمة مرور ضعيفة' });
  const vertical = await findTenantVertical(topo, tenantId);
  const db = await topo.tenant(tenantId, vertical);
  const owner = await db.query<{ id: string; username: string }>('SELECT id, username FROM users WHERE is_owner ORDER BY created_at LIMIT 1');
  if (!owner.rows[0]) throw new AppError(409, 'NO_OWNER', 'لا يوجد حساب مالك في هذا المتجر');
  await db.query(
    `UPDATE users SET password_hash = $2, must_change_password = true, failed_attempts = 0, locked_until = NULL, is_active = true,
       session_version = session_version + 1, updated_at = now() WHERE id = $1`, [owner.rows[0].id, await hashPassword(password as string)]);
  await db.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes) VALUES (NULL, $1, $2, $3, $4)',
    ['platform_reset_password', 'users', owner.rows[0].id, JSON.stringify({ by: 'platform' })]);
  await audit(topo, adminId, 'tenant.owner_password', 'tenant', tenantId, { username: owner.rows[0].username }, ip, await topo.hub(vertical));
  return { username: owner.rows[0].username };
}

export async function extendTrial(topo: Topology, adminId: string, tenantId: string, days: unknown, ip?: string) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 365) throw invalid({ days: 'عدد الأيام بين 1 و365' });
  if (!UUID.test(tenantId)) throw notFound();
  const v = await findTenantVertical(topo, tenantId);
  const hub = await topo.hub(v);
  const cur = await hub.query<{ plan_id: string; status: string; trial_ends_at: unknown }>('SELECT plan_id, status, trial_ends_at FROM tenants WHERE id = $1', [tenantId]);
  if (!cur.rows[0]) throw notFound();
  if (cur.rows[0].status !== 'trial') throw new AppError(409, 'INVALID_STATE', 'التمديد متاح للمتاجر في فترة التجربة فقط');
  // extend from the later of now / current end, so an expired trial restarts from today
  const base = Math.max(Date.now(), cur.rows[0].trial_ends_at ? new Date(cur.rows[0].trial_ends_at as string).getTime() : 0);
  const until = new Date(base + n * 86_400_000).toISOString();
  await setTenantPlan(topo, adminId, tenantId, cur.rows[0].plan_id, until, ip);
  return { trialEndsAt: until };
}

/** Usage of one store, read from its own database (note: pre-aggregated daily totals live in platform_daily_metrics per ADR-0010, zero individual records or names). */
export async function tenantUsage(topo: Topology, tenantId: string) {
  if (!UUID.test(tenantId)) throw notFound();
  const v = await findTenantVertical(topo, tenantId);
  const db = await topo.tenant(tenantId, v);
  const one = async <T>(sql: string, fallback: T): Promise<T> => {
    try { const r = await db.query<{ v: T }>(sql); return (r.rows[0]?.v ?? fallback) as T; } catch { return fallback; }
  };
  const [users, branches, records, lastActivity, dbBytes, customers, items, suppliers] = await Promise.all([
    one<number>('SELECT count(*)::int AS v FROM users WHERE is_active', 0),
    one<number>('SELECT count(*)::int AS v FROM branches WHERE is_active', 0),
    (async () => {
      try {
        const r = await db.query<{ collection: string; n: number }>('SELECT collection, count(*)::int AS n FROM bridge_records GROUP BY collection');
        return Object.fromEntries(r.rows.map((x) => [x.collection, x.n]));
      } catch { return {}; }
    })(),
    one<string | null>('SELECT max(at)::text AS v FROM audit_log', null),
    one<number | null>('SELECT pg_database_size(current_database())::bigint AS v', null),
    one<number>('SELECT count(*)::int AS v FROM customers WHERE deleted_at IS NULL', 0),
    one<number>('SELECT count(*)::int AS v FROM items WHERE deleted_at IS NULL', 0),
    one<number>('SELECT count(*)::int AS v FROM suppliers WHERE deleted_at IS NULL', 0),
  ]);
  return {
    users, branches, lastActivityAt: lastActivity ? new Date(lastActivity).toISOString() : null,
    databaseBytes: dbBytes == null ? null : Number(dbBytes),
    records: { orders: records.orders ?? 0, menuItems: items, customers, suppliers, inventory: records.inventory ?? 0, purchases: records.purchases ?? 0 },
  };
}

// ---------------------------------------------------------------- two-step sign-in (TOTP) for platform admins

const TOTP_ISSUER = 'Smart ERP';
const totpInvalid = () => new AppError(422, 'VALIDATION_FAILED', 'رمز التحقق غير صحيح', { code: 'رمز التحقق غير صحيح أو انتهت صلاحيته' });

async function adminRow(topo: Topology, adminId: string) {
  const { rows } = await topo.directory().query<any>('SELECT * FROM platform_admins WHERE id = $1', [adminId]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

export async function twoFactorStatus(topo: Topology, adminId: string) {
  const a = await adminRow(topo, adminId);
  return { enabled: !!a.totp_enabled, recoveryCodesLeft: Array.isArray(a.recovery_codes) ? a.recovery_codes.length : 0 };
}

/** Step 1: a new secret, kept pending (sealed) until a code from the app proves it was added. */
export async function startTwoFactor(topo: Topology, box: SecretBox, adminId: string) {
  const a = await adminRow(topo, adminId);
  if (a.totp_enabled) throw new AppError(409, 'INVALID_STATE', 'التحقق بخطوتين مفعّل بالفعل');
  const secret = newSecret();
  await topo.directory().query('UPDATE platform_admins SET totp_pending = $2 WHERE id = $1', [adminId, box.seal(secret)]);
  return { secret, otpauthUrl: otpauthUrl(TOTP_ISSUER, a.email, secret) };
}

/** Step 2: the first code turns it on; 10 one-time recovery codes are shown once; other sessions end. */
export async function enableTwoFactor(topo: Topology, box: SecretBox, adminId: string, code: unknown, ip?: string) {
  const a = await adminRow(topo, adminId);
  if (a.totp_enabled) throw new AppError(409, 'INVALID_STATE', 'التحقق بخطوتين مفعّل بالفعل');
  const pending = box.open(a.totp_pending);
  if (!pending) throw new AppError(409, 'INVALID_STATE', 'ابدأ الإعداد أولاً');
  const step = verifyCode(pending, typeof code === 'string' ? code : '', Date.now(), null);
  if (step === null) throw totpInvalid();
  const codes = newRecoveryCodes();
  const { rows } = await topo.directory().query<{ session_version: number }>(
    `UPDATE platform_admins SET totp_secret = totp_pending, totp_pending = NULL, totp_enabled = true, totp_last_step = $2,
       recovery_codes = $3::jsonb, session_version = session_version + 1 WHERE id = $1 RETURNING session_version`,
    [adminId, step, JSON.stringify(codes.map(hashRecovery))]);
  await audit(topo, adminId, 'admin.2fa_enabled', 'platform_admin', adminId, {}, ip);
  return { recoveryCodes: codes, sessionVersion: rows[0].session_version };
}

/** Turning it off needs the password AND a current code (or a recovery code). */
export async function disableTwoFactor(topo: Topology, box: SecretBox, adminId: string, input: any, ip?: string) {
  const a = await adminRow(topo, adminId);
  if (!a.totp_enabled) throw new AppError(409, 'INVALID_STATE', 'التحقق بخطوتين غير مفعّل');
  const okPw = typeof input?.password === 'string' && input.password.length <= 256 && await verifyPassword(input.password, a.password_hash);
  if (!okPw) throw new AppError(422, 'VALIDATION_FAILED', 'تحقق من البيانات', { password: 'كلمة المرور غير صحيحة' });
  const factor = typeof input?.code === 'string' && input.code.length <= 32 ? await checkSecondFactor(topo.directory(), box, a, input.code) : null;
  if (!factor) throw totpInvalid();
  await topo.directory().query(
    `UPDATE platform_admins SET totp_enabled = false, totp_secret = NULL, totp_pending = NULL, totp_last_step = NULL,
       recovery_codes = '[]'::jsonb WHERE id = $1`, [adminId]);
  await audit(topo, adminId, 'admin.2fa_disabled', 'platform_admin', adminId, {}, ip);
  return { ok: true };
}

/** Another admin lost their phone and their recovery codes: turn it off for them and end their sessions. */
export async function resetAdminTwoFactor(topo: Topology, actorId: string, targetId: string, ip?: string) {
  if (actorId === targetId) throw new AppError(403, 'SELF_CHANGE', 'لا يمكنك إلغاء التحقق بخطوتين لنفسك من هنا');
  const t = await adminRow(topo, targetId);
  if (!t.totp_enabled) throw new AppError(409, 'INVALID_STATE', 'التحقق بخطوتين غير مفعّل لهذا المشرف');
  await topo.directory().query(
    `UPDATE platform_admins SET totp_enabled = false, totp_secret = NULL, totp_pending = NULL, totp_last_step = NULL,
       recovery_codes = '[]'::jsonb, session_version = session_version + 1 WHERE id = $1`, [targetId]);
  await audit(topo, actorId, 'admin.2fa_reset', 'platform_admin', targetId, { email: t.email }, ip);
  return { ok: true };
}

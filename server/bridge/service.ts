// Web bridge service (ADR-0008): the legacy screens' collections, stored in the tenant's own database.
// Enforcement: collection/value level permissions (core/bridge/collections.ts), secrets stripped both ways,
// employee records projected for non-HR users, size limits on every record.
import {
  BRIDGE_COLLECTIONS, BRIDGE_VALUES, KV_KEY, bridgeAccess, projectEmployee, stripSecrets, type BridgeAccess,
} from '../../core/bridge/collections';
import { RESOURCE_MODULE } from '../../core/modules/registry';
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import { AppError } from '../http/errors';
import { applyChanges, isTyped, readAll, readChanges, syncOrder } from './typedCollections';
import { checkOrder, financialFingerprint, type OrderRates } from '../../services/orderCheck';

export const MAX_RECORD_BYTES = 256 * 1024;
export const MAX_KV_BYTES = 2 * 1024 * 1024;
const MAX_ID = 200;
const CLIENT_ID = /^[a-z0-9-]{8,64}$/;
/** changes committed out of sequence order are still delivered: the poll also returns this recent window */
const LATE_COMMIT_WINDOW_SECONDS = 15;

const bad = (msg: string) => new AppError(422, 'BRIDGE_INVALID', msg);

export function accessFor(p: TenantPrincipal): BridgeAccess {
  return bridgeAccess(p.permissions, (resource) => {
    const m = RESOURCE_MODULE.get(resource);
    return !!m && p.tenant.modules.has(m);
  });
}

export function clientIdOf(v: unknown): string | null {
  return typeof v === 'string' && CLIENT_ID.test(v) ? v : null;
}

/** What a reader receives for one stored record. */
function outRecord(p: TenantPrincipal, collection: string, data: Record<string, unknown>) {
  return collection === 'employees' ? projectEmployee(p.permissions, data) : stripSecrets(data);
}

/** Values stored per user rather than per store (each cashier runs their own shift). */
const PER_USER_VALUES = new Set(['activeShift']);
const storedKey = (p: TenantPrincipal, k: string) => (PER_USER_VALUES.has(k) ? `${k}:${p.userId}` : k);
const publicKey = (k: string) => k.split(':')[0];

async function currentRev(db: Queryable): Promise<number> {
  const r = await db.query<{ v: string | number }>('SELECT last_value AS v FROM bridge_rev');
  return Number(r.rows[0].v);
}

/** Settings for a tenant that never saved any: derived from the tenant settings seeded at provisioning. */
async function defaultSettings(db: Queryable) {
  const r = await db.query<{ key: string; value: unknown }>('SELECT key, value FROM settings');
  const s = Object.fromEntries(r.rows.map((x) => [x.key, x.value])) as Record<string, any>;
  const out: Record<string, unknown> = {};
  if (typeof s.businessName === 'string') { out.restaurantNameAr = s.businessName; out.restaurantNameEn = s.businessName; }
  if (typeof s.vatRate === 'number') out.taxRate = s.vatRate / 100;
  if (s.currency === 'SAR') { out.currencyEn = 'SAR'; out.currencyAr = 'ر.س'; }
  return out;
}

/** VAT and service rates the store saved (what its invoices must use), falling back to the provisioning defaults. */
async function storeRates(q: Queryable, pending?: unknown): Promise<OrderRates> {
  let s = pending as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object') {
    const r = await q.query<{ value: Record<string, unknown> }>("SELECT value FROM bridge_values WHERE key = 'settings'");
    s = r.rows[0]?.value ?? (await defaultSettings(q));
  }
  const rate = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1 ? v : d);
  return { taxRate: rate(s?.taxRate, 0.15), serviceRate: rate(s?.serviceRate, 0) };
}

export interface RejectedRecord { collection: string; id: string; code: string; reason: string }

/**
 * Sales invoices are checked on the server before they are stored: totals must match the lines with the store's
 * own VAT / service rates. Only new invoices and ones whose money changed are checked (a kitchen status update of
 * an old invoice is not). Rejected ones are left out, kept in the audit log for review, and reported back.
 */
async function screenOrders(q: Queryable, p: TenantPrincipal, ch: CollectionChange, rates: OrderRates, ip?: string) {
  const up = ch.upsert ?? [];
  if (!up.length) return [] as RejectedRecord[];
  const prev = await q.query<{ id: string; data: Record<string, unknown> }>(
    "SELECT id, data FROM bridge_records WHERE collection = 'orders' AND id = ANY($1::text[])", [up.map((u) => u.id)]);
  const before = new Map(prev.rows.map((r) => [r.id, financialFingerprint(r.data)]));
  const rejected: RejectedRecord[] = [];
  ch.upsert = up.filter((u) => {
    if (before.get(u.id) === financialFingerprint(u.data)) return true;
    const r = checkOrder(u.data, rates);
    if (r.ok) return true;
    const f = r as Extract<typeof r, { ok: false }>;
    rejected.push({ collection: 'orders', id: u.id, code: f.code, reason: f.reason });
    return false;
  });
  for (const r of rejected) {
    const order = up.find((u) => u.id === r.id)?.data;
    await q.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [p.userId, 'order_rejected', 'orders', r.id, JSON.stringify({ code: r.code, reason: r.reason, rates, order }), ip ?? null]);
  }
  return rejected;
}

export async function getState(p: TenantPrincipal) {
  const access = accessFor(p);
  const cols = Object.keys(BRIDGE_COLLECTIONS).filter((c) => access.read.has(c));
  const rev = await currentRev(p.db);
  const recs = await p.db.query<{ collection: string; id: string; seq: number; data: Record<string, unknown> }>(
    'SELECT collection, id, seq, data FROM bridge_records WHERE collection = ANY($1::text[]) ORDER BY collection, seq, id', [cols]);
  const collections: Record<string, { id: string; seq: number; data: Record<string, unknown> }[]> = {};
  for (const r of recs.rows) (collections[r.collection] ??= []).push({ id: r.id, seq: Number(r.seq), data: outRecord(p, r.collection, r.data) });
  for (const c of cols.filter(isTyped)) {
    const rows = await readAll(p.db, c);
    if (rows.length) collections[c] = rows.map((r) => ({ ...r, data: outRecord(p, c, r.data) }));
  }

  const vals = Object.keys(BRIDGE_VALUES).filter((v) => access.read.has(v));
  const vr = await p.db.query<{ key: string; value: unknown }>('SELECT key, value FROM bridge_values WHERE key = ANY($1::text[])', [vals.map((k) => storedKey(p, k))]);
  const values: Record<string, unknown> = Object.fromEntries(vr.rows.map((r) => [publicKey(r.key), r.key === 'settings' ? stripSecrets(r.value) : r.value]));
  if (access.read.has('settings') && values.settings === undefined) values.settings = await defaultSettings(p.db);
  return { rev, collections, values, access: { read: [...access.read].sort(), write: [...access.write].sort() } };
}

export interface CollectionChange {
  upsert?: { id: string; seq: number; data: Record<string, unknown> }[];
  delete?: string[];
}
export interface SyncBody {
  collections?: Record<string, CollectionChange>;
  values?: Record<string, unknown>;
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID;
}

/** Parse + size-check the whole body before touching the database. */
function parseSync(body: unknown): SyncBody {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('صيغة المزامنة غير صالحة');
  const b = body as Record<string, unknown>;
  const out: SyncBody = {};
  if (b.collections !== undefined) {
    if (!b.collections || typeof b.collections !== 'object' || Array.isArray(b.collections)) throw bad('صيغة المجموعات غير صالحة');
    out.collections = {};
    for (const [name, raw] of Object.entries(b.collections as Record<string, any>)) {
      if (!Object.prototype.hasOwnProperty.call(BRIDGE_COLLECTIONS, name)) throw bad(`مجموعة غير معروفة: ${name}`);
      const ch: CollectionChange = {};
      if (raw?.upsert !== undefined) {
        if (!Array.isArray(raw.upsert)) throw bad('upsert يجب أن يكون قائمة');
        ch.upsert = raw.upsert.map((u: any) => {
          if (!u || !validId(u.id) || typeof u.seq !== 'number' || !Number.isFinite(u.seq) || !u.data || typeof u.data !== 'object' || Array.isArray(u.data)) {
            throw bad(`سجل غير صالح في ${name}`);
          }
          if (JSON.stringify(u.data).length > MAX_RECORD_BYTES) throw new AppError(413, 'RECORD_TOO_LARGE', `سجل أكبر من المسموح في ${name}`);
          return { id: u.id, seq: u.seq, data: stripSecrets(u.data) };
        });
      }
      if (raw?.delete !== undefined) {
        if (!Array.isArray(raw.delete) || !raw.delete.every(validId)) throw bad('delete يجب أن يكون قائمة معرّفات');
        ch.delete = raw.delete;
      }
      out.collections[name] = ch;
    }
  }
  if (b.values !== undefined) {
    if (!b.values || typeof b.values !== 'object' || Array.isArray(b.values)) throw bad('صيغة القيم غير صالحة');
    out.values = {};
    for (const [k, v] of Object.entries(b.values as Record<string, unknown>)) {
      if (!Object.prototype.hasOwnProperty.call(BRIDGE_VALUES, k)) throw bad(`قيمة غير معروفة: ${k}`);
      if (JSON.stringify(v ?? null).length > MAX_RECORD_BYTES) throw new AppError(413, 'RECORD_TOO_LARGE', `القيمة ${k} أكبر من المسموح`);
      out.values[k] = k === 'settings' ? stripSecrets(v) : v;
    }
  }
  return out;
}

/**
 * Apply a client diff in ONE transaction. Collections / values the user may not write are skipped and
 * reported in `denied` (never a partial write inside a collection).
 */
export async function sync(p: TenantPrincipal, body: unknown, clientId: string | null, ip?: string) {
  const parsed = parseSync(body);
  const access = accessFor(p);
  const denied: string[] = [];
  const rejected: RejectedRecord[] = [];
  const summary: Record<string, { upserted: number; deleted: number }> = {};
  await p.db.tx(async (q) => {
    // typed tables stamp their writer through this transaction-local setting (trigger bridge_touch)
    await q.query("SELECT set_config('app.bridge_client', $1, true)", [clientId ?? '']);
    const ordered = Object.entries(parsed.collections ?? {}).sort(([a], [b]) => syncOrder(a) - syncOrder(b));
    for (const [name, ch] of ordered) {
      if (!access.write.has(name)) { denied.push(name); continue; }
      if (name === 'orders') {
        const pending = access.write.has('settings') ? parsed.values?.settings : undefined;
        rejected.push(...await screenOrders(q, p, ch, await storeRates(q, pending), ip));
      }
      if (isTyped(name)) {
        await applyChanges(q, name, ch, { userId: p.userId, branchId: p.branchIds[0] ?? null });
        if (ch.upsert?.length || ch.delete?.length) summary[name] = { upserted: ch.upsert?.length ?? 0, deleted: ch.delete?.length ?? 0 };
        continue;
      }
      const up = ch.upsert ?? [];
      if (up.length) {
        await q.query(
          `INSERT INTO bridge_records (collection, id, seq, data, client_id, updated_by)
           SELECT $1, u.id, u.seq, u.data::jsonb, $5, $6 FROM unnest($2::text[], $3::float8[], $4::text[]) AS u(id, seq, data)
           ON CONFLICT (collection, id) DO UPDATE SET seq = EXCLUDED.seq, data = EXCLUDED.data, rev = nextval('bridge_rev'),
             client_id = EXCLUDED.client_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [name, up.map((u) => u.id), up.map((u) => u.seq), up.map((u) => JSON.stringify(u.data)), clientId, p.userId]);
        await q.query('DELETE FROM bridge_tombstones WHERE collection = $1 AND id = ANY($2::text[])', [name, up.map((u) => u.id)]);
      }
      const del = ch.delete ?? [];
      if (del.length) {
        await q.query('DELETE FROM bridge_records WHERE collection = $1 AND id = ANY($2::text[])', [name, del]);
        await q.query(
          `INSERT INTO bridge_tombstones (collection, id, client_id, deleted_by) SELECT $1, d, $3, $4 FROM unnest($2::text[]) AS d
           ON CONFLICT (collection, id) DO UPDATE SET rev = nextval('bridge_rev'), client_id = EXCLUDED.client_id, deleted_by = EXCLUDED.deleted_by, deleted_at = now()`,
          [name, del, clientId, p.userId]);
      }
      if (up.length || del.length) summary[name] = { upserted: up.length, deleted: del.length };
    }
    for (const [k, v] of Object.entries(parsed.values ?? {})) {
      if (!access.write.has(k)) { denied.push(k); continue; }
      await q.query(
        `INSERT INTO bridge_values (key, value, client_id, updated_by) VALUES ($1, $2::jsonb, $3, $4)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, rev = nextval('bridge_rev'), client_id = EXCLUDED.client_id,
           updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [storedKey(p, k), JSON.stringify(v ?? null), clientId, p.userId]);
    }
    // audit what matters without logging every sale twice: deletions, staff and settings changes
    const notable = Object.fromEntries(Object.entries(summary).filter(([n, s]) => s.deleted > 0 || n === 'employees'));
    if (Object.keys(notable).length || parsed.values?.settings !== undefined && access.write.has('settings')) {
      await q.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
        [p.userId, 'bridge_sync', 'bridge', null, JSON.stringify({ ...notable, settings: parsed.values?.settings !== undefined || undefined }), ip ?? null]);
    }
  });
  return { ok: true, denied, rejected, rev: await currentRev(p.db) };
}

/** Changes made by OTHER clients since `since` (poll for multi-device screens: POS ↔ kitchen). */
export async function changes(p: TenantPrincipal, sinceRaw: unknown, clientId: string | null) {
  const since = Number(sinceRaw);
  if (!Number.isSafeInteger(since) || since < 0) throw bad('since غير صالح');
  const access = accessFor(p);
  const rev = await currentRev(p.db);
  const cols = Object.keys(BRIDGE_COLLECTIONS).filter((c) => access.read.has(c));
  const window = `(rev > $2 OR %COL% > now() - make_interval(secs => ${LATE_COMMIT_WINDOW_SECONDS})) AND client_id IS DISTINCT FROM $3`;
  const recs = await p.db.query<{ collection: string; id: string; seq: number; data: Record<string, unknown> }>(
    `SELECT collection, id, seq, data FROM bridge_records WHERE collection = ANY($1::text[]) AND ${window.replace('%COL%', 'updated_at')} ORDER BY rev LIMIT 5000`,
    [cols, since, clientId]);
  const tombs = await p.db.query<{ collection: string; id: string }>(
    `SELECT collection, id FROM bridge_tombstones WHERE collection = ANY($1::text[]) AND ${window.replace('%COL%', 'deleted_at')}`,
    [cols, since, clientId]);
  const vals = Object.keys(BRIDGE_VALUES).filter((v) => access.read.has(v));
  const vr = await p.db.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM bridge_values WHERE key = ANY($1::text[]) AND ${window.replace('%COL%', 'updated_at')}`, [vals.map((k) => storedKey(p, k)), since, clientId]);
  const collections: Record<string, CollectionChange> = {};
  for (const r of recs.rows) ((collections[r.collection] ??= {}).upsert ??= []).push({ id: r.id, seq: Number(r.seq), data: outRecord(p, r.collection, r.data) });
  for (const t of tombs.rows) ((collections[t.collection] ??= {}).delete ??= []).push(t.id);
  for (const c of cols.filter(isTyped)) {
    const ch = await readChanges(p.db, c, since, clientId, LATE_COMMIT_WINDOW_SECONDS);
    if (ch.upsert.length) ((collections[c] ??= {}).upsert ??= []).push(...ch.upsert.map((r) => ({ ...r, data: outRecord(p, c, r.data) })));
    if (ch.delete.length) ((collections[c] ??= {}).delete ??= []).push(...ch.delete);
  }
  const values = Object.fromEntries(vr.rows.map((r) => [publicKey(r.key), r.key === 'settings' ? stripSecrets(r.value) : r.value]));
  return { rev, collections, values };
}

// ---------------- kv (localStorage-backed modules: accounting ledger, counters, page settings ...) ----------------
/** Signed-in users with at least one permission; module screens decide what they show. See ADR-0008. */
function requireAnyGrant(p: TenantPrincipal) {
  if (!p.permissions.superuser && !Object.keys(p.permissions.grants).length) throw new AppError(403, 'FORBIDDEN', 'ليس لديك صلاحية لهذا الإجراء');
}

export async function kvAll(p: TenantPrincipal) {
  requireAnyGrant(p);
  const r = await p.db.query<{ key: string; value: string }>('SELECT key, value FROM bridge_kv');
  return Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
}

export async function kvSet(p: TenantPrincipal, key: string, value: unknown) {
  requireAnyGrant(p);
  if (!KV_KEY.test(key)) throw bad('مفتاح غير صالح');
  if (typeof value !== 'string') throw bad('القيمة يجب أن تكون نصاً');
  if (value.length > MAX_KV_BYTES) throw new AppError(413, 'RECORD_TOO_LARGE', 'القيمة أكبر من المسموح');
  await p.db.query(
    `INSERT INTO bridge_kv (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, rev = nextval('bridge_rev'), updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, value, p.userId]);
}

export async function kvRemove(p: TenantPrincipal, key: string) {
  requireAnyGrant(p);
  if (!KV_KEY.test(key)) throw bad('مفتاح غير صالح');
  await p.db.query('DELETE FROM bridge_kv WHERE key = $1', [key]);
}

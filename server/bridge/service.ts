// Web bridge service (ADR-0008): the legacy screens' collections, stored in the tenant's own database.
// Enforcement: collection/value level permissions (core/bridge/collections.ts), secrets stripped both ways,
// employee records projected for non-HR users, size limits on every record.
import { createHash } from 'node:crypto';
import {
  BRIDGE_COLLECTIONS, BRIDGE_VALUES, KV_KEY, bridgeAccess, projectEmployee, stripSecrets, type BridgeAccess,
} from '../../core/bridge/collections';
import { RESOURCE_MODULE } from '../../core/modules/registry';
import { can, type Action } from '../../core/permissions/engine';
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import { AppError } from '../http/errors';
import { applyChanges, isTyped, readAll, readChanges, syncOrder } from './typedCollections';
import { COLLECTION_RULES, KV_RULES, denyChange, denyListWrite, denyShiftChange } from '../../core/bridge/actionRules';
import { checkOrder, financialFingerprint, type OrderRates } from '../../services/orderCheck';
import { applyBatchConsumption } from '../pos/batchConsumption';
import {
  applyMovementsToStock, applyPartyBalances, dropLinkedRows, guardStaleDocuments, integrityOrder, lockStoreWrites, partyDeltas,
  refreshShiftTotals, saveForReview, takeNewMovements, type Movement, type ReviewInput,
} from './integrity';
import { applyJournalEntriesTx, deleteDraftEntriesTx, journalDeletesSince, readAllJournalEntries, readClosedThrough, readJournalEntriesSince } from './journalEntries';
import { auditModifierChoices } from '../pos/modifiers';
import { restrictKitchenWrites } from '../restaurant/kitchenWrites';
import { syncDeliveries } from '../restaurant/delivery';
import { screenCreditLimit } from '../security/creditLimit';
import { salePricingProblems } from '../security/salePricing';
import { guardBridgeChange } from '../security/bridgeGuard';
import { BRANCH_SCOPED_COLLECTIONS, hidesCosts, hidesEmployeeDetails, isForeignBranch, readScope, stripCosts } from '../security/readScope';
import { canReadFinancialKv, canRemoveKv, keepExistingEntries } from '../security/kvPolicy';
import {
  isDocumentPrefixTxId, isManualCashTxId, isRevertibleTreasuryTxId, STOCK_ADJ_PREFIX,
} from '../../services/treasuryPrefixes';

export const MAX_RECORD_BYTES = 256 * 1024;
export const MAX_KV_BYTES = 2 * 1024 * 1024;
const MAX_ID = 200;
const CLIENT_ID = /^[a-z0-9-]{8,64}$/;
/** changes committed out of sequence order are still delivered: the poll also returns this recent window */
const LATE_COMMIT_WINDOW_SECONDS = 15;

const bad = (msg: string) => new AppError(422, 'BRIDGE_INVALID', msg);

export function accessFor(p: TenantPrincipal): BridgeAccess {
  const full = bridgeAccess(p.permissions, (resource) => {
    const m = RESOURCE_MODULE.get(resource);
    return !!m && p.tenant.modules.has(m);
  });
  const writeOnly = bridgeAccess(p.permissions, (resource) => {
    const m = RESOURCE_MODULE.get(resource);
    return !!m && p.tenant.modules.has(m) && !p.tenant.features.disabledResources.has(resource);
  });
  return { read: full.read, write: writeOnly.write };
}

export function clientIdOf(v: unknown): string | null {
  return typeof v === 'string' && CLIENT_ID.test(v) ? v : null;
}

/** Register or refresh a POS browser device and return its persistent store-scoped code ('01', '02', ...). */
export async function registerDevice(
  p: TenantPrincipal,
  deviceIdRaw: unknown,
  labelRaw?: unknown,
): Promise<{ deviceId: string; code: string }> {
  const deviceId = clientIdOf(deviceIdRaw);
  if (!deviceId) throw bad('معرّف الجهاز غير صالح');
  const label = typeof labelRaw === 'string' && labelRaw.trim() ? labelRaw.trim().slice(0, 100) : null;
  return p.db.tx(async (q) => {
    const existing = await q.query<{ code: string; device_id: string }>(
      'UPDATE pos_devices SET last_seen_at = now(), label = COALESCE($2, label) WHERE device_id = $1 RETURNING code, device_id',
      [deviceId, label],
    );
    if (existing.rows.length > 0) {
      return { deviceId: existing.rows[0].device_id, code: existing.rows[0].code };
    }
    const seqRes = await q.query<{ s: string | number }>("SELECT nextval(pg_get_serial_sequence('pos_devices', 'seq')) AS s");
    const seq = Number(seqRes.rows[0].s);
    const code = String(seq).padStart(2, '0');
    await q.query(
      'INSERT INTO pos_devices (seq, device_id, code, label, registered_by) VALUES ($1, $2, $3, $4, $5)',
      [seq, deviceId, code, label, p.userId],
    );
    return { deviceId, code };
  });
}

/** What a reader receives for one stored record. */
function outRecord(p: TenantPrincipal, collection: string, data: Record<string, unknown>) {
  if (collection === 'employees') return projectEmployee(hidesEmployeeDetails(p, data) ? { superuser: false, grants: {}, fields: {} } : p.permissions, data);
  return stripSecrets(hidesCosts(p) ? stripCosts(collection, data) : data);
}

function stampBranch(p: TenantPrincipal, collection: string, ch: CollectionChange) {
  if (!BRANCH_SCOPED_COLLECTIONS.has(collection) || p.permissions.superuser || p.branchIds.length === 0 || !ch.upsert?.length) return;
  const defaultBranch = p.branchIds[0];
  ch.upsert = ch.upsert.map((u) =>
    u.data.branchId === undefined || u.data.branchId === null || u.data.branchId === ''
      ? { ...u, data: { ...u.data, branchId: defaultBranch } }
      : u,
  );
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
    const r = await q.query<{ value: Record<string, unknown> | null }>("SELECT value FROM bridge_values WHERE key = 'settings'");
    s = r.rows[0]?.value ?? (await defaultSettings(q));
  }
  const rate = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1 ? v : d);
  return { taxRate: rate(s?.taxRate, 0.15), serviceRate: rate(s?.serviceRate, 0) };
}

/** How long a device that was offline may still issue invoices with the rates it knew. */
const OLD_RATE_GRACE_MS = 72 * 3600 * 1000;
interface RatePeriod extends OrderRates { from: number }

const sameRates = (a: OrderRates, b: OrderRates) => a.taxRate === b.taxRate && a.serviceRate === b.serviceRate;

/** Keep the previous rates when the store changes them, so invoices issued before the change stay valid. */
async function recordRateChange(q: Queryable, p: TenantPrincipal, before: OrderRates, after: OrderRates) {
  if (sameRates(before, after)) return;
  const any = await q.query('SELECT 1 FROM sales_rate_history LIMIT 1');
  if (!any.rows.length) {
    await q.query("INSERT INTO sales_rate_history (tax_rate, service_rate, effective_from) VALUES ($1, $2, '2000-01-01')", [before.taxRate, before.serviceRate]);
  }
  await q.query('INSERT INTO sales_rate_history (tax_rate, service_rate, effective_from, changed_by) VALUES ($1, $2, now(), $3)',
    [after.taxRate, after.serviceRate, p.userId]);
}

async function ratePeriods(q: Queryable): Promise<RatePeriod[]> {
  const { rows } = await q.query<{ tax_rate: number; service_rate: number; effective_from: string | Date }>(
    'SELECT tax_rate, service_rate, effective_from FROM sales_rate_history ORDER BY effective_from, seq');
  return rows.map((r) => ({ taxRate: Number(r.tax_rate), serviceRate: Number(r.service_rate), from: new Date(r.effective_from).getTime() }));
}

/** Other rates an invoice may carry: those in force when it was issued or in the grace period before that. */
function olderRatesFor(order: Record<string, unknown>, current: OrderRates, periods: readonly RatePeriod[]): OrderRates[] {
  const issued = Date.parse(String(order.issuedAt ?? order.createdAt ?? ''));
  if (!Number.isFinite(issued)) return [];
  const at = Math.min(issued, Date.now());
  return periods.filter((r, i) => r.from <= at && (periods[i + 1]?.from ?? Infinity) > at - OLD_RATE_GRACE_MS && !sameRates(r, current));
}

export interface RejectedRecord { collection: string; id: string; code: string; reason: string }

/**
 * Sales invoices are checked on the server before they are stored: totals must match the lines with the store's
 * own VAT / service rates. Only new invoices and ones whose money changed are checked (a kitchen status update of
 * an old invoice is not). Rejected ones are left out, kept in the audit log for review, and reported back.
 */
async function screenOrders(q: Queryable, p: TenantPrincipal, ch: CollectionChange, rates: OrderRates, sent: SyncBody, ip?: string) {
  const up = ch.upsert ?? [];
  if (!up.length) return { rejected: [] as RejectedRecord[], corrected: new Set<string>() };
  const periods = await ratePeriods(q);
  const prev = await q.query<{ id: string; data: Record<string, unknown> }>(
    "SELECT id, data FROM bridge_records WHERE collection = 'orders' AND id = ANY($1::text[])", [up.map((u) => u.id)]);
  const prevMap = new Map(prev.rows.map((r) => [r.id, r.data]));
  const before = new Map(prev.rows.map((r) => [r.id, financialFingerprint(r.data)]));
  const stale = guardStaleDocuments('orders', ch, prevMap);
  const tableIds = [...new Set(up.map((u) => (u.data.tableId ? String(u.data.tableId) : '')).filter(Boolean))];
  const tblRows = tableIds.length
    ? await q.query<{ id: string; data: Record<string, unknown> }>(
      "SELECT id, data FROM bridge_records WHERE collection = 'tables' AND id = ANY($1::text[])", [tableIds])
    : { rows: [] };
  const openTableIds = new Set(
    tblRows.rows
      .filter((r) => r.data.status === 'occupied' || Array.isArray(r.data.tab) || Boolean(r.data.currentOrderId))
      .map((r) => r.id),
  );
  const rejected: RejectedRecord[] = [...stale.rejected];
  const caps = p.tenant.features.capabilities;
  const upInvoiceNumbers = [...new Set(
    up.map((u) => (typeof u.data.invoiceNumber === 'string' ? u.data.invoiceNumber.trim() : '')).filter(Boolean),
  )];
  const existingByInv = new Map<string, string>();
  if (upInvoiceNumbers.length) {
    // Serialize invoice number uniqueness checks across concurrent transactions
    await q.query("SELECT pg_advisory_xact_lock(hashtext('orders:invoice_number'))");
    const dupRows = await q.query<{ id: string; inv: string }>(
      "SELECT id, data->>'invoiceNumber' AS inv FROM bridge_records WHERE collection = 'orders' AND data->>'invoiceNumber' = ANY($1::text[])",
      [upInvoiceNumbers],
    );
    for (const r of dupRows.rows) if (r.inv) existingByInv.set(r.inv, r.id);
  }
  const seenBatchInv = new Map<string, string>();
  ch.upsert = (ch.upsert ?? []).filter((u) => {
    const invNo = typeof u.data.invoiceNumber === 'string' ? u.data.invoiceNumber.trim() : '';
    if (invNo) {
      const ownerInDb = existingByInv.get(invNo);
      const ownerInBatch = seenBatchInv.get(invNo);
      if ((ownerInDb && ownerInDb !== u.id) || (ownerInBatch && ownerInBatch !== u.id)) {
        rejected.push({
          collection: 'orders',
          id: u.id,
          code: 'DUPLICATE_NUMBER',
          reason: `رقم الفاتورة ${invNo} مستخدم مسبقاً لطلب آخر`,
        });
        return false;
      }
      seenBatchInv.set(invNo, u.id);
    }
    const prevData = prevMap.get(u.id);
    const isExisting = !!prevData;
    const prevInvNo = isExisting && typeof prevData.invoiceNumber === 'string' ? prevData.invoiceNumber.trim() : '';
    if (isExisting && prevInvNo && invNo !== prevInvNo) {
      rejected.push({
        collection: 'orders',
        id: u.id,
        code: 'IMMUTABLE_NUMBER',
        reason: `لا يمكن تغيير رقم الفاتورة المسجّلة مسبقاً (${prevInvNo})`,
      });
      return false;
    }
    if (isExisting) {
      const preserved: Record<string, unknown> = { ...u.data };
      if (!caps.has('pos.price_list_select') && 'priceListId' in prevData) preserved.priceListId = prevData.priceListId;
      if (!caps.has('pos.agent_select')) {
        if ('agentId' in prevData) preserved.agentId = prevData.agentId;
        if ('salesRepId' in prevData) preserved.salesRepId = prevData.salesRepId;
        if ('salesRepName' in prevData) preserved.salesRepName = prevData.salesRepName;
      }
      u.data = preserved;
    } else {
      if (!caps.has('pos.price_list_select') && 'priceListId' in u.data) {
        const { priceListId: _pl, ...rest } = u.data;
        u.data = rest;
      }
      if (!caps.has('pos.agent_select') && ('agentId' in u.data || 'salesRepId' in u.data || 'salesRepName' in u.data)) {
        const { agentId: _a, salesRepId: _sr, salesRepName: _sn, ...rest } = u.data;
        u.data = rest;
      }
    }
    if (before.get(u.id) === financialFingerprint(u.data)) return true;
    const ctx = { isExisting, prevOrder: prevData, openTableIds };
    const r = checkOrder(u.data, rates, caps, ctx);
    if (r.ok) return true;
    if (olderRatesFor(u.data, rates, periods).some((old) => checkOrder(u.data, old, caps, ctx).ok)) return true;
    const f = r as Extract<typeof r, { ok: false }>;
    rejected.push({ collection: 'orders', id: u.id, code: f.code, reason: f.reason });
    return false;
  });
  const priced = await salePricingProblems(q, p, ch.upsert.filter((u) => !prevMap.has(u.id)), sent);
  for (const [id, why] of priced) rejected.push({ collection: 'orders', id, ...why });
  if (priced.size) ch.upsert = ch.upsert.filter((u) => !priced.has(u.id));
  for (const r of rejected) {
    if (r.code === 'FEATURE_DISABLED') continue;
    const order = up.find((u) => u.id === r.id)?.data;
    await q.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [p.userId, 'order_rejected', 'orders', r.id, JSON.stringify({ code: r.code, reason: r.reason, rates, order }), ip ?? null]);
  }
  await auditModifierChoices(q, p, ch.upsert.filter((u) => !prevMap.has(u.id)).map((u) => u.data), ip);
  return { rejected, corrected: stale.corrected };
}

export async function getState(p: TenantPrincipal) {
  const access = accessFor(p);
  const cols = Object.keys(BRIDGE_COLLECTIONS).filter((c) => access.read.has(c));
  const rev = await currentRev(p.db);
  const vals = Object.keys(BRIDGE_VALUES).filter((v) => access.read.has(v));
  const typedCols = cols.filter(isTyped);
  // the revision above is read first; the rest does not depend on each other (one round trip instead of six)
  const [recs, vr, typedRows, scope] = await Promise.all([
    p.db.query<{ collection: string; id: string; seq: number; data: Record<string, unknown>; updated_by: string | null }>(
      'SELECT collection, id, seq, data, updated_by FROM bridge_records WHERE collection = ANY($1::text[]) ORDER BY collection, seq, id', [cols]),
    p.db.query<{ key: string; value: unknown }>('SELECT key, value FROM bridge_values WHERE key = ANY($1::text[])', [vals.map((k) => storedKey(p, k))]),
    Promise.all(typedCols.map((c) => readAll(p.db, c))),
    readScope(p.db, p),
  ]);
  const collections: Record<string, { id: string; seq: number; data: Record<string, unknown> }[]> = {};
  for (const r of recs.rows) {
    if (!scope.visible(r.collection, r.data, r.updated_by)) continue;
    (collections[r.collection] ??= []).push({ id: r.id, seq: Number(r.seq), data: outRecord(p, r.collection, r.data) });
  }
  typedCols.forEach((c, i) => {
    if (typedRows[i].length) collections[c] = typedRows[i].map((r) => ({ ...r, data: outRecord(p, c, r.data) }));
  });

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
  journalEntries?: Record<string, unknown>[];
  /** draft entries the user deleted */
  journalDeletes?: string[];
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
  if (b.journalEntries !== undefined) {
    if (!Array.isArray(b.journalEntries)) throw bad('صيغة القيود المحاسبية غير صالحة');
    if (b.journalEntries.length > 500) throw bad('عدد القيود في الدفعة يتجاوز المسموح');
    out.journalEntries = [];
    for (const item of b.journalEntries) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw bad('قيد محاسبي غير صالح');
      const je = item as Record<string, unknown>;
      if (!validId(je.id)) throw bad('معرّف القيد غير صالح');
      out.journalEntries.push(je);
    }
  }
  if (b.journalDeletes !== undefined) {
    if (!Array.isArray(b.journalDeletes) || b.journalDeletes.length > 500 || !b.journalDeletes.every(validId)) throw bad('journalDeletes يجب أن يكون قائمة معرّفات');
    out.journalDeletes = b.journalDeletes;
  }
  return out;
}

const normVal = (v: unknown): unknown => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  return v;
};

async function resolveValidTreasuryRefs(
  q: Queryable,
  p: TenantPrincipal,
  parsed: SyncBody,
  candidateIds: string[],
): Promise<Set<string>> {
  const valid = new Set<string>();
  if (!candidateIds.length) return valid;

  for (const col of ['orders', 'purchases', 'customers', 'suppliers', 'shiftHistory'] as const) {
    for (const u of parsed.collections?.[col]?.upsert ?? []) {
      valid.add(u.id);
    }
  }
  const pendingShift = parsed.values?.activeShift;
  if (pendingShift && typeof pendingShift === 'object' && 'id' in pendingShift && (pendingShift as any).id) {
    valid.add(String((pendingShift as any).id));
  }

  const missing = candidateIds.filter((id) => !valid.has(id));
  if (!missing.length) return valid;

  const [br, cust, supp, activeShiftRow] = await Promise.all([
    q.query<{ id: string }>(
      "SELECT id FROM bridge_records WHERE collection IN ('orders', 'purchases', 'shiftHistory') AND id = ANY($1::text[])",
      [missing],
    ),
    q.query<{ id: string }>(
      'SELECT COALESCE(bridge_id, id::text) AS id FROM customers WHERE COALESCE(bridge_id, id::text) = ANY($1::text[])',
      [missing],
    ),
    q.query<{ id: string }>(
      'SELECT COALESCE(bridge_id, id::text) AS id FROM suppliers WHERE COALESCE(bridge_id, id::text) = ANY($1::text[])',
      [missing],
    ),
    q.query<{ id: string | null }>(
      "SELECT value->>'id' AS id FROM bridge_values WHERE key = $1",
      [storedKey(p, 'activeShift')],
    ),
  ]);
  for (const r of [...br.rows, ...cust.rows, ...supp.rows]) valid.add(r.id);
  const storedShiftId = activeShiftRow.rows[0]?.id;
  if (storedShiftId) valid.add(storedShiftId);
  return valid;
}

/** Drops the changes the user's role does not allow (create / edit / delete / void) and reports them. */
async function screenCollectionByAction(q: Queryable, p: TenantPrincipal, name: string, ch: CollectionChange): Promise<RejectedRecord[]> {
  const rule = COLLECTION_RULES[name];
  if (!rule || p.permissions.superuser) return [];
  const ids = [...(ch.upsert ?? []).map((u) => u.id), ...(ch.delete ?? [])];
  if (!ids.length) return [];
  const rows = isTyped(name)
    ? await readAll(q, name, ids)
    : (await q.query<{ id: string; data: Record<string, unknown> }>(
        'SELECT id, data FROM bridge_records WHERE collection = $1 AND id = ANY($2::text[])', [name, ids])).rows;
  const before = new Map(rows.map((r) => [r.id, r.data as Record<string, unknown>]));
  const rejected: RejectedRecord[] = [];
  const keep = (id: string, reason: string | null) => {
    if (reason) rejected.push({ collection: name, id, code: 'FORBIDDEN', reason });
    return !reason;
  };
  ch.upsert = (ch.upsert ?? []).filter((u) => keep(u.id, denyChange(p.permissions, rule, before.has(u.id) ? 'update' : 'create', before.get(u.id), u.data)));
  ch.delete = (ch.delete ?? []).filter((id) => keep(id, denyChange(p.permissions, rule, 'delete')));
  return rejected;
}

async function screenCollectionByFeature(
  q: Queryable,
  p: TenantPrincipal,
  name: string,
  ch: CollectionChange,
  parsed: SyncBody,
): Promise<RejectedRecord[]> {
  const disabled = p.tenant.features.disabledResources;
  const rejected: RejectedRecord[] = [];
  const reject = (id: string, reason: string) => {
    rejected.push({ collection: name, id, code: 'FEATURE_DISABLED', reason });
  };

  if ((name === 'customers' && disabled.has('customers')) || (name === 'suppliers' && disabled.has('suppliers'))) {
    const existing = new Map((await readAll(q, name, (ch.upsert ?? []).map((u) => u.id))).map((r) => [String(r.id), r.data]));
    for (const delId of ch.delete ?? []) reject(delId, 'حذف السجلات غير مفعّل لمتجرك');
    ch.delete = [];
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      const old = existing.get(u.id);
      if (!old) {
        reject(u.id, 'إضافة سجلات جديدة غير مفعّلة لمتجرك');
        return false;
      }
      const keys = new Set([...Object.keys(old), ...Object.keys(u.data)]);
      for (const k of keys) {
        if (k === 'balance' || k === 'updatedAt') continue;
        if (!(k in u.data) && old[k] === 0) continue;
        if (JSON.stringify(normVal(old[k])) !== JSON.stringify(normVal(u.data[k]))) {
          reject(u.id, 'تعديل البيانات الأساسية غير مفعّل لمتجرك');
          return false;
        }
      }
      u.data = {
        ...old,
        balance: u.data.balance,
        ...(u.data.updatedAt !== undefined ? { updatedAt: u.data.updatedAt } : {}),
      };
      return true;
    });
    return rejected;
  }

  if (name === 'treasury' && disabled.has('cash')) {
    ch.delete = (ch.delete ?? []).filter((delId) => {
      if (isRevertibleTreasuryTxId(delId)) return true;
      reject(delId, 'حذف حركات الخزينة غير مفعّل لمتجرك');
      return false;
    });
    const refCandidates = (ch.upsert ?? [])
      .filter((u) => !isManualCashTxId(u.id) && !isDocumentPrefixTxId(u.id) && u.data.referenceId !== undefined && u.data.referenceId !== null && u.data.referenceId !== '')
      .map((u) => String(u.data.referenceId));
    const validRefs = await resolveValidTreasuryRefs(q, p, parsed, refCandidates);
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      if (isManualCashTxId(u.id)) {
        reject(u.id, 'تسجيل حركات الخزينة اليدوية غير مفعّل لمتجرك');
        return false;
      }
      if (isDocumentPrefixTxId(u.id)) return true;
      const refId = u.data.referenceId;
      if (refId !== undefined && refId !== null && refId !== '' && validRefs.has(String(refId))) return true;
      reject(u.id, 'تسجيل حركات الخزينة اليدوية غير مفعّل لمتجرك');
      return false;
    });
    return rejected;
  }

  if (name === 'warehouses' && (disabled.has('vehicles') || disabled.has('warehouses'))) {
    ch.delete = (ch.delete ?? []).filter((id) => {
      if (id.startsWith('VEH-')) {
        if (!disabled.has('vehicles')) return true;
        reject(id, 'سيارات التوزيع غير مفعّلة لمتجرك');
        return false;
      }
      if (!disabled.has('warehouses')) return true;
      reject(id, 'إدارة المخازن غير مفعّلة لمتجرك');
      return false;
    });
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      if (u.id.startsWith('VEH-')) {
        if (!disabled.has('vehicles')) return true;
        reject(u.id, 'سيارات التوزيع غير مفعّلة لمتجرك');
        return false;
      }
      if (!disabled.has('warehouses')) return true;
      reject(u.id, 'إدارة المخازن غير مفعّلة لمتجرك');
      return false;
    });
    return rejected;
  }

  if (name === 'stockMovements' && (disabled.has('stock_counts') || disabled.has('stock_orders') || disabled.has('stock_balances'))) {
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      if (u.id.startsWith(STOCK_ADJ_PREFIX.RETURN)) return true;
      if (u.id.startsWith(STOCK_ADJ_PREFIX.COUNT)) {
        if (disabled.has('stock_counts')) {
          reject(u.id, 'جرد المخزون غير مفعّل لمتجرك');
          return false;
        }
        return true;
      }
      if (u.id.startsWith(STOCK_ADJ_PREFIX.ORDER) || (u.id.startsWith(STOCK_ADJ_PREFIX.GENERIC) && !u.id.startsWith(STOCK_ADJ_PREFIX.COUNT))) {
        if (disabled.has('stock_orders')) {
          reject(u.id, 'أذونات المخزون غير مفعّلة لمتجرك');
          return false;
        }
        return true;
      }
      if (u.id.startsWith(STOCK_ADJ_PREFIX.OPENING)) {
        if (disabled.has('stock_balances')) {
          reject(u.id, 'أرصدة المخزون غير مفعّلة لمتجرك');
          return false;
        }
        return true;
      }
      if (u.data.type === 'adjustment' && disabled.has('stock_counts') && disabled.has('stock_orders') && disabled.has('stock_balances')) {
        reject(u.id, 'تسويات المخزون غير مفعّلة لمتجرك');
        return false;
      }
      return true;
    });
    return rejected;
  }

  if (name === 'inventory' && disabled.has('stock_balances')) {
    for (const delId of ch.delete ?? []) reject(delId, 'حذف أصناف المخزون غير مفعّل لمتجرك');
    ch.delete = [];
    const upIds = (ch.upsert ?? []).map((u) => u.id);
    const existingInv = upIds.length
      ? new Set((await q.query<{ id: string }>("SELECT id FROM bridge_records WHERE collection = 'inventory' AND id = ANY($1::text[])", [upIds])).rows.map((r) => r.id))
      : new Set<string>();
    const retailCandidates = !disabled.has('items')
      ? upIds.filter((id) => !existingInv.has(id) && !id.startsWith('FG-'))
      : [];
    const validMenuItems = new Set<string>();
    if (retailCandidates.length) {
      for (const u of parsed.collections?.menuItems?.upsert ?? []) validMenuItems.add(u.id);
      const missingMenu = retailCandidates.filter((id) => !validMenuItems.has(id));
      if (missingMenu.length) {
        const { rows } = await q.query<{ id: string }>(
          'SELECT COALESCE(bridge_id, id::text) AS id FROM items WHERE COALESCE(bridge_id, id::text) = ANY($1::text[])',
          [missingMenu],
        );
        for (const r of rows) validMenuItems.add(r.id);
      }
    }
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      if (existingInv.has(u.id)) return true;
      if (u.id.startsWith('FG-') && !disabled.has('manufacturing_orders')) return true;
      if (!disabled.has('items') && validMenuItems.has(u.id)) return true;
      reject(u.id, 'إضافة أصناف مخزون جديدة غير مفعّلة لمتجرك');
      return false;
    });
    return rejected;
  }

  if (name === 'loans' && disabled.has('loans')) {
    const { rows } = await q.query<{ id: string; data: Record<string, unknown> }>(
      "SELECT id, data FROM bridge_records WHERE collection = 'loans' AND id = ANY($1::text[])", [(ch.upsert ?? []).map((u) => u.id)],
    );
    const existing = new Map(rows.map((r) => [r.id, r.data]));
    for (const delId of ch.delete ?? []) reject(delId, 'حذف السلف غير مفعّل لمتجرك');
    ch.delete = [];
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      const old = existing.get(u.id);
      if (!old) { reject(u.id, 'إضافة سلف جديدة غير مفعّلة لمتجرك'); return false; }
      const keys = new Set([...Object.keys(old), ...Object.keys(u.data)]);
      for (const k of keys) {
        if (k === 'paidAmount' || k === 'status' || k === 'remainingAmount' || k === 'updatedAt') continue;
        if (JSON.stringify(old[k] ?? null) !== JSON.stringify(u.data[k] ?? null)) {
          reject(u.id, 'تعديل السلف غير مفعّل لمتجرك');
          return false;
        }
      }
      return true;
    });
    return rejected;
  }

  if (name === 'tables' && disabled.has('tables')) {
    const { rows } = await q.query<{ id: string; data: Record<string, unknown> }>(
      "SELECT id, data FROM bridge_records WHERE collection = 'tables' AND id = ANY($1::text[])", [(ch.upsert ?? []).map((u) => u.id)],
    );
    const existing = new Map(rows.map((r) => [r.id, r.data]));
    for (const delId of ch.delete ?? []) reject(delId, 'إدارة الطاولات غير مفعّلة لمتجرك');
    ch.delete = [];
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      const old = existing.get(u.id);
      if (old && (old.status === 'occupied' || Array.isArray(old.tab) || Boolean(old.currentOrderId))) return true;
      reject(u.id, 'إدارة الطاولات غير مفعّلة لمتجرك');
      return false;
    });
    return rejected;
  }

  if (name === 'purchases' && disabled.has('purchase_invoices')) {
    const { rows } = await q.query<{ id: string }>(
      "SELECT id FROM bridge_records WHERE collection = 'purchases' AND id = ANY($1::text[])", [(ch.upsert ?? []).map((u) => u.id)]);
    const existing = new Set(rows.map((r) => r.id));
    for (const delId of ch.delete ?? []) reject(delId, 'حذف فواتير المشتريات غير مفعّل لمتجرك');
    ch.delete = [];
    ch.upsert = (ch.upsert ?? []).filter((u) => {
      if (existing.has(u.id)) return true;
      reject(u.id, 'فواتير المشتريات غير مفعّلة لمتجرك');
      return false;
    });
    return rejected;
  }

  if (name === 'shiftHistory' && disabled.has('shifts')) {
    for (const delId of ch.delete ?? []) reject(delId, 'حذف سجل الورديات غير مفعّل لمتجرك');
    ch.delete = [];
    return rejected;
  }

  return rejected;
}

const DOCUMENT_COLLECTIONS = new Set(['orders', 'purchases']);

/** Printed invoices of this sync that were refused, with the rows that belong to them. */
function reviewInputs(sent: SyncBody, rejected: readonly RejectedRecord[], wholeBatch: boolean, branchId?: string): ReviewInput[] {
  const why = new Map(rejected.filter((r) => r.collection === 'orders').map((r) => [r.id, r]));
  const batchReason = rejected.find((r) => r.code === 'FEATURE_DISABLED')?.reason ?? 'رُفضت الدفعة كاملة';
  const rows = (name: string) => sent.collections?.[name]?.upsert ?? [];
  return rows('orders').filter((u) => u.data.invoiceNumber && (wholeBatch || why.has(u.id))).map((u) => {
    const mine = (id: string, ref?: unknown) => String(ref ?? '') === u.id || id.startsWith(`${u.id}-`);
    return {
      id: u.id, order: branchId && !u.data.branchId ? { ...u.data, branchId } : u.data, code: why.get(u.id)?.code ?? 'FEATURE_DISABLED', reason: why.get(u.id)?.reason ?? batchReason,
      related: {
        treasury: rows('treasury').filter((t) => mine(t.id, t.data.referenceId)).map((t) => t.data),
        stockMovements: rows('stockMovements').filter((m) => mine(m.id)).map((m) => m.data),
        journalEntries: (sent.journalEntries ?? []).filter((e) => e.sourceId === u.id),
      },
    };
  });
}

/** Store refused invoices that are not in the books (a refused change of a stored invoice loses nothing). */
async function keepRefusedInvoices(q: Queryable, p: TenantPrincipal, list: ReviewInput[], clientId: string | null) {
  if (!list.length) return;
  const { rows } = await q.query<{ id: string }>(
    "SELECT id FROM bridge_records WHERE collection = 'orders' AND id = ANY($1::text[])", [list.map((r) => r.id)]);
  const stored = new Set(rows.map((r) => r.id));
  await saveForReview(q, p, list.filter((r) => !stored.has(r.id)), clientId);
}

/** Records refused invoices are read by whoever sees sales invoices, closed by whoever may void them. */
export async function listSalesReview(p: TenantPrincipal) {
  if (!hasGrant(p, ['sales_invoices', 'invoice_reports'], ['view', 'manage'])) throw new AppError(403, 'FORBIDDEN', 'ليس لديك صلاحية لهذا الإجراء');
  const { rows } = await p.db.query<Record<string, any>>(
    `SELECT r.id, r.order_id, r.invoice_number, r.total, r.code, r.reason, r.order_data, r.status, r.note, r.created_at, r.reviewed_at,
            u.display_name AS user_name, v.display_name AS reviewer_name
       FROM sales_review r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN users v ON v.id = r.reviewed_by
      WHERE r.status <> 'accepted' ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 200`);
  return rows.filter((r) => !isForeignBranch(p, r.order_data.branchId)).map((r) => ({
    id: r.id, orderId: r.order_id, invoiceNumber: r.invoice_number, total: Number(r.total) / 100, code: r.code, reason: r.reason,
    order: r.order_data, status: r.status, note: r.note, userName: r.user_name, reviewerName: r.reviewer_name,
    createdAt: r.created_at, reviewedAt: r.reviewed_at,
  }));
}

export async function resolveSalesReview(p: TenantPrincipal, id: string, noteRaw: unknown, ip?: string) {
  if (!hasGrant(p, ['sales_invoices'], ['void', 'approve', 'manage'])) throw new AppError(403, 'FORBIDDEN', 'ليس لديك صلاحية لهذا الإجراء');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw bad('معرّف غير صالح');
  const note = typeof noteRaw === 'string' ? noteRaw.trim().slice(0, 500) : '';
  if (!note) throw bad('اكتب ما تم بشأن الفاتورة');
  await p.db.tx(async (q) => {
    const cur = await q.query<{ order_id: string; order_data: Record<string, unknown> }>(
      "SELECT order_id, order_data FROM sales_review WHERE id = $1 AND status = 'open' FOR UPDATE", [id]);
    if (!cur.rows[0] || isForeignBranch(p, cur.rows[0].order_data.branchId)) throw new AppError(404, 'NOT_FOUND', 'الفاتورة غير موجودة أو تمت مراجعتها');
    await q.query("UPDATE sales_review SET status = 'reviewed', note = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $1", [id, note, p.userId]);
    await q.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [p.userId, 'sales_review_closed', 'orders', cur.rows[0].order_id, JSON.stringify({ note }), ip ?? null]);
  });
}

/**
 * Apply a client diff in ONE transaction. Collections / values the user may not write are skipped and
 * reported in `denied` (never a partial write inside a collection).
 */
class FeatureRollbackError extends Error {
  constructor(public readonly rejected: RejectedRecord[]) {
    super('FEATURE_DISABLED');
  }
}

export async function sync(p: TenantPrincipal, body: unknown, clientId: string | null, ip?: string) {
  const parsed = parseSync(body);
  // the screens below rewrite and filter the lists: keep what was sent for the invoices that end up refused
  const sent: SyncBody = {
    journalEntries: parsed.journalEntries,
    collections: Object.fromEntries(Object.entries(parsed.collections ?? {}).map(([n, c]) => [n, { upsert: (c.upsert ?? []).map((u) => ({ ...u })) }])),
  };
  const homeBranch = p.permissions.superuser ? undefined : p.branchIds[0];
  const access = accessFor(p);
  const roleWrite = bridgeAccess(p.permissions, () => true).write;
  const denied: string[] = [];
  const rejected: RejectedRecord[] = [];
  const summary: Record<string, { upserted: number; deleted: number }> = {};
  try {
    await p.db.tx(async (q) => {
      // typed tables stamp their writer through this transaction-local setting (trigger bridge_touch)
      await q.query("SELECT set_config('app.bridge_client', $1, true)", [clientId ?? '']);
      await lockStoreWrites(q);
      const order = (n: string) => integrityOrder(n, syncOrder(n));
      const ordered = Object.entries(parsed.collections ?? {}).sort(([a], [b]) => order(a) - order(b));
      const refusedDocs = () => rejected.filter((r) => DOCUMENT_COLLECTIONS.has(r.collection)).map((r) => r.id);
      let newMoves: Movement[] = [];
      let stockSeen = false;
      const shiftIds = new Set<string>();
      const sentBalances = { customers: new Map<string, unknown>(), suppliers: new Map<string, unknown>() };
      const newParties = { customers: new Set<string>(), suppliers: new Set<string>() };
      const putRecords = async (name: string, up: NonNullable<CollectionChange['upsert']>, writer: string | null) => {
        if (!up.length) return;
        await q.query(
          `INSERT INTO bridge_records (collection, id, seq, data, client_id, updated_by)
           SELECT $1, u.id, u.seq, u.data::jsonb, $5, $6 FROM unnest($2::text[], $3::float8[], $4::text[]) AS u(id, seq, data)
           ON CONFLICT (collection, id) DO UPDATE SET seq = EXCLUDED.seq, data = EXCLUDED.data, rev = nextval('bridge_rev'),
             client_id = EXCLUDED.client_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [name, up.map((u) => u.id), up.map((u) => u.seq), up.map((u) => JSON.stringify(u.data)), writer, p.userId]);
        await q.query('DELETE FROM bridge_tombstones WHERE collection = $1 AND id = ANY($2::text[])', [name, up.map((u) => u.id)]);
      };
      rejected.push(...await screenCreditLimit(q, parsed));
      for (const [name, ch] of ordered) {
        if (!access.write.has(name)) {
          denied.push(name);
          if (roleWrite.has(name) && (ch.upsert?.length || ch.delete?.length)) {
            rejected.push({
              collection: name,
              id: ch.upsert?.[0]?.id ?? ch.delete?.[0] ?? '*',
              code: 'FEATURE_DISABLED',
              reason: 'هذا القسم غير مفعّل لمتجرك',
            });
          }
          continue;
        }
        dropLinkedRows(name, ch, refusedDocs());
        rejected.push(...await restrictKitchenWrites(q, p, name, ch));
        rejected.push(...await guardBridgeChange(q, p, name, ch, { rejected, batch: sent }));
        stampBranch(p, name, ch);
        /** records the server changed: written without an owner so the sender receives them back */
        let corrected = new Set<string>();
        rejected.push(...await screenCollectionByAction(q, p, name, ch));
        if (name === 'orders') {
          const pending = access.write.has('settings') ? parsed.values?.settings : undefined;
          const res = await screenOrders(q, p, ch, await storeRates(q, pending), sent, ip);
          rejected.push(...res.rejected);
          corrected = res.corrected;
          for (const u of ch.upsert ?? []) if (u.data.shiftId) shiftIds.add(String(u.data.shiftId));
        }
        if (name === 'purchases' && ch.upsert?.length) {
          const prev = await q.query<{ id: string; data: Record<string, unknown> }>(
            "SELECT id, data FROM bridge_records WHERE collection = 'purchases' AND id = ANY($1::text[])", [ch.upsert.map((u) => u.id)]);
          const res = guardStaleDocuments('purchases', ch, new Map(prev.rows.map((r) => [r.id, r.data])));
          rejected.push(...res.rejected);
          corrected = res.corrected;
        }
        if (name === 'purchases' && ch.upsert?.length && !p.tenant.features.capabilities.has('purchases.credit')) {
          const prevPurch = await q.query<{ id: string; data: Record<string, unknown> }>(
            "SELECT id, data FROM bridge_records WHERE collection = 'purchases' AND id = ANY($1::text[])",
            [ch.upsert.map((u) => u.id)],
          );
          const prevPurchMap = new Map(prevPurch.rows.map((r) => [r.id, r.data]));
          ch.upsert = ch.upsert.filter((u) => {
            const wasCredit = prevPurchMap.get(u.id)?.paymentMethod === 'credit';
            if (u.data.paymentMethod === 'credit' && !wasCredit) {
              rejected.push({ collection: 'purchases', id: u.id, code: 'FEATURE_DISABLED', reason: 'الشراء الآجل غير مفعّل لمتجرك' });
              return false;
            }
            return true;
          });
        }
        rejected.push(...await screenCollectionByFeature(q, p, name, ch, parsed));
        if (name === 'orders') await syncDeliveries(q, p, ch.upsert ?? []);
        if (isTyped(name)) {
          const res = await applyChanges(q, name, ch, { userId: p.userId, branchId: p.branchIds[0] ?? null });
          if (name === 'customers' || name === 'suppliers') {
            newParties[name] = res.inserted;
            for (const u of ch.upsert ?? []) if (!res.inserted.has(u.id)) sentBalances[name].set(u.id, u.data.balance);
          }
          if (ch.upsert?.length || ch.delete?.length) summary[name] = { upserted: ch.upsert?.length ?? 0, deleted: ch.delete?.length ?? 0 };
          continue;
        }
        if (name === 'orders') await applyBatchConsumption(q, p, ch); // expiry batches follow the sales
        if (name === 'stockMovements') newMoves = await takeNewMovements(q, ch);
        if (name === 'inventory') {
          stockSeen = true;
          const res = await applyMovementsToStock(q, ch, newMoves);
          corrected = res.corrected;
          await putRecords(name, res.extra, null);
        }
        const up = ch.upsert ?? [];
        await putRecords(name, up.filter((u) => !corrected.has(u.id)), clientId);
        await putRecords(name, up.filter((u) => corrected.has(u.id)), null);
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
      // movements whose items were not sent still move the stock
      if (!stockSeen && newMoves.length) await putRecords('inventory', (await applyMovementsToStock(q, {}, newMoves)).extra, null);
      for (const [k, v] of Object.entries(parsed.values ?? {})) {
        if (!access.write.has(k)) {
          denied.push(k);
          if (roleWrite.has(k)) {
            rejected.push({
              collection: k,
              id: '*',
              code: 'FEATURE_DISABLED',
              reason: 'هذا القسم غير مفعّل لمتجرك',
            });
          }
          continue;
        }
        if (k === 'activeShift') {
          const cur = await q.query<{ value: unknown }>('SELECT value FROM bridge_values WHERE key = $1', [storedKey(p, k)]);
          const reason = denyShiftChange(p.permissions, cur.rows[0]?.value, v);
          if (reason) {
            rejected.push({ collection: k, id: '*', code: 'FORBIDDEN', reason });
            continue;
          }
          const shiftId = v && typeof v === 'object' ? (v as Record<string, unknown>).id : undefined;
          if (shiftId) {
            // an old copy of a shift that was closed meanwhile must not open it again
            const closed = await q.query("SELECT 1 FROM bridge_records WHERE collection = 'shiftHistory' AND id = $1", [String(shiftId)]);
            if (closed.rows.length) continue;
            shiftIds.add(String(shiftId));
          }
        }
        if (k === 'settings') await recordRateChange(q, p, await storeRates(q), await storeRates(q, v ?? {}));
        await q.query(
          `INSERT INTO bridge_values (key, value, client_id, updated_by) VALUES ($1, $2::jsonb, $3, $4)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, rev = nextval('bridge_rev'), client_id = EXCLUDED.client_id,
             updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [storedKey(p, k), JSON.stringify(v ?? null), clientId, p.userId]);
      }
      await refreshShiftTotals(q, shiftIds);
      let posted: Record<string, unknown>[] = [];
      // J2: persist new or changed journal entries atomically in the same transaction as their source documents
      if (parsed.journalEntries?.length) {
        if (!canWriteKv(p, 'journal_entries')) {
          denied.push('journal_entries');
          if (hasGrant(p, FINANCIAL_OP_RESOURCES, READ_OR_WRITE_ACTIONS)) {
            rejected.push({
              collection: 'journal_entries',
              id: String(parsed.journalEntries[0].id ?? '*'),
              code: 'FEATURE_DISABLED',
              reason: 'هذا القسم غير مفعّل لمتجرك',
            });
          }
        } else {
          const rejectedDocIds = new Set(rejected.filter((r) => r.collection !== 'journal_entries').map((r) => r.id));
          const closedThrough = await readClosedThrough(q, parsed.values?.accounting_lock);
          const jeRes = await applyJournalEntriesTx(q, p, parsed.journalEntries, { closedThrough, rejectedDocIds, rejectedDocs: refusedDocs(), clientId });
          posted = jeRes.posted;
          rejected.push(...jeRes.rejected);
          if (jeRes.upserted > 0) summary.journal_entries = { upserted: jeRes.upserted, deleted: 0 };
        }
      }
      const deltas = partyDeltas(posted);
      for (const table of ['customers', 'suppliers'] as const) {
        await applyPartyBalances(q, table, deltas[table], sentBalances[table], newParties[table], clientId);
      }
      if (parsed.journalDeletes?.length) {
        if (!hasGrant(p, ['journal_entries'], ['create', 'update', 'delete', 'manage'])) {
          for (const id of parsed.journalDeletes) rejected.push({ collection: 'journal_entries', id, code: 'FORBIDDEN', reason: 'ليس لديك صلاحية حذف القيود' });
        } else {
          const res = await deleteDraftEntriesTx(q, p, parsed.journalDeletes, clientId);
          rejected.push(...res.rejected);
          if (res.deleted) (summary.journal_entries ??= { upserted: 0, deleted: 0 }).deleted = res.deleted;
        }
      }
      // audit what matters without logging every sale twice: deletions, staff and settings changes
      const notable = Object.fromEntries(Object.entries(summary).filter(([n, s]) => s.deleted > 0 || n === 'employees'));
      if (Object.keys(notable).length || parsed.values?.settings !== undefined && access.write.has('settings')) {
        await q.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
          [p.userId, 'bridge_sync', 'bridge', null, JSON.stringify({ ...notable, settings: parsed.values?.settings !== undefined || undefined }), ip ?? null]);
      }
      if (rejected.some((r) => r.code === 'FEATURE_DISABLED')) {
        throw new FeatureRollbackError(rejected);
      }
      await keepRefusedInvoices(q, p, reviewInputs(sent, rejected, false, homeBranch), clientId);
      const accepted = parsed.collections?.orders?.upsert ?? [];
      if (accepted.length && access.write.has('orders')) {
        await q.query("UPDATE sales_review SET status = 'accepted' WHERE status = 'open' AND order_id = ANY($1::text[])", [accepted.map((u) => u.id)]);
      }
    });
  } catch (e) {
    if (e instanceof FeatureRollbackError) {
      for (const r of e.rejected) {
        await p.db.query(
          'INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
          [p.userId, 'feature_rejected', r.collection, r.id, JSON.stringify({ code: r.code, reason: r.reason }), ip ?? null],
        );
      }
      await p.db.tx((q) => keepRefusedInvoices(q, p, reviewInputs(sent, e.rejected, true, homeBranch), clientId));
      return { ok: true, denied, rejected: e.rejected, rev: await currentRev(p.db) };
    }
    throw e;
  }
  return { ok: true, denied, rejected, rev: await currentRev(p.db) };
}

export function featuresVersionFor(p: TenantPrincipal): string {
  const payload = JSON.stringify({
    m: [...p.tenant.modules].sort(),
    d: [...p.tenant.features.disabledPages].sort(),
    c: [...p.tenant.features.capabilities].sort(),
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

/** Changes made by OTHER clients since `since` (poll for multi-device screens: POS ↔ kitchen). */
export async function changes(p: TenantPrincipal, sinceRaw: unknown, clientId: string | null) {
  const since = Number(sinceRaw);
  if (!Number.isSafeInteger(since) || since < 0) throw bad('since غير صالح');
  const access = accessFor(p);
  const rev = await currentRev(p.db);
  const cols = Object.keys(BRIDGE_COLLECTIONS).filter((c) => access.read.has(c));
  const window = `(rev > $2 OR %COL% > now() - make_interval(secs => ${LATE_COMMIT_WINDOW_SECONDS})) AND client_id IS DISTINCT FROM $3`;
  const vals = Object.keys(BRIDGE_VALUES).filter((v) => access.read.has(v));
  const typedCols = cols.filter(isTyped);
  const readsJournal = canReadKv(p, 'journal_entries');
  // independent reads of one poll (every open screen polls every few seconds)
  const [recs, tombs, vr, typedChanges, kvRows, journalEntries, journalDeletes, scope] = await Promise.all([
    p.db.query<{ collection: string; id: string; seq: number; data: Record<string, unknown>; updated_by: string | null }>(
      `SELECT collection, id, seq, data, updated_by FROM bridge_records WHERE collection = ANY($1::text[]) AND ${window.replace('%COL%', 'updated_at')} ORDER BY rev LIMIT 5000`,
      [cols, since, clientId]),
    p.db.query<{ collection: string; id: string }>(
      `SELECT collection, id FROM bridge_tombstones WHERE collection = ANY($1::text[]) AND ${window.replace('%COL%', 'deleted_at')}`,
      [cols, since, clientId]),
    p.db.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM bridge_values WHERE key = ANY($1::text[]) AND ${window.replace('%COL%', 'updated_at')}`, [vals.map((k) => storedKey(p, k)), since, clientId]),
    Promise.all(typedCols.map((c) => readChanges(p.db, c, since, clientId, LATE_COMMIT_WINDOW_SECONDS))),
    p.db.query<{ key: string; value: string }>('SELECT key, value FROM bridge_kv WHERE rev > $1 ORDER BY rev', [since]),
    readsJournal ? readJournalEntriesSince(p.db, since, clientId) : [],
    readsJournal ? journalDeletesSince(p.db, since, clientId, LATE_COMMIT_WINDOW_SECONDS) : [],
    readScope(p.db, p),
  ]);
  const collections: Record<string, CollectionChange> = {};
  for (const r of recs.rows) {
    if (!scope.visible(r.collection, r.data, r.updated_by)) continue;
    ((collections[r.collection] ??= {}).upsert ??= []).push({ id: r.id, seq: Number(r.seq), data: outRecord(p, r.collection, r.data) });
  }
  for (const t of tombs.rows) ((collections[t.collection] ??= {}).delete ??= []).push(t.id);
  for (const [i, c] of typedCols.entries()) {
    const ch = typedChanges[i];
    if (ch.upsert.length) ((collections[c] ??= {}).upsert ??= []).push(...ch.upsert.map((r) => ({ ...r, data: outRecord(p, c, r.data) })));
    if (ch.delete.length) ((collections[c] ??= {}).delete ??= []).push(...ch.delete);
  }
  const values = Object.fromEntries(vr.rows.map((r) => [publicKey(r.key), r.key === 'settings' ? stripSecrets(r.value) : r.value]));
  const kv: Record<string, string> = {};
  for (const r of kvRows.rows) {
    if (canReadKv(p, r.key)) kv[r.key] = r.value;
  }
  return { rev, collections, values, kv, journalEntries, journalDeletes, featuresVersion: featuresVersionFor(p) };
}

// ---------------- kv (localStorage-backed modules: accounting ledger, counters, page settings ...) ----------------
const ACCOUNTING_CONFIG_KEYS = new Set(['chart_of_accounts', 'chart_of_accounts_legacy', 'accounting_lock', 'cost_centers', 'fixed_assets']);
const HR_KV_KEYS = new Set(['payroll_records', 'employee_loans', 'attendance_records']);
const FINANCIAL_OP_KV_KEYS = new Set(['journal_entries', 'journal_entries_legacy', 'invoice_counters', 'deleted_invoices']);

const ACCOUNTING_RESOURCES = [
  'chart_of_accounts', 'journal_entries', 'general_ledger', 'cost_centers', 'fixed_assets', 'trial_balance', 'balance_sheet', 'income_statement', 'accounting_periods', 'accounting',
] as const;
const SETTINGS_RESOURCES = ['system_settings', 'settings'] as const;
const HR_RESOURCES = ['employees', 'attendance', 'payroll', 'loans', 'hr'] as const;
const FINANCIAL_OP_RESOURCES = [
  ...ACCOUNTING_RESOURCES,
  ...HR_RESOURCES,
  'pos', 'shifts', 'pos_reports',
  'sales_invoices', 'sales_returns', 'purchase_invoices', 'purchase_returns', 'invoice_reports', 'deleted_invoices', 'sales', 'purchases',
  'treasury', 'cash', 'daily_journal', 'monthly_profits', 'installments', 'transfers', 'bank_statements', 'reconciliation', 'checks',
  'stock_orders', 'stock_counts', 'stock_movements', 'warehouses', 'manufacturing_orders', 'inventory',
  'customers', 'customer_receipts', 'customer_accounts', 'customer_pricing', 'customer_discounts',
  'suppliers', 'supplier_payments', 'supplier_accounts', 'supplier_discounts',
  'vehicles', 'vehicle_inventory', 'mobile_operations', 'mobile_routes', 'settlements', 'mobile_sales',
] as const;

export const MODULE_KV_RESOURCES: Record<string, readonly string[]> = {
  checks: ['treasury', 'checks', 'cash', 'supplier_payments', 'customer_receipts'],
  banks_list: ['treasury', 'banks', 'cash', 'reconciliation', 'bank_statements', 'checks', 'transfers'],
  installments: ['treasury', 'installments', 'cash'],
  internal_transfers: ['treasury', 'transfers', 'cash'],
  bank_reconciliation: ['treasury', 'reconciliation', 'bank_statements'],
  bom_recipes: ['manufacturing', 'bom', 'manufacturing_orders'],
  manufacturing_orders: ['manufacturing', 'bom', 'manufacturing_orders'],
  stock_orders: ['inventory', 'stock_orders', 'stock_balances', 'stock_movements', 'warehouses'],
  price_lists: ['price_lists'],
  customer_prices: ['customer_pricing', 'price_lists'],
  customer_discounts: ['customer_discounts'],
  supplier_earned_discounts: ['suppliers', 'supplier_discounts', 'purchase_invoices'],
  sales_agents_list: ['agents', 'sales_team_dashboard', 'agent_targets', 'commissions'],
  sales_targets: ['agents', 'sales_team_dashboard', 'agent_targets'],
  sales_commissions_paid: ['agents', 'sales_team_dashboard', 'commissions'],
  mobile_sales_vehicles: ['mobile_sales', 'vehicles', 'vehicle_inventory', 'mobile_operations', 'settlements', 'mobile_routes'],
  mobile_sales_operations: ['mobile_sales', 'vehicles', 'mobile_operations'],
  mobile_sales_settlements: ['mobile_sales', 'vehicles', 'settlements'],
  vehicle_settlements: ['mobile_sales', 'vehicles', 'settlements'],
  sales_routes: ['mobile_sales', 'vehicles', 'mobile_routes'],
  sales_returns: ['sales_returns', 'sales_invoices', 'pos'],
  purchase_returns: ['purchase_returns', 'purchase_invoices', 'purchases'],
  active_shift: ['pos', 'shifts'],
  pos_held_orders: ['pos', 'shifts'],
  'smart-pos-cart-storage-v2': ['pos', 'shifts'],
};

const WRITE_ACTIONS: readonly Action[] = ['create', 'update', 'delete', 'void', 'refund', 'approve', 'manage'];
const READ_OR_WRITE_ACTIONS: readonly Action[] = ['view', ...WRITE_ACTIONS];

function hasGrant(p: TenantPrincipal, resources: readonly string[], actions: readonly Action[] = READ_OR_WRITE_ACTIONS): boolean {
  return resources.some((res) => actions.some((act) => can(p.permissions, res, act)));
}

export const KV_OWNER: Record<string, { owners: readonly string[]; exceptionReason?: string }> = {
  checks: { owners: ['checks', 'supplier_payments'], exceptionReason: '§5.14 #8: مدفوعات الموردين بالشيك تكتب في checks حتى لو صفحة الشيكات مقفولة' },
  banks_list: { owners: ['banks'] },
  installments: { owners: ['installments'] },
  internal_transfers: { owners: ['transfers'] },
  bank_reconciliation: { owners: ['reconciliation'] },
  bom_recipes: { owners: ['bom'] },
  manufacturing_orders: { owners: ['manufacturing_orders'] },
  stock_orders: { owners: ['stock_orders'] },
  price_lists: { owners: ['price_lists'] },
  customer_prices: { owners: ['customer_pricing'] },
  customer_discounts: { owners: ['customer_discounts'] },
  supplier_earned_discounts: { owners: ['supplier_discounts'] },
  sales_agents_list: { owners: ['agents'] },
  sales_targets: { owners: ['agent_targets'] },
  sales_commissions_paid: { owners: ['commissions'] },
  mobile_sales_vehicles: { owners: ['vehicles'] },
  mobile_sales_operations: { owners: ['mobile_operations'] },
  mobile_sales_settlements: { owners: ['settlements'] },
  vehicle_settlements: { owners: ['settlements'] },
  sales_routes: { owners: ['mobile_routes'] },
  sales_returns: { owners: ['sales_returns'] },
  purchase_returns: { owners: ['purchase_returns'] },
  active_shift: { owners: ['pos'] },
  pos_held_orders: { owners: ['pos'] },
  'smart-pos-cart-storage-v2': { owners: ['pos'] },
  chart_of_accounts: { owners: ['chart_of_accounts'] },
  chart_of_accounts_legacy: { owners: ['chart_of_accounts'] },
  accounting_lock: { owners: ['accounting_periods', 'system_settings'] },
  cost_centers: { owners: ['cost_centers'] },
  fixed_assets: { owners: ['fixed_assets'] },
  payroll_records: { owners: ['payroll'] },
  employee_loans: { owners: ['loans', 'payroll'], exceptionReason: 'Payroll.tsx:102 يخصم أقساط السلف القائمة من employee_loans عند صرف الرواتب حتى مع قفل hr.loans' },
  attendance_records: { owners: ['attendance'] },
};

export function kvPolicyKey(key: string): string {
  return key.startsWith('bank_reconciliation_') ? 'bank_reconciliation' : key;
}

function isKvWriteDisabledByTenant(p: TenantPrincipal, key: string): boolean {
  const policy = kvPolicyKey(key);
  const entry = Object.prototype.hasOwnProperty.call(KV_OWNER, policy) ? KV_OWNER[policy] : undefined;
  if (!entry) return false;
  return entry.owners.every((r) => p.tenant.features.disabledResources.has(r));
}

function checkKvAccess(p: TenantPrincipal, key: string, mode: 'read' | 'write'): boolean {
  if (mode === 'write' && isKvWriteDisabledByTenant(p, key)) return false;
  if (p.permissions.superuser) return true;
  if (!Object.keys(p.permissions.grants).length) return false;
  if (key === 'app_language') return true;
  const actions = mode === 'write' ? WRITE_ACTIONS : READ_OR_WRITE_ACTIONS;
  if (ACCOUNTING_CONFIG_KEYS.has(key)) {
    if (key === 'accounting_lock') {
      return hasGrant(p, [...ACCOUNTING_RESOURCES, ...SETTINGS_RESOURCES], actions);
    }
    return hasGrant(p, ACCOUNTING_RESOURCES, actions);
  }
  if (HR_KV_KEYS.has(key)) {
    return hasGrant(p, HR_RESOURCES, actions);
  }
  if (FINANCIAL_OP_KV_KEYS.has(key)) {
    if (mode === 'read' && !canReadFinancialKv(p, key)) return false;
    return hasGrant(p, FINANCIAL_OP_RESOURCES, READ_OR_WRITE_ACTIONS);
  }
  const policy = kvPolicyKey(key);
  const modResources = Object.prototype.hasOwnProperty.call(MODULE_KV_RESOURCES, policy) ? MODULE_KV_RESOURCES[policy] : undefined;
  if (modResources) {
    return hasGrant(p, modResources, actions);
  }
  return false;
}

export function canWriteKv(p: TenantPrincipal, key: string): boolean {
  return checkKvAccess(p, key, 'write');
}

export function canReadKv(p: TenantPrincipal, key: string): boolean {
  return checkKvAccess(p, key, 'read');
}

/** Signed-in users with at least one permission; module screens decide what they show. See ADR-0008. */
function requireAnyGrant(p: TenantPrincipal) {
  if (!p.permissions.superuser && !Object.keys(p.permissions.grants).length) throw new AppError(403, 'FORBIDDEN', 'ليس لديك صلاحية لهذا الإجراء');
}

export async function kvAll(p: TenantPrincipal) {
  requireAnyGrant(p);
  const r = await p.db.query<{ key: string; value: string }>('SELECT key, value FROM bridge_kv');
  const out: Record<string, string> = {};
  for (const x of r.rows) {
    if (canReadKv(p, x.key)) out[x.key] = x.value;
  }
  if (canReadKv(p, 'journal_entries')) {
    const tblEntries = await readAllJournalEntries(p.db);
    if (tblEntries.length > 0) {
      out.journal_entries = JSON.stringify(tblEntries);
    }
  }
  return out;
}

function mergeKvArrayById(existingRaw: string, incomingRaw: string): string {
  let curArr: unknown;
  let incArr: unknown;
  try {
    curArr = JSON.parse(existingRaw);
    incArr = JSON.parse(incomingRaw);
  } catch {
    return incomingRaw;
  }
  if (!Array.isArray(curArr) || !Array.isArray(incArr)) return incomingRaw;
  const byId = new Map<string, unknown>();
  const noId: unknown[] = [];
  for (const item of curArr) {
    if (item && typeof item === 'object' && !Array.isArray(item) && (item as any).id !== undefined && (item as any).id !== null) {
      byId.set(String((item as any).id), item);
    } else {
      noId.push(item);
    }
  }
  for (const item of incArr) {
    if (item && typeof item === 'object' && !Array.isArray(item) && (item as any).id !== undefined && (item as any).id !== null) {
      byId.set(String((item as any).id), item);
    } else if (!noId.some((x) => JSON.stringify(x) === JSON.stringify(item))) {
      noId.push(item);
    }
  }
  return JSON.stringify([...byId.values(), ...noId]);
}

function mergeKvCounters(existingRaw: string, incomingRaw: string): string {
  let curObj: unknown;
  let incObj: unknown;
  try {
    curObj = JSON.parse(existingRaw);
    incObj = JSON.parse(incomingRaw);
  } catch {
    return incomingRaw;
  }
  if (!curObj || typeof curObj !== 'object' || Array.isArray(curObj)) return incomingRaw;
  if (!incObj || typeof incObj !== 'object' || Array.isArray(incObj)) return incomingRaw;
  const cur = curObj as Record<string, unknown>;
  const inc = incObj as Record<string, unknown>;
  const merged: Record<string, number> = {};
  for (const k of new Set([...Object.keys(cur), ...Object.keys(inc)])) {
    const cv = Number(cur[k] ?? 0);
    const iv = Number(inc[k] ?? 0);
    merged[k] = Math.max(Number.isFinite(cv) ? cv : 0, Number.isFinite(iv) ? iv : 0);
  }
  return JSON.stringify(merged);
}

const MERGEABLE_ARRAY_KV = new Set(['journal_entries', 'deleted_invoices']);

const parseList = (raw: string | undefined): unknown => {
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
};

export async function kvSet(p: TenantPrincipal, key: string, value: unknown) {
  requireAnyGrant(p);
  if (!KV_KEY.test(key)) throw bad('مفتاح غير صالح');
  if (isKvWriteDisabledByTenant(p, key)) throw new AppError(403, 'FEATURE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
  if (!canWriteKv(p, key)) throw new AppError(403, 'FORBIDDEN', 'ليس لديك صلاحية لهذا الإجراء');
  if (typeof value !== 'string') throw bad('القيمة يجب أن تكون نصاً');
  if (key === 'journal_entries') {
    let parsedArr: unknown;
    try { parsedArr = JSON.parse(value); } catch { throw bad('صيغة القيود غير صالحة'); }
    if (!Array.isArray(parsedArr)) throw bad('صيغة القيود غير صالحة');
    const structuredEntries = parsedArr.filter(
      (x): x is Record<string, unknown> =>
        !!x && typeof x === 'object' && !Array.isArray(x) &&
        typeof (x as any).id === 'string' && validId((x as any).id) &&
        Array.isArray((x as any).lines) && (x as any).lines.length > 0,
    );
    if (structuredEntries.length > 0) {
      await p.db.tx(async (q) => {
        const closedThrough = await readClosedThrough(q);
        await applyJournalEntriesTx(q, p, structuredEntries, { closedThrough, insertOnly: true, clientId: null });
      });
      return;
    }
  }
  if (value.length > MAX_KV_BYTES) throw new AppError(413, 'RECORD_TOO_LARGE', 'القيمة أكبر من المسموح');
  const rule = Object.prototype.hasOwnProperty.call(KV_RULES, key) ? KV_RULES[key] : undefined;
  await p.db.tx(async (q) => {
    if (rule && !p.permissions.superuser) {
      const cur = await q.query<{ value: string }>('SELECT value FROM bridge_kv WHERE key = $1 FOR UPDATE', [key]);
      const reason = denyListWrite(p.permissions, rule, parseList(cur.rows[0]?.value), parseList(value));
      if (reason) throw new AppError(403, 'FORBIDDEN', reason);
    }
    let finalValue = value;
    if (MERGEABLE_ARRAY_KV.has(key) || key === 'invoice_counters') {
      const cur = await q.query<{ value: string }>('SELECT value FROM bridge_kv WHERE key = $1 FOR UPDATE', [key]);
      if (cur.rows.length > 0) {
        finalValue = key === 'invoice_counters'
          ? mergeKvCounters(cur.rows[0].value, value)
          : keepExistingEntries(p, key)
            ? mergeKvArrayById(cur.rows[0].value, mergeKvArrayById(value, cur.rows[0].value))
            : mergeKvArrayById(cur.rows[0].value, value);
        if (finalValue.length > MAX_KV_BYTES) throw new AppError(413, 'RECORD_TOO_LARGE', 'القيمة أكبر من المسموح');
      }
    }
    await q.query(
      `INSERT INTO bridge_kv (key, value, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, rev = nextval('bridge_rev'), updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, finalValue, p.userId]);
  });
}

export async function kvRemove(p: TenantPrincipal, key: string) {
  requireAnyGrant(p);
  if (!KV_KEY.test(key)) throw bad('مفتاح غير صالح');
  if (isKvWriteDisabledByTenant(p, key)) throw new AppError(403, 'FEATURE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
  if (!canWriteKv(p, key) || !canRemoveKv(p, key)) throw new AppError(403, 'FORBIDDEN', 'ليس لديك صلاحية لهذا الإجراء');
  const rule = Object.prototype.hasOwnProperty.call(KV_RULES, key) ? KV_RULES[key] : undefined;
  if (rule && !p.permissions.superuser) {
    const cur = await p.db.query<{ value: string }>('SELECT value FROM bridge_kv WHERE key = $1', [key]);
    const reason = denyListWrite(p.permissions, rule, parseList(cur.rows[0]?.value), []);
    if (reason) throw new AppError(403, 'FORBIDDEN', reason);
  }
  await p.db.query('DELETE FROM bridge_kv WHERE key = $1', [key]);
}

// Multi-device integrity rules for the web bridge (review R6). A browser sends whole records computed from the copy
// it has, which may be old. Quantities, party balances and shift totals are therefore never copied from it: the
// server applies the stock movements and journal entries that are new, once each, on top of what is stored.
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import type { CollectionChange, RejectedRecord } from './service';
import { ACC } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import { STOCK_ADJ_PREFIX } from '../../services/treasuryPrefixes';

type Rec = Record<string, any>;
type Upsert = { id: string; seq: number; data: Rec };

const q3 = (n: number) => Math.round(n * 1000) / 1000;
const finite = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };

/** All writers of stock, balances and invoices of one store take turns; the lock ends with the transaction. */
export async function lockStoreWrites(q: Queryable) {
  await q.query("SELECT pg_advisory_xact_lock(hashtext('bridge:integrity'))");
}

// ---------------------------------------------------------------- order of work

/** Documents first (their rejection drops their linked rows), movements before the stock they change. */
export const integrityOrder = (collection: string, fallback: number): number => {
  if (collection === 'orders') return -2;
  if (collection === 'purchases') return -1;
  if (collection === 'stockMovements') return 50;
  if (collection === 'inventory') return 51;
  return fallback;
};

/** Is this row part of a rejected sale / purchase? */
function linkedTo(docIds: readonly string[], id: string, ref?: unknown): boolean {
  const r = ref === undefined || ref === null ? '' : String(ref);
  return docIds.some((d) => r === d || r.startsWith(`${d}-`) || id.startsWith(`${d}-`) || id.startsWith(`${STOCK_ADJ_PREFIX.RETURN}${d}-`));
}
export const journalLinkedTo = (docIds: readonly string[], sourceId: string | null) =>
  !!sourceId && docIds.some((d) => sourceId === d || sourceId.startsWith(`${d}-`));

/** Remove the treasury rows and stock movements of rejected documents: a refused invoice leaves nothing behind. */
export function dropLinkedRows(name: string, ch: CollectionChange, docIds: readonly string[]): Upsert[] {
  if (!docIds.length || !ch.upsert?.length || (name !== 'treasury' && name !== 'stockMovements')) return [];
  const dropped: Upsert[] = [];
  ch.upsert = ch.upsert.filter((u) => {
    if (!linkedTo(docIds, u.id, name === 'treasury' ? u.data.referenceId : undefined)) return true;
    dropped.push(u);
    return false;
  });
  return dropped;
}

// ---------------------------------------------------------------- documents edited by a device with an old copy

const refundedMinor = (v: unknown) => toMinor(finite(v && typeof v === 'object' ? (v as Rec).total : v));
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const qtyOf = (r: Rec): Rec => (r.returnedQty && typeof r.returnedQty === 'object' ? r.returnedQty : {});

/**
 * A device with an old copy must not undo a cancellation or a return. A plain status update keeps what is stored;
 * a second return / cancellation computed from the old copy is refused (its stock, cash and journal rows go with it).
 * `returnIds` lists the returns the sender knew about; older documents without it are compared by amounts.
 */
export function guardStaleDocuments(
  name: 'orders' | 'purchases', ch: CollectionChange, stored: Map<string, Rec>,
): { rejected: RejectedRecord[]; corrected: Set<string> } {
  const rejected: RejectedRecord[] = [];
  const corrected = new Set<string>();
  ch.upsert = (ch.upsert ?? []).filter((u) => {
    const prev = stored.get(u.id);
    if (!prev) return true;
    const had = refundedMinor(prev.refunded);
    const sent = refundedMinor(u.data.refunded);
    const knownIds = listOf(prev.returnIds), sentIds = listOf(u.data.returnIds);
    const missing = knownIds.some((x) => !sentIds.includes(x));
    const added = sentIds.some((x) => !knownIds.includes(x));
    const wasCancelled = prev.status === 'cancelled';
    const lostQty = Object.entries(qtyOf(prev)).some(([k, v]) => finite(qtyOf(u.data)[k]) < finite(v));
    const stale = missing || sent < had || lostQty || (wasCancelled && u.data.status !== 'cancelled');
    if (!stale) return true;
    const ownReturn = added || (!sentIds.length && sent > 0 && sent !== had);
    const lateCancel = u.data.status === 'cancelled' && !wasCancelled;
    if (ownReturn || lateCancel) {
      rejected.push({
        collection: name, id: u.id, code: 'STALE_DOCUMENT',
        reason: 'عُدّل هذا المستند من جهاز آخر (إلغاء أو مرتجع). راجع حالته الحالية ثم أعد العملية',
      });
      return false;
    }
    const keep: Rec = { ...u.data };
    for (const k of ['refunded', 'refundedVat', 'returnedQty', 'returnIds', ...(wasCancelled ? ['status', 'cancelReason', 'cancelledAt'] : [])]) {
      if (prev[k] !== undefined) keep[k] = prev[k]; else delete keep[k];
    }
    u.data = keep;
    corrected.add(u.id);
    return true;
  });
  return { rejected, corrected };
}

// ---------------------------------------------------------------- stock

export interface Movement { id: string; itemId: string; warehouseId: string; type: string; quantity: number }

/** Signed effect of a movement: sales and outgoing transfers are stored as positive numbers. */
export const movementDelta = (m: Pick<Movement, 'type' | 'quantity'>): number =>
  (m.type === 'sale' || m.type === 'transfer_out' ? -m.quantity : m.quantity);

const asMovement = (u: Upsert): Movement | null => {
  const { itemId, warehouseId, type, quantity } = u.data;
  if (!itemId || !warehouseId || !Number.isFinite(Number(quantity))) return null;
  return { id: u.id, itemId: String(itemId), warehouseId: String(warehouseId), type: String(type), quantity: Number(quantity) };
};

/** Movements are append-only: ones already stored are dropped, the rest are returned to be applied to the stock. */
export async function takeNewMovements(q: Queryable, ch: CollectionChange): Promise<Movement[]> {
  const up = (ch.upsert ?? []) as Upsert[];
  if (!up.length) return [];
  const { rows } = await q.query<{ id: string }>(
    "SELECT id FROM bridge_records WHERE collection = 'stockMovements' AND id = ANY($1::text[])", [up.map((u) => u.id)]);
  const known = new Set(rows.map((r) => r.id));
  const fresh = new Map(up.filter((u) => !known.has(u.id)).map((u) => [u.id, u]));
  ch.upsert = [...fresh.values()];
  return ch.upsert.map((u) => asMovement(u as Upsert)).filter((m): m is Movement => m !== null);
}

/** Changes that do not touch the item card or its cost, so the sender's copy of them is ignored. */
const quantityOnly = (m: Movement) =>
  m.type === 'sale' || m.type === 'transfer_in' || m.type === 'transfer_out' || m.id.startsWith(STOCK_ADJ_PREFIX.RETURN) && m.quantity > 0;

export interface StockResult { corrected: Set<string>; extra: Upsert[] }

/**
 * Rewrites the inventory records of a sync: an existing item keeps its stored quantities plus the new movements.
 * `extra` holds items moved without being sent at all (written with no owner so every device receives them).
 */
export async function applyMovementsToStock(q: Queryable, ch: CollectionChange, moves: Movement[]): Promise<StockResult> {
  const byItem = new Map<string, Movement[]>();
  for (const m of moves) { const l = byItem.get(m.itemId); if (l) l.push(m); else byItem.set(m.itemId, [m]); }
  const up = (ch.upsert ?? []) as Upsert[];
  const deleted = new Set(ch.delete ?? []);
  const ids = [...new Set([...up.map((u) => u.id), ...byItem.keys()])];
  const corrected = new Set<string>();
  if (!ids.length) return { corrected, extra: [] };
  const { rows } = await q.query<{ id: string; seq: number; data: Rec }>(
    "SELECT id, seq, data FROM bridge_records WHERE collection = 'inventory' AND id = ANY($1::text[]) ORDER BY id FOR UPDATE", [ids]);
  const stored = new Map(rows.map((r) => [r.id, r]));

  const quantities = (base: unknown, list: Movement[]) => {
    const wq: Record<string, number> = { ...(base && typeof base === 'object' ? base as Record<string, number> : {}) };
    for (const m of list) wq[m.warehouseId] = q3(finite(wq[m.warehouseId]) + movementDelta(m));
    return wq;
  };
  const same = (a: unknown, b: Record<string, number>) => {
    const x = (a && typeof a === 'object' ? a : {}) as Record<string, number>;
    return [...new Set([...Object.keys(x), ...Object.keys(b)])].every((k) => q3(finite(x[k])) === q3(finite(b[k])));
  };

  for (const u of up) {
    const cur = stored.get(u.id);
    const list = byItem.get(u.id) ?? [];
    byItem.delete(u.id);
    if (!cur) continue; // a new item arrives with its opening quantity already included
    const wq = quantities(cur.data.warehouseQuantities, list);
    if (!same(u.data.warehouseQuantities, wq)) corrected.add(u.id);
    u.data = { ...(list.length && list.every(quantityOnly) ? cur.data : u.data), warehouseQuantities: wq };
  }
  const extra: Upsert[] = [];
  for (const [id, list] of byItem) {
    const cur = stored.get(id);
    if (!cur || deleted.has(id)) continue;
    extra.push({ id, seq: Number(cur.seq), data: { ...cur.data, warehouseQuantities: quantities(cur.data.warehouseQuantities, list) } });
  }
  return { corrected, extra };
}

// ---------------------------------------------------------------- customer / supplier balances

type PartyTable = 'customers' | 'suppliers';
const PARTY_ACCOUNT: Record<PartyTable, string> = { customers: ACC.AR, suppliers: ACC.AP };

/**
 * Balance change (halalas) carried by newly posted entries. Customer: what they owe (receivable debit - credit);
 * supplier: what the store owes (payable credit - debit). The opening entry is not counted: the new record brings it.
 */
export function partyDeltas(entries: readonly Rec[]): Record<PartyTable, Map<string, number>> {
  const out: Record<PartyTable, Map<string, number>> = { customers: new Map(), suppliers: new Map() };
  for (const e of entries) {
    if (e.status === 'draft' || !e.partyId || e.sourceType === 'opening_party') continue;
    const table: PartyTable | null = e.partyType === 'customer' ? 'customers' : e.partyType === 'supplier' ? 'suppliers' : null;
    if (!table) continue;
    let delta = 0;
    for (const l of Array.isArray(e.lines) ? e.lines : []) {
      if (String(l?.accountCode ?? '') !== PARTY_ACCOUNT[table]) continue;
      delta += toMinor(finite(l.debit)) - toMinor(finite(l.credit));
    }
    if (table === 'suppliers') delta = -delta;
    if (delta) out[table].set(String(e.partyId), (out[table].get(String(e.partyId)) ?? 0) + delta);
  }
  return out;
}

/** `sent`: balances the client sent for existing records (to tell it when they were wrong); `inserted`: new records. */
export async function applyPartyBalances(
  q: Queryable, table: PartyTable, deltas: Map<string, number>, sent: Map<string, unknown>, inserted: ReadonlySet<string>, clientId: string | null,
) {
  const ids = [...new Set([...deltas.keys(), ...sent.keys()])].filter((id) => !inserted.has(id)).sort();
  for (const id of ids) {
    const { rows } = await q.query<{ id: string; balance: string | number }>(
      `SELECT id, balance FROM ${table} WHERE (bridge_id = $1 OR (bridge_id IS NULL AND id::text = $1)) AND deleted_at IS NULL FOR UPDATE`, [id]);
    if (!rows[0]) continue;
    const next = Number(rows[0].balance) + (deltas.get(id) ?? 0);
    const agreed = sent.has(id) && toMinor(finite(sent.get(id))) === next;
    if (agreed && !deltas.get(id)) continue;
    // no writer on a corrected row: the next poll brings it back to the sender too
    await q.query("SELECT set_config('app.bridge_client', $1, true)", [agreed ? clientId ?? '' : '']);
    await q.query(`UPDATE ${table} SET balance = $2, version = version + 1, updated_at = now() WHERE id = $1`, [rows[0].id, next]);
  }
  await q.query("SELECT set_config('app.bridge_client', $1, true)", [clientId ?? '']);
}

// ---------------------------------------------------------------- open shift totals

/** The running total of an open shift is the sum of its stored invoices, whoever sold them and from which device. */
export async function refreshShiftTotals(q: Queryable, shiftIds: ReadonlySet<string>) {
  if (!shiftIds.size) return;
  const ids = [...shiftIds];
  const open = await q.query<{ key: string; value: Rec }>(
    "SELECT key, value FROM bridge_values WHERE key LIKE 'activeShift:%' AND value->>'id' = ANY($1::text[]) FOR UPDATE", [ids]);
  if (!open.rows.length) return;
  const sums = await q.query<{ shift: string; total: string | number }>(
    `SELECT data->>'shiftId' AS shift,
            sum(CASE WHEN data->>'status' = 'cancelled' THEN 0
                     ELSE round(coalesce((data->>'total')::numeric, 0) * 100) - round(coalesce((data->'refunded'->>'total')::numeric, 0) * 100) END) AS total
       FROM bridge_records WHERE collection = 'orders' AND data->>'shiftId' = ANY($1::text[]) GROUP BY 1`, [ids]);
  const byShift = new Map(sums.rows.map((r) => [r.shift, Number(r.total)]));
  for (const r of open.rows) {
    const total = byShift.get(String(r.value.id));
    if (total === undefined || total === toMinor(finite(r.value.totalSales))) continue;
    await q.query(
      "UPDATE bridge_values SET value = $2::jsonb, rev = nextval('bridge_rev'), client_id = NULL, updated_at = now() WHERE key = $1",
      [r.key, JSON.stringify({ ...r.value, totalSales: fromMinor(total) })]);
  }
}

// ---------------------------------------------------------------- invoices that need a manager

export interface ReviewInput { id: string; order: Rec; code: string; reason: string; related: Rec }

/** Printed invoices the server refused: the money was taken, so they are kept for a manager, never dropped. */
export async function saveForReview(q: Queryable, p: TenantPrincipal, list: readonly ReviewInput[], clientId: string | null) {
  for (const r of list) {
    await q.query(
      `INSERT INTO sales_review (order_id, invoice_number, total, code, reason, order_data, related, user_id, client_id)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
       ON CONFLICT (order_id) DO UPDATE SET code = EXCLUDED.code, reason = EXCLUDED.reason, last_seen_at = now()`,
      [r.id, String(r.order.invoiceNumber ?? ''), toMinor(finite(r.order.total)), r.code, r.reason, JSON.stringify(r.order), JSON.stringify(r.related), p.userId, clientId]);
  }
}

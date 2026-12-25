// Expiry batches follow the sales: called by the bridge sync inside its own transaction, before the orders are stored.
//
// Rules (first expired, first out):
//  - a NEW invoice takes its quantities from the live batches of each item that are still valid on the sale date,
//    the one that expires first going first. Expired batches are never taken: they stay for the owner to dispose of.
//  - a sale is never rejected for lack of batch stock; the uncovered part is recorded with batch_id NULL.
//  - a STORED invoice only gives back (cancel, partial return, delete): first the uncovered part, then the batches in
//    reverse order, so the same batches are refilled. It never takes again, so re-sending changes nothing.
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';

interface OrderChange {
  upsert?: { id: string; data: Record<string, unknown> }[];
  delete?: string[];
}

/** Quantities are handled in thousandths (grams for weighted items). */
const milli = (v: unknown) => {
  const n = Math.round(Number(v) * 1000);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Sold minus returned per item id of one invoice; nothing for a cancelled one. */
function netSold(o: Record<string, unknown>): Map<string, number> {
  const out = new Map<string, number>();
  if (o.status === 'cancelled') return out;
  for (const line of Array.isArray(o.items) ? o.items : []) {
    const l = (line ?? {}) as Record<string, unknown>;
    if (typeof l.id === 'string') out.set(l.id, (out.get(l.id) ?? 0) + milli(l.quantity));
  }
  const returned = (o.returnedQty ?? {}) as Record<string, unknown>;
  for (const [id, q] of out) out.set(id, Math.max(0, q - milli(returned[id])));
  return out;
}

/** Local (Saudi, UTC+3) calendar day of the sale: batch dates are local days. */
function saleDay(o: Record<string, unknown>): string {
  const at = Date.parse(String(o.issuedAt ?? o.createdAt ?? ''));
  return new Date((Number.isFinite(at) ? at : Date.now()) + 3 * 3_600_000).toISOString().slice(0, 10);
}

/** The typed item id behind each id the sales screen uses (legacy bridge id or uuid). */
async function itemIds(q: Queryable, refs: string[]): Promise<Map<string, string>> {
  const r = await q.query<{ ref: string; id: string }>(
    'SELECT coalesce(bridge_id, id::text) AS ref, id::text AS id FROM items WHERE coalesce(bridge_id, id::text) = ANY($1::text[])', [refs]);
  return new Map(r.rows.map((x) => [x.ref, x.id]));
}

export async function applyBatchConsumption(q: Queryable, p: TenantPrincipal, ch: OrderChange): Promise<void> {
  if (!p.tenant.modules.has('expiry')) return;
  const upsert = ch.upsert ?? [];
  const deleted = ch.delete ?? [];
  if (!upsert.length && !deleted.length) return;
  // One writer of batch quantities at a time per store: makes the "is this invoice new" check, the allocation of
  // the last units and the lock order safe for concurrent tills.
  await q.query("SELECT pg_advisory_xact_lock(hashtext('batch_consumption'))");

  const ids = [...upsert.map((u) => u.id), ...deleted];
  const stored = new Set((await q.query<{ id: string }>(
    "SELECT id FROM bridge_records WHERE collection = 'orders' AND id = ANY($1::text[])", [ids])).rows.map((r) => r.id));
  const recorded = new Set((await q.query<{ order_id: string }>(
    'SELECT DISTINCT order_id FROM batch_consumptions WHERE order_id = ANY($1::text[])', [ids])).rows.map((r) => r.order_id));

  for (const u of upsert) {
    if (!stored.has(u.id)) await take(q, u.id, u.data);
    else if (recorded.has(u.id)) await giveBack(q, u.id, netSold(u.data));
  }
  for (const id of deleted) if (recorded.has(id)) await giveBack(q, id, new Map());
}

async function take(q: Queryable, orderId: string, order: Record<string, unknown>) {
  const sold = netSold(order);
  if (!sold.size) return;
  const items = await itemIds(q, [...sold.keys()]);
  const day = saleDay(order);
  const branch = typeof order.branchId === 'string' && order.branchId ? order.branchId : null;
  for (const [ref, quantity] of sold) {
    const itemId = items.get(ref);
    if (!itemId || !quantity) continue;
    const batches = await q.query<{ id: string; quantity: string; expires_on: string }>(
      `SELECT id, quantity, expires_on FROM batches
        WHERE item_id = $1 AND deleted_at IS NULL AND ($2::text IS NULL OR branch_id IS NULL OR branch_id::text = $2)
        ORDER BY expires_on, received_on NULLS FIRST, created_at, id FOR UPDATE`, [itemId, branch]);
    if (!batches.rows.length) continue; // the item is not tracked by batches
    let left = quantity;
    for (const b of batches.rows) {
      if (b.expires_on < day) continue;
      const taken = Math.min(left, milli(b.quantity));
      if (!taken) continue;
      await q.query('UPDATE batches SET quantity = quantity - $2::numeric, version = version + 1, updated_at = now() WHERE id = $1', [b.id, taken / 1000]);
      await record(q, orderId, itemId, b.id, taken);
      left -= taken;
      if (!left) break;
    }
    if (left) await record(q, orderId, itemId, null, left);
  }
}

const record = (q: Queryable, orderId: string, itemId: string, batchId: string | null, quantity: number) =>
  q.query('INSERT INTO batch_consumptions (order_id, item_id, batch_id, quantity) VALUES ($1, $2, $3, $4::numeric)',
    [orderId, itemId, batchId, quantity / 1000]);

/** Lowers what the invoice holds to what it still sells (`sold` is keyed by the screen's item ids). */
async function giveBack(q: Queryable, orderId: string, sold: Map<string, number>) {
  const items = await itemIds(q, [...sold.keys()]);
  const keep = new Map<string, number>();
  for (const [ref, quantity] of sold) {
    const id = items.get(ref);
    if (id) keep.set(id, (keep.get(id) ?? 0) + quantity);
  }
  // newest allocation first; the uncovered part (batch_id NULL) is always recorded last
  const rows = await q.query<{ id: string; item_id: string; batch_id: string | null; quantity: string }>(
    'SELECT id, item_id::text AS item_id, batch_id, quantity FROM batch_consumptions WHERE order_id = $1 ORDER BY id DESC', [orderId]);
  const held = new Map<string, number>();
  for (const r of rows.rows) held.set(r.item_id, (held.get(r.item_id) ?? 0) + milli(r.quantity));
  for (const r of rows.rows) {
    const excess = (held.get(r.item_id) ?? 0) - (keep.get(r.item_id) ?? 0);
    if (excess <= 0) continue;
    const quantity = milli(r.quantity);
    const back = Math.min(excess, quantity);
    if (r.batch_id) await q.query('UPDATE batches SET quantity = quantity + $2::numeric, version = version + 1, updated_at = now() WHERE id = $1', [r.batch_id, back / 1000]);
    if (back === quantity) await q.query('DELETE FROM batch_consumptions WHERE id = $1', [r.id]);
    else await q.query('UPDATE batch_consumptions SET quantity = quantity - $2::numeric WHERE id = $1', [r.id, back / 1000]);
    held.set(r.item_id, held.get(r.item_id)! - back);
  }
}

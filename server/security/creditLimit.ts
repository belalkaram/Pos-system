// The customer credit limit, enforced on the server for NEW credit invoices (the till only checks its own copy).
// Runs before anything of the batch is stored, so the stored balance does not yet include these invoices.
import type { Queryable } from '../db/driver';
import type { RejectedRecord, SyncBody } from '../bridge/service';
import { fromMinor, toMinor } from '../../services/money';

/**
 * Drops over-limit invoices from the batch (code CREDIT_LIMIT) and takes their amount back off the customer
 * balance the till sent along with them.
 */
export async function screenCreditLimit(q: Queryable, batch: SyncBody): Promise<RejectedRecord[]> {
  const orders = batch.collections?.orders;
  const fresh = (orders?.upsert ?? []).filter((u) => u.data.paymentMethod === 'credit' && u.data.status !== 'cancelled' && u.data.customerId);
  if (!orders || !fresh.length) return [];
  const stored = await q.query<{ id: string }>(
    "SELECT id FROM bridge_records WHERE collection = 'orders' AND id = ANY($1::text[])", [fresh.map((u) => u.id)]);
  const known = new Set(stored.rows.map((r) => r.id));

  const rejected: RejectedRecord[] = [];
  const refusedByCustomer = new Map<string, number>();
  const owed = new Map<string, { balance: number; limit: number }>();
  for (const u of fresh.filter((x) => !known.has(x.id))) {
    const id = String(u.data.customerId);
    const sent = batch.collections?.customers?.upsert?.find((c) => c.id === id)?.data;
    let c = owed.get(id);
    if (!c) {
      const row = (await q.query<{ balance: string | number; credit_limit: string | number }>(
        `SELECT balance, credit_limit FROM customers
          WHERE (bridge_id = $1 OR (bridge_id IS NULL AND id::text = $1)) AND deleted_at IS NULL LIMIT 1`, [id])).rows[0];
      // a customer created in this same batch owes nothing yet and has the limit it was created with
      c = row ? { balance: Number(row.balance ?? 0), limit: Number(row.credit_limit ?? 0) }
        : { balance: 0, limit: toMinor(Number(sent?.creditLimit) || 0) };
      owed.set(id, c);
    }
    const total = toMinor(Number(u.data.total) || 0);
    if (c.limit > 0 && c.balance + total > c.limit) {
      rejected.push({ collection: 'orders', id: u.id, code: 'CREDIT_LIMIT', reason: `تجاوز العميل حد الائتمان (${fromMinor(c.limit)})` });
      refusedByCustomer.set(id, (refusedByCustomer.get(id) ?? 0) + total);
    } else {
      c.balance += total;
    }
  }
  if (!rejected.length) return rejected;
  const out = new Set(rejected.map((r) => r.id));
  orders.upsert = orders.upsert!.filter((u) => !out.has(u.id));
  for (const u of batch.collections?.customers?.upsert ?? []) {
    const back = refusedByCustomer.get(u.id);
    if (back && typeof u.data.balance === 'number') u.data = { ...u.data, balance: fromMinor(toMinor(u.data.balance) - back) };
  }
  return rejected;
}

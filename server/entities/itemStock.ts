// The items screen's "stock" is the live stock the business moves: the sum over warehouses of the item's stock
// record (bridge collection "inventory"). The items.stock column is never written.
import type { Queryable } from '../db/driver';

export async function withLiveStock<T extends Record<string, unknown>>(db: Queryable, rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const r = await db.query<{ id: string; stock: string }>(
    `SELECT i.id::text AS id,
            (SELECT coalesce(sum(w.value::numeric), 0) FROM jsonb_each_text(s.data->'warehouseQuantities') w) AS stock
       FROM items i JOIN bridge_records s ON s.collection = 'inventory' AND s.id = coalesce(i.bridge_id, i.id::text)
      WHERE i.id = ANY($1::uuid[]) AND jsonb_typeof(s.data->'warehouseQuantities') = 'object'`,
    [rows.map((x) => x.id)]);
  const stock = new Map(r.rows.map((x) => [x.id, Math.round(Number(x.stock) * 1000) / 1000]));
  return rows.map((x) => (stock.has(String(x.id)) ? { ...x, stock: stock.get(String(x.id)) } : x));
}

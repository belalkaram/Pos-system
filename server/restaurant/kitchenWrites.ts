// A kitchen-only user (chef) updates preparation statuses and nothing else. Their screen sends whole records, maybe
// stale ones, so only the statuses are applied onto what is stored: a newer round from the waiter is never lost,
// and lines, prices, bills and invoices cannot be changed from the kitchen.
import { can, type Action, type PermissionSet } from '../../core/permissions/engine';
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import type { CollectionChange, RejectedRecord } from '../bridge/service';

const WRITE: readonly Action[] = ['create', 'update', 'delete', 'void', 'refund', 'approve', 'manage'];
const OTHER_WRITERS = ['pos', 'tables', 'sales_invoices', 'sales_returns', 'mobile_operations'];
const BATCH_STATUS = new Set(['pending', 'preparing', 'ready', 'served']);
const ORDER_STATUS = new Set(['pending', 'preparing', 'ready', 'completed']);

export const isKitchenOnly = (s: PermissionSet) =>
  !s.superuser && can(s, 'kitchen', 'update') && !OTHER_WRITERS.some((r) => WRITE.some((a) => can(s, r, a)));

type Rec = Record<string, any>;

/** Rewrites `ch` in place to what the kitchen may really change and returns what was refused. */
export async function restrictKitchenWrites(q: Queryable, p: TenantPrincipal, name: string, ch: CollectionChange): Promise<RejectedRecord[]> {
  if ((name !== 'orders' && name !== 'tables') || !isKitchenOnly(p.permissions)) return [];
  const rejected: RejectedRecord[] = [];
  const refuse = (id: string) => rejected.push({ collection: name, id, code: 'FORBIDDEN', reason: 'المطبخ يغيّر حالة التحضير فقط' });
  for (const id of ch.delete ?? []) refuse(id);
  ch.delete = [];
  if (!ch.upsert?.length) return rejected;
  const { rows } = await q.query<{ id: string; seq: number; data: Rec }>(
    'SELECT id, seq, data FROM bridge_records WHERE collection = $1 AND id = ANY($2::text[]) FOR UPDATE', [name, ch.upsert.map((u) => u.id)]);
  const stored = new Map(rows.map((r) => [r.id, r]));
  const out: NonNullable<CollectionChange['upsert']> = [];
  for (const u of ch.upsert) {
    const prev = stored.get(u.id);
    if (!prev) { refuse(u.id); continue; }
    const data: Rec = { ...prev.data };
    const sent = u.data as Rec;
    if (name === 'orders') {
      if (data.status !== 'cancelled' && ORDER_STATUS.has(sent.status)) data.status = sent.status;
      else if (sent.status !== data.status) refuse(u.id);
    } else if (data.tab) {
      if (!sent.tab) { refuse(u.id); continue; }
      const statuses = new Map((sent.tab.batches ?? []).map((b: Rec) => [b.id, b.status]));
      data.tab = { ...data.tab, batches: data.tab.batches.map((b: Rec) => {
        const s = statuses.get(b.id);
        return typeof s === 'string' && BATCH_STATUS.has(s) ? { ...b, status: s } : b;
      }) };
    } else if (data.currentOrderId && !sent.currentOrderId && sent.status === 'available') {
      // the last kitchen ticket of a paid dine-in order was completed: the table is free again
      data.status = 'available';
      delete data.currentOrderId;
    }
    out.push({ id: u.id, seq: Number(prev.seq), data });
  }
  ch.upsert = out;
  return rejected;
}

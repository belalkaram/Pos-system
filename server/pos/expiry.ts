// Expiry answers the screens need: which items the till must refuse, and what is expired / expiring with its value.
import { can, projectRecord } from '../../core/permissions/engine';
import type { TenantPrincipal } from '../auth/service';
import { forbidden } from '../http/errors';
import { fromMinor, toMinor } from '../../services/money';

/** Store calendar day (Saudi, UTC+3), `offset` days from today. */
const storeDay = (offset = 0) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

/** Branch users see their branches' batches and the ones without a branch. */
function branchFilter(p: TenantPrincipal, params: unknown[]): string {
  if (p.permissions.superuser || !p.branchIds.length) return '';
  params.push(p.branchIds);
  return ` AND (b.branch_id IS NULL OR b.branch_id = ANY($${params.length}::uuid[]))`;
}

/**
 * Items the till must not sell: they have expired stock in batches and nothing valid left. An item with one expired
 * and one valid batch stays sellable (the sale consumes the valid one). Ids are the ones the sales screen uses.
 * Anyone who may sell gets this - a cashier has no access to the batches screen.
 */
export async function expiredItems(p: TenantPrincipal): Promise<string[]> {
  if (!can(p.permissions, 'pos', 'create') && !can(p.permissions, 'batches', 'view')) throw forbidden();
  if (!p.tenant.modules.has('expiry')) return [];
  const params: unknown[] = [storeDay()];
  const { rows } = await p.db.query<{ ref: string }>(
    `SELECT coalesce(i.bridge_id, i.id::text) AS ref FROM batches b JOIN items i ON i.id = b.item_id
      WHERE b.deleted_at IS NULL AND b.quantity > 0${branchFilter(p, params)}
      GROUP BY i.id, i.bridge_id HAVING bool_and(b.expires_on < $1)`, params);
  return rows.map((r) => r.ref);
}

export interface ExpiryRow {
  batchId: string; itemId: string; nameAr: string; nameEn: string; batchNo: string | null;
  expiresOn: string; expired: boolean; quantity: number;
  /** at cost; absent for roles that may not see cost prices */
  value?: number;
}
export interface ExpirySummary { days: number; rows: ExpiryRow[]; total: number; expiredValue?: number; soonValue?: number }

const MAX_ROWS = 500;

/** Everything with stock that is expired or expires within `days`, oldest first. */
export async function expirySummary(p: TenantPrincipal, daysRaw: unknown): Promise<ExpirySummary> {
  if (!can(p.permissions, 'batches', 'view')) throw forbidden();
  const days = Math.min(Math.max(Math.trunc(Number(daysRaw)) || 30, 1), 365);
  if (!p.tenant.modules.has('expiry')) return { days, rows: [], total: 0 };
  const showCost = projectRecord(p.permissions, 'items', { costPrice: 1 }).costPrice !== undefined;
  const params: unknown[] = [storeDay(days)];
  // cost: the weighted average kept on the stock record (updated by purchases), else the item card
  const { rows } = await p.db.query<Record<string, any>>(
    `SELECT b.id AS batch_id, b.batch_no, b.expires_on, b.quantity, coalesce(i.bridge_id, i.id::text) AS ref,
            i.name_ar, i.name_en, i.cost_price, s.data->>'costPerUnit' AS avg_cost
       FROM batches b JOIN items i ON i.id = b.item_id
       LEFT JOIN bridge_records s ON s.collection = 'inventory' AND s.id = coalesce(i.bridge_id, i.id::text)
      WHERE b.deleted_at IS NULL AND b.quantity > 0 AND b.expires_on <= $1${branchFilter(p, params)}
      ORDER BY b.expires_on, i.name_ar, b.id`, params);
  const today = storeDay();
  let expiredMinor = 0;
  let soonMinor = 0;
  const out: ExpiryRow[] = rows.map((r) => {
    const quantity = Number(r.quantity);
    const avg = Number(r.avg_cost);
    const unit = Number.isFinite(avg) && avg > 0 ? toMinor(avg) : Number(r.cost_price ?? 0);
    const valueMinor = Math.round(unit * quantity);
    const expired = r.expires_on < today;
    if (expired) expiredMinor += valueMinor; else soonMinor += valueMinor;
    return {
      batchId: r.batch_id, itemId: r.ref, nameAr: r.name_ar, nameEn: r.name_en || r.name_ar, batchNo: r.batch_no,
      expiresOn: r.expires_on, expired, quantity, ...(showCost ? { value: fromMinor(valueMinor) } : {}),
    };
  });
  return {
    days, rows: out.slice(0, MAX_ROWS), total: out.length,
    ...(showCost ? { expiredValue: fromMinor(expiredMinor), soonValue: fromMinor(soonMinor) } : {}),
  };
}

// Customer-facing order display (G1). The screen hangs where customers can read it and is signed in with a
// display-only user, so the answer holds ONLY the printed number, status, type and time of each waiting order:
// never names, phones, money or items.
import { can } from '../../core/permissions/engine';
import { orderDisplayLabel } from '../../services/numbering';
import type { TenantPrincipal } from '../auth/service';
import { AppError, forbidden } from '../http/errors';

export interface DisplayOrder { number: string; status: 'preparing' | 'ready'; type: 'takeaway' | 'delivery'; updatedAt: string }

/** An order nobody touched for this long is forgotten rather than left on the customers' screen. */
const WINDOW_HOURS = 12;

export async function posOrderDisplay(p: TenantPrincipal): Promise<DisplayOrder[]> {
  if (!can(p.permissions, 'order_display', 'view')) throw forbidden();
  const features = p.tenant.features;
  if (!p.tenant.modules.has('order-display') || features.disabledResources.has('order_display')) {
    throw new AppError(403, 'FEATURE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
  }
  const settings = await p.db.query<{ delivery: string | null }>("SELECT value->>'orderDisplayDelivery' AS delivery FROM bridge_values WHERE key = 'settings'");
  const types = settings.rows[0]?.delivery === 'true' ? ['takeaway', 'delivery'] : ['takeaway'];
  // same branch rule as the bridge: a branch user sees their branches (and records without one)
  const branches = !p.permissions.superuser && p.branchIds.length ? p.branchIds : null;
  const { rows } = await p.db.query<{ id: string; number: string | null; status: DisplayOrder['status']; type: DisplayOrder['type']; updated_at: string | Date }>(
    `SELECT id, data->>'orderNumber' AS number, data->>'status' AS status, data->>'type' AS type, updated_at
       FROM bridge_records
      WHERE collection = 'orders' AND data->>'status' IN ('preparing', 'ready') AND data->>'type' = ANY($1::text[])
        AND updated_at > now() - make_interval(hours => $2)
        AND ($3::text[] IS NULL OR coalesce(data->>'branchId', '') = '' OR data->>'branchId' = ANY($3::text[]))
      ORDER BY updated_at, id LIMIT 200`,
    [types, WINDOW_HOURS, branches]);
  return rows.map((r) => ({
    number: orderDisplayLabel({ id: r.id, orderNumber: r.number ?? undefined }),
    status: r.status,
    type: r.type,
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

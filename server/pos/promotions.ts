// Active promotions for the sales screen. Anyone who may sell gets them (a cashier does not need the promotions
// management screen); ids are returned as the POS knows them (legacy item / category ids, migration 0005).
import { can } from '../../core/permissions/engine';
import type { TenantPrincipal } from '../auth/service';
import { forbidden } from '../http/errors';
import type { Promotion } from '../../services/pos/promotions';

export async function posPromotions(p: TenantPrincipal): Promise<Promotion[]> {
  if (!can(p.permissions, 'pos', 'create') && !can(p.permissions, 'promotions', 'view')) throw forbidden();
  if (!p.tenant.modules.has('promotions') || p.tenant.features.disabledResources.has('promotions')) return [];
  const { rows } = await p.db.query<Record<string, any>>(`
    SELECT pr.id, pr.name, pr.kind, pr.value, pr.buy_qty, pr.get_qty, pr.starts_on, pr.ends_on, pr.is_active,
           (SELECT coalesce(i.bridge_id, i.id::text) FROM items i WHERE i.id = pr.item_id) AS item_ref,
           (SELECT coalesce(c.bridge_id, c.id::text) FROM categories c WHERE c.id = pr.category_id) AS category_ref
      FROM promotions pr
     WHERE pr.deleted_at IS NULL AND pr.is_active
     ORDER BY pr.created_at LIMIT 500`);
  return rows.map((r) => ({
    id: r.id, name: r.name, kind: r.kind,
    value: r.value == null ? null : Number(r.value),
    buyQty: r.buy_qty, getQty: r.get_qty,
    itemId: r.item_ref, categoryId: r.category_ref,
    startsOn: r.starts_on, endsOn: r.ends_on, isActive: r.is_active,
  }));
}

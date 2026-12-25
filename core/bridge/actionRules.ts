// Per-action enforcement for bridge writes. `bridgeAccess` only says whether a user may write a collection at
// all; these rules say whether this particular change (create / edit / delete / void) is allowed.
// Side effects stay possible: a sale updates stock and a customer balance without any edit permission, because
// only the fields listed in `profile` count as editing the record.
import { can, type Action, type PermissionSet } from '../permissions/engine';

/** 'resource' means the action of the change itself; 'resource:action' names another one. */
type Grants = readonly string[];

export interface RecordRule {
  create?: Grants;
  update?: Grants;
  /** update is checked only when one of these fields changes; omitted = any change */
  profile?: readonly string[];
  delete?: Grants;
  /** setting status to 'cancelled' */
  cancel?: Grants;
}

export const COLLECTION_RULES: Record<string, RecordRule> = {
  categories: { create: ['categories', 'data_import'], update: ['categories'], delete: ['categories'] },
  menuItems: { create: ['items', 'data_import'], update: ['items', 'bom'], delete: ['items'] },
  customers: { create: ['customers', 'pos', 'data_import'], update: ['customers'], profile: ['name', 'phone', 'address', 'email', 'creditLimit'], delete: ['customers'] },
  suppliers: { create: ['suppliers', 'data_import'], update: ['suppliers'], profile: ['name', 'phone', 'address', 'email'], delete: ['suppliers'] },
  tables: { create: ['tables'], update: ['tables'], profile: ['number', 'name', 'seats', 'capacity', 'zone'], delete: ['tables'] },
  warehouses: { create: ['warehouses', 'branches', 'vehicles'], update: ['warehouses', 'vehicles'], delete: ['warehouses', 'vehicles'] },
  inventory: { update: ['stock_balances', 'items'], profile: ['nameAr', 'nameEn', 'unit', 'minLevel'], delete: ['stock_balances', 'items'] },
  employees: { create: ['employees', 'users', 'data_import'], update: ['employees', 'users'], delete: ['employees', 'users'] },
  attendance: { delete: ['attendance'] },
  loans: { delete: ['loans:void'] },
  manufacturingOrders: { create: ['manufacturing_orders'], update: ['manufacturing_orders'], delete: ['manufacturing_orders:void'] },
  shiftHistory: { create: ['shifts'], update: ['shifts'], delete: ['shifts'] },
  orders: { cancel: ['sales_invoices:void', 'pos:void', 'mobile_operations:void'] },
  purchases: { cancel: ['purchase_invoices:void'] },
};

/** Key/value documents that hold a list of records with ids. */
export const KV_RULES: Record<string, RecordRule> = {
  banks_list: { create: ['banks'], update: ['banks'], delete: ['banks'] },
  cost_centers: { create: ['cost_centers'], update: ['cost_centers'], delete: ['cost_centers'] },
  price_lists: { create: ['price_lists'], update: ['price_lists'], delete: ['price_lists'] },
  customer_prices: { create: ['customer_pricing'], update: ['customer_pricing'], delete: ['customer_pricing'] },
  customer_discounts: { create: ['customer_discounts'], update: ['customer_discounts'], delete: ['customer_discounts'] },
  supplier_earned_discounts: { create: ['supplier_discounts'], update: ['supplier_discounts'], delete: ['supplier_discounts'] },
  sales_agents_list: { create: ['agents'], update: ['agents'], delete: ['agents'] },
  sales_targets: { create: ['agent_targets'], update: ['agent_targets'], delete: ['agent_targets'] },
  sales_routes: { create: ['mobile_routes'], update: ['mobile_routes'], delete: ['mobile_routes'] },
  // the returns logs are also reachable by whoever may sell: only the returns roles may change them
  sales_returns: { create: ['sales_returns', 'sales_invoices:void', 'pos:void'], update: ['sales_returns', 'sales_invoices:void', 'pos:void'], delete: ['sales_returns'] },
  purchase_returns: { create: ['purchase_returns', 'purchase_invoices:void'], update: ['purchase_returns', 'purchase_invoices:void'], delete: ['purchase_returns'] },
  bom_recipes: { create: ['bom'], update: ['bom'], delete: ['bom'] },
  fixed_assets: { create: ['fixed_assets'], update: ['fixed_assets'], delete: ['fixed_assets'] },
  manufacturing_orders: { create: ['manufacturing_orders'], delete: ['manufacturing_orders:void'] },
  // vehicle records are also updated by loading and delivery operations
  mobile_sales_vehicles: { create: ['vehicles'], delete: ['vehicles'] },
};

/**
 * The open shift is rewritten on every sale (running totals). Only a different shift id, or none, means a shift
 * was opened or closed, and that needs the shifts permission.
 */
export function denyShiftChange(p: PermissionSet, before: unknown, after: unknown): string | null {
  const id = (v: unknown) => (v && typeof v === 'object' ? (v as Rec).id ?? null : null);
  return id(before) === id(after) || can(p, 'shifts', 'create') ? null : 'ليس لديك صلاحية فتح أو إغلاق الوردية';
}

export type ChangeKind = 'create' | 'update' | 'delete';
type Rec = Record<string, unknown>;

const allows = (p: PermissionSet, grants: Grants, fallback: Action) => grants.some((g) => {
  const [resource, action] = g.split(':');
  return can(p, resource, (action as Action | undefined) ?? fallback);
});

const changed = (before: Rec, after: Rec, fields?: readonly string[]) =>
  (fields ?? Object.keys(after)).some((f) => f in after && JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null));

/** Arabic reason when the change is not allowed, otherwise null. `before` is undefined for new records. */
export function denyChange(p: PermissionSet, rule: RecordRule, kind: ChangeKind, before?: Rec, after?: Rec): string | null {
  if (p.superuser) return null;
  if (kind === 'delete') return rule.delete && !allows(p, rule.delete, 'delete') ? 'ليس لديك صلاحية الحذف' : null;
  if (kind === 'create') return rule.create && !allows(p, rule.create, 'create') ? 'ليس لديك صلاحية الإضافة' : null;
  if (!before || !after) return null;
  if (rule.cancel && after.status === 'cancelled' && before.status !== 'cancelled' && !allows(p, rule.cancel, 'void')) return 'ليس لديك صلاحية الإلغاء';
  if (rule.update && changed(before, after, rule.profile) && !allows(p, rule.update, 'update')) return 'ليس لديك صلاحية التعديل';
  return null;
}

/** Checks a whole list document: every added, edited and removed record. */
export function denyListWrite(p: PermissionSet, rule: RecordRule, before: unknown, after: unknown): string | null {
  if (p.superuser) return null;
  const byId = (v: unknown) => new Map((Array.isArray(v) ? v : [])
    .filter((x): x is Rec => !!x && typeof x === 'object' && (x as Rec).id !== undefined)
    .map((x) => [String(x.id), x]));
  const a = byId(before), b = byId(after);
  for (const [id, rec] of b) {
    const reason = denyChange(p, rule, a.has(id) ? 'update' : 'create', a.get(id), rec);
    if (reason) return reason;
  }
  for (const id of a.keys()) {
    const reason = b.has(id) ? null : denyChange(p, rule, 'delete');
    if (reason) return reason;
  }
  return null;
}

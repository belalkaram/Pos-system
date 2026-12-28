// System role templates. A new tenant gets copies of the templates of its vertical;
// tenants can then edit the copies or create their own roles from the roles editor.
import type { Action, FieldRule, Grant, RoleDefinition, Scope } from '../permissions/engine';
import { getResource } from '../modules/registry';

/** Grant the given actions (default: every action the resource supports). Unknown resources throw. */
export function grantsFor(resources: readonly string[], actions?: readonly Action[], scope: Scope = 'all'): Grant[] {
  return resources.flatMap((id) => {
    const res = getResource(id);
    if (!res) throw new Error(`Unknown resource "${id}"`);
    const acts = actions ? actions.filter((a) => res.actions.includes(a)) : res.actions;
    return acts.map((action) => ({ resource: id, action, scope }));
  });
}

const view = (resources: readonly string[], scope: Scope = 'all') => grantsFor(resources, ['view', 'print'], scope);

/** Fields that must stay hidden from front-line staff. */
const HIDE_COSTS: FieldRule[] = [
  { resource: 'items', field: 'costPrice', access: 'hidden' },
  { resource: 'items', field: 'purchasePrice', access: 'hidden' },
  { resource: 'stock_balances', field: 'costPrice', access: 'hidden' },
  { resource: 'customers', field: 'creditLimit', access: 'read' },
];

const FINANCE = ['cash', 'daily_journal', 'monthly_profits', 'installments', 'transfers', 'bank_statements', 'reconciliation', 'checks', 'treasury',
  'chart_of_accounts', 'journal_entries', 'general_ledger', 'cost_centers', 'fixed_assets', 'trial_balance', 'balance_sheet', 'income_statement', 'accounting_periods'];
const INVENTORY = ['stock_balances', 'stock_movements', 'stock_orders', 'stock_counts', 'stock_shortage', 'barcodes', 'item_profits', 'warehouses'];
const MASTER = ['customers', 'suppliers', 'categories', 'items', 'price_lists'];

export const ROLE_TEMPLATES: Record<string, RoleDefinition> = {
  owner: { slug: 'owner', nameAr: 'المالك', nameEn: 'Owner', isSystem: true, superuser: true, grants: [] },
  branch_manager: {
    slug: 'branch_manager', nameAr: 'مدير فرع', nameEn: 'Branch Manager', isSystem: true,
    grants: [
      ...grantsFor(['dashboard']),
      ...grantsFor([...MASTER, 'agents', 'banks'], ['view', 'create', 'update', 'export', 'print']),
      ...grantsFor(['branches'], ['view']),
      ...grantsFor(['promotions'], ['view', 'create', 'update', 'delete']),
      ...grantsFor(['order_display'], ['view']),
      ...grantsFor(['modifiers'], ['view', 'create', 'update', 'delete']),
      ...grantsFor(['reservations']),
      ...grantsFor(['deliveries', 'drivers', 'delivery_zones', 'delivery_settlement']),
      ...grantsFor(['pos', 'shifts', 'pos_reports', 'tables', 'kitchen', 'sales_invoices', 'sales_returns', 'purchase_invoices', 'purchase_returns', 'invoice_reports', ...INVENTORY, 'bom', 'manufacturing_orders'], undefined, 'branch'),
      ...grantsFor(['employees', 'attendance'], ['view', 'create', 'update'], 'branch'),
      ...view(['audit_log', 'reports', 'customer_accounts', 'supplier_accounts']),
    ],
  },
  cashier: {
    slug: 'cashier', nameAr: 'كاشير', nameEn: 'Cashier', isSystem: true,
    grants: [
      ...grantsFor(['pos'], ['view', 'create', 'print']),
      ...grantsFor(['shifts'], ['view', 'create', 'print'], 'own'),
      ...grantsFor(['sales_invoices'], ['view', 'print'], 'own'),
      ...grantsFor(['customers'], ['view', 'create']),
      ...grantsFor(['tables'], ['view', 'update']),
      ...grantsFor(['reservations'], ['view', 'create', 'update']),
      ...grantsFor(['deliveries'], ['view', 'create', 'update']),
      ...grantsFor(['delivery_settlement']),
      ...view(['kitchen', 'items', 'categories']),
    ],
    fieldRules: HIDE_COSTS,
  },
  waiter: {
    slug: 'waiter', nameAr: 'ويتر', nameEn: 'Waiter', isSystem: true,
    grants: [...grantsFor(['pos'], ['view', 'create'], 'own'), ...grantsFor(['tables'], ['view', 'update']), ...grantsFor(['reservations'], ['view', 'create', 'update']), ...view(['kitchen', 'items', 'categories'])],
    fieldRules: HIDE_COSTS,
  },
  chef: {
    slug: 'chef', nameAr: 'شيف', nameEn: 'Chef', isSystem: true,
    grants: [...grantsFor(['kitchen']), ...view(['bom', 'stock_balances', 'items'])],
    fieldRules: HIDE_COSTS,
  },
  barista: {
    slug: 'barista', nameAr: 'باريستا', nameEn: 'Barista', isSystem: true,
    grants: [...grantsFor(['kitchen']), ...grantsFor(['pos'], ['view', 'create', 'print'], 'own'), ...grantsFor(['tables'], ['view', 'update']), ...view(['items', 'categories'])],
    fieldRules: HIDE_COSTS,
  },
  // the screen customers read: it can see waiting order numbers and nothing else
  order_display: {
    slug: 'order_display', nameAr: 'شاشة عرض', nameEn: 'Order Display Screen', isSystem: true,
    grants: grantsFor(['order_display'], ['view']),
  },
  accountant: {
    slug: 'accountant', nameAr: 'محاسب', nameEn: 'Accountant', isSystem: true,
    grants: [
      ...grantsFor(['dashboard', 'reports', ...FINANCE, 'customer_receipts', 'customer_accounts', 'supplier_payments', 'supplier_accounts', 'payroll', 'loans']),
      ...view(['delivery_settlement']),
      ...grantsFor(['sales_invoices', 'purchase_invoices', 'sales_returns', 'purchase_returns', 'invoice_reports', 'deleted_invoices', 'item_profits'], ['view', 'export', 'print']),
      ...view(MASTER),
    ],
  },
  inventory_manager: {
    slug: 'inventory_manager', nameAr: 'أمين مخزن', nameEn: 'Inventory Manager', isSystem: true,
    grants: [
      ...grantsFor([...INVENTORY, 'items', 'categories', 'bom', 'manufacturing_orders', 'manufacturing_movement']),
      ...grantsFor(['batches'], ['view', 'create', 'update', 'delete']),
      ...view(['purchase_invoices', 'suppliers', 'dashboard']),
    ],
  },
  purchasing_officer: {
    slug: 'purchasing_officer', nameAr: 'مسؤول مشتريات', nameEn: 'Purchasing Officer', isSystem: true,
    grants: [
      ...grantsFor(['purchase_invoices', 'purchase_returns', 'suppliers']),
      ...grantsFor(['supplier_payments'], ['view', 'create']),
      ...view(['stock_balances', 'stock_shortage', 'items', 'supplier_accounts', 'dashboard']),
    ],
  },
};

/** Role templates seeded for a vertical (unknown slugs are ignored). */
export function templatesFor(slugs: readonly string[]): RoleDefinition[] {
  return slugs.map((s) => ROLE_TEMPLATES[s]).filter((x): x is RoleDefinition => !!x);
}

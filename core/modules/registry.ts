// Module registry: the single source of truth for modules, their pages and their resources.
// Navigation, route guards and the roles editor are generated from it.
import type { Action } from '../permissions/engine';

export type Vertical = 'supermarket' | 'restaurant' | 'cafe';
export const VERTICAL_IDS: readonly Vertical[] = ['supermarket', 'restaurant', 'cafe'];

export type NavGroupId = 'overview' | 'basicData' | 'operations' | 'inventory' | 'sales' | 'finance' | 'hr' | 'system' | 'platform';

export const NAV_GROUPS: Record<NavGroupId, { labelAr: string; labelEn: string; order: number }> = {
  overview: { labelAr: 'الرئيسية', labelEn: 'Overview', order: 0 },
  basicData: { labelAr: 'البيانات الأساسية', labelEn: 'Basic Data', order: 1 },
  operations: { labelAr: 'العمليات التجارية', labelEn: 'Business Operations', order: 2 },
  inventory: { labelAr: 'المخزون والتصنيع', labelEn: 'Inventory & Manufacturing', order: 3 },
  sales: { labelAr: 'المبيعات', labelEn: 'Sales', order: 4 },
  finance: { labelAr: 'المالية', labelEn: 'Finance', order: 5 },
  hr: { labelAr: 'الموارد البشرية', labelEn: 'Human Resources', order: 6 },
  system: { labelAr: 'النظام', labelEn: 'System', order: 7 },
  platform: { labelAr: 'المنصة', labelEn: 'Platform', order: 8 },
};

export interface ResourceDef {
  id: string;
  labelAr: string;
  labelEn: string;
  actions: readonly Action[];
}

export interface PageDef {
  path: string;
  /** null = any authenticated user */
  resource: string | null;
  labelAr: string;
  labelEn: string;
  /** legacy alias / not shown in the sidebar */
  hidden?: boolean;
}

export interface ModuleManifest {
  id: string;
  labelAr: string;
  labelEn: string;
  group: NavGroupId;
  /** which business types may use it */
  verticals: readonly Vertical[];
  /** always on for every tenant (cannot be disabled) */
  core?: boolean;
  /** platform-level (super admin) — never part of a tenant */
  platform?: boolean;
  /** planned: registered for plans/permissions, pages not built yet ⇒ never in navigation */
  status?: 'active' | 'planned';
  requires?: readonly string[];
  resources: readonly ResourceDef[];
  pages: readonly PageDef[];
  /** TEMPORARY: route group in security/routeGuard.ts this module replaces (equivalence tests). */
  legacyGroup?: string;
}

const CRUD: readonly Action[] = ['view', 'create', 'update', 'delete', 'export', 'print'];
const READ: readonly Action[] = ['view', 'export', 'print'];
const DOC: readonly Action[] = ['view', 'create', 'update', 'void', 'approve', 'export', 'print'];
const ALL_V: readonly Vertical[] = VERTICAL_IDS;
const FOOD: readonly Vertical[] = ['restaurant', 'cafe'];

const r = (id: string, labelAr: string, labelEn: string, actions: readonly Action[] = CRUD): ResourceDef => ({ id, labelAr, labelEn, actions });
const p = (path: string, resource: string | null, labelAr: string, labelEn: string, hidden?: boolean): PageDef =>
  hidden ? { path, resource, labelAr, labelEn, hidden } : { path, resource, labelAr, labelEn };

export const MODULES: readonly ModuleManifest[] = [
  {
    id: 'dashboard', labelAr: 'لوحة التحكم', labelEn: 'Dashboard', group: 'overview', verticals: ALL_V, core: true, legacyGroup: 'dashboard',
    resources: [r('dashboard', 'لوحة التحكم', 'Dashboard', ['view'])],
    pages: [p('/', 'dashboard', 'لوحة التحكم', 'Dashboard'), p('/presentation', null, 'تعرف علينا', 'About Us')],
  },
  {
    id: 'basic-data', labelAr: 'البيانات الأساسية', labelEn: 'Basic Data', group: 'basicData', verticals: ALL_V, core: true, legacyGroup: 'basicData',
    resources: [
      r('customers', 'العملاء', 'Customers'), r('suppliers', 'الموردون', 'Suppliers'),
      r('branches', 'الفروع والمخازن', 'Branches & Warehouses'), r('categories', 'فئات الأصناف', 'Categories'),
      r('items', 'الأصناف', 'Items'), r('price_lists', 'قوائم الأسعار', 'Price Lists'),
      r('banks', 'البنوك', 'Banks'), r('agents', 'المندوبون', 'Sales Agents'),
    ],
    pages: [
      p('/basic-data/customers', 'customers', 'تعريف العملاء', 'Customers Setup'),
      p('/basic-data/suppliers', 'suppliers', 'تعريف الموردين', 'Suppliers Setup'),
      p('/basic-data/branches', 'branches', 'الفروع والمخازن', 'Branches & Warehouses'),
      p('/basic-data/categories', 'categories', 'فئات الأصناف', 'Categories'),
      p('/basic-data/items', 'items', 'كارت الصنف', 'Item Card'),
      p('/basic-data/price-lists', 'price_lists', 'قوائم الأسعار', 'Price Lists'),
      p('/basic-data/banks', 'banks', 'البنوك', 'Banks'),
      p('/basic-data/agents', 'agents', 'المندوبين', 'Sales Agents'),
      p('/menu', 'items', 'كارت الصنف', 'Item Card', true),
      p('/categories', 'categories', 'فئات الأصناف', 'Categories', true),
    ],
  },
  {
    id: 'customers', labelAr: 'إدارة العملاء', labelEn: 'Customers', group: 'operations', verticals: ALL_V, legacyGroup: 'customers',
    requires: ['basic-data'],
    resources: [
      r('customer_receipts', 'مقبوضات العملاء', 'Customer Receipts', DOC), r('customer_accounts', 'حسابات العملاء', 'Customer Accounts', READ),
      r('customer_pricing', 'أسعار العملاء', 'Customer Pricing'), r('customer_discounts', 'الخصم المسموح به', 'Allowed Discounts'),
    ],
    pages: [
      p('/customers/receipts', 'customer_receipts', 'مقبوضات العملاء', 'Customer Receipts'),
      p('/customers/accounts', 'customer_accounts', 'حسابات العملاء', 'Customer Accounts'),
      p('/customers/pricing', 'customer_pricing', 'أسعار العملاء', 'Customer Pricing'),
      p('/customers/discounts', 'customer_discounts', 'الخصم المسموح به', 'Allowed Discounts'),
    ],
  },
  {
    id: 'suppliers', labelAr: 'إدارة الموردين', labelEn: 'Suppliers', group: 'operations', verticals: ALL_V, legacyGroup: 'suppliers',
    requires: ['basic-data'],
    resources: [
      r('supplier_payments', 'مدفوعات الموردين', 'Supplier Payments', DOC), r('supplier_accounts', 'حسابات الموردين', 'Supplier Accounts', READ),
      r('supplier_discounts', 'الخصم المكتسب', 'Earned Discounts'),
    ],
    pages: [
      p('/suppliers/payments', 'supplier_payments', 'مدفوعات الموردين', 'Supplier Payments'),
      p('/suppliers/accounts', 'supplier_accounts', 'حسابات الموردين', 'Supplier Accounts'),
      p('/suppliers/discounts', 'supplier_discounts', 'الخصم المكتسب', 'Earned Discounts'),
    ],
  },
  {
    id: 'invoices', labelAr: 'الفواتير', labelEn: 'Invoices', group: 'operations', verticals: ALL_V, core: true, legacyGroup: 'invoices',
    resources: [
      r('sales_invoices', 'فواتير البيع', 'Sales Invoices', [...DOC, 'refund', 'discount']), r('purchase_invoices', 'فواتير الشراء', 'Purchase Invoices', DOC),
      r('sales_returns', 'مرتجعات المبيعات', 'Sales Returns', DOC), r('purchase_returns', 'مرتجعات المشتريات', 'Purchase Returns', DOC),
      r('invoice_reports', 'تقارير الفواتير', 'Invoice Reports', READ), r('deleted_invoices', 'الفواتير المحذوفة', 'Deleted Invoices', READ),
    ],
    pages: [
      p('/invoices/sales', 'sales_invoices', 'فواتير البيع', 'Sales Invoices'),
      p('/invoices/purchases', 'purchase_invoices', 'فواتير الشراء', 'Purchase Invoices'),
      p('/invoices/sales-returns', 'sales_returns', 'مرتجعات المبيعات', 'Sales Returns'),
      p('/invoices/purchase-returns', 'purchase_returns', 'مرتجعات المشتريات', 'Purchase Returns'),
      p('/invoices/reports', 'invoice_reports', 'تقارير الفواتير', 'Invoice Reports'),
      p('/invoices/deleted', 'deleted_invoices', 'الفواتير المحذوفة', 'Deleted Invoices'),
      p('/sales', 'sales_invoices', 'فواتير البيع', 'Sales Invoices', true),
      p('/purchases', 'purchase_invoices', 'فواتير الشراء', 'Purchase Invoices', true),
    ],
  },
  {
    id: 'inventory', labelAr: 'المخزون', labelEn: 'Inventory', group: 'inventory', verticals: ALL_V, core: true, legacyGroup: 'inventory',
    resources: [
      r('stock_balances', 'أرصدة المخزن', 'Stock Balances', READ), r('stock_movements', 'حركة المخزن', 'Stock Movement', READ),
      r('stock_orders', 'أذونات المخزن', 'Stock Orders', DOC), r('stock_counts', 'الجرد المخزني', 'Stock Count', DOC),
      r('stock_shortage', 'نواقص المخزون', 'Stock Shortage', READ), r('barcodes', 'طباعة الباركود', 'Print Barcode', ['view', 'print']),
      r('item_profits', 'أرباح الأصناف', 'Item Profits', READ), r('warehouses', 'المخازن', 'Warehouses'),
    ],
    pages: [
      p('/inventory/balances', 'stock_balances', 'أرصدة المخزن', 'Stock Balances'),
      p('/inventory/movement', 'stock_movements', 'حركة المخزن', 'Stock Movement'),
      p('/inventory/orders', 'stock_orders', 'أذونات المخزن', 'Stock Orders'),
      p('/inventory/count', 'stock_counts', 'الجرد المخزني', 'Stock Count'),
      p('/inventory/shortage', 'stock_shortage', 'نواقص المخزون', 'Stock Shortage'),
      p('/inventory/barcode', 'barcodes', 'طباعة الباركود', 'Print Barcode'),
      p('/inventory/profits', 'item_profits', 'أرباح الأصناف', 'Item Profits'),
      p('/inventory', 'stock_balances', 'أرصدة المخزن', 'Stock Balances', true),
      p('/warehouses', 'warehouses', 'المخازن', 'Warehouses', true),
    ],
  },
  {
    id: 'manufacturing', labelAr: 'التصنيع والوصفات', labelEn: 'Manufacturing & Recipes', group: 'inventory', verticals: ALL_V, legacyGroup: 'manufacturing',
    requires: ['inventory'],
    resources: [
      r('bom', 'قوائم المواد', 'Bill of Materials'), r('manufacturing_orders', 'أوامر التصنيع', 'Manufacturing Orders', DOC),
      r('manufacturing_movement', 'حركة مخزون التصنيع', 'Manufacturing Stock', READ),
    ],
    pages: [
      p('/manufacturing/bom', 'bom', 'قوائم المواد (BOM)', 'Bill of Materials'),
      p('/manufacturing/orders', 'manufacturing_orders', 'أوامر التصنيع', 'Manufacturing Orders'),
      p('/manufacturing/movement', 'manufacturing_movement', 'حركة مخزون التصنيع', 'Manufacturing Stock'),
    ],
  },
  {
    id: 'sales-team', labelAr: 'فريق المبيعات', labelEn: 'Sales Team', group: 'sales', verticals: ['supermarket'], legacyGroup: 'salesTeam',
    resources: [
      r('sales_team_dashboard', 'لوحة المتابعة', 'Sales Team Dashboard', READ), r('agent_targets', 'أهداف المندوبين', 'Agent Targets'),
      r('commissions', 'العمولات', 'Commissions', [...READ, 'approve']),
    ],
    pages: [
      p('/sales-team/dashboard', 'sales_team_dashboard', 'لوحة المتابعة', 'Dashboard'),
      p('/sales-team/targets', 'agent_targets', 'أهداف المندوبين', 'Agent Targets'),
      p('/sales-team/commissions', 'commissions', 'تقارير الأداء والعمولات', 'Performance & Commissions'),
    ],
  },
  {
    id: 'mobile-sales', labelAr: 'المبيعات المتنقلة', labelEn: 'Mobile Sales', group: 'sales', verticals: ['supermarket'], legacyGroup: 'mobileSales',
    requires: ['inventory'],
    resources: [
      r('vehicles', 'السيارات', 'Vehicles'), r('vehicle_inventory', 'جرد السيارات', 'Vehicle Inventory', DOC),
      r('mobile_operations', 'العمليات والزيارات', 'Operations & Visits', DOC), r('mobile_routes', 'خط السير', 'Routes'),
      r('settlements', 'التسويات', 'Settlements', DOC),
    ],
    pages: [
      p('/mobile-sales/vehicles', 'vehicles', 'السيارات', 'Vehicles'),
      p('/mobile-sales/inventory', 'vehicle_inventory', 'جرد السيارات', 'Vehicle Inventory'),
      p('/mobile-sales/operations', 'mobile_operations', 'العمليات والزيارات', 'Operations & Visits'),
      p('/mobile-sales/routes', 'mobile_routes', 'خط السير', 'Routes'),
      p('/mobile-sales/settlements', 'settlements', 'التسويات والتقارير', 'Settlements & Reports'),
    ],
  },
  {
    id: 'pos', labelAr: 'نقطة البيع', labelEn: 'Point of Sale', group: 'sales', verticals: ALL_V, core: true, legacyGroup: 'pos',
    resources: [
      r('pos', 'شاشة البيع', 'Sales Screen', ['view', 'create', 'discount', 'price_override', 'void', 'refund', 'print']),
      r('shifts', 'الورديات', 'Shifts', ['view', 'create', 'update', 'approve', 'export', 'print']),
      r('pos_reports', 'تقارير نقطة البيع', 'POS Reports', READ),
    ],
    pages: [
      p('/pos', 'pos', 'شاشة البيع', 'Sales Screen'),
      p('/pos/shifts', 'shifts', 'الورديات', 'Shifts'),
      p('/pos/reports', 'pos_reports', 'تقارير نقطة البيع', 'POS Reports'),
      p('/shifts', 'shifts', 'الورديات', 'Shifts', true),
    ],
  },
  {
    id: 'tables', labelAr: 'الطاولات', labelEn: 'Tables', group: 'sales', verticals: FOOD, legacyGroup: 'pos', requires: ['pos'],
    resources: [r('tables', 'الطاولات', 'Tables')],
    pages: [p('/pos/tables', 'tables', 'إدارة الطاولات', 'Table Management'), p('/tables', 'tables', 'إدارة الطاولات', 'Table Management', true)],
  },
  {
    id: 'kitchen', labelAr: 'المطبخ', labelEn: 'Kitchen', group: 'sales', verticals: FOOD, legacyGroup: 'kitchen', requires: ['pos'],
    resources: [r('kitchen', 'شاشة المطبخ', 'Kitchen Display', ['view', 'update'])],
    pages: [p('/pos/kitchen', 'kitchen', 'شاشة المطبخ (KDS)', 'Kitchen Display'), p('/kitchen', 'kitchen', 'شاشة المطبخ', 'Kitchen Display', true)],
  },
  {
    id: 'treasury', labelAr: 'الخزينة والبنوك', labelEn: 'Treasury & Banks', group: 'finance', verticals: ALL_V, legacyGroup: 'treasury',
    resources: [
      r('cash', 'إدارة النقدية', 'Cash Management', DOC), r('daily_journal', 'اليومية', 'Daily Journal', READ),
      r('monthly_profits', 'الأرباح الشهرية', 'Monthly Profits', READ), r('installments', 'التقسيط', 'Installments', DOC),
      r('transfers', 'التحويلات الداخلية', 'Internal Transfers', DOC), r('bank_statements', 'كشوف البنوك', 'Bank Statements', READ),
      r('reconciliation', 'التسويات البنكية', 'Bank Reconciliation', DOC), r('checks', 'الشيكات', 'Checks', DOC),
      r('treasury', 'الخزينة', 'Treasury', DOC),
    ],
    pages: [
      p('/treasury/cash', 'cash', 'إدارة النقدية', 'Cash Management'),
      p('/treasury/daily', 'daily_journal', 'اليومية', 'Daily Journal'),
      p('/treasury/monthly-profits', 'monthly_profits', 'تقارير الأرباح الشهرية', 'Monthly Profits'),
      p('/treasury/installments', 'installments', 'إدارة التقسيط', 'Installments'),
      p('/treasury/transfers', 'transfers', 'التحويلات الداخلية', 'Internal Transfers'),
      p('/treasury/bank-statements', 'bank_statements', 'كشوف حساب البنوك', 'Bank Statements'),
      p('/treasury/reconciliation', 'reconciliation', 'التسويات البنكية', 'Bank Reconciliation'),
      p('/treasury/checks', 'checks', 'إدارة الشيكات', 'Check Management'),
      p('/treasury', 'treasury', 'الخزينة', 'Treasury', true),
    ],
  },
  {
    id: 'accounting', labelAr: 'الحسابات العامة', labelEn: 'Accounting', group: 'finance', verticals: ALL_V, legacyGroup: 'accounting',
    resources: [
      r('chart_of_accounts', 'شجرة الحسابات', 'Chart of Accounts'), r('journal_entries', 'قيود اليومية', 'Journal Entries', DOC),
      r('general_ledger', 'الأستاذ العام', 'General Ledger', READ), r('cost_centers', 'مراكز التكلفة', 'Cost Centers'),
      r('fixed_assets', 'الأصول الثابتة', 'Fixed Assets'), r('financial_statements', 'القوائم المالية', 'Financial Statements', READ),
      r('accounting_periods', 'إقفال الفترات', 'Period Closing', ['view', 'manage']),
    ],
    pages: [
      p('/accounting/chart', 'chart_of_accounts', 'شجرة الحسابات', 'Chart of Accounts'),
      p('/accounting/journal', 'journal_entries', 'قيود اليومية', 'Journal Entries'),
      p('/accounting/ledger', 'general_ledger', 'الأستاذ العام', 'General Ledger'),
      p('/accounting/cost-centers', 'cost_centers', 'مراكز التكلفة', 'Cost Centers'),
      p('/accounting/fixed-assets', 'fixed_assets', 'الأصول الثابتة', 'Fixed Assets'),
      p('/accounting/trial-balance', 'financial_statements', 'ميزان المراجعة', 'Trial Balance'),
      p('/accounting/balance-sheet', 'financial_statements', 'الميزانية العمومية', 'Balance Sheet'),
      p('/accounting/income-statement', 'financial_statements', 'قائمة الدخل', 'Income Statement'),
    ],
  },
  {
    id: 'hr', labelAr: 'الموارد البشرية', labelEn: 'Human Resources', group: 'hr', verticals: ALL_V, legacyGroup: 'hr',
    resources: [
      r('employees', 'الموظفون', 'Employees'), r('attendance', 'الحضور والانصراف', 'Attendance'),
      r('payroll', 'مسير الرواتب', 'Payroll', DOC), r('loans', 'السلف', 'Loans & Advances', DOC),
    ],
    pages: [
      p('/hr/employees', 'employees', 'إدارة الموظفين', 'Employees'),
      p('/hr/attendance', 'attendance', 'الحضور والانصراف', 'Attendance'),
      p('/hr/payroll', 'payroll', 'مسير الرواتب', 'Payroll'),
      p('/hr/loans', 'loans', 'السلف والقروض', 'Loans & Advances'),
      p('/employees', 'employees', 'إدارة الموظفين', 'Employees', true),
    ],
  },
  {
    id: 'reports', labelAr: 'التقارير', labelEn: 'Reports', group: 'finance', verticals: ALL_V, legacyGroup: 'reports',
    resources: [r('reports', 'التقارير', 'Reports', READ)],
    pages: [p('/reports', 'reports', 'التقارير', 'Reports', true)],
  },
  {
    id: 'settings', labelAr: 'الإعدادات', labelEn: 'Settings', group: 'system', verticals: ALL_V, core: true, legacyGroup: 'settings',
    resources: [
      r('users', 'المستخدمون', 'Users'), r('roles', 'الأدوار والصلاحيات', 'Roles & Permissions'),
      r('system_settings', 'إعدادات النظام', 'System Settings', ['view', 'update']), r('data_import', 'استيراد البيانات', 'Import Data', ['view', 'create']),
      r('audit_log', 'سجل المراقبة', 'Audit Log', READ), r('backup', 'النسخ الاحتياطي', 'Backup', ['view', 'create', 'manage']),
    ],
    pages: [
      p('/settings/users', 'users', 'إدارة المستخدمين', 'User Management'),
      p('/settings/system', 'system_settings', 'إعدادات النظام', 'System Settings'),
      p('/settings/import', 'data_import', 'استيراد البيانات', 'Import Data'),
      p('/settings/audit', 'audit_log', 'سجل المراقبة', 'Audit Log'),
      p('/settings/backup', 'backup', 'النسخ الاحتياطي', 'Backup'),
      p('/settings', 'system_settings', 'الإعدادات', 'Settings', true),
    ],
  },
  {
    id: 'platform', labelAr: 'لوحة المنصة', labelEn: 'Platform Console', group: 'platform', verticals: ALL_V, platform: true, legacyGroup: 'superAdmin',
    resources: [r('platform', 'لوحة المنصة', 'Platform Console', ['view', 'manage'])],
    pages: [p('/super-admin', 'platform', 'لوحة المنصة', 'Platform Console', true)],
  },

  // ---------- vertical modules (R7) ----------
  {
    id: 'retail-pos', labelAr: 'بيع التجزئة (باركود وميزان)', labelEn: 'Retail POS (barcode & scale)', group: 'sales', verticals: ['supermarket'],
    requires: ['pos'], resources: [r('held_carts', 'السلال المعلّقة', 'Held Carts', ['view', 'create', 'delete']), r('scale_barcodes', 'باركود الميزان', 'Scale Barcodes')], pages: [],
  },
  {
    id: 'promotions', labelAr: 'العروض والخصومات', labelEn: 'Promotions', group: 'sales', verticals: ALL_V, legacyGroup: 'pos',
    resources: [r('promotions', 'العروض', 'Promotions', [...CRUD, 'approve'])], pages: [p('/pos/promotions', 'promotions', 'العروض والخصومات', 'Promotions')],
  },
  {
    id: 'expiry', labelAr: 'تواريخ الصلاحية والدفعات', labelEn: 'Expiry & Batches', group: 'inventory', verticals: ['supermarket'], legacyGroup: 'inventory',
    requires: ['inventory'], resources: [r('batches', 'الدفعات', 'Batches')], pages: [p('/inventory/expiry', 'batches', 'تواريخ الصلاحية', 'Expiry Dates')],
  },
  {
    id: 'online-orders', labelAr: 'الطلبات الإلكترونية والمتجر', labelEn: 'Online Orders & Store', group: 'sales', verticals: ALL_V, status: 'planned',
    requires: ['pos'], resources: [r('online_orders', 'الطلبات الإلكترونية', 'Online Orders', DOC), r('store_page', 'صفحة المتجر', 'Store Page', ['view', 'update'])], pages: [],
  },
  {
    id: 'delivery', labelAr: 'التوصيل', labelEn: 'Delivery', group: 'sales', verticals: FOOD, status: 'planned',
    requires: ['pos'], resources: [r('deliveries', 'التوصيل', 'Deliveries', DOC), r('drivers', 'السائقون', 'Drivers')], pages: [],
  },
  {
    id: 'reservations', labelAr: 'الحجوزات', labelEn: 'Reservations', group: 'sales', verticals: ['restaurant'], status: 'planned',
    requires: ['tables'], resources: [r('reservations', 'الحجوزات', 'Reservations')], pages: [],
  },
  {
    id: 'modifiers', labelAr: 'الإضافات والتخصيص', labelEn: 'Modifiers', group: 'basicData', verticals: FOOD, status: 'planned',
    requires: ['basic-data'], resources: [r('modifiers', 'الإضافات', 'Modifiers')], pages: [],
  },
  {
    id: 'order-display', labelAr: 'شاشة عرض الطلبات', labelEn: 'Order Display', group: 'sales', verticals: ['cafe'], status: 'planned',
    requires: ['pos'], resources: [r('order_display', 'شاشة الطلبات', 'Order Display', ['view'])], pages: [],
  },
  {
    id: 'loyalty', labelAr: 'برنامج الولاء', labelEn: 'Loyalty', group: 'sales', verticals: ALL_V, status: 'planned',
    requires: ['basic-data'], resources: [r('loyalty', 'الولاء', 'Loyalty', [...CRUD, 'approve'])], pages: [],
  },
];

export const MODULE_BY_ID: ReadonlyMap<string, ModuleManifest> = new Map(MODULES.map((m) => [m.id, m]));

/** Every resource id → owning module id. */
export const RESOURCE_MODULE: ReadonlyMap<string, string> = new Map(
  MODULES.flatMap((m) => m.resources.map((res) => [res.id, m.id] as const)),
);

export function getResource(id: string): ResourceDef | undefined {
  const mod = MODULE_BY_ID.get(RESOURCE_MODULE.get(id) ?? '');
  return mod?.resources.find((x) => x.id === id);
}

export const ALL_PAGES: readonly (PageDef & { moduleId: string })[] = MODULES.flatMap((m) => m.pages.map((pg) => ({ ...pg, moduleId: m.id })));

/** Longest-prefix page match ("/pos/kitchen" beats "/pos"). */
export function findPage(pathname: string): (PageDef & { moduleId: string }) | undefined {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (clean === '/') return ALL_PAGES.find((pg) => pg.path === '/');
  return ALL_PAGES
    .filter((pg) => pg.path !== '/' && (clean === pg.path || clean.startsWith(pg.path + '/')))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

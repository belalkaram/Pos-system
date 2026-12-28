// Module registry: the single source of truth for modules, their pages and their resources.
// Navigation, route guards, sidebar and the roles editor are generated from it.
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

export type LockLevel = 'locked' | 'guarded' | 'free';

export interface DependencyDef {
  /** 'module:<id>' | 'page:<pageId>' | 'cap:<capId>' */
  target: string;
  /** hard = dependent cannot work without it; soft = works with degraded UX (warning only) */
  kind: 'hard' | 'soft';
  /** Arabic explanation shown to the super admin */
  impactAr: string;
  /** Existing fallback behavior if any */
  fallbackAr?: string;
}

export interface CapabilityDef {
  id: string;
  pageId: string;
  labelAr: string;
  labelEn: string;
  dependsOn?: readonly DependencyDef[];
}

export interface ResourceDef {
  id: string;
  labelAr: string;
  labelEn: string;
  actions: readonly Action[];
}

export interface PageDef {
  /** Stable identifier independent of route path (e.g. 'basic-data.suppliers') */
  id: string;
  path: string;
  /** null = any authenticated user */
  resource: string | null;
  labelAr: string;
  labelEn: string;
  /** Lucide icon name for sidebar generation */
  icon?: string;
  /** legacy alias / not shown in the sidebar */
  hidden?: boolean;
  /** Primary page id when this route is a legacy alias */
  aliasOf?: string;
  /** Super-admin lock level (default 'free') */
  lock?: LockLevel;
  /** Dependencies on other modules, pages, or capabilities */
  dependsOn?: readonly DependencyDef[];
  /** Explicit order when merged into a parent sidebar menu */
  sidebarOrder?: number;
  /** Available only on web builds (hidden on desktop/electron when isWeb === false) */
  webOnly?: boolean;
  /** Accessible only to the store owner (`isOwner === true`), never grantable to staff roles */
  ownerOnly?: boolean;
}

export interface ModuleManifest {
  id: string;
  labelAr: string;
  labelEn: string;
  group: NavGroupId;
  /** Lucide icon name for sidebar generation */
  icon?: string;
  /** Fold this module's pages under another module's sidebar accordion */
  sidebarParent?: string;
  /** Render pages directly at group top level without an accordion */
  flatInSidebar?: boolean;
  /** which business types may use it */
  verticals: readonly Vertical[];
  /** always on for every tenant (cannot be disabled) */
  core?: boolean;
  /** platform-level (super admin) — never part of a tenant */
  platform?: boolean;
  /** planned: registered for plans/permissions, pages not built yet ⇒ never in navigation */
  status?: 'active' | 'planned';
  requires?: readonly string[];
  dependsOn?: readonly DependencyDef[];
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

interface PageOpts {
  icon?: string;
  hidden?: boolean;
  aliasOf?: string;
  lock?: LockLevel;
  dependsOn?: readonly DependencyDef[];
  sidebarOrder?: number;
  webOnly?: boolean;
  ownerOnly?: boolean;
}

const p = (id: string, path: string, resource: string | null, labelAr: string, labelEn: string, opts: PageOpts = {}): PageDef => ({
  id,
  path,
  resource,
  labelAr,
  labelEn,
  ...opts,
});

export const MODULES: readonly ModuleManifest[] = [
  {
    id: 'dashboard', labelAr: 'لوحة التحكم', labelEn: 'Dashboard', group: 'overview', icon: 'LayoutDashboard', flatInSidebar: true,
    verticals: ALL_V, core: true, legacyGroup: 'dashboard',
    resources: [r('dashboard', 'لوحة التحكم', 'Dashboard', ['view'])],
    pages: [
      p('dashboard.home', '/', 'dashboard', 'لوحة التحكم', 'Dashboard', { icon: 'LayoutDashboard' }),
      p('dashboard.presentation', '/presentation', null, 'عن النظام', 'About System', { icon: 'InfoIcon' }),
    ],
  },
  {
    id: 'basic-data', labelAr: 'البيانات الأساسية', labelEn: 'Basic Data', group: 'basicData', icon: 'Database',
    verticals: ALL_V, core: true, legacyGroup: 'basicData',
    resources: [
      r('customers', 'العملاء', 'Customers'), r('suppliers', 'الموردون', 'Suppliers'),
      r('branches', 'الفروع والمخازن', 'Branches & Warehouses'), r('categories', 'فئات الأصناف', 'Categories'),
      r('items', 'الأصناف', 'Items'), r('price_lists', 'قوائم الأسعار', 'Price Lists'),
      r('banks', 'البنوك', 'Banks'), r('agents', 'المندوبون', 'Sales Agents'),
    ],
    pages: [
      p('basic-data.customers', '/basic-data/customers', 'customers', 'دليل العملاء', 'Customers Directory', { icon: 'Users', lock: 'guarded' }),
      p('basic-data.suppliers', '/basic-data/suppliers', 'suppliers', 'دليل الموردين', 'Suppliers Directory', { icon: 'Truck' }),
      p('basic-data.branches', '/basic-data/branches', 'branches', 'الفروع والمخازن', 'Branches & Warehouses', { icon: 'Building2', lock: 'locked' }),
      p('basic-data.categories', '/basic-data/categories', 'categories', 'أقسام وفئات الأصناف', 'Categories', { icon: 'Grid' }),
      p('basic-data.items', '/basic-data/items', 'items', 'قائمة الأصناف', 'Items List', { icon: 'Package', lock: 'locked' }),
      p('basic-data.price-lists', '/basic-data/price-lists', 'price_lists', 'قوائم الأسعار', 'Price Lists', { icon: 'FileText' }),
      p('basic-data.banks', '/basic-data/banks', 'banks', 'الحسابات البنكية', 'Bank Accounts', { icon: 'Landmark' }),
      p('basic-data.agents', '/basic-data/agents', 'agents', 'مندوبو المبيعات', 'Sales Agents', { icon: 'UserCheck' }),
      p('basic-data.menu-alias', '/menu', 'items', 'قائمة الأصناف', 'Items List', { hidden: true, aliasOf: 'basic-data.items' }),
      p('basic-data.categories-alias', '/categories', 'categories', 'أقسام وفئات الأصناف', 'Categories', { hidden: true, aliasOf: 'basic-data.categories' }),
    ],
  },
  {
    id: 'customers', labelAr: 'إدارة العملاء', labelEn: 'Customers', group: 'operations', icon: 'Wallet',
    verticals: ALL_V, legacyGroup: 'customers', requires: ['basic-data'],
    dependsOn: [{ target: 'page:basic-data.customers', kind: 'hard', impactAr: 'كل شاشات إدارة العملاء تعتمد على دليل العملاء', fallbackAr: 'البيع النقدي في الكاشير يعمل بدون عميل' }],
    resources: [
      r('customer_receipts', 'مقبوضات العملاء', 'Customer Receipts', DOC), r('customer_accounts', 'حسابات العملاء', 'Customer Accounts', READ),
      r('customer_pricing', 'أسعار العملاء', 'Customer Pricing'), r('customer_discounts', 'الخصم المسموح به', 'Allowed Discounts'),
    ],
    pages: [
      p('customers.receipts', '/customers/receipts', 'customer_receipts', 'تحصيلات العملاء', 'Customer Collections', { icon: 'Receipt' }),
      p('customers.accounts', '/customers/accounts', 'customer_accounts', 'كشف حساب العملاء', 'Customer Statements', { icon: 'FileSpreadsheet' }),
      p('customers.pricing', '/customers/pricing', 'customer_pricing', 'أسعار خاصة للعملاء', 'Customer Pricing', { icon: 'DollarSign' }),
      p('customers.discounts', '/customers/discounts', 'customer_discounts', 'خصومات العملاء', 'Customer Discounts', { icon: 'TrendingUp' }),
    ],
  },
  {
    id: 'suppliers', labelAr: 'إدارة الموردين', labelEn: 'Suppliers', group: 'operations', icon: 'Truck',
    verticals: ALL_V, legacyGroup: 'suppliers', requires: ['basic-data'],
    dependsOn: [{ target: 'page:basic-data.suppliers', kind: 'hard', impactAr: 'مدفوعات وكشوف حساب وخصومات الموردين تعتمد على دليل الموردين' }],
    resources: [
      r('supplier_payments', 'مدفوعات الموردين', 'Supplier Payments', DOC), r('supplier_accounts', 'حسابات الموردين', 'Supplier Accounts', READ),
      r('supplier_discounts', 'الخصم المكتسب', 'Earned Discounts'),
    ],
    pages: [
      p('suppliers.payments', '/suppliers/payments', 'supplier_payments', 'مدفوعات الموردين', 'Supplier Payments', { icon: 'CreditCard' }),
      p('suppliers.accounts', '/suppliers/accounts', 'supplier_accounts', 'كشف حساب الموردين', 'Supplier Statements', { icon: 'FileSpreadsheet' }),
      p('suppliers.discounts', '/suppliers/discounts', 'supplier_discounts', 'خصومات الموردين', 'Supplier Discounts', { icon: 'TrendingUp' }),
    ],
  },
  {
    id: 'invoices', labelAr: 'الفواتير', labelEn: 'Invoices', group: 'operations', icon: 'Receipt',
    verticals: ALL_V, core: true, legacyGroup: 'invoices',
    resources: [
      r('sales_invoices', 'فواتير البيع', 'Sales Invoices', [...DOC, 'refund', 'discount']), r('purchase_invoices', 'فواتير الشراء', 'Purchase Invoices', DOC),
      r('sales_returns', 'مرتجعات المبيعات', 'Sales Returns', DOC), r('purchase_returns', 'مرتجعات المشتريات', 'Purchase Returns', DOC),
      r('invoice_reports', 'تقارير الفواتير', 'Invoice Reports', READ), r('deleted_invoices', 'الفواتير المحذوفة', 'Deleted Invoices', READ),
    ],
    pages: [
      p('invoices.sales', '/invoices/sales', 'sales_invoices', 'فواتير المبيعات', 'Sales Invoices', {
        icon: 'BarChart3', lock: 'locked',
        dependsOn: [{ target: 'page:invoices.sales-returns', kind: 'soft', impactAr: 'لن تتوفر مرتجعات المبيعات الجزئية', fallbackAr: 'إلغاء الفاتورة كاملة من فواتير المبيعات' }],
      }),
      p('invoices.purchases', '/invoices/purchases', 'purchase_invoices', 'فواتير المشتريات', 'Purchase Invoices', {
        icon: 'ClipboardList',
        dependsOn: [{ target: 'page:basic-data.suppliers', kind: 'soft', impactAr: 'يتوقف الشراء الآجل للموردين', fallbackAr: 'الشراء النقدي بمورد «غير محدد» يبقى متاحاً' }],
      }),
      p('invoices.sales-returns', '/invoices/sales-returns', 'sales_returns', 'مرتجعات المبيعات', 'Sales Returns', { icon: 'Trash' }),
      p('invoices.purchase-returns', '/invoices/purchase-returns', 'purchase_returns', 'مرتجعات المشتريات', 'Purchase Returns', {
        icon: 'Trash',
        dependsOn: [{ target: 'page:invoices.purchases', kind: 'hard', impactAr: 'مرتجعات المشتريات تعتمد على فواتير المشتريات' }],
      }),
      p('invoices.reports', '/invoices/reports', 'invoice_reports', 'تقارير الفواتير', 'Invoice Reports', { icon: 'FileText' }),
      p('invoices.deleted', '/invoices/deleted', 'deleted_invoices', 'الفواتير المحذوفة', 'Deleted Invoices', { icon: 'Trash' }),
      p('invoices.sales-alias', '/sales', 'sales_invoices', 'فواتير البيع', 'Sales Invoices', { hidden: true, aliasOf: 'invoices.sales' }),
      p('invoices.purchases-alias', '/purchases', 'purchase_invoices', 'فواتير الشراء', 'Purchase Invoices', { hidden: true, aliasOf: 'invoices.purchases' }),
    ],
  },
  {
    id: 'inventory', labelAr: 'المخزون', labelEn: 'Inventory', group: 'inventory', icon: 'Archive',
    verticals: ALL_V, core: true, legacyGroup: 'inventory',
    resources: [
      r('stock_balances', 'أرصدة المخزن', 'Stock Balances', READ), r('stock_movements', 'حركة المخزن', 'Stock Movement', READ),
      r('stock_orders', 'أذونات المخزن', 'Stock Orders', DOC), r('stock_counts', 'الجرد المخزني', 'Stock Count', DOC),
      r('stock_shortage', 'نواقص المخزون', 'Stock Shortage', READ), r('barcodes', 'طباعة الباركود', 'Print Barcode', ['view', 'print']),
      r('item_profits', 'أرباح الأصناف', 'Item Profits', READ), r('warehouses', 'المخازن', 'Warehouses'),
    ],
    pages: [
      p('inventory.balances', '/inventory/balances', 'stock_balances', 'أرصدة المخزون', 'Stock Balances', { icon: 'Package', sidebarOrder: 10 }),
      p('inventory.movement', '/inventory/movement', 'stock_movements', 'حركة المخزون', 'Stock Movement', { icon: 'TrendingUp', sidebarOrder: 20 }),
      p('inventory.orders', '/inventory/orders', 'stock_orders', 'أذونات الصرف والإضافة', 'Stock Vouchers', { icon: 'ClipboardList', sidebarOrder: 30 }),
      p('inventory.count', '/inventory/count', 'stock_counts', 'جرد المخزون', 'Stock Count', { icon: 'Calculator', sidebarOrder: 40 }),
      p('inventory.shortage', '/inventory/shortage', 'stock_shortage', 'نواقص المخزون', 'Stock Shortage', { icon: 'Bell', sidebarOrder: 50 }),
      p('inventory.barcode', '/inventory/barcode', 'barcodes', 'طباعة الباركود', 'Print Barcode', { icon: 'Grid', sidebarOrder: 60 }),
      p('inventory.profits', '/inventory/profits', 'item_profits', 'أرباح الأصناف', 'Item Profits', { icon: 'DollarSign', sidebarOrder: 70 }),
      p('inventory.balances-alias', '/inventory', 'stock_balances', 'أرصدة المخزن', 'Stock Balances', { hidden: true, aliasOf: 'inventory.balances' }),
      p('inventory.warehouses', '/warehouses', 'warehouses', 'المخازن', 'Warehouses', { hidden: true }),
    ],
  },
  {
    id: 'manufacturing', labelAr: 'التصنيع والوصفات', labelEn: 'Manufacturing & Recipes', group: 'inventory', icon: 'Factory',
    verticals: ALL_V, legacyGroup: 'manufacturing', requires: ['inventory'],
    resources: [
      r('bom', 'قوائم المواد', 'Bill of Materials'), r('manufacturing_orders', 'أوامر التصنيع', 'Manufacturing Orders', DOC),
      r('manufacturing_movement', 'حركة مخزون التصنيع', 'Manufacturing Stock', READ),
    ],
    pages: [
      p('manufacturing.orders', '/manufacturing/orders', 'manufacturing_orders', 'أوامر الإنتاج والتصنيع', 'Production Orders', {
        icon: 'Settings',
        dependsOn: [{ target: 'page:basic-data.items', kind: 'hard', impactAr: 'أوامر الإنتاج تعتمد على وصفات الأصناف' }],
      }),
      p('manufacturing.movement', '/manufacturing/movement', 'manufacturing_movement', 'حركة خامات التصنيع', 'Production Stock', {
        icon: 'TrendingUp',
        dependsOn: [
          { target: 'page:basic-data.items', kind: 'hard', impactAr: 'حركة خامات التصنيع تعتمد على وصفات الأصناف' },
          { target: 'page:manufacturing.orders', kind: 'soft', impactAr: 'لن يتم إنشاء أوامر إنتاج جديدة؛ العرض للحركات السابقة فقط' },
        ],
      }),
    ],
  },
  {
    id: 'sales-team', labelAr: 'فريق المبيعات', labelEn: 'Sales Team', group: 'sales', icon: 'Target',
    verticals: ['supermarket'], legacyGroup: 'salesTeam',
    dependsOn: [{ target: 'page:basic-data.agents', kind: 'hard', impactAr: 'متابعة وأهداف وعمولات فريق المبيعات تعتمد على قائمة مندوبي المبيعات' }],
    resources: [
      r('sales_team_dashboard', 'لوحة المتابعة', 'Sales Team Dashboard', READ), r('agent_targets', 'أهداف المندوبين', 'Agent Targets'),
      r('commissions', 'العمولات', 'Commissions', [...READ, 'approve']),
    ],
    pages: [
      p('sales-team.dashboard', '/sales-team/dashboard', 'sales_team_dashboard', 'متابعة المبيعات', 'Sales Overview', { icon: 'LayoutDashboard' }),
      p('sales-team.targets', '/sales-team/targets', 'agent_targets', 'أهداف المندوبين', 'Agent Targets', { icon: 'Target' }),
      p('sales-team.commissions', '/sales-team/commissions', 'commissions', 'العمولات والأداء', 'Performance & Commissions', { icon: 'DollarSign' }),
    ],
  },
  {
    id: 'mobile-sales', labelAr: 'المبيعات المتنقلة', labelEn: 'Mobile Sales', group: 'sales', icon: 'Car',
    verticals: ['supermarket'], legacyGroup: 'mobileSales', requires: ['inventory'],
    resources: [
      r('vehicles', 'السيارات', 'Vehicles'), r('vehicle_inventory', 'جرد السيارات', 'Vehicle Inventory', DOC),
      r('mobile_operations', 'العمليات والزيارات', 'Operations & Visits', DOC), r('mobile_routes', 'خط السير', 'Routes'),
      r('settlements', 'التسويات', 'Settlements', DOC),
    ],
    pages: [
      p('mobile-sales.vehicles', '/mobile-sales/vehicles', 'vehicles', 'سيارات التوزيع', 'Delivery Vehicles', { icon: 'Car' }),
      p('mobile-sales.inventory', '/mobile-sales/inventory', 'vehicle_inventory', 'مخزون السيارات', 'Vehicle Stock', {
        icon: 'Package',
        dependsOn: [{ target: 'page:mobile-sales.vehicles', kind: 'hard', impactAr: 'مخزون السيارات يعتمد على تعريف سيارات التوزيع' }],
      }),
      p('mobile-sales.operations', '/mobile-sales/operations', 'mobile_operations', 'زيارات المندوبين', 'Field Visits & Sales', {
        icon: 'ClipboardList',
        dependsOn: [
          { target: 'page:mobile-sales.vehicles', kind: 'hard', impactAr: 'زيارات المندوبين تعتمد على سيارات التوزيع' },
          { target: 'page:basic-data.customers', kind: 'hard', impactAr: 'زيارات المندوبين تعتمد على دليل العملاء' },
          { target: 'page:mobile-sales.inventory', kind: 'soft', impactAr: 'لن يتم تحميل أو مراقبة مخزون السيارات' },
          { target: 'page:mobile-sales.routes', kind: 'soft', impactAr: 'لن تتوفر خطوط السير المجدولة للزيارات' },
          { target: 'page:basic-data.price-lists', kind: 'soft', impactAr: 'لن تُطبّق قوائم الأسعار في الزيارات', fallbackAr: 'يُستخدم السعر الأساسي للصنف' },
          { target: 'page:customers.pricing', kind: 'soft', impactAr: 'لن تُطبّق أسعار العملاء الخاصة في الزيارات', fallbackAr: 'يُستخدم السعر الأساسي للصنف' },
          { target: 'page:customers.discounts', kind: 'soft', impactAr: 'لن تُطبّق خصومات العملاء في الزيارات' },
        ],
      }),
      p('mobile-sales.routes', '/mobile-sales/routes', 'mobile_routes', 'خطوط السير', 'Sales Routes', {
        icon: 'Route',
        dependsOn: [
          { target: 'page:mobile-sales.vehicles', kind: 'hard', impactAr: 'خطوط السير تعتمد على سيارات التوزيع' },
          { target: 'page:basic-data.customers', kind: 'hard', impactAr: 'خطوط السير تعتمد على دليل العملاء' },
        ],
      }),
      p('mobile-sales.settlements', '/mobile-sales/settlements', 'settlements', 'تسويات العهدة', 'Settlements & Reports', {
        icon: 'FileSpreadsheet',
        dependsOn: [{ target: 'page:mobile-sales.vehicles', kind: 'hard', impactAr: 'تسويات العهدة تعتمد على سيارات التوزيع' }],
      }),
    ],
  },
  {
    id: 'pos', labelAr: 'نقطة البيع والكاشير', labelEn: 'Point of Sale', group: 'sales', icon: 'ShoppingCart',
    verticals: ALL_V, core: true, legacyGroup: 'pos',
    resources: [
      r('pos', 'شاشة الكاشير', 'Cashier Screen', ['view', 'create', 'discount', 'price_override', 'void', 'refund', 'print']),
      r('shifts', 'الورديات وتقفيل الكاشير', 'Cashier Shifts', ['view', 'create', 'update', 'approve', 'export', 'print']),
      r('pos_reports', 'تقارير الكاشير', 'POS Reports', READ),
    ],
    pages: [
      p('pos.cashier', '/pos', 'pos', 'شاشة الكاشير', 'Cashier Screen', {
        icon: 'ShoppingCart', lock: 'locked', sidebarOrder: 10,
        dependsOn: [
          { target: 'page:basic-data.customers', kind: 'soft', impactAr: 'البيع الآجل وأسعار وخصومات العملاء لن تتوفر للعملاء الجدد', fallbackAr: 'البيع النقدي للعميل النقدي يبقى متاحاً' },
          { target: 'page:basic-data.price-lists', kind: 'soft', impactAr: 'اختيار قائمة الأسعار في الكاشير لن يتوفر', fallbackAr: 'يُستخدم السعر الأساسي للصنف' },
          { target: 'page:basic-data.agents', kind: 'soft', impactAr: 'تعيين مندوب المبيعات في الكاشير لن يتوفر' },
          { target: 'page:basic-data.categories', kind: 'soft', impactAr: 'تصنيف الأصناف الجديدة لن يتوفر؛ الفئات الحالية تبقى في الكاشير' },
          { target: 'page:customers.pricing', kind: 'soft', impactAr: 'أسعار العملاء الخاصة لن تُطبّق في الكاشير', fallbackAr: 'يُستخدم السعر الأساسي للصنف' },
          { target: 'page:customers.discounts', kind: 'soft', impactAr: 'خصومات العملاء التلقائية لن تُطبّق في الكاشير' },
          { target: 'page:pos.shifts', kind: 'soft', impactAr: 'إدارة سجل الورديات وتقرير Z لن تتوفر من الشاشة المستقلة', fallbackAr: 'فتح وإغلاق الوردية من داخل الكاشير يبقى متاحاً' },
          { target: 'module:tables', kind: 'soft', impactAr: 'اختيار الطاولة وطلبات الصالة لن يتوفر في الكاشير', fallbackAr: 'الكاشير يعمل بنمط التيك أواي' },
          { target: 'module:promotions', kind: 'soft', impactAr: 'العروض والخصومات التلقائية لن تُطبّق في الكاشير' },
        ],
      }),
      p('pos.shifts', '/pos/shifts', 'shifts', 'الورديات وتقفيل الكاشير', 'Cashier Shifts', { icon: 'History', lock: 'guarded', sidebarOrder: 40 }),
      p('pos.reports', '/pos/reports', 'pos_reports', 'تقارير الكاشير', 'POS Reports', { icon: 'BarChart', sidebarOrder: 50 }),
      p('pos.shifts-alias', '/shifts', 'shifts', 'الورديات وتقفيل الكاشير', 'Cashier Shifts', { hidden: true, aliasOf: 'pos.shifts' }),
    ],
  },
  {
    id: 'tables', labelAr: 'الطاولات والصالة', labelEn: 'Tables & Hall', group: 'sales', icon: 'LayoutGrid', sidebarParent: 'pos',
    verticals: FOOD, legacyGroup: 'pos', requires: ['pos'],
    dependsOn: [{ target: 'page:pos.cashier', kind: 'hard', impactAr: 'الطاولات والصالة تعمل مع شاشة الكاشير' }],
    resources: [r('tables', 'الطاولات والصالة', 'Tables & Hall')],
    pages: [
      p('tables.hall', '/pos/tables', 'tables', 'الطاولات والصالة', 'Tables & Hall', { icon: 'LayoutGrid', sidebarOrder: 30 }),
      p('tables.hall-alias', '/tables', 'tables', 'الطاولات والصالة', 'Tables & Hall', { hidden: true, aliasOf: 'tables.hall' }),
    ],
  },
  {
    id: 'kitchen', labelAr: 'المطبخ', labelEn: 'Kitchen', group: 'sales', icon: 'ChefHat', sidebarParent: 'pos',
    verticals: FOOD, legacyGroup: 'kitchen', requires: ['pos'],
    dependsOn: [{ target: 'page:pos.cashier', kind: 'hard', impactAr: 'شاشة طلبات المطبخ تستقبل الطلبات من الكاشير' }],
    resources: [r('kitchen', 'شاشة طلبات المطبخ', 'Kitchen Orders', ['view', 'update'])],
    pages: [
      p('kitchen.orders', '/pos/kitchen', 'kitchen', 'شاشة طلبات المطبخ', 'Kitchen Orders', { icon: 'ChefHat', sidebarOrder: 20 }),
      p('kitchen.orders-alias', '/kitchen', 'kitchen', 'شاشة طلبات المطبخ', 'Kitchen Orders', { hidden: true, aliasOf: 'kitchen.orders' }),
    ],
  },
  {
    id: 'treasury', labelAr: 'الخزينة والبنوك', labelEn: 'Treasury & Banks', group: 'finance', icon: 'Landmark',
    verticals: ALL_V, legacyGroup: 'treasury',
    resources: [
      r('cash', 'إدارة النقدية', 'Cash Management', DOC), r('daily_journal', 'اليومية', 'Daily Journal', READ),
      r('monthly_profits', 'الأرباح الشهرية', 'Monthly Profits', READ), r('installments', 'التقسيط', 'Installments', DOC),
      r('transfers', 'التحويلات الداخلية', 'Internal Transfers', DOC), r('bank_statements', 'كشوف البنوك', 'Bank Statements', READ),
      r('reconciliation', 'التسويات البنكية', 'Bank Reconciliation', DOC), r('checks', 'الشيكات', 'Checks', DOC),
      r('treasury', 'الخزينة', 'Treasury', DOC),
    ],
    pages: [
      p('treasury.cash', '/treasury/cash', 'cash', 'الخزينة والنقدية', 'Cash Management', { icon: 'Banknote' }),
      p('treasury.daily', '/treasury/daily', 'daily_journal', 'حركة الخزينة اليومية', 'Daily Cashbook', { icon: 'FileText' }),
      p('treasury.monthly-profits', '/treasury/monthly-profits', 'monthly_profits', 'الأرباح الشهرية', 'Monthly Profits', { icon: 'BarChart' }),
      p('treasury.installments', '/treasury/installments', 'installments', 'الأقساط والتحصيل', 'Installments', {
        icon: 'CreditCard',
        dependsOn: [{ target: 'page:basic-data.customers', kind: 'hard', impactAr: 'الأقساط والتحصيل تعتمد على دليل العملاء' }],
      }),
      p('treasury.transfers', '/treasury/transfers', 'transfers', 'تحويلات بين الخزائن', 'Internal Transfers', {
        icon: 'TrendingUp',
        dependsOn: [{ target: 'page:basic-data.banks', kind: 'soft', impactAr: 'لن تتوفر قائمة الحسابات البنكية في التحويلات', fallbackAr: 'يُستخدم الحساب البنكي الافتراضي' }],
      }),
      p('treasury.bank-statements', '/treasury/bank-statements', 'bank_statements', 'كشوف حساب البنوك', 'Bank Statements', { icon: 'FileSpreadsheet' }),
      p('treasury.reconciliation', '/treasury/reconciliation', 'reconciliation', 'مطابقة الحسابات البنكية', 'Bank Reconciliation', {
        icon: 'Calculator',
        dependsOn: [{ target: 'page:basic-data.banks', kind: 'soft', impactAr: 'لن تتوفر قائمة الحسابات البنكية في المطابقة', fallbackAr: 'يُستخدم الحساب البنكي الافتراضي' }],
      }),
      p('treasury.checks', '/treasury/checks', 'checks', 'الشيكات والأوراق المالية', 'Check Management', {
        icon: 'CreditCard',
        dependsOn: [
          { target: 'page:basic-data.customers', kind: 'soft', impactAr: 'ربط الشيكات الواردة بالعملاء لن يتوفر' },
          { target: 'page:basic-data.suppliers', kind: 'soft', impactAr: 'ربط الشيكات الصادرة بالموردين لن يتوفر' },
          { target: 'page:basic-data.banks', kind: 'soft', impactAr: 'ربط الشيكات بالبنوك لن يتوفر' },
          { target: 'page:suppliers.payments', kind: 'soft', impactAr: 'لن تُسجَّل شيكات جديدة من شاشة مدفوعات الموردين' },
        ],
      }),
      p('treasury.cash-alias', '/treasury', 'treasury', 'الخزينة', 'Treasury', { hidden: true, aliasOf: 'treasury.cash' }),
    ],
  },
  {
    id: 'accounting', labelAr: 'الحسابات العامة', labelEn: 'Accounting', group: 'finance', icon: 'Calculator',
    verticals: ALL_V, legacyGroup: 'accounting',
    resources: [
      r('chart_of_accounts', 'شجرة الحسابات', 'Chart of Accounts'), r('journal_entries', 'قيود اليومية', 'Journal Entries', DOC),
      r('general_ledger', 'الأستاذ العام', 'General Ledger', READ), r('cost_centers', 'مراكز التكلفة', 'Cost Centers'),
      r('fixed_assets', 'الأصول الثابتة', 'Fixed Assets'),
      r('trial_balance', 'ميزان المراجعة', 'Trial Balance', READ),
      r('balance_sheet', 'الميزانية العمومية', 'Balance Sheet', READ),
      r('income_statement', 'قائمة الدخل والأرباح', 'Income Statement', READ),
      r('accounting_periods', 'إقفال الفترات', 'Period Closing', ['view', 'manage']),
    ],
    pages: [
      p('accounting.chart', '/accounting/chart', 'chart_of_accounts', 'دليل الحسابات', 'Chart of Accounts', { icon: 'ClipboardList' }),
      p('accounting.journal', '/accounting/journal', 'journal_entries', 'القيود المحاسبية', 'Journal Entries', {
        icon: 'FileText',
        dependsOn: [
          { target: 'page:accounting.chart', kind: 'hard', impactAr: 'القيود المحاسبية اليدوية تعتمد على دليل الحسابات' },
          { target: 'page:accounting.cost-centers', kind: 'soft', impactAr: 'يختفي حقل مركز التكلفة من شاشة القيد' },
        ],
      }),
      p('accounting.ledger', '/accounting/ledger', 'general_ledger', 'دفتر الأستاذ العام', 'General Ledger', { icon: 'BookOpen' }),
      p('accounting.cost-centers', '/accounting/cost-centers', 'cost_centers', 'مراكز التكلفة', 'Cost Centers', { icon: 'Target' }),
      p('accounting.fixed-assets', '/accounting/fixed-assets', 'fixed_assets', 'الأصول الثابتة', 'Fixed Assets', { icon: 'Building2' }),
      p('accounting.trial-balance', '/accounting/trial-balance', 'trial_balance', 'ميزان المراجعة', 'Trial Balance', { icon: 'BarChart' }),
      p('accounting.balance-sheet', '/accounting/balance-sheet', 'balance_sheet', 'الميزانية العمومية', 'Balance Sheet', { icon: 'FileSpreadsheet' }),
      p('accounting.income-statement', '/accounting/income-statement', 'income_statement', 'قائمة الدخل والأرباح', 'Income Statement', { icon: 'TrendingUp' }),
    ],
  },
  {
    id: 'hr', labelAr: 'الموارد البشرية', labelEn: 'Human Resources', group: 'hr', icon: 'Users',
    verticals: ALL_V, legacyGroup: 'hr',
    resources: [
      r('employees', 'الموظفون', 'Employees'), r('attendance', 'الحضور والانصراف', 'Attendance'),
      r('payroll', 'مسير الرواتب', 'Payroll', DOC), r('loans', 'السلف', 'Loans & Advances', DOC),
    ],
    pages: [
      p('hr.employees', '/hr/employees', 'employees', 'شؤون الموظفين', 'Employees', { icon: 'UserCog' }),
      p('hr.attendance', '/hr/attendance', 'attendance', 'الحضور والانصراف', 'Attendance', {
        icon: 'Clock',
        dependsOn: [{ target: 'page:hr.employees', kind: 'hard', impactAr: 'الحضور والانصراف يعتمد على شؤون الموظفين' }],
      }),
      p('hr.payroll', '/hr/payroll', 'payroll', 'الرواتب والأجور', 'Payroll', {
        icon: 'DollarSign',
        dependsOn: [
          { target: 'page:hr.employees', kind: 'hard', impactAr: 'الرواتب والأجور تعتمد على شؤون الموظفين' },
          { target: 'page:hr.attendance', kind: 'soft', impactAr: 'تُحسب الرواتب بدون خصم الغياب' },
          { target: 'page:hr.loans', kind: 'soft', impactAr: 'لا يمكن إنشاء سلف جديدة؛ السلف القائمة تستمر في الخصم' },
        ],
      }),
      p('hr.loans', '/hr/loans', 'loans', 'سلف الموظفين', 'Loans & Advances', {
        icon: 'CreditCard',
        dependsOn: [{ target: 'page:hr.employees', kind: 'hard', impactAr: 'سلف الموظفين تعتمد على شؤون الموظفين' }],
      }),
      p('hr.employees-alias', '/employees', 'employees', 'شؤون الموظفين', 'Employees', { hidden: true, aliasOf: 'hr.employees' }),
    ],
  },
  {
    id: 'reports', labelAr: 'التقارير', labelEn: 'Reports', group: 'finance', icon: 'BarChart',
    verticals: ALL_V, legacyGroup: 'reports',
    resources: [r('reports', 'التقارير', 'Reports', READ)],
    pages: [p('reports.main', '/reports', 'reports', 'التقارير', 'Reports', { hidden: true })],
  },
  {
    id: 'settings', labelAr: 'الإعدادات', labelEn: 'Settings', group: 'system', icon: 'Settings',
    verticals: ALL_V, core: true, legacyGroup: 'settings',
    resources: [
      r('users', 'المستخدمون', 'Users'), r('roles', 'الأدوار والصلاحيات', 'Roles & Permissions'),
      r('system_settings', 'إعدادات النظام', 'System Settings', ['view', 'update']), r('data_import', 'استيراد البيانات', 'Import Data', ['view', 'create']),
      r('audit_log', 'سجل المراقبة', 'Audit Log', READ), r('backup', 'النسخ الاحتياطي', 'Backup', ['view', 'create', 'manage']),
    ],
    pages: [
      p('settings.users', '/settings/users', 'users', 'المستخدمون والصلاحيات', 'Users & Permissions', { icon: 'Shield', lock: 'locked' }),
      p('settings.system', '/settings/system', 'system_settings', 'إعدادات المنشأة والنظام', 'System Settings', { icon: 'Settings', lock: 'locked' }),
      p('settings.import', '/settings/import', 'data_import', 'استيراد البيانات', 'Import Data', { icon: 'Database' }),
      p('settings.audit', '/settings/audit', 'audit_log', 'سجل النشاط والمراجعة', 'Activity Log', { icon: 'FileText' }),
      p('settings.backup', '/settings/backup', 'backup', 'النسخ الاحتياطي والاستعادة', 'Backup & Restore', { icon: 'HardDrive', lock: 'guarded' }),
      p('settings.system-alias', '/settings', 'system_settings', 'الإعدادات', 'Settings', { hidden: true, aliasOf: 'settings.system' }),
    ],
  },
  {
    id: 'platform', labelAr: 'لوحة المنصة', labelEn: 'Platform Console', group: 'platform',
    verticals: ALL_V, platform: true, legacyGroup: 'superAdmin',
    resources: [r('platform', 'لوحة المنصة', 'Platform Console', ['view', 'manage'])],
    pages: [p('platform.console', '/super-admin', 'platform', 'لوحة المنصة', 'Platform Console', { hidden: true })],
  },

  // ---------- vertical modules (R7) ----------
  {
    id: 'retail-pos', labelAr: 'بيع التجزئة (باركود وميزان)', labelEn: 'Retail POS (barcode & scale)', group: 'sales', verticals: ['supermarket'],
    requires: ['pos'],
    dependsOn: [{ target: 'page:pos.cashier', kind: 'hard', impactAr: 'مزايا بيع التجزئة تعمل داخل شاشة الكاشير' }],
    resources: [r('held_carts', 'السلال المعلّقة', 'Held Carts', ['view', 'create', 'delete']), r('scale_barcodes', 'باركود الميزان', 'Scale Barcodes')], pages: [],
  },
  {
    id: 'promotions', labelAr: 'العروض والخصومات', labelEn: 'Promotions', group: 'sales', icon: 'TrendingUp', sidebarParent: 'pos',
    verticals: ALL_V, legacyGroup: 'pos',
    resources: [r('promotions', 'العروض', 'Promotions', [...CRUD, 'approve'])],
    pages: [p('promotions.list', '/pos/promotions', 'promotions', 'العروض والخصومات', 'Promotions', { icon: 'TrendingUp', sidebarOrder: 60, webOnly: true })],
  },
  {
    id: 'expiry', labelAr: 'تواريخ الصلاحية والدفعات', labelEn: 'Expiry & Batches', group: 'inventory', icon: 'Bell', sidebarParent: 'inventory',
    verticals: ['supermarket'], legacyGroup: 'inventory', requires: ['inventory'],
    resources: [r('batches', 'الدفعات', 'Batches')],
    pages: [p('expiry.dates', '/inventory/expiry', 'batches', 'تواريخ الصلاحية', 'Expiry Dates', { icon: 'Bell', sidebarOrder: 80, webOnly: true })],
  },
  {
    id: 'online-orders', labelAr: 'الطلبات الإلكترونية والمتجر', labelEn: 'Online Orders & Store', group: 'sales', verticals: ALL_V, status: 'planned',
    requires: ['pos'], resources: [r('online_orders', 'الطلبات الإلكترونية', 'Online Orders', DOC), r('store_page', 'صفحة المتجر', 'Store Page', ['view', 'update'])], pages: [],
  },
  {
    id: 'delivery', labelAr: 'التوصيل', labelEn: 'Delivery', group: 'sales', icon: 'Bike', sidebarParent: 'pos', verticals: FOOD, legacyGroup: 'pos',
    requires: ['pos'],
    resources: [
      r('deliveries', 'التوصيل', 'Deliveries', DOC), r('drivers', 'السائقون', 'Drivers'), r('delivery_zones', 'مناطق التوصيل', 'Delivery Zones'),
      r('delivery_settlement', 'تسوية نقدية السائقين', 'Driver Cash Settlement', ['view', 'create']),
    ],
    pages: [
      p('delivery.board', '/delivery', 'deliveries', 'طلبات التوصيل', 'Delivery Orders', {
        icon: 'Bike', sidebarOrder: 45, webOnly: true,
        dependsOn: [{ target: 'page:basic-data.customers', kind: 'soft', impactAr: 'بيانات العميل تُكتب يدوياً في الكاشير', fallbackAr: 'إدخال الاسم والجوال يدوياً' }],
      }),
      p('delivery.settlement', '/delivery/settlement', 'delivery_settlement', 'تسوية نقدية السائقين', 'Driver Settlement', { icon: 'Banknote', sidebarOrder: 46, webOnly: true }),
      p('delivery.drivers', '/delivery/drivers', 'drivers', 'السائقون', 'Drivers', { icon: 'Users', sidebarOrder: 47, webOnly: true }),
      p('delivery.zones', '/delivery/zones', 'delivery_zones', 'مناطق التوصيل', 'Delivery Zones', { icon: 'Route', sidebarOrder: 48, webOnly: true }),
    ],
  },
  {
    id: 'reservations', labelAr: 'الحجوزات', labelEn: 'Reservations', group: 'sales', icon: 'CalendarClock', sidebarParent: 'pos', verticals: ['restaurant'], legacyGroup: 'pos',
    requires: ['tables'], resources: [r('reservations', 'الحجوزات', 'Reservations')],
    pages: [p('reservations.list', '/pos/reservations', 'reservations', 'الحجوزات', 'Reservations', {
      icon: 'CalendarClock', sidebarOrder: 35, webOnly: true,
      dependsOn: [{ target: 'page:tables.hall', kind: 'hard', impactAr: 'الحجوزات تفتح الطاولة من شاشة الصالة' }],
    })],
  },
  {
    id: 'modifiers', labelAr: 'الإضافات والتخصيص', labelEn: 'Modifiers', group: 'basicData', icon: 'ListPlus', verticals: FOOD,
    requires: ['basic-data'], resources: [r('modifiers', 'الإضافات', 'Modifiers')],
    pages: [p('modifiers.groups', '/basic-data/modifiers', 'modifiers', 'مجموعات الإضافات', 'Modifier Groups', { icon: 'ListPlus', sidebarOrder: 65, webOnly: true })],
  },
  {
    id: 'order-display', labelAr: 'شاشة عرض الطلبات', labelEn: 'Order Display', group: 'sales', icon: 'Monitor', sidebarParent: 'pos',
    verticals: FOOD, requires: ['pos'],
    resources: [r('order_display', 'شاشة الطلبات', 'Order Display', ['view'])],
    pages: [p('order-display.screen', '/pos/display', 'order_display', 'شاشة عرض الطلبات', 'Order Display', {
      icon: 'Monitor', sidebarOrder: 25, webOnly: true,
      dependsOn: [{ target: 'page:kitchen.orders', kind: 'hard', impactAr: 'شاشة عرض الطلبات تحتاج شاشة المطبخ: لا توجد شاشة أخرى تغيّر حالة الطلب إلى جاهز' }],
    })],
  },
  {
    id: 'loyalty', labelAr: 'برنامج الولاء', labelEn: 'Loyalty', group: 'sales', verticals: ALL_V, status: 'planned',
    requires: ['basic-data'], resources: [r('loyalty', 'الولاء', 'Loyalty', [...CRUD, 'approve'])], pages: [],
  },
  {
    id: 'ai-connect', labelAr: 'الربط بالذكاء الاصطناعي', labelEn: 'AI Connect', group: 'system', icon: 'Shield', sidebarParent: 'settings',
    verticals: ALL_V,
    resources: [r('ai_connect', 'الربط بالذكاء الاصطناعي', 'AI Connect', ['view', 'manage'])],
    pages: [p('settings.ai-connect', '/settings/ai-connect', 'ai_connect', 'الربط بالذكاء الاصطناعي', 'AI Connect', {
      icon: 'Shield', webOnly: true, ownerOnly: true, sidebarOrder: 90,
    })],
  },
];

export const CAPABILITIES: readonly CapabilityDef[] = [
  {
    id: 'pos.credit_sale', pageId: 'pos.cashier', labelAr: 'البيع الآجل في الكاشير', labelEn: 'Credit Sale in POS',
    dependsOn: [{ target: 'page:basic-data.customers', kind: 'hard', impactAr: 'البيع الآجل يتطلب دليل العملاء', fallbackAr: 'البيع النقدي يبقى متاحاً' }],
  },
  { id: 'pos.split_payment', pageId: 'pos.cashier', labelAr: 'الدفع المقسّم في الكاشير', labelEn: 'Split Payment in POS', dependsOn: [] },
  {
    id: 'pos.price_list_select', pageId: 'pos.cashier', labelAr: 'اختيار قائمة الأسعار في الكاشير', labelEn: 'Price List Selection in POS',
    dependsOn: [{ target: 'page:basic-data.price-lists', kind: 'hard', impactAr: 'اختيار قائمة الأسعار يتطلب صفحة قوائم الأسعار', fallbackAr: 'يُستخدم السعر الأساسي للصنف' }],
  },
  {
    id: 'pos.customer_pricing', pageId: 'pos.cashier', labelAr: 'أسعار وخصومات العملاء التلقائية', labelEn: 'Customer Special Pricing & Discounts',
    dependsOn: [
      { target: 'page:basic-data.customers', kind: 'hard', impactAr: 'أسعار وخصومات العملاء تتطلب دليل العملاء' },
      { target: 'page:customers.pricing', kind: 'soft', impactAr: 'أسعار العملاء الخاصة تتطلب صفحة أسعار العملاء' },
      { target: 'page:customers.discounts', kind: 'soft', impactAr: 'خصومات العملاء تتطلب صفحة خصومات العملاء' },
    ],
  },
  {
    id: 'pos.agent_select', pageId: 'pos.cashier', labelAr: 'تعيين مندوب في الكاشير', labelEn: 'Sales Agent Assignment in POS',
    dependsOn: [{ target: 'page:basic-data.agents', kind: 'hard', impactAr: 'تعيين مندوب في الكاشير يتطلب صفحة مندوبي المبيعات' }],
  },
  {
    id: 'pos.table_select', pageId: 'pos.cashier', labelAr: 'اختيار الطاولة / الصالة في الكاشير', labelEn: 'Table Selection in POS',
    dependsOn: [{ target: 'page:tables.hall', kind: 'hard', impactAr: 'اختيار الطاولة في الكاشير يتطلب صفحة الطاولات والصالة', fallbackAr: 'الكاشير يعمل بنمط التيك أواي' }],
  },
  {
    id: 'purchases.credit', pageId: 'invoices.purchases', labelAr: 'الشراء الآجل في المشتريات', labelEn: 'Credit Purchase',
    dependsOn: [{ target: 'page:basic-data.suppliers', kind: 'hard', impactAr: 'الشراء الآجل يتطلب دليل الموردين', fallbackAr: 'الشراء النقدي بمورد «غير محدد» يبقى متاحاً' }],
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

export const PAGE_BY_ID: ReadonlyMap<string, PageDef & { moduleId: string }> = new Map(ALL_PAGES.map((pg) => [pg.id, pg]));

export const CAPABILITY_BY_ID: ReadonlyMap<string, CapabilityDef> = new Map(CAPABILITIES.map((c) => [c.id, c]));

/** Longest-prefix page match ("/pos/kitchen" beats "/pos"). */
export function findPage(pathname: string): (PageDef & { moduleId: string }) | undefined {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (clean === '/') return ALL_PAGES.find((pg) => pg.path === '/');
  return ALL_PAGES
    .filter((pg) => pg.path !== '/' && (clean === pg.path || clean.startsWith(pg.path + '/')))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

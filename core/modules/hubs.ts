// Hubs engine: presentation-only grouping of active tenant pages into single-click hubs with tabs.
// Modules remain the licensing/entitlement unit; hubs only control sidebar & tab-bar presentation.
import { canAccessPath, type AccessContext } from './navigation';
import { PAGE_BY_ID, findPage, type PageDef } from './registry';

export type HubSectionId = 'none' | 'selling' | 'commerce' | 'finance' | 'admin';

export const HUB_SECTIONS: Record<HubSectionId, { labelAr: string; labelEn: string; order: number }> = {
  none: { labelAr: 'الرئيسية', labelEn: 'Home', order: 0 },
  selling: { labelAr: 'البيع', labelEn: 'Selling', order: 1 },
  commerce: { labelAr: 'التجارة', labelEn: 'Commerce', order: 2 },
  finance: { labelAr: 'المالية', labelEn: 'Finance', order: 3 },
  admin: { labelAr: 'الإدارة', labelEn: 'Administration', order: 4 },
};

/** Pages rendered outside hubs (e.g. footer link). */
export const HUB_EXCLUDED_PAGE_IDS = new Set(['dashboard.presentation']);

export interface HubTabDef {
  pageId: string;
  labelAr: string;
  labelEn: string;
  mergedWith?: {
    pageId: string;
    combinedLabelAr?: string;
    combinedLabelEn?: string;
    soloLabelAr: string;
    soloLabelEn: string;
  };
}

export interface HubDef {
  id: string;
  labelAr: string;
  labelEn: string;
  icon: string;
  section: HubSectionId;
  order: number;
  tabs: readonly HubTabDef[];
  soloFallback?: { whenOnlyPageId: string; targetHubId: string; labelAr?: string; labelEn?: string };
}

export const HUBS: readonly HubDef[] = [
  {
    id: 'home',
    labelAr: 'الرئيسية',
    labelEn: 'Home',
    icon: 'LayoutDashboard',
    section: 'none',
    order: 10,
    tabs: [{ pageId: 'dashboard.home', labelAr: 'الرئيسية', labelEn: 'Home' }],
  },
  {
    id: 'pos',
    labelAr: 'الكاشير',
    labelEn: 'POS',
    icon: 'ShoppingCart',
    section: 'selling',
    order: 10,
    tabs: [{ pageId: 'pos.cashier', labelAr: 'الكاشير', labelEn: 'Cashier' }],
  },
  {
    id: 'tables',
    labelAr: 'الصالة',
    labelEn: 'Tables & Hall',
    icon: 'LayoutGrid',
    section: 'selling',
    order: 20,
    tabs: [
      { pageId: 'tables.hall', labelAr: 'الطاولات', labelEn: 'Tables' },
      { pageId: 'reservations.list', labelAr: 'الحجوزات', labelEn: 'Reservations' },
    ],
  },
  {
    id: 'kitchen',
    labelAr: 'المطبخ',
    labelEn: 'Kitchen',
    icon: 'ChefHat',
    section: 'selling',
    order: 30,
    tabs: [
      { pageId: 'kitchen.orders', labelAr: 'طلبات المطبخ', labelEn: 'Kitchen Orders' },
      { pageId: 'order-display.screen', labelAr: 'شاشة العرض', labelEn: 'Customer Display' },
    ],
  },
  {
    id: 'delivery',
    labelAr: 'التوصيل',
    labelEn: 'Delivery',
    icon: 'Bike',
    section: 'selling',
    order: 35,
    tabs: [
      { pageId: 'delivery.board', labelAr: 'الطلبات', labelEn: 'Orders' },
      { pageId: 'delivery.settlement', labelAr: 'التسوية', labelEn: 'Settlement' },
      { pageId: 'delivery.drivers', labelAr: 'السائقون', labelEn: 'Drivers' },
      { pageId: 'delivery.zones', labelAr: 'المناطق', labelEn: 'Zones' },
    ],
  },
  {
    id: 'shifts',
    labelAr: 'الورديات',
    labelEn: 'Shifts',
    icon: 'History',
    section: 'selling',
    order: 40,
    tabs: [{ pageId: 'pos.shifts', labelAr: 'الورديات', labelEn: 'Shifts' }],
  },
  {
    id: 'sales',
    labelAr: 'المبيعات',
    labelEn: 'Sales',
    icon: 'Receipt',
    section: 'commerce',
    order: 10,
    tabs: [
      { pageId: 'invoices.sales', labelAr: 'الفواتير', labelEn: 'Invoices' },
      { pageId: 'invoices.sales-returns', labelAr: 'المرتجعات', labelEn: 'Returns' },
      { pageId: 'invoices.deleted', labelAr: 'الملغاة', labelEn: 'Deleted' },
    ],
  },
  {
    id: 'purchases',
    labelAr: 'المشتريات',
    labelEn: 'Purchases',
    icon: 'ClipboardList',
    section: 'commerce',
    order: 20,
    tabs: [
      { pageId: 'invoices.purchases', labelAr: 'الفواتير', labelEn: 'Invoices' },
      { pageId: 'invoices.purchase-returns', labelAr: 'المرتجعات', labelEn: 'Returns' },
    ],
  },
  {
    id: 'customers',
    labelAr: 'العملاء',
    labelEn: 'Customers',
    icon: 'Users',
    section: 'commerce',
    order: 30,
    tabs: [
      { pageId: 'basic-data.customers', labelAr: 'الدليل', labelEn: 'Directory' },
      { pageId: 'customers.accounts', labelAr: 'كشف الحساب', labelEn: 'Statements' },
      { pageId: 'customers.receipts', labelAr: 'التحصيل', labelEn: 'Collections' },
      { pageId: 'treasury.installments', labelAr: 'الأقساط', labelEn: 'Installments' },
      {
        pageId: 'customers.pricing',
        labelAr: 'الأسعار الخاصة',
        labelEn: 'Pricing',
        mergedWith: {
          pageId: 'customers.discounts',
          combinedLabelAr: 'أسعار وخصومات',
          combinedLabelEn: 'Pricing & Discounts',
          soloLabelAr: 'الخصومات',
          soloLabelEn: 'Discounts',
        },
      },
    ],
  },
  {
    id: 'suppliers',
    labelAr: 'الموردون',
    labelEn: 'Suppliers',
    icon: 'Truck',
    section: 'commerce',
    order: 40,
    tabs: [
      { pageId: 'basic-data.suppliers', labelAr: 'الدليل', labelEn: 'Directory' },
      { pageId: 'suppliers.accounts', labelAr: 'كشف الحساب', labelEn: 'Statements' },
      { pageId: 'suppliers.payments', labelAr: 'المدفوعات', labelEn: 'Payments' },
      { pageId: 'suppliers.discounts', labelAr: 'الخصومات', labelEn: 'Discounts' },
    ],
  },
  {
    id: 'items',
    labelAr: 'الأصناف',
    labelEn: 'Items',
    icon: 'Package',
    section: 'commerce',
    order: 50,
    tabs: [
      { pageId: 'basic-data.items', labelAr: 'الأصناف', labelEn: 'Items' },
      { pageId: 'basic-data.categories', labelAr: 'الأقسام', labelEn: 'Categories' },
      { pageId: 'modifiers.groups', labelAr: 'الإضافات', labelEn: 'Modifiers' },
      { pageId: 'basic-data.price-lists', labelAr: 'قوائم الأسعار', labelEn: 'Price Lists' },
      { pageId: 'promotions.list', labelAr: 'العروض', labelEn: 'Promotions' },
      { pageId: 'inventory.barcode', labelAr: 'الباركود', labelEn: 'Barcode' },
    ],
  },
  {
    id: 'inventory',
    labelAr: 'المخزون',
    labelEn: 'Inventory',
    icon: 'Archive',
    section: 'commerce',
    order: 60,
    tabs: [
      {
        pageId: 'inventory.balances',
        labelAr: 'الأرصدة',
        labelEn: 'Balances',
        mergedWith: {
          pageId: 'inventory.shortage',
          soloLabelAr: 'النواقص',
          soloLabelEn: 'Shortage',
        },
      },
      { pageId: 'expiry.dates', labelAr: 'الصلاحية', labelEn: 'Expiry' },
      { pageId: 'inventory.movement', labelAr: 'الحركة', labelEn: 'Movement' },
      { pageId: 'inventory.orders', labelAr: 'الأذونات', labelEn: 'Vouchers' },
      { pageId: 'inventory.count', labelAr: 'الجرد', labelEn: 'Stock Count' },
      { pageId: 'basic-data.branches', labelAr: 'المخازن', labelEn: 'Warehouses' },
    ],
  },
  {
    id: 'manufacturing',
    labelAr: 'التصنيع',
    labelEn: 'Manufacturing',
    icon: 'Factory',
    section: 'commerce',
    order: 70,
    tabs: [
      { pageId: 'manufacturing.orders', labelAr: 'أوامر الإنتاج', labelEn: 'Production' },
      { pageId: 'manufacturing.movement', labelAr: 'حركة الخامات', labelEn: 'Stock' },
    ],
  },
  {
    id: 'sales-team',
    labelAr: 'المندوبون',
    labelEn: 'Sales Team',
    icon: 'Target',
    section: 'commerce',
    order: 80,
    soloFallback: { whenOnlyPageId: 'basic-data.agents', targetHubId: 'hr', labelAr: 'المندوبون', labelEn: 'Sales Agents' },
    tabs: [
      { pageId: 'sales-team.dashboard', labelAr: 'المتابعة', labelEn: 'Overview' },
      { pageId: 'basic-data.agents', labelAr: 'الدليل', labelEn: 'Agents' },
      { pageId: 'sales-team.targets', labelAr: 'الأهداف', labelEn: 'Targets' },
      { pageId: 'sales-team.commissions', labelAr: 'العمولات', labelEn: 'Commissions' },
    ],
  },
  {
    id: 'mobile-sales',
    labelAr: 'التوزيع',
    labelEn: 'Mobile Sales',
    icon: 'Car',
    section: 'commerce',
    order: 90,
    tabs: [
      { pageId: 'mobile-sales.operations', labelAr: 'الزيارات', labelEn: 'Visits' },
      { pageId: 'mobile-sales.routes', labelAr: 'خطوط السير', labelEn: 'Routes' },
      { pageId: 'mobile-sales.vehicles', labelAr: 'السيارات', labelEn: 'Vehicles' },
      { pageId: 'mobile-sales.inventory', labelAr: 'مخزون السيارات', labelEn: 'Vehicle Stock' },
      { pageId: 'mobile-sales.settlements', labelAr: 'التسويات', labelEn: 'Settlements' },
    ],
  },
  {
    id: 'treasury',
    labelAr: 'الخزينة والبنوك',
    labelEn: 'Treasury & Banks',
    icon: 'Landmark',
    section: 'finance',
    order: 10,
    tabs: [
      { pageId: 'treasury.cash', labelAr: 'النقدية', labelEn: 'Cash' },
      { pageId: 'treasury.daily', labelAr: 'اليومية', labelEn: 'Daily Cashbook' },
      { pageId: 'treasury.transfers', labelAr: 'التحويلات', labelEn: 'Transfers' },
      { pageId: 'treasury.checks', labelAr: 'الشيكات', labelEn: 'Checks' },
      { pageId: 'basic-data.banks', labelAr: 'البنوك', labelEn: 'Banks' },
      { pageId: 'treasury.bank-statements', labelAr: 'كشف البنك', labelEn: 'Bank Statements' },
      { pageId: 'treasury.reconciliation', labelAr: 'المطابقة', labelEn: 'Reconciliation' },
    ],
  },
  {
    id: 'accounting',
    labelAr: 'المحاسبة',
    labelEn: 'Accounting',
    icon: 'Calculator',
    section: 'finance',
    order: 20,
    tabs: [
      { pageId: 'accounting.journal', labelAr: 'القيود', labelEn: 'Journal' },
      { pageId: 'accounting.ledger', labelAr: 'الأستاذ', labelEn: 'Ledger' },
      { pageId: 'accounting.chart', labelAr: 'دليل الحسابات', labelEn: 'Chart of Accounts' },
      { pageId: 'accounting.cost-centers', labelAr: 'مراكز التكلفة', labelEn: 'Cost Centers' },
      { pageId: 'accounting.fixed-assets', labelAr: 'الأصول الثابتة', labelEn: 'Fixed Assets' },
    ],
  },
  {
    id: 'reports',
    labelAr: 'التقارير',
    labelEn: 'Reports',
    icon: 'BarChart',
    section: 'finance',
    order: 30,
    tabs: [
      { pageId: 'pos.reports', labelAr: 'عام', labelEn: 'General' },
      { pageId: 'invoices.reports', labelAr: 'الفواتير', labelEn: 'Invoices' },
      { pageId: 'inventory.profits', labelAr: 'أرباح الأصناف', labelEn: 'Item Profits' },
      {
        pageId: 'accounting.income-statement',
        labelAr: 'قائمة الدخل',
        labelEn: 'Income Statement',
        mergedWith: {
          pageId: 'treasury.monthly-profits',
          soloLabelAr: 'الأرباح الشهرية',
          soloLabelEn: 'Monthly Profits',
        },
      },
      { pageId: 'accounting.balance-sheet', labelAr: 'الميزانية', labelEn: 'Balance Sheet' },
      { pageId: 'accounting.trial-balance', labelAr: 'ميزان المراجعة', labelEn: 'Trial Balance' },
    ],
  },
  {
    id: 'hr',
    labelAr: 'الموظفون',
    labelEn: 'Employees',
    icon: 'Users',
    section: 'admin',
    order: 10,
    tabs: [
      { pageId: 'hr.employees', labelAr: 'الدليل', labelEn: 'Employees' },
      { pageId: 'hr.attendance', labelAr: 'الحضور', labelEn: 'Attendance' },
      { pageId: 'hr.payroll', labelAr: 'الرواتب', labelEn: 'Payroll' },
      { pageId: 'hr.loans', labelAr: 'السلف', labelEn: 'Loans' },
    ],
  },
  {
    id: 'settings',
    labelAr: 'الإعدادات',
    labelEn: 'Settings',
    icon: 'Settings',
    section: 'admin',
    order: 20,
    tabs: [
      { pageId: 'settings.system', labelAr: 'المنشأة', labelEn: 'System' },
      { pageId: 'settings.users', labelAr: 'المستخدمون', labelEn: 'Users' },
      { pageId: 'settings.import', labelAr: 'الاستيراد', labelEn: 'Import' },
      { pageId: 'settings.backup', labelAr: 'النسخ الاحتياطي', labelEn: 'Backup' },
      { pageId: 'settings.audit', labelAr: 'السجل', labelEn: 'Activity Log' },
      { pageId: 'settings.ai-connect', labelAr: 'الذكاء الاصطناعي', labelEn: 'AI Connect' },
    ],
  },
];

export const HUB_BY_ID: ReadonlyMap<string, HubDef> = new Map(HUBS.map((h) => [h.id, h]));

export const HUB_BY_PAGE_ID: ReadonlyMap<string, HubDef> = new Map(
  HUBS.flatMap((h) =>
    h.tabs.flatMap((t) => {
      const entries: Array<[string, HubDef]> = [[t.pageId, h]];
      if (t.mergedWith) entries.push([t.mergedWith.pageId, h]);
      return entries;
    }),
  ),
);

export interface BuiltHubTab {
  pageId: string;
  coveredPageIds: string[];
  path: string;
  resource: string | null;
  labelAr: string;
  labelEn: string;
  page: PageDef & { moduleId: string };
  extraPages?: Array<{
    pageId: string;
    path: string;
    labelAr: string;
    labelEn: string;
    page: PageDef & { moduleId: string };
  }>;
}

export interface BuiltHub {
  id: string;
  labelAr: string;
  labelEn: string;
  icon: string;
  section: HubSectionId;
  order: number;
  tabs: BuiltHubTab[];
  showTabs: boolean;
  defaultPath: string;
}

function toBuiltTab(tab: HubTabDef, page: PageDef & { moduleId: string }): BuiltHubTab {
  return {
    pageId: tab.pageId,
    coveredPageIds: [tab.pageId],
    path: page.path,
    resource: page.resource,
    labelAr: tab.labelAr,
    labelEn: tab.labelEn,
    page,
  };
}

function finalizeHub(def: HubDef, tabs: BuiltHubTab[]): BuiltHub {
  const showTabs = tabs.length > 1;
  return {
    id: def.id,
    labelAr: showTabs ? def.labelAr : tabs[0].page.labelAr,
    labelEn: showTabs ? def.labelEn : tabs[0].page.labelEn,
    icon: def.icon,
    section: def.section,
    order: def.order,
    tabs,
    showTabs,
    defaultPath: tabs[0].path,
  };
}

/** Build the visible hubs and their accessible tabs for the current user/tenant context. */
export function buildHubs(
  ctx: AccessContext,
  opts?: { isWeb?: boolean },
): BuiltHub[] {
  const tabsByHubId = new Map<string, BuiltHubTab[]>();
  for (const hub of HUBS) {
    const visibleTabs: BuiltHubTab[] = [];
    for (const tab of hub.tabs) {
      const pg = PAGE_BY_ID.get(tab.pageId);
      const canPrimary = Boolean(pg && (opts?.isWeb !== false || !pg.webOnly) && canAccessPath(ctx, pg.path));
      const secPg = tab.mergedWith ? PAGE_BY_ID.get(tab.mergedWith.pageId) : undefined;
      const canSecondary = Boolean(secPg && (opts?.isWeb !== false || !secPg.webOnly) && canAccessPath(ctx, secPg.path));

      if (!canPrimary && !canSecondary) continue;

      if (canPrimary && canSecondary && pg && secPg && tab.mergedWith) {
        visibleTabs.push({
          pageId: tab.pageId,
          coveredPageIds: [pg.id, secPg.id],
          path: pg.path,
          resource: pg.resource,
          labelAr: tab.mergedWith.combinedLabelAr ?? tab.labelAr,
          labelEn: tab.mergedWith.combinedLabelEn ?? tab.labelEn,
          page: pg,
          extraPages: [
            {
              pageId: secPg.id,
              path: secPg.path,
              labelAr: tab.mergedWith.soloLabelAr,
              labelEn: tab.mergedWith.soloLabelEn,
              page: secPg,
            },
          ],
        });
      } else if (canPrimary && pg) {
        visibleTabs.push(toBuiltTab(tab, pg));
      } else if (canSecondary && secPg && tab.mergedWith) {
        visibleTabs.push({
          pageId: secPg.id,
          coveredPageIds: [secPg.id],
          path: secPg.path,
          resource: secPg.resource,
          labelAr: tab.mergedWith.soloLabelAr,
          labelEn: tab.mergedWith.soloLabelEn,
          page: secPg,
        });
      }
    }
    tabsByHubId.set(hub.id, visibleTabs);
  }

  for (const hub of HUBS) {
    if (!hub.soloFallback) continue;
    const tabs = tabsByHubId.get(hub.id);
    if (!tabs || tabs.length !== 1 || tabs[0].pageId !== hub.soloFallback.whenOnlyPageId) continue;
    const targetTabs = tabsByHubId.get(hub.soloFallback.targetHubId);
    if (!targetTabs || targetTabs.length === 0) continue;
    targetTabs.push({
      ...tabs[0],
      labelAr: hub.soloFallback.labelAr ?? tabs[0].labelAr,
      labelEn: hub.soloFallback.labelEn ?? tabs[0].labelEn,
    });
    tabsByHubId.set(hub.id, []);
  }

  const built: BuiltHub[] = [];
  for (const hub of HUBS) {
    const tabs = tabsByHubId.get(hub.id);
    if (!tabs || tabs.length === 0) continue;
    built.push(finalizeHub(hub, tabs));
  }

  return built.sort(
    (a, b) => HUB_SECTIONS[a.section].order - HUB_SECTIONS[b.section].order || a.order - b.order,
  );
}

/** Maps hidden legacy/overview pages to their owning hub for sidebar highlighting ONLY (no aliasOf). */
export const HIDDEN_PAGE_HUB_MAP: ReadonlyMap<string, string> = new Map([
  ['inventory.warehouses', 'inventory'],
  ['reports.main', 'reports'],
]);

/** Resolve the owning hub for a route path (following aliases; never uses startsWith). */
export function findHubForPath(pathname: string, hubs?: readonly BuiltHub[]): BuiltHub | undefined {
  const pg = findPage(pathname);
  if (!pg) return undefined;
  const targetId = pg.aliasOf ?? pg.id;
  const mappedHiddenHubId = HIDDEN_PAGE_HUB_MAP.get(targetId);
  if (hubs) {
    if (mappedHiddenHubId) return hubs.find((h) => h.id === mappedHiddenHubId);
    return hubs.find((h) => h.tabs.some((t) => t.coveredPageIds.includes(targetId)));
  }
  const def = mappedHiddenHubId ? HUB_BY_ID.get(mappedHiddenHubId) : HUB_BY_PAGE_ID.get(targetId);
  if (!def) return undefined;
  const tabs = def.tabs
    .map((t) => {
      const page = PAGE_BY_ID.get(t.pageId);
      return page ? toBuiltTab(t, page) : null;
    })
    .filter((t): t is BuiltHubTab => t !== null);
  if (tabs.length === 0) return undefined;
  return finalizeHub(def, tabs);
}

/** Resolve tabs to display in HubTabs for the current path (e.g. /warehouses for roles without branches). */
export function resolveHubTabsForPath(hub: BuiltHub | undefined, pathname: string): readonly BuiltHubTab[] {
  if (!hub) return [];
  const pg = findPage(pathname);
  const activeId = pg ? (pg.aliasOf ?? pg.id) : null;
  if (
    activeId === 'inventory.warehouses' &&
    hub.id === 'inventory' &&
    !hub.tabs.some(
      (t) => t.coveredPageIds.includes('basic-data.branches') || t.coveredPageIds.includes('inventory.warehouses'),
    )
  ) {
    const whPg = PAGE_BY_ID.get('inventory.warehouses');
    if (whPg) {
      return [
        ...hub.tabs,
        {
          pageId: whPg.id,
          coveredPageIds: [whPg.id],
          path: whPg.path,
          resource: whPg.resource,
          labelAr: 'المخازن',
          labelEn: 'Warehouses',
          page: whPg,
        },
      ];
    }
  }
  return hub.tabs;
}

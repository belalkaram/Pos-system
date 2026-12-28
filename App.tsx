
import React from 'react';
import { HashRouter as Router, Routes, Route, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { DataProvider } from './context/DataContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastContainer } from './components/ui/ToastContainer';
import { DialogContainer } from './components/ui/DialogContainer';
import Layout from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DocumentViewer } from './components/DocumentViewer';
import { UserRole } from './types';
import { ROUTE_GROUPS, ROLE_HOME, isRoleAllowed } from './security/routeGuard';
import { usePermissions } from './security/usePermissions';
import { WebSessionGate } from './components/web/WebSessionGate';
import { isWebRuntime } from './services/web/runtime';

// صفحة الدخول
import Login from './pages/Login';

// Dashboard
const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const Presentation = React.lazy(() => import('./pages/Presentation'));

// ============================================
// 1. البيانات الأساسية (Basic Data)
// ============================================
const PlaceholderPage = React.lazy(() => import('./components/PlaceholderPage'));
const Reservations = React.lazy(() => import('./pages/Reservations'));
const DeliveryBoard = React.lazy(() => import('./pages/Delivery/DeliveryBoard'));
const DriverSettlement = React.lazy(() => import('./pages/Delivery/DriverSettlement'));
const Drivers = React.lazy(() => import('./pages/Delivery/Drivers'));
const Zones = React.lazy(() => import('./pages/Delivery/Zones'));
const CustomersSetup = React.lazy(() => import('./pages/BasicData/CustomersSetup'));
const SuppliersSetup = React.lazy(() => import('./pages/BasicData/SuppliersSetup'));
const BranchesWarehouses = React.lazy(() => import('./pages/BasicData/BranchesWarehouses'));
const Categories = React.lazy(() => import('./pages/Categories'));
const Menu = React.lazy(() => import('./pages/Menu'));
const PriceLists = React.lazy(() => import('./pages/BasicData/PriceLists'));
const Banks = React.lazy(() => import('./pages/BasicData/Banks'));
const Agents = React.lazy(() => import('./pages/BasicData/Agents'));
const Modifiers = React.lazy(() => import('./pages/BasicData/Modifiers'));

// ============================================
// 2. إدارة العملاء (Customer Management)
// ============================================
const CustomerReceipts = React.lazy(() => import('./pages/CustomerManagement/Receipts'));
const CustomerAccounts = React.lazy(() => import('./pages/CustomerManagement/Accounts'));
const CustomerPricing = React.lazy(() => import('./pages/CustomerManagement/Pricing'));
const AllowedDiscounts = React.lazy(() => import('./pages/CustomerManagement/Discounts'));

// ============================================
// 3. إدارة الموردين (Supplier Management)
// ============================================
const SupplierPayments = React.lazy(() => import('./pages/SupplierManagement/Payments'));
const SupplierAccountsNew = React.lazy(() => import('./pages/SupplierManagement/Accounts'));
const EarnedDiscounts = React.lazy(() => import('./pages/SupplierManagement/Discounts'));

// ============================================
// 4. الفواتير (Invoices)
// ============================================
const Sales = React.lazy(() => import('./pages/Sales'));
const Purchases = React.lazy(() => import('./pages/Purchases'));
const SalesReturns = React.lazy(() => import('./pages/Invoices/SalesReturns'));
const PurchaseReturns = React.lazy(() => import('./pages/Invoices/PurchaseReturns'));
const InvoiceReports = React.lazy(() => import('./pages/Invoices/InvoiceReports'));
const DeletedInvoices = React.lazy(() => import('./pages/Invoices/DeletedInvoices'));

// ============================================
// 5. المخزون (Inventory)
// ============================================
const Inventory = React.lazy(() => import('./pages/Inventory'));
const StockMovement = React.lazy(() => import('./pages/Inventory/StockMovement'));
const StockOrders = React.lazy(() => import('./pages/Inventory/StockOrders'));
const StockCount = React.lazy(() => import('./pages/Inventory/StockCount'));
const StockShortage = React.lazy(() => import('./pages/Inventory/StockShortage'));
const PrintBarcode = React.lazy(() => import('./pages/Inventory/PrintBarcode'));
const ItemProfits = React.lazy(() => import('./pages/Inventory/ItemProfits'));

// ============================================
// 6. التصنيع (Manufacturing)
// ============================================
const ManufacturingOrders = React.lazy(() => import('./pages/Manufacturing/Orders'));
const ManufacturingMovement = React.lazy(() => import('./pages/Manufacturing/Movement'));

// ============================================
// 7. فريق المبيعات (Sales Team)
// ============================================
const SalesTeamDashboard = React.lazy(() => import('./pages/SalesTeam/Dashboard'));
const AgentTargets = React.lazy(() => import('./pages/SalesTeam/Targets'));
const Commissions = React.lazy(() => import('./pages/SalesTeam/Commissions'));

// ============================================
// 8. الخزينة والبنوك (Treasury & Banks)
// ============================================
const CashManagement = React.lazy(() => import('./pages/TreasuryBanks/CashManagement'));
const DailyJournal = React.lazy(() => import('./pages/TreasuryBanks/DailyJournal'));
const MonthlyProfits = React.lazy(() => import('./pages/TreasuryBanks/MonthlyProfits'));
const Installments = React.lazy(() => import('./pages/TreasuryBanks/Installments'));
const Transfers = React.lazy(() => import('./pages/TreasuryBanks/Transfers'));
const BankStatements = React.lazy(() => import('./pages/TreasuryBanks/BankStatements'));
const BankReconciliation = React.lazy(() => import('./pages/TreasuryBanks/Reconciliation'));
const CheckManagement = React.lazy(() => import('./pages/TreasuryBanks/Checks'));

// ============================================
// 9. الحسابات العامة (Accounting)
// ============================================
const ChartOfAccounts = React.lazy(() => import('./pages/Accounting/ChartOfAccounts'));
const JournalEntries = React.lazy(() => import('./pages/Accounting/JournalEntries'));
const GeneralLedger = React.lazy(() => import('./pages/Accounting/GeneralLedger'));
const CostCenters = React.lazy(() => import('./pages/Accounting/CostCenters'));
const FixedAssets = React.lazy(() => import('./pages/Accounting/FixedAssets'));
const TrialBalance = React.lazy(() => import('./pages/Accounting/TrialBalance'));
const BalanceSheet = React.lazy(() => import('./pages/Accounting/BalanceSheet'));
const IncomeStatement = React.lazy(() => import('./pages/Accounting/IncomeStatement'));

// ============================================
// 10. الموارد البشرية (Human Resources)
// ============================================
const Employees = React.lazy(() => import('./pages/Employees'));
const Attendance = React.lazy(() => import('./pages/HumanResources/Attendance'));
const Payroll = React.lazy(() => import('./pages/HumanResources/Payroll'));
const Loans = React.lazy(() => import('./pages/HumanResources/Loans'));

// ============================================
// 11. المبيعات المتنقلة (Mobile Sales)
// ============================================
const Vehicles = React.lazy(() => import('./pages/MobileSales/Vehicles'));
const VehicleInventory = React.lazy(() => import('./pages/MobileSales/Inventory'));
const Operations = React.lazy(() => import('./pages/MobileSales/Operations'));
const MobileRoutes = React.lazy(() => import('./pages/MobileSales/Routes'));
const Settlements = React.lazy(() => import('./pages/MobileSales/Settlements'));

// ============================================
// 12. نقطة البيع (POS)
// ============================================
const POS = React.lazy(() => import('./pages/POS'));
const Kitchen = React.lazy(() => import('./pages/Kitchen'));
const Tables = React.lazy(() => import('./pages/Tables'));
const Shifts = React.lazy(() => import('./pages/Shifts'));
const Reports = React.lazy(() => import('./pages/Reports'));
const OrderDisplay = React.lazy(() => import('./pages/POS/OrderDisplay'));

// ============================================
// 13. الإعدادات (Settings)
// ============================================
const UserManagement = React.lazy(() => import('./pages/Settings/UserManagement'));
const SystemSettings = React.lazy(() => import('./pages/Settings/SystemSettings'));
const ImportData = React.lazy(() => import('./pages/Settings/ImportData'));
const AuditLog = React.lazy(() => import('./pages/Settings/AuditLog'));
const Backup = React.lazy(() => import('./pages/Settings/Backup'));
// web (multi-tenant API): real users/roles/branches and audit log instead of the desktop screens
const AccessControl = React.lazy(() => import('./pages/Settings/AccessControl'));
const AiConnect = React.lazy(() => import('./pages/Settings/AiConnect'));
const ConnectAuthorize = React.lazy(() => import('./pages/ConnectAuthorize'));
const CustomersWeb = React.lazy(() => import('./pages/BasicData/CustomersWeb'));
const ItemsWeb = React.lazy(() => import('./pages/BasicData/CatalogWeb').then((m) => ({ default: m.ItemsWeb })));
const CategoriesWeb = React.lazy(() => import('./pages/BasicData/CatalogWeb').then((m) => ({ default: m.CategoriesWeb })));
const PromotionsWeb = React.lazy(() => import('./pages/BasicData/CatalogWeb').then((m) => ({ default: m.PromotionsWeb })));
const ExpiryWeb = React.lazy(() => import('./pages/BasicData/CatalogWeb').then((m) => ({ default: m.ExpiryWeb })));
const SuppliersWeb = React.lazy(() => import('./pages/BasicData/CatalogWeb').then((m) => ({ default: m.SuppliersWeb })));
/** Item card: supermarkets get the typed screen (barcode, scale PLU, weight); restaurants and cafes keep the
 *  menu card with variants, add-ons, images and recipes. Both write the same items table (migration 0005). */
const ItemsRoute: React.FC = () => {
  const { tenant } = useAuth();
  return isWebRuntime() && tenant?.vertical === 'supermarket' ? <ItemsWeb /> : <Menu />;
};
const CategoriesRoute: React.FC = () => (isWebRuntime() ? <CategoriesWeb /> : <Categories />);
const LegacyTreasuryRoute: React.FC = () => {
  const { userRole } = useAuth();
  const perms = usePermissions();
  if (userRole === 'cashier' || (!perms.canAccessPath('/treasury/cash') && perms.canAccessPath('/pos/shifts'))) {
    return <Navigate to="/pos/shifts" replace />;
  }
  return <CashManagement />;
};
const WebAuditLog = React.lazy(() => import('./pages/Settings/WebAuditLog'));
const PlatformApp = React.lazy(() => import('./pages/platform/PlatformApp'));
const DemoLoginPage = React.lazy(() => import('./pages/DemoLogin'));

interface ProtectedRouteProps {
  allowedRoles?: readonly UserRole[];
  /** Outermost guard only: mounts DataProvider after login (db IPC requires a session). */
  withData?: boolean;
}

const ProtectedRoute = ({ allowedRoles, withData }: ProtectedRouteProps) => {
  const { isAuthenticated, userRole, isLoading, mustChangePassword, access, isWeb } = useAuth();
  const perms = usePermissions();
  const { pathname } = useLocation();

  if (isLoading) {
    return <div className="min-h-dvh flex items-center justify-center bg-background text-secondary font-cairo">...</div>;
  }

  if (!isAuthenticated || mustChangePassword) {
    return <Navigate to="/login" replace />;
  }

  // web: the server's permissions + enabled modules decide (same engine the API enforces with);
  // desktop: legacy roles (proved equivalent by tests/platform-tenancy-nav.test.ts)
  if (access) {
    if (allowedRoles && !perms.canAccessPath(pathname)) {
      if (perms.isPageDisabledForTenant(pathname)) {
        return <FeatureDisabledPage homePath={perms.homePath} />;
      }
      return (perms.homePath === pathname || !perms.canAccessPath(perms.homePath))
        ? <NoAccess />
        : <Navigate to={perms.homePath} replace />;
    }
  } else if (!isRoleAllowed(userRole, allowedRoles)) {
    const home = userRole ? ROLE_HOME[userRole] : '/login';
    return <Navigate to={home} replace />;
  }

  // DataProvider loads/saves via IPC, which the main process only allows for a logged-in session.
  // Mounting it here (and not above the router) prevents a pre-login load/save of stale data.
  if (!withData) return <Outlet />;
  return isWeb
    ? <WebSessionGate><DataProvider><Outlet /></DataProvider></WebSessionGate>
    : <DataProvider><Outlet /></DataProvider>;
};

const FeatureDisabledPage = ({ homePath }: { homePath: string }) => {
  const { language } = useLanguage();
  const navigate = useNavigate();
  const ar = language === 'ar';
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 bg-background text-secondary font-cairo p-6 text-center">
      <p className="text-textPrimary font-black text-lg">
        {ar ? 'القسم غير مفعّل لمتجرك' : 'This section is not enabled for your store'}
      </p>
      <p className="text-sm max-w-md">
        {ar ? 'هذا القسم غير متاح حالياً في إعدادات متجرك.' : 'This section is currently unavailable in your store settings.'}
      </p>
      <button
        type="button"
        onClick={() => navigate(homePath, { replace: true })}
        className="mt-2 bg-primary text-background px-6 py-2.5 rounded-2xl font-black text-sm hover:opacity-90 transition-all"
      >
        {ar ? 'العودة للرئيسية' : 'Back to Home'}
      </button>
    </div>
  );
};

const NoAccess = () => {
  const { language } = useLanguage();
  const { logout } = useAuth();
  const ar = language === 'ar';
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center gap-4 bg-background text-secondary font-cairo p-6 text-center">
      <p className="text-textPrimary font-black text-lg">
        {ar ? 'لا توجد شاشات متاحة لحسابك' : 'No screens available for your account'}
      </p>
      <p className="text-sm max-w-md">
        {ar ? 'اطلب من مدير المتجر منحك الصلاحيات المناسبة.' : 'Ask your store manager to grant you the appropriate permissions.'}
      </p>
      <button
        type="button"
        onClick={() => logout()}
        className="mt-2 bg-primary text-background px-6 py-2.5 rounded-2xl font-black text-sm hover:opacity-90 transition-all"
      >
        {ar ? 'تسجيل الخروج / Sign Out' : 'Sign Out / تسجيل الخروج'}
      </button>
    </div>
  );
};

const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <LanguageProvider>
          <>
            <Router>
              <React.Suspense fallback={<div className="p-5 text-center text-secondary font-cairo">...</div>}>
              <Routes>
                <Route path="/login" element={<Login />} />
                {/* demo accounts per module: dev shows the local accounts incl. Super Admin, production only the public sample stores (pages/demoPublic.ts) */}
                <Route path="/login/demo" element={<DemoLoginPage />} />
                {/* Super Admin console (web): own login + session, outside the store's routes */}
                <Route path="/platform/*" element={isWebRuntime() ? <PlatformApp /> : <Navigate to="/login" replace />} />

                {/* customer-facing order screen: outside the data provider, its display user may read nothing else */}
                <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.pos} />}>
                  <Route path="/pos/display" element={isWebRuntime() ? <OrderDisplay /> : <PlaceholderPage titleAr="شاشة عرض الطلبات" titleEn="Order Display" descriptionAr="متاحة في نسخة الويب المتصلة بالسيرفر" descriptionEn="Available in the web (server) edition" />} />
                </Route>

                <Route element={<ProtectedRoute withData />}>
                  {/* Cashier screen: full window, outside the system layout */}
                  <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.pos} />}>
                    <Route path="/pos" element={<><ErrorBoundary resetKey="/pos"><POS /></ErrorBoundary><DocumentViewer /></>} />
                  </Route>

                  <Route path="/" element={<Layout />}>

                    {/* Dashboard الرئيسي */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.dashboard} />}>
                      <Route index element={<Dashboard />} />
                    </Route>

                    {/* صفحة العرض التقديمي */}
                    <Route path="presentation" element={<Presentation />} />

                    {/* ======================================== */}
                    {/* 1. البيانات الأساسية (Basic Data) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.basicData} />}>
                      <Route path="basic-data/customers" element={isWebRuntime() ? <CustomersWeb /> : <CustomersSetup />} />
                      <Route path="basic-data/suppliers" element={isWebRuntime() ? <SuppliersWeb /> : <SuppliersSetup />} />
                      <Route path="basic-data/branches" element={<BranchesWarehouses />} />
                      <Route path="basic-data/categories" element={<CategoriesRoute />} />
                      <Route path="basic-data/items" element={<ItemsRoute />} />
                      <Route path="basic-data/price-lists" element={<PriceLists />} />
                      <Route path="basic-data/banks" element={<Banks />} />
                      <Route path="basic-data/agents" element={<Agents />} />
                      <Route path="basic-data/modifiers" element={isWebRuntime() ? <Modifiers /> : <PlaceholderPage titleAr="مجموعات الإضافات" titleEn="Modifier Groups" descriptionAr="متاحة في نسخة الويب المتصلة بالسيرفر" descriptionEn="Available in the web (server) edition" />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 2. إدارة العملاء (Customer Management) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.customers} />}>
                      <Route path="customers/receipts" element={<CustomerReceipts />} />
                      <Route path="customers/accounts" element={<CustomerAccounts />} />
                      <Route path="customers/pricing" element={<CustomerPricing />} />
                      <Route path="customers/discounts" element={<AllowedDiscounts />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 3. إدارة الموردين (Supplier Management) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.suppliers} />}>
                      <Route path="suppliers/payments" element={<SupplierPayments />} />
                      <Route path="suppliers/accounts" element={<SupplierAccountsNew />} />
                      <Route path="suppliers/discounts" element={<EarnedDiscounts />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 4. الفواتير (Invoices) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.invoices} />}>
                      <Route path="invoices/sales" element={<Sales />} />
                      <Route path="invoices/purchases" element={<Purchases />} />
                      <Route path="invoices/sales-returns" element={<SalesReturns />} />
                      <Route path="invoices/purchase-returns" element={<PurchaseReturns />} />
                      <Route path="invoices/reports" element={<InvoiceReports />} />
                      <Route path="invoices/deleted" element={<DeletedInvoices />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 5. المخزون (Inventory) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.inventory} />}>
                      <Route path="inventory/balances" element={<Inventory />} />
                      <Route path="inventory/movement" element={<StockMovement />} />
                      <Route path="inventory/orders" element={<StockOrders />} />
                      <Route path="inventory/count" element={<StockCount />} />
                      <Route path="inventory/shortage" element={<StockShortage />} />
                      <Route path="inventory/barcode" element={<PrintBarcode />} />
                      <Route path="inventory/profits" element={<ItemProfits />} />
                      <Route path="inventory/expiry" element={isWebRuntime() ? <ExpiryWeb /> : <PlaceholderPage titleAr="تواريخ الصلاحية" titleEn="Expiry Dates" descriptionAr="متاحة في نسخة الويب المتصلة بالسيرفر" descriptionEn="Available in the web (server) edition" />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 6. التصنيع (Manufacturing) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.manufacturing} />}>
                      {/* recipes live on the items (basic-data/items); the old BOM page is retired */}
                      <Route path="manufacturing/bom" element={<Navigate to="/basic-data/items" replace />} />
                      <Route path="manufacturing/orders" element={<ManufacturingOrders />} />
                      <Route path="manufacturing/movement" element={<ManufacturingMovement />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 7. فريق المبيعات (Sales Team) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.salesTeam} />}>
                      <Route path="sales-team/dashboard" element={<SalesTeamDashboard />} />
                      <Route path="sales-team/targets" element={<AgentTargets />} />
                      <Route path="sales-team/commissions" element={<Commissions />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 8. الخزينة والبنوك (Treasury & Banks) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.treasury} />}>
                      <Route path="treasury/cash" element={<CashManagement />} />
                      <Route path="treasury/daily" element={<DailyJournal />} />
                      <Route path="treasury/monthly-profits" element={<MonthlyProfits />} />
                      <Route path="treasury/installments" element={<Installments />} />
                      <Route path="treasury/transfers" element={<Transfers />} />
                      <Route path="treasury/bank-statements" element={<BankStatements />} />
                      <Route path="treasury/reconciliation" element={<BankReconciliation />} />
                      <Route path="treasury/checks" element={<CheckManagement />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 9. الحسابات العامة (Accounting) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.accounting} />}>
                      <Route path="accounting/chart" element={<ChartOfAccounts />} />
                      <Route path="accounting/journal" element={<JournalEntries />} />
                      <Route path="accounting/ledger" element={<GeneralLedger />} />
                      <Route path="accounting/cost-centers" element={<CostCenters />} />
                      <Route path="accounting/fixed-assets" element={<FixedAssets />} />
                      <Route path="accounting/trial-balance" element={<TrialBalance />} />
                      <Route path="accounting/balance-sheet" element={<BalanceSheet />} />
                      <Route path="accounting/income-statement" element={<IncomeStatement />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 10. الموارد البشرية (Human Resources) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.hr} />}>
                      <Route path="hr/employees" element={<Employees />} />
                      <Route path="hr/attendance" element={<Attendance />} />
                      <Route path="hr/payroll" element={<Payroll />} />
                      <Route path="hr/loans" element={<Loans />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 11. المبيعات المتنقلة (Mobile Sales) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.mobileSales} />}>
                      <Route path="mobile-sales/vehicles" element={<Vehicles />} />
                      <Route path="mobile-sales/inventory" element={<VehicleInventory />} />
                      <Route path="mobile-sales/operations" element={<Operations />} />
                      <Route path="mobile-sales/routes" element={<MobileRoutes />} />
                      <Route path="mobile-sales/settlements" element={<Settlements />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 12. نقطة البيع (POS) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.pos} />}>
                      {([['delivery', DeliveryBoard, 'التوصيل', 'Delivery'], ['delivery/settlement', DriverSettlement, 'تسوية السائقين', 'Driver Settlement'],
                        ['delivery/drivers', Drivers, 'السائقون', 'Drivers'], ['delivery/zones', Zones, 'مناطق التوصيل', 'Delivery Zones']] as const).map(([path, Page, titleAr, titleEn]) => (
                        <Route key={path} path={path} element={isWebRuntime() ? <Page /> : <PlaceholderPage titleAr={titleAr} titleEn={titleEn} descriptionAr="متاحة في نسخة الويب المتصلة بالسيرفر" descriptionEn="Available in the web (server) edition" />} />
                      ))}
                      <Route path="pos/tables" element={<Tables />} />
                      <Route path="pos/reservations" element={isWebRuntime() ? <Reservations /> : <PlaceholderPage titleAr="الحجوزات" titleEn="Reservations" descriptionAr="متاحة في نسخة الويب المتصلة بالسيرفر" descriptionEn="Available in the web (server) edition" />} />
                      <Route path="pos/shifts" element={<Shifts />} />
                      <Route path="pos/reports" element={<Reports />} />
                      <Route path="pos/promotions" element={isWebRuntime() ? <PromotionsWeb /> : <PlaceholderPage titleAr="العروض والخصومات" titleEn="Promotions" descriptionAr="متاحة في نسخة الويب المتصلة بالسيرفر" descriptionEn="Available in the web (server) edition" />} />
                    </Route>

                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.kitchen} />}>
                      <Route path="pos/kitchen" element={<Kitchen />} />
                      <Route path="kitchen" element={<Kitchen />} />
                    </Route>

                    {/* ======================================== */}
                    {/* 13. الإعدادات (Settings) */}
                    {/* ======================================== */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.settings} />}>
                      <Route path="settings/users" element={isWebRuntime() ? <AccessControl /> : <UserManagement />} />
                      <Route path="settings/system" element={<SystemSettings />} />
                      <Route path="settings/import" element={<ImportData />} />
                      <Route path="settings/audit" element={isWebRuntime() ? <WebAuditLog /> : <AuditLog />} />
                      <Route path="settings/backup" element={<Backup />} />
                      <Route path="settings/ai-connect" element={isWebRuntime() ? <AiConnect /> : <PlaceholderPage titleAr="الربط بالذكاء الاصطناعي" titleEn="AI Connect" descriptionAr="متاحة في نسخة الويب المتصلة بالسيرفر" descriptionEn="Available in the web (server) edition" />} />
                    </Route>

                    {/* المسارات القديمة للتوافق — كلها محمية بنفس صلاحيات نظيراتها */}
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.basicData} />}>
                      <Route path="menu" element={<ItemsRoute />} />
                      <Route path="categories" element={<CategoriesRoute />} />
                    </Route>
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.inventory} />}>
                      <Route path="inventory" element={<Inventory />} />
                      <Route path="warehouses" element={<BranchesWarehouses />} />
                    </Route>
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.invoices} />}>
                      <Route path="sales" element={<Sales />} />
                      <Route path="purchases" element={<Purchases />} />
                    </Route>
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.treasury} />}>
                      <Route path="treasury" element={<LegacyTreasuryRoute />} />
                    </Route>
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.hr} />}>
                      <Route path="employees" element={<Employees />} />
                    </Route>
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.reports} />}>
                      <Route path="reports" element={<Reports />} />
                    </Route>
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.settings} />}>
                      <Route path="settings" element={<SystemSettings />} />
                    </Route>
                    <Route element={<ProtectedRoute allowedRoles={ROUTE_GROUPS.pos} />}>
                      <Route path="tables" element={<Tables />} />
                      <Route path="shifts" element={<Shifts />} />
                    </Route>

                  </Route>
                </Route>

                {/* Super Admin Routes */}
                <Route path="/super-admin/*" element={<Navigate to={isWebRuntime() ? '/platform' : '/'} replace />} />
                <Route path="/connect/authorize" element={<ConnectAuthorize />} />

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              </React.Suspense>
            </Router>
            <ToastContainer />
            <DialogContainer />
          </>
        </LanguageProvider>
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;

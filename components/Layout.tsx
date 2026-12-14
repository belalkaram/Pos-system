
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, ShoppingCart, Archive, Users, Settings,
  LogOut, Menu as MenuIcon, FileText, BarChart3, UtensilsCrossed,
  Truck, Landmark, Wallet, Warehouse, Bell, X, Trash, Grid, Info as InfoIcon,
  PanelLeftClose, PanelLeft, ShieldCheck, ChefHat, LayoutGrid, Search, Command,
  ChevronLeft, ChevronDown, History, Sun, Moon, BookOpen, Factory,
  UserCheck, Receipt, Building2, Calculator, Car, CreditCard, Package,
  ClipboardList, Target, TrendingUp, Banknote, FileSpreadsheet, UserCog,
  Clock, DollarSign, Route, BarChart, Database, Shield, HardDrive
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useData } from '../context/DataContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { UserRole } from '../types';
import { ErrorBoundary } from './ErrorBoundary';
import { DocumentViewer } from './DocumentViewer';
import { usePermissions } from '../security/usePermissions';
import { isWebRuntime } from '../services/web/runtime';

// تعريف هيكل القائمة الجانبية - 13 قسم رئيسي
interface SubMenuItem {
  path: string;
  labelAr: string;
  labelEn: string;
  icon: any;
}

interface MenuItem {
  id: string;
  labelAr: string;
  labelEn: string;
  icon: any;
  path?: string;
  subItems?: SubMenuItem[];
}

interface MenuGroup {
  id: string;
  labelAr?: string;
  labelEn?: string;
  items: MenuItem[];
}

// تقسيم القوائم إلى مجموعات منطقية
const MENU_GROUPS: MenuGroup[] = [
  // المجموعة 1: لوحة التحكم
  {
    id: 'main',
    items: [
      {
        id: 'dashboard',
        labelAr: 'لوحة التحكم',
        labelEn: 'Dashboard',
        icon: LayoutDashboard,
        path: '/'
      },
      {
        id: 'presentation',
        labelAr: 'عن النظام',
        labelEn: 'About System',
        icon: InfoIcon,
        path: '/presentation'
      },
    ]
  },
  // المجموعة 2: البيانات الأساسية
  {
    id: 'basic',
    labelAr: 'التأسيس والإعداد',
    labelEn: 'Setup & Master Data',
    items: [
      {
        id: 'basic-data',
        labelAr: 'البيانات الأساسية',
        labelEn: 'Basic Data',
        icon: Database,
        subItems: [
          { path: '/basic-data/customers', labelAr: 'دليل العملاء', labelEn: 'Customers Directory', icon: Users },
          { path: '/basic-data/suppliers', labelAr: 'دليل الموردين', labelEn: 'Suppliers Directory', icon: Truck },
          { path: '/basic-data/branches', labelAr: 'الفروع والمخازن', labelEn: 'Branches & Warehouses', icon: Building2 },
          { path: '/basic-data/categories', labelAr: 'أقسام وفئات الأصناف', labelEn: 'Categories', icon: Grid },
          { path: '/basic-data/items', labelAr: 'قائمة الأصناف', labelEn: 'Items List', icon: Package },
          { path: '/basic-data/price-lists', labelAr: 'قوائم الأسعار', labelEn: 'Price Lists', icon: FileText },
          { path: '/basic-data/banks', labelAr: 'الحسابات البنكية', labelEn: 'Bank Accounts', icon: Landmark },
          { path: '/basic-data/agents', labelAr: 'مندوبو المبيعات', labelEn: 'Sales Agents', icon: UserCheck },
        ]
      },
    ]
  },
  // المجموعة 3: العمليات التجارية
  {
    id: 'operations',
    labelAr: 'العمليات التجارية',
    labelEn: 'Business Operations',
    items: [
      {
        id: 'customers',
        labelAr: 'إدارة العملاء',
        labelEn: 'Customers',
        icon: Wallet,
        subItems: [
          { path: '/customers/receipts', labelAr: 'تحصيلات العملاء', labelEn: 'Customer Collections', icon: Receipt },
          { path: '/customers/accounts', labelAr: 'كشف حساب العملاء', labelEn: 'Customer Statements', icon: FileSpreadsheet },
          { path: '/customers/pricing', labelAr: 'أسعار خاصة للعملاء', labelEn: 'Customer Pricing', icon: DollarSign },
          { path: '/customers/discounts', labelAr: 'خصومات العملاء', labelEn: 'Customer Discounts', icon: TrendingUp },
        ]
      },
      {
        id: 'suppliers',
        labelAr: 'إدارة الموردين',
        labelEn: 'Suppliers',
        icon: Truck,
        subItems: [
          { path: '/suppliers/payments', labelAr: 'مدفوعات الموردين', labelEn: 'Supplier Payments', icon: CreditCard },
          { path: '/suppliers/accounts', labelAr: 'كشف حساب الموردين', labelEn: 'Supplier Statements', icon: FileSpreadsheet },
          { path: '/suppliers/discounts', labelAr: 'خصومات الموردين', labelEn: 'Supplier Discounts', icon: TrendingUp },
        ]
      },
      {
        id: 'invoices',
        labelAr: 'الفواتير',
        labelEn: 'Invoices',
        icon: Receipt,
        subItems: [
          { path: '/invoices/sales', labelAr: 'فواتير المبيعات', labelEn: 'Sales Invoices', icon: BarChart3 },
          { path: '/invoices/purchases', labelAr: 'فواتير المشتريات', labelEn: 'Purchase Invoices', icon: ClipboardList },
          { path: '/invoices/sales-returns', labelAr: 'مرتجعات المبيعات', labelEn: 'Sales Returns', icon: Trash },
          { path: '/invoices/purchase-returns', labelAr: 'مرتجعات المشتريات', labelEn: 'Purchase Returns', icon: Trash },
          { path: '/invoices/reports', labelAr: 'تقارير الفواتير', labelEn: 'Invoice Reports', icon: FileText },
          { path: '/invoices/deleted', labelAr: 'الفواتير المحذوفة', labelEn: 'Deleted Invoices', icon: Trash },
        ]
      },
    ]
  },
  // المجموعة 4: المخزون والتصنيع
  {
    id: 'inventory-manufacturing',
    labelAr: 'المخزون والتصنيع',
    labelEn: 'Inventory & Manufacturing',
    items: [
      {
        id: 'inventory',
        labelAr: 'المخزون',
        labelEn: 'Inventory',
        icon: Archive,
        subItems: [
          { path: '/inventory/balances', labelAr: 'أرصدة المخزون', labelEn: 'Stock Balances', icon: Package },
          { path: '/inventory/movement', labelAr: 'حركة المخزون', labelEn: 'Stock Movement', icon: TrendingUp },
          { path: '/inventory/orders', labelAr: 'أذونات الصرف والإضافة', labelEn: 'Stock Vouchers', icon: ClipboardList },
          { path: '/inventory/count', labelAr: 'جرد المخزون', labelEn: 'Stock Count', icon: Calculator },
          { path: '/inventory/shortage', labelAr: 'نواقص المخزون', labelEn: 'Stock Shortage', icon: Bell },
          { path: '/inventory/barcode', labelAr: 'طباعة الباركود', labelEn: 'Print Barcode', icon: Grid },
          { path: '/inventory/profits', labelAr: 'أرباح الأصناف', labelEn: 'Item Profits', icon: DollarSign },
          { path: '/inventory/expiry', labelAr: 'تواريخ الصلاحية', labelEn: 'Expiry Dates', icon: Bell },
        ]
      },
      {
        id: 'manufacturing',
        labelAr: 'التصنيع والوصفات',
        labelEn: 'Manufacturing & Recipes',
        icon: Factory,
        subItems: [
          { path: '/manufacturing/bom', labelAr: 'مكونات التصنيع والوصفات', labelEn: 'Recipes & Materials', icon: ClipboardList },
          { path: '/manufacturing/orders', labelAr: 'أوامر الإنتاج والتصنيع', labelEn: 'Production Orders', icon: Settings },
          { path: '/manufacturing/movement', labelAr: 'حركة خامات التصنيع', labelEn: 'Production Stock', icon: TrendingUp },
        ]
      },
    ]
  },
  // المجموعة 5: المبيعات
  {
    id: 'sales',
    labelAr: 'المبيعات',
    labelEn: 'Sales',
    items: [
      {
        id: 'sales-team',
        labelAr: 'فريق المبيعات',
        labelEn: 'Sales Team',
        icon: Target,
        subItems: [
          { path: '/sales-team/dashboard', labelAr: 'متابعة المبيعات', labelEn: 'Sales Overview', icon: LayoutDashboard },
          { path: '/sales-team/targets', labelAr: 'أهداف المندوبين', labelEn: 'Agent Targets', icon: Target },
          { path: '/sales-team/commissions', labelAr: 'العمولات والأداء', labelEn: 'Performance & Commissions', icon: DollarSign },
        ]
      },
      {
        id: 'mobile-sales',
        labelAr: 'المبيعات المتنقلة',
        labelEn: 'Mobile Sales',
        icon: Car,
        subItems: [
          { path: '/mobile-sales/vehicles', labelAr: 'سيارات التوزيع', labelEn: 'Delivery Vehicles', icon: Car },
          { path: '/mobile-sales/inventory', labelAr: 'مخزون السيارات', labelEn: 'Vehicle Stock', icon: Package },
          { path: '/mobile-sales/operations', labelAr: 'زيارات المندوبين', labelEn: 'Field Visits & Sales', icon: ClipboardList },
          { path: '/mobile-sales/routes', labelAr: 'خطوط السير', labelEn: 'Sales Routes', icon: Route },
          { path: '/mobile-sales/settlements', labelAr: 'تسويات العهدة', labelEn: 'Settlements & Reports', icon: FileSpreadsheet },
        ]
      },
      {
        id: 'pos',
        labelAr: 'نقطة البيع والكاشير',
        labelEn: 'Point of Sale',
        icon: ShoppingCart,
        subItems: [
          { path: '/pos', labelAr: 'شاشة الكاشير', labelEn: 'Cashier Screen', icon: ShoppingCart },
          { path: '/pos/kitchen', labelAr: 'شاشة طلبات المطبخ', labelEn: 'Kitchen Orders', icon: ChefHat },
          { path: '/pos/tables', labelAr: 'الطاولات والصالة', labelEn: 'Tables & Hall', icon: LayoutGrid },
          { path: '/pos/shifts', labelAr: 'الورديات وتقفيل الكاشير', labelEn: 'Cashier Shifts', icon: History },
          { path: '/pos/reports', labelAr: 'تقارير الكاشير', labelEn: 'POS Reports', icon: BarChart },
          { path: '/pos/promotions', labelAr: 'العروض والخصومات', labelEn: 'Promotions', icon: TrendingUp },
        ]
      },
    ]
  },
  // المجموعة 6: المالية
  {
    id: 'finance',
    labelAr: 'المالية',
    labelEn: 'Finance',
    items: [
      {
        id: 'treasury',
        labelAr: 'الخزينة والبنوك',
        labelEn: 'Treasury & Banks',
        icon: Landmark,
        subItems: [
          { path: '/treasury/cash', labelAr: 'الخزينة والنقدية', labelEn: 'Cash Management', icon: Banknote },
          { path: '/treasury/daily', labelAr: 'حركة الخزينة اليومية', labelEn: 'Daily Cashbook', icon: FileText },
          { path: '/treasury/monthly-profits', labelAr: 'الأرباح الشهرية', labelEn: 'Monthly Profits', icon: BarChart },
          { path: '/treasury/installments', labelAr: 'الأقساط والتحصيل', labelEn: 'Installments', icon: CreditCard },
          { path: '/treasury/transfers', labelAr: 'تحويلات بين الخزائن', labelEn: 'Internal Transfers', icon: TrendingUp },
          { path: '/treasury/bank-statements', labelAr: 'كشوف حساب البنوك', labelEn: 'Bank Statements', icon: FileSpreadsheet },
          { path: '/treasury/reconciliation', labelAr: 'مطابقة الحسابات البنكية', labelEn: 'Bank Reconciliation', icon: Calculator },
          { path: '/treasury/checks', labelAr: 'الشيكات والأوراق المالية', labelEn: 'Check Management', icon: CreditCard },
        ]
      },
      {
        id: 'accounting',
        labelAr: 'الحسابات العامة',
        labelEn: 'Accounting',
        icon: Calculator,
        subItems: [
          { path: '/accounting/chart', labelAr: 'دليل الحسابات', labelEn: 'Chart of Accounts', icon: ClipboardList },
          { path: '/accounting/journal', labelAr: 'القيود المحاسبية', labelEn: 'Journal Entries', icon: FileText },
          { path: '/accounting/ledger', labelAr: 'دفتر الأستاذ العام', labelEn: 'General Ledger', icon: BookOpen },
          { path: '/accounting/cost-centers', labelAr: 'مراكز التكلفة', labelEn: 'Cost Centers', icon: Target },
          { path: '/accounting/fixed-assets', labelAr: 'الأصول الثابتة', labelEn: 'Fixed Assets', icon: Building2 },
          { path: '/accounting/trial-balance', labelAr: 'ميزان المراجعة', labelEn: 'Trial Balance', icon: BarChart },
          { path: '/accounting/balance-sheet', labelAr: 'الميزانية العمومية', labelEn: 'Balance Sheet', icon: FileSpreadsheet },
          { path: '/accounting/income-statement', labelAr: 'قائمة الدخل والأرباح', labelEn: 'Income Statement', icon: TrendingUp },
        ]
      },
    ]
  },
  // المجموعة 7: الموارد البشرية
  {
    id: 'hr-group',
    labelAr: 'شؤون العاملين',
    labelEn: 'Staff & HR',
    items: [
      {
        id: 'hr',
        labelAr: 'الموارد البشرية',
        labelEn: 'Human Resources',
        icon: Users,
        subItems: [
          { path: '/hr/employees', labelAr: 'شؤون الموظفين', labelEn: 'Employees', icon: UserCog },
          { path: '/hr/attendance', labelAr: 'الحضور والانصراف', labelEn: 'Attendance', icon: Clock },
          { path: '/hr/payroll', labelAr: 'الرواتب والأجور', labelEn: 'Payroll', icon: DollarSign },
          { path: '/hr/loans', labelAr: 'سلف الموظفين', labelEn: 'Loans & Advances', icon: CreditCard },
        ]
      },
    ]
  },
  // المجموعة 8: الإعدادات
  {
    id: 'settings-group',
    labelAr: 'النظام',
    labelEn: 'System',
    items: [
      {
        id: 'settings',
        labelAr: 'الإعدادات',
        labelEn: 'Settings',
        icon: Settings,
        subItems: [
          { path: '/settings/users', labelAr: 'المستخدمون والصلاحيات', labelEn: 'Users & Permissions', icon: Shield },
          { path: '/settings/system', labelAr: 'إعدادات المنشأة والنظام', labelEn: 'System Settings', icon: Settings },
          { path: '/settings/import', labelAr: 'استيراد البيانات', labelEn: 'Import Data', icon: Database },
          { path: '/settings/audit', labelAr: 'سجل النشاط والمراجعة', labelEn: 'Activity Log', icon: FileText },
          { path: '/settings/backup', labelAr: 'النسخ الاحتياطي والاستعادة', labelEn: 'Backup & Restore', icon: HardDrive },
        ]
      },
    ]
  },
];

// تحويل المجموعات إلى قائمة مسطحة للتوافق مع الكود القديم
const MENU_STRUCTURE: MenuItem[] = MENU_GROUPS.flatMap(group => group.items);

const WEB_ONLY_PATHS = new Set(['/inventory/expiry', '/pos/promotions']);

/** Keep only entries the user may open (permission engine + tenant modules); drop empty menus/groups. */
function filterMenuGroups(groups: MenuGroup[], allow: (path: string) => boolean): MenuGroup[] {
  const isAllowed = (path: string) => (isWebRuntime() || !WEB_ONLY_PATHS.has(path)) && allow(path);
  return groups
    .map(g => ({
      ...g,
      items: g.items
        .map(m => (m.subItems ? { ...m, subItems: m.subItems.filter(s => isAllowed(s.path)) } : m))
        .filter(m => (m.subItems ? m.subItems.length > 0 : !m.path || isAllowed(m.path))),
    }))
    .filter(g => g.items.length > 0);
}

const normalizeArabic = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .trim();

// Command Menu Component
const CommandMenu = ({ isOpen, onClose }: { isOpen: boolean, onClose: () => void }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { canAccessPath } = usePermissions();

  // جمع كل المسارات المسموح بها من الهيكل
  const allRoutes = useMemo(() => {
    const routes: { label: string; en: string; path: string; icon: any }[] = [];
    filterMenuGroups(MENU_GROUPS, canAccessPath).flatMap(g => g.items).forEach(menu => {
      if (menu.subItems) {
        menu.subItems.forEach(sub => {
          routes.push({
            label: sub.labelAr,
            en: sub.labelEn,
            path: sub.path,
            icon: sub.icon
          });
        });
      } else if (menu.path) {
        routes.push({
          label: menu.labelAr,
          en: menu.labelEn,
          path: menu.path,
          icon: menu.icon
        });
      }
    });
    return routes;
  }, [canAccessPath]);

  const filtered = useMemo(() => {
    const q = normalizeArabic(search);
    if (!q) return allRoutes;
    return allRoutes.filter(r =>
      normalizeArabic(r.label).includes(q) || normalizeArabic(r.en).includes(q)
    );
  }, [allRoutes, search]);

  const visibleResults = filtered.slice(0, 10);

  useEffect(() => {
    if (isOpen) {
      setSearch('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [search]);

  useEffect(() => {
    if (!isOpen || visibleResults.length === 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-cmd-idx="${selectedIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, selectedIndex, visibleResults.length]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[200] no-print flex items-start justify-center pt-[15vh] p-4 animate-in fade-in duration-200">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="bg-surface w-full max-w-xl rounded-3xl border border-cardAccent shadow-2xl relative z-10 overflow-hidden animate-in zoom-in slide-in-from-top-4 duration-300">
        <div className="p-4 border-b border-cardAccent flex items-center gap-3 bg-background/20">
          <Search className="text-secondary shrink-0" size={20} />
          <input
            ref={inputRef}
            className="bg-transparent border-none outline-none text-textPrimary w-full font-bold text-lg placeholder:text-secondary/40"
            placeholder={ar ? 'ابحث عن شاشة أو وظيفة...' : 'Search screen or function...'}
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (visibleResults.length > 0) {
                  setSelectedIndex(i => (i + 1) % visibleResults.length);
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (visibleResults.length > 0) {
                  setSelectedIndex(i => (i - 1 + visibleResults.length) % visibleResults.length);
                }
              } else if (e.key === 'Enter' && visibleResults.length > 0) {
                const target = visibleResults[selectedIndex] ?? visibleResults[0];
                if (target) {
                  navigate(target.path);
                  onClose();
                }
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
          />
          <span className="px-2.5 py-1 bg-background rounded-lg text-[11px] text-secondary font-black border border-cardAccent whitespace-nowrap">
            {filtered.length} {ar ? 'نتيجة' : 'matches'}
          </span>
          <div className="px-2 py-1 bg-cardAccent rounded-lg text-xs text-secondary font-black border border-cardAccent uppercase">Esc</div>
        </div>
        <div ref={listRef} className="p-2 max-h-[60vh] overflow-y-auto custom-scrollbar">
          {visibleResults.length === 0 ? (
            <div className="py-10 text-center space-y-1">
              <Search size={28} className="mx-auto text-secondary/40 mb-2" />
              <p className="text-sm font-black text-textPrimary">
                {ar ? 'لا توجد نتائج مطابقة' : 'No matching results'}
              </p>
              <p className="text-xs font-bold text-secondary">
                {ar ? 'جرّب كلمات بحث أخرى' : 'Try a different search term'}
              </p>
            </div>
          ) : (
            visibleResults.map((r, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={r.path}
                  data-cmd-idx={idx}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => { navigate(r.path); onClose(); }}
                  className={`w-full flex items-center justify-between p-4 rounded-2xl transition-all group border ${
                    isSelected
                      ? 'bg-primary/10 border-primary/30'
                      : 'border-transparent hover:bg-background'
                  }`}
                >
                  <div className="flex items-center gap-4">
                    <div className={`p-3 bg-background rounded-xl transition-colors border border-cardAccent ${
                      isSelected ? 'text-primary' : 'text-secondary group-hover:text-primary'
                    }`}>
                      <r.icon size={20} />
                    </div>
                    <span className="font-black text-textPrimary">{ar ? r.label : r.en}</span>
                  </div>
                  <ChevronLeft size={16} className={`text-secondary transition-all rtl:rotate-0 rotate-180 ${isSelected ? 'opacity-100 text-primary' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100'}`} />
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

// مكون القائمة الفرعية المنسدلة
const CollapsibleMenuItem = ({
  menu,
  isCollapsed,
  language,
  onNavigate,
  expandedMenus,
  toggleMenu,
  onExpandSidebarAndOpen
}: {
  menu: MenuItem;
  isCollapsed: boolean;
  language: string;
  onNavigate: () => void;
  expandedMenus: string[];
  toggleMenu: (id: string) => void;
  onExpandSidebarAndOpen: (id: string) => void;
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const isExpanded = expandedMenus.includes(menu.id);

  // تحقق من أن المسار الحالي ينتمي لهذا القسم
  const isActive = menu.subItems?.some(sub => location.pathname.startsWith(sub.path)) ||
    (menu.path && location.pathname === menu.path);

  const handleClick = () => {
    if (menu.subItems && menu.subItems.length > 0) {
      if (!isCollapsed) {
        toggleMenu(menu.id);
      } else {
        onExpandSidebarAndOpen(menu.id);
      }
    } else if (menu.path) {
      navigate(menu.path);
      onNavigate();
    }
  };

  return (
    <div className="mx-3 mb-1">
      <button
        onClick={handleClick}
        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-300 group relative
          ${isActive ? 'bg-primary/10 text-primary glow-primary' : 'text-secondary hover:text-textPrimary hover:bg-cardAccent'}
          ${isCollapsed ? 'justify-center px-0' : ''}`}
        title={isCollapsed ? (language === 'ar' ? menu.labelAr : menu.labelEn) : ''}
      >
        <menu.icon size={20} className="transition-transform group-hover:scale-110 shrink-0" />
        {!isCollapsed && (
          <>
            <span className="font-bold text-sm whitespace-nowrap flex-1 text-start">
              {language === 'ar' ? menu.labelAr : menu.labelEn}
            </span>
            {menu.subItems && (
              <ChevronDown
                size={16}
                className={`transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`}
              />
            )}
          </>
        )}
        {isActive && !isCollapsed && (
          <div className="absolute start-0 top-1/2 -translate-y-1/2 w-1.5 h-8 bg-primary rounded-e-full sidebar-active-indicator" />
        )}
      </button>

      {/* القائمة الفرعية */}
      {!isCollapsed && menu.subItems && isExpanded && (
        <div className="mt-1 ms-4 ps-4 border-s-2 border-cardAccent space-y-1">
          {menu.subItems.map((sub) => {
            const isSubActive = location.pathname === sub.path;
            return (
              <NavLink
                key={sub.path}
                to={sub.path}
                onClick={onNavigate}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-sm
                  ${isSubActive
                    ? 'bg-primary/10 text-primary font-bold'
                    : 'text-secondary hover:text-textPrimary hover:bg-cardAccent/50'}`}
              >
                <sub.icon size={16} className="shrink-0" />
                <span className="whitespace-nowrap">{language === 'ar' ? sub.labelAr : sub.labelEn}</span>
              </NavLink>
            );
          })}
        </div>
      )}
    </div>
  );
};

const Layout: React.FC = () => {
  const { t, language, setLanguage, isRTL } = useLanguage();
  const { settings } = useData();
  const { logout, user, userRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const { canAccessPath } = usePermissions();
  const visibleGroups = useMemo(() => filterMenuGroups(MENU_GROUPS, canAccessPath), [canAccessPath]);

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebarCollapsed');
    return saved === 'true';
  });
  const [expandedMenus, setExpandedMenus] = useState<string[]>(() => {
    // فتح القائمة الحالية تلقائياً
    const currentMenu = MENU_STRUCTURE.find(menu =>
      menu.subItems?.some(sub => location.pathname.startsWith(sub.path))
    );
    return currentMenu ? [currentMenu.id] : [];
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setIsCommandOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    localStorage.setItem('sidebarCollapsed', isCollapsed.toString());
  }, [isCollapsed]);

  // فتح القائمة عند تغيير المسار
  useEffect(() => {
    const currentMenu = MENU_STRUCTURE.find(menu =>
      menu.subItems?.some(sub => location.pathname.startsWith(sub.path))
    );
    if (currentMenu && !expandedMenus.includes(currentMenu.id)) {
      setExpandedMenus(prev => [...prev, currentMenu.id]);
    }
  }, [location.pathname]);

  const toggleMenu = (menuId: string) => {
    setExpandedMenus(prev =>
      prev.includes(menuId)
        ? prev.filter(id => id !== menuId)
        : [...prev, menuId]
    );
  };

  const expandSidebarAndOpen = (menuId: string) => {
    setIsCollapsed(false);
    setExpandedMenus(prev => (prev.includes(menuId) ? prev : [...prev, menuId]));
  };

  const getPageTitle = () => {
    // longest matching sidebar entry ("/pos/kitchen" beats "/pos")
    const p = location.pathname;
    const best = MENU_STRUCTURE.flatMap(m => m.subItems ?? [])
      .filter(s => p === s.path || p.startsWith(s.path + '/'))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (best) return language === 'ar' ? best.labelAr : best.labelEn;
    for (const menu of MENU_STRUCTURE) {
      if (menu.path && location.pathname === menu.path) {
        return language === 'ar' ? menu.labelAr : menu.labelEn;
      }
    }
    // routes that have no sidebar entry of their own
    const extra: Record<string, [string, string]> = {
      '/settings': ['الإعدادات', 'Settings'], '/treasury': ['الخزينة', 'Treasury'], '/reports': ['التقارير', 'Reports'],
      '/inventory': ['المخزون', 'Inventory'], '/warehouses': ['المخازن', 'Warehouses'], '/sales': ['المبيعات', 'Sales'],
      '/purchases': ['المشتريات', 'Purchases'], '/employees': ['شؤون الموظفين', 'Employees'], '/menu': ['قائمة الأصناف', 'Items List'],
      '/kitchen': ['شاشة طلبات المطبخ', 'Kitchen Orders'], '/tables': ['الطاولات والصالة', 'Tables & Hall'],
    };
    const t = extra[location.pathname];
    if (t) return language === 'ar' ? t[0] : t[1];
    return language === 'ar' ? 'لوحة التحكم' : 'Dashboard';
  };

  return (
    <div className="flex h-dvh bg-background text-textPrimary font-cairo overflow-hidden relative">
      <CommandMenu isOpen={isCommandOpen} onClose={() => setIsCommandOpen(false)} />

      {isSidebarOpen && <div className="fixed inset-0 bg-black/50 z-40 md:hidden no-print backdrop-blur-sm" onClick={() => setIsSidebarOpen(false)} />}

      <aside
        className={`fixed inset-y-0 start-0 z-50 no-print bg-surface border-e border-cardAccent flex flex-col shadow-2xl transition-all duration-300 md:static md:translate-x-0 
          ${isSidebarOpen ? 'translate-x-0' : (isRTL ? 'translate-x-full' : '-translate-x-full')} 
          ${isCollapsed ? 'w-20' : 'w-60'}`}
      >
        {/* Header */}
        <div className={`h-20 flex items-center ${isCollapsed ? 'justify-center' : 'justify-between px-6'}`}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary rounded-xl flex items-center justify-center text-white font-black text-xl shadow-lg glow-primary shrink-0">
              {language === 'ar' ? 'م' : 'S'}
            </div>
            {!isCollapsed && (
              <h1 className="font-black text-lg text-textPrimary leading-tight truncate max-w-[140px]">
                {language === 'ar' ? settings.restaurantNameAr : settings.restaurantNameEn}
              </h1>
            )}
          </div>
          {!isCollapsed && (
            <button className="md:hidden text-secondary" onClick={() => setIsSidebarOpen(false)}>
              <X size={24} />
            </button>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 min-h-0 py-2.5 overflow-y-auto overscroll-contain custom-scrollbar">
          {visibleGroups.map((group, groupIndex) => (
            <div key={group.id}>
              {/* عنوان المجموعة */}
              {!isCollapsed && group.labelAr && (
                <div className="px-6 py-2 mt-4 mb-2">
                  <h3 className="text-xs font-black uppercase tracking-widest text-secondary/60">
                    {language === 'ar' ? group.labelAr : group.labelEn}
                  </h3>
                </div>
              )}

              {/* عناصر المجموعة */}
              {group.items.map((menu) => (
                <CollapsibleMenuItem
                  key={menu.id}
                  menu={menu}
                  isCollapsed={isCollapsed}
                  language={language}
                  onNavigate={() => setIsSidebarOpen(false)}
                  expandedMenus={expandedMenus}
                  toggleMenu={toggleMenu}
                  onExpandSidebarAndOpen={expandSidebarAndOpen}
                />
              ))}

              {/* فاصل بين المجموعات */}
              {groupIndex < visibleGroups.length - 1 && (
                <div className="mx-4 my-2">
                  <div className="h-px bg-gradient-to-r from-transparent via-cardAccent to-transparent" />
                </div>
              )}
            </div>
          ))}
        </nav>

        {/* Logout Button */}
        <div className={`p-4 bg-background/30 mt-auto ${isCollapsed ? 'flex justify-center' : ''}`}>
          <button
            onClick={logout}
            className={`flex items-center justify-center gap-3 px-4 py-2.5 w-full bg-surface text-red-500 hover:bg-red-500/10 rounded-2xl transition-all text-sm font-black border border-cardAccent ${isCollapsed ? 'px-0 w-12 h-12' : ''}`}
          >
            <LogOut size={18} />
            {!isCollapsed && <span>{language === 'ar' ? 'تسجيل الخروج' : 'Sign Out'}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col h-dvh overflow-hidden">
        <header className="h-16 no-print flex items-center justify-between px-4 md:px-5 bg-surface z-30 shrink-0 border-b border-cardAccent">
          <div className="flex items-center gap-4 flex-1">
            <button className="md:hidden p-2 text-textPrimary bg-background rounded-xl border border-cardAccent" onClick={() => setIsSidebarOpen(true)}>
              <MenuIcon size={24} />
            </button>
            <button
              onClick={() => setIsCollapsed(!isCollapsed)}
              className="hidden md:flex p-2 text-secondary bg-background rounded-xl border border-cardAccent hover:text-primary transition-colors"
            >
              {isCollapsed ? <PanelLeft size={20} /> : <PanelLeftClose size={20} />}
            </button>
            <div className="flex items-center gap-4">
              <h2 className="text-lg font-black text-textPrimary truncate max-w-[200px] md:max-w-none">{getPageTitle()}</h2>
              <button
                onClick={() => setIsCommandOpen(true)}
                className="hidden md:flex items-center gap-3 px-4 py-2 bg-background border border-cardAccent rounded-2xl text-secondary hover:text-textPrimary transition-all group"
              >
                <Search size={14} className="group-hover:text-primary transition-colors" />
                <span className="text-xs font-black uppercase tracking-widest">
                  {language === 'ar' ? 'بحث (Ctrl+K)' : 'Search (Ctrl+K)'}
                </span>
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 md:gap-4 relative">
            {/* Role Badge */}
            <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 bg-background rounded-xl border border-cardAccent text-xs font-black text-primary whitespace-nowrap">
              <ShieldCheck size={14} />
              {userRole === 'admin' ? (language === 'ar' ? 'مدير النظام' : 'Admin') :
                userRole === 'manager' ? (language === 'ar' ? 'مدير' : 'Manager') :
                  userRole === 'accountant' ? (language === 'ar' ? 'محاسب' : 'Accountant') :
                    userRole === 'cashier' ? (language === 'ar' ? 'كاشير' : 'Cashier') :
                      userRole === 'chef' ? (language === 'ar' ? 'شيف' : 'Chef') :
                        userRole}
            </div>

            {/* Theme Toggle Button */}
            <button onClick={toggleTheme} className="p-2 rounded-xl bg-background text-secondary hover:text-primary transition-colors border border-cardAccent">
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>

            <button onClick={() => setLanguage(language === 'en' ? 'ar' : 'en')} className="p-2 rounded-xl bg-background text-secondary hover:text-primary transition-colors border border-cardAccent">
              <span className="text-xs md:text-xs font-bold uppercase">{language === 'en' ? 'AR' : 'EN'}</span>
            </button>

            {/* User Info Card */}
            <div className="flex items-center gap-3 bg-background px-2 md:px-4 py-1.5 md:py-2 rounded-2xl border border-cardAccent">
              <div className="text-left rtl:text-right hidden lg:block whitespace-nowrap">
                <p className="text-xs font-black text-textPrimary">{user || 'Admin'}</p>
                <p className="text-xs text-secondary font-bold">
                  {userRole === 'admin' ? (language === 'ar' ? 'مدير النظام' : 'System Admin') :
                    userRole === 'manager' ? (language === 'ar' ? 'مدير' : 'Manager') :
                      userRole === 'accountant' ? (language === 'ar' ? 'محاسب' : 'Accountant') :
                        userRole === 'cashier' ? (language === 'ar' ? 'كاشير' : 'Cashier') :
                          userRole === 'chef' ? (language === 'ar' ? 'شيف' : 'Chef') :
                            userRole || (language === 'ar' ? 'موظف' : 'Employee')}
                </p>
              </div>
              <div className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-primary/20 flex items-center justify-center text-primary font-black border border-primary/20 shrink-0">{user ? user.charAt(0) : 'A'}</div>
            </div>
          </div>
        </header>
        <main className="flex-1 overflow-x-hidden overflow-y-auto p-4 md:p-5 custom-scrollbar relative">
          <ErrorBoundary resetKey={location.pathname}><Outlet /></ErrorBoundary>
          <DocumentViewer />
        </main>
      </div>
    </div>
  );
};

export default Layout;

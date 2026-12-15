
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
import { MODULE_BY_ID, findPage, type NavGroupId } from '../core/modules/registry';
import type { NavGroup } from '../core/modules/navigation';

export const SIDEBAR_ICONS: Record<string, any> = {
  LayoutDashboard, ShoppingCart, Archive, Users, Settings,
  FileText, BarChart3, UtensilsCrossed, Truck, Landmark, Wallet,
  Warehouse, Bell, Grid, InfoIcon, ChefHat, LayoutGrid, History,
  BookOpen, Factory, UserCheck, Receipt, Building2, Calculator,
  Car, CreditCard, Package, ClipboardList, Target, TrendingUp,
  Banknote, FileSpreadsheet, UserCog, Clock, DollarSign, Route,
  BarChart, Database, Shield, HardDrive, Trash,
};

export interface SubMenuItem {
  path: string;
  labelAr: string;
  labelEn: string;
  icon: any;
  order?: number;
}

export interface MenuItem {
  id: string;
  labelAr: string;
  labelEn: string;
  icon: any;
  path?: string;
  subItems?: SubMenuItem[];
}

export interface MenuGroup {
  id: string;
  labelAr?: string;
  labelEn?: string;
  items: MenuItem[];
}

const WEB_ONLY_PATHS = new Set(['/inventory/expiry', '/pos/promotions']);

const GROUP_DISPLAY_LABELS: Partial<Record<NavGroupId, { id: string; labelAr: string; labelEn: string }>> = {
  basicData: { id: 'basic', labelAr: 'التأسيس والإعداد', labelEn: 'Setup & Master Data' },
  inventory: { id: 'inventory-manufacturing', labelAr: 'المخزون والتصنيع', labelEn: 'Inventory & Manufacturing' },
  hr: { id: 'hr-group', labelAr: 'شؤون العاملين', labelEn: 'Staff & HR' },
  system: { id: 'settings-group', labelAr: 'النظام', labelEn: 'System' },
};

function iconFor(name?: string, fallback: any = FileText) {
  return (name && SIDEBAR_ICONS[name]) || fallback;
}

/** Build the sidebar tree from registry-generated NavGroup[], preserving visual grouping and web-only filters. */
export function buildSidebarGroups(navigation: NavGroup[], opts: { isWeb?: boolean } = {}): MenuGroup[] {
  const isWeb = opts.isWeb ?? isWebRuntime();
  const out: MenuGroup[] = [];

  for (const g of navigation) {
    if (g.id === 'overview') {
      const items: MenuItem[] = [];
      for (const m of g.modules) {
        const mod = MODULE_BY_ID.get(m.id);
        for (const pg of m.pages) {
          if (!isWeb && WEB_ONLY_PATHS.has(pg.path)) continue;
          items.push({
            id: pg.path === '/' ? 'dashboard' : pg.id.split('.').pop() || pg.id,
            labelAr: pg.labelAr,
            labelEn: pg.labelEn,
            icon: iconFor(pg.icon, iconFor(mod?.icon, LayoutDashboard)),
            path: pg.path,
          });
        }
      }
      if (items.length) out.push({ id: 'main', items });
      continue;
    }

    const itemsById = new Map<string, MenuItem>();
    const itemOrder: string[] = [];
    const ensureParent = (modId: string): MenuItem | null => {
      const existing = itemsById.get(modId);
      if (existing) return existing;
      const mod = MODULE_BY_ID.get(modId);
      if (!mod) return null;
      const item: MenuItem = {
        id: mod.id,
        labelAr: mod.labelAr,
        labelEn: mod.labelEn,
        icon: iconFor(mod.icon, Archive),
        subItems: [],
      };
      itemsById.set(modId, item);
      itemOrder.push(modId);
      return item;
    };

    for (const m of g.modules) {
      const mod = MODULE_BY_ID.get(m.id);
      const targetId = mod?.sidebarParent ?? m.id;
      const parent = ensureParent(targetId);
      if (!parent) continue;
      for (const pg of m.pages) {
        if (!isWeb && WEB_ONLY_PATHS.has(pg.path)) continue;
        parent.subItems!.push({
          path: pg.path,
          labelAr: pg.labelAr,
          labelEn: pg.labelEn,
          icon: iconFor(pg.icon, FileText),
          order: pg.sidebarOrder,
        });
      }
    }

    const items: MenuItem[] = [];
    for (const id of itemOrder) {
      const item = itemsById.get(id)!;
      if (!item.subItems?.length) continue;
      if (item.subItems.some((s) => s.order !== undefined)) {
        item.subItems.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
      }
      item.subItems = item.subItems.map(({ order: _o, ...rest }) => rest);
      items.push(item);
    }

    if (items.length) {
      const display = GROUP_DISPLAY_LABELS[g.id];
      out.push({
        id: display?.id ?? g.id,
        labelAr: display?.labelAr ?? g.labelAr,
        labelEn: display?.labelEn ?? g.labelEn,
        items,
      });
    }
  }

  return out;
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
  const { navigation } = usePermissions();

  // جمع كل المسارات المسموح بها من السجل
  const allRoutes = useMemo(() => {
    const routes: { label: string; en: string; path: string; icon: any }[] = [];
    buildSidebarGroups(navigation).flatMap(g => g.items).forEach(menu => {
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
  }, [navigation]);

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
  const { navigation } = usePermissions();
  const visibleGroups = useMemo(() => buildSidebarGroups(navigation), [navigation]);
  const visibleItems = useMemo(() => visibleGroups.flatMap(g => g.items), [visibleGroups]);

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebarCollapsed');
    return saved === 'true';
  });
  const [expandedMenus, setExpandedMenus] = useState<string[]>(() => {
    // فتح القائمة الحالية تلقائياً
    const currentMenu = visibleItems.find(menu =>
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
    const currentMenu = visibleItems.find(menu =>
      menu.subItems?.some(sub => location.pathname.startsWith(sub.path))
    );
    if (currentMenu && !expandedMenus.includes(currentMenu.id)) {
      setExpandedMenus(prev => [...prev, currentMenu.id]);
    }
  }, [location.pathname, visibleItems]);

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
    const pg = findPage(location.pathname);
    if (pg) return language === 'ar' ? pg.labelAr : pg.labelEn;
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

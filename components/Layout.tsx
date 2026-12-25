
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, ShoppingCart, Archive, Users, Settings,
  LogOut, Menu as MenuIcon, FileText, BarChart3, UtensilsCrossed,
  Bike, CalendarClock, Truck, Landmark, Wallet, Warehouse, Bell, X, Trash, Grid, Info as InfoIcon,
  PanelLeftClose, PanelLeft, ShieldCheck, ChefHat, LayoutGrid, Search, Command,
  ChevronLeft, History, Sun, Moon, BookOpen, Factory,
  UserCheck, Receipt, Building2, Calculator, Car, CreditCard, Package,
  ClipboardList, Target, TrendingUp, Banknote, FileSpreadsheet, UserCog,
  Clock, DollarSign, Route, BarChart, Database, Shield, HardDrive, Monitor, ListPlus
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useData } from '../context/DataContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { UserRole } from '../types';
import { ErrorBoundary } from './ErrorBoundary';
import { DocumentViewer } from './DocumentViewer';
import { HubTabs } from './HubTabs';
import { usePermissions } from '../security/usePermissions';
import { isWebRuntime } from '../services/web/runtime';
import { getPendingOutboxCount, outboxSummary, subscribeOutbox } from '../services/web/outbox';
import { confirmDialog } from '../store/dialogStore';
import { PAGE_BY_ID, findPage } from '../core/modules/registry';
import { HUB_SECTIONS, buildHubs, findHubForPath, type BuiltHub, type HubSectionId } from '../core/modules/hubs';

export const SIDEBAR_ICONS: Record<string, any> = {
  LayoutDashboard, ShoppingCart, Archive, Users, Settings,
  FileText, BarChart3, UtensilsCrossed, Truck, Landmark, Wallet,
  Warehouse, Bell, Grid, InfoIcon, ChefHat, LayoutGrid, History,
  Bike, CalendarClock,
  BookOpen, Factory, UserCheck, Receipt, Building2, Calculator,
  Car, CreditCard, Package, ClipboardList, Target, TrendingUp,
  Banknote, FileSpreadsheet, UserCog, Clock, DollarSign, Route,
  BarChart, Database, Shield, HardDrive, Trash, Monitor, ListPlus,
};

const normalizeArabic = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .trim();

interface CommandRoute {
  path: string;
  displayAr: string;
  displayEn: string;
  searchAr: string;
  searchEn: string;
  icon: any;
}

// Command Menu Component
const CommandMenu = ({ isOpen, onClose, hubs }: { isOpen: boolean; onClose: () => void; hubs: BuiltHub[] }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { canAccessPath } = usePermissions();

  // جمع كل التبويبات المسموح بها من المداخل
  const allRoutes = useMemo(() => {
    const routes: CommandRoute[] = [];
    for (const hub of hubs) {
      const hubIcon = SIDEBAR_ICONS[hub.icon] || FileText;
      for (const tab of hub.tabs) {
        const icon = (tab.page.icon && SIDEBAR_ICONS[tab.page.icon]) || hubIcon;
        routes.push({
          path: tab.path,
          displayAr: hub.showTabs ? `${hub.labelAr} ← ${tab.labelAr}` : tab.page.labelAr,
          displayEn: hub.showTabs ? `${hub.labelEn} → ${tab.labelEn}` : tab.page.labelEn,
          searchAr: `${hub.labelAr} ${tab.labelAr} ${tab.page.labelAr}`,
          searchEn: `${hub.labelEn} ${tab.labelEn} ${tab.page.labelEn}`,
          icon,
        });
        for (const ep of tab.extraPages ?? []) {
          const epIcon = (ep.page.icon && SIDEBAR_ICONS[ep.page.icon]) || hubIcon;
          routes.push({
            path: ep.path,
            displayAr: hub.showTabs ? `${hub.labelAr} ← ${ep.labelAr}` : ep.page.labelAr,
            displayEn: hub.showTabs ? `${hub.labelEn} → ${ep.labelEn}` : ep.page.labelEn,
            searchAr: `${hub.labelAr} ${ep.labelAr} ${ep.page.labelAr}`,
            searchEn: `${hub.labelEn} ${ep.labelEn} ${ep.page.labelEn}`,
            icon: epIcon,
          });
        }
      }
    }
    if (canAccessPath('/presentation')) {
      const pres = PAGE_BY_ID.get('dashboard.presentation');
      const labelAr = pres?.labelAr ?? 'عن النظام';
      const labelEn = pres?.labelEn ?? 'About System';
      routes.push({
        path: '/presentation',
        displayAr: labelAr,
        displayEn: labelEn,
        searchAr: `${labelAr} عن النظام`,
        searchEn: `${labelEn} About System`,
        icon: (pres?.icon && SIDEBAR_ICONS[pres.icon]) || InfoIcon,
      });
    }
    return routes;
  }, [hubs, canAccessPath]);

  const filtered = useMemo(() => {
    const q = normalizeArabic(search);
    if (!q) return allRoutes;
    return allRoutes.filter(r =>
      normalizeArabic(r.searchAr).includes(q) || normalizeArabic(r.searchEn).includes(q)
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
                    <span className="font-black text-textPrimary">{ar ? r.displayAr : r.displayEn}</span>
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

const Layout: React.FC = () => {
  const { language, setLanguage, isRTL } = useLanguage();
  const { settings } = useData();
  const { logout, user, userRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const { accessContext, canAccessPath } = usePermissions();
  const hubs = useMemo(() => buildHubs(accessContext, { isWeb: isWebRuntime() }), [accessContext]);
  const activeHub = useMemo(() => findHubForPath(location.pathname, hubs), [location.pathname, hubs]);

  const hubSections = useMemo(() => {
    const bySection = new Map<HubSectionId, BuiltHub[]>();
    for (const hub of hubs) {
      const list = bySection.get(hub.section);
      if (list) list.push(hub);
      else bySection.set(hub.section, [hub]);
    }
    return (Object.keys(HUB_SECTIONS) as HubSectionId[])
      .sort((a, b) => HUB_SECTIONS[a].order - HUB_SECTIONS[b].order)
      .map((sectionId) => ({
        id: sectionId,
        ...HUB_SECTIONS[sectionId],
        hubs: bySection.get(sectionId) ?? [],
      }))
      .filter((s) => s.hubs.length > 0);
  }, [hubs]);

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [outbox, setOutbox] = useState(() => (isWebRuntime() ? outboxSummary() : null));
  const pendingOutboxCount = outbox?.total ?? 0;

  useEffect(() => {
    if (!isWebRuntime()) return;
    const syncCount = () => setOutbox(outboxSummary());
    syncCount();
    const unsub = subscribeOutbox(syncCount);
    window.addEventListener('storage', syncCount);
    return () => {
      unsub();
      window.removeEventListener('storage', syncCount);
    };
  }, []);

  const handleLogoutClick = async () => {
    const count = isWebRuntime() ? getPendingOutboxCount() : 0;
    if (count > 0) {
      const ok = await confirmDialog(
        language === 'ar'
          ? `توجد ${count} دفعة مبيعات معلّقة لم تُرسل للخادم بعد. هل تريد تسجيل الخروج؟ (ستبقى محفوظة لهذا المتجر عند العودة)`
          : `${count} pending operation(s) have not synced yet. Sign out anyway? (They stay saved for this store)`,
      );
      if (!ok) return;
    }
    logout();
  };
  const [isCollapsed, setIsCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebarCollapsed');
    return saved === 'true';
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

  const getPageTitle = () => {
    const pg = findPage(location.pathname);
    if (pg) return language === 'ar' ? pg.labelAr : pg.labelEn;
    if (activeHub) return language === 'ar' ? activeHub.labelAr : activeHub.labelEn;
    return language === 'ar' ? 'لوحة التحكم' : 'Dashboard';
  };

  return (
    <div className="flex h-dvh bg-background text-textPrimary font-cairo overflow-hidden relative">
      <CommandMenu isOpen={isCommandOpen} onClose={() => setIsCommandOpen(false)} hubs={hubs} />

      {isSidebarOpen && <div className="fixed inset-0 bg-black/50 z-40 md:hidden no-print backdrop-blur-sm" onClick={() => setIsSidebarOpen(false)} />}

      <aside
        className={`fixed inset-y-0 start-0 z-50 no-print bg-surface border-e border-cardAccent flex flex-col shadow-2xl transition-all duration-300 md:static md:translate-x-0 
          ${isSidebarOpen ? 'translate-x-0' : 'invisible md:visible ' + (isRTL ? 'translate-x-full' : '-translate-x-full')} 
          ${isCollapsed ? 'w-20' : 'w-60'}`}
      >
        {/* Header */}
        <div className={`min-h-20 py-3 flex ${isCollapsed ? 'items-center justify-center px-2' : 'items-center justify-between gap-2 px-4'}`}>
          {isCollapsed ? (
            <button
              type="button"
              onClick={() => setIsCollapsed(false)}
              aria-label={language === 'ar' ? 'توسيع القائمة الجانبية' : 'Expand sidebar'}
              title={language === 'ar' ? 'فتح القائمة الجانبية' : 'Open sidebar'}
              className="group relative w-10 h-10 bg-primary rounded-xl flex items-center justify-center text-white font-black text-xl shadow-lg glow-primary shrink-0 cursor-pointer transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              <span className="transition-opacity duration-200 group-hover:opacity-0 group-focus-visible:opacity-0">
                {language === 'ar' ? 'م' : 'S'}
              </span>
              <PanelLeft
                size={20}
                className="absolute inset-0 m-auto opacity-0 scale-90 transition-all duration-200 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:scale-100"
              />
            </button>
          ) : (
            <>
              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                <div className="w-10 h-10 bg-primary rounded-xl flex items-center justify-center text-white font-black text-xl shadow-lg glow-primary shrink-0">
                  {language === 'ar' ? 'م' : 'S'}
                </div>
                {(() => {
                  const storeName = (language === 'ar' ? settings.restaurantNameAr : settings.restaurantNameEn) || settings.restaurantNameAr || '';
                  const nameSizeCls = storeName.length > 22 ? 'text-xs' : storeName.length > 14 ? 'text-sm' : 'text-base';
                  return (
                    <h1 className={`font-black ${nameSizeCls} text-textPrimary leading-snug break-words min-w-0`}>
                      {storeName}
                    </h1>
                  );
                })()}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsCollapsed(true)}
                  aria-label={language === 'ar' ? 'طي القائمة الجانبية' : 'Collapse sidebar'}
                  className="hidden md:flex p-1.5 text-secondary bg-background rounded-xl border border-cardAccent hover:text-primary transition-colors"
                >
                  <PanelLeftClose size={18} />
                </button>
                <button className="md:hidden p-1 text-secondary hover:text-textPrimary" onClick={() => setIsSidebarOpen(false)}>
                  <X size={22} />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 min-h-0 py-2.5 overflow-y-auto overscroll-contain custom-scrollbar">
          {hubSections.map((section, sectionIndex) => (
            <div key={section.id}>
              {/* عنوان القسم */}
              {!isCollapsed && section.id !== 'none' && (
                <div className="px-6 py-2 mt-4 mb-2">
                  <h3 className="text-xs font-black uppercase tracking-widest text-secondary/60">
                    {language === 'ar' ? section.labelAr : section.labelEn}
                  </h3>
                </div>
              )}

              {/* مداخل القسم */}
              {section.hubs.map((hub) => {
                const Icon = SIDEBAR_ICONS[hub.icon] || FileText;
                const isActive = activeHub?.id === hub.id;
                return (
                  <div key={hub.id} className="mx-3 mb-1">
                    <NavLink
                      to={hub.defaultPath}
                      onClick={() => setIsSidebarOpen(false)}
                      title={isCollapsed ? (language === 'ar' ? hub.labelAr : hub.labelEn) : ''}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-300 group relative
                        ${isActive ? 'bg-primary/10 text-primary glow-primary' : 'text-secondary hover:text-textPrimary hover:bg-cardAccent'}
                        ${isCollapsed ? 'justify-center px-0' : ''}`}
                    >
                      <Icon size={20} className="transition-transform group-hover:scale-110 shrink-0" />
                      {!isCollapsed && (
                        <span className="font-bold text-sm whitespace-nowrap flex-1 text-start">
                          {language === 'ar' ? hub.labelAr : hub.labelEn}
                        </span>
                      )}
                      {isActive && !isCollapsed && (
                        <div className="absolute start-0 top-1/2 -translate-y-1/2 w-1.5 h-8 bg-primary rounded-e-full sidebar-active-indicator" />
                      )}
                    </NavLink>
                  </div>
                );
              })}

              {/* فاصل بين الأقسام */}
              {sectionIndex < hubSections.length - 1 && (
                <div className="mx-4 my-2">
                  <div className="h-px bg-gradient-to-r from-transparent via-cardAccent to-transparent" />
                </div>
              )}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className={`p-4 bg-background/30 mt-auto space-y-2 ${isCollapsed ? 'flex flex-col items-center' : ''}`}>
          {canAccessPath('/presentation') && (
            <NavLink
              to="/presentation"
              onClick={() => setIsSidebarOpen(false)}
              title={isCollapsed ? (language === 'ar' ? 'عن النظام' : 'About System') : ''}
              className={({ isActive }) =>
                `flex items-center justify-center gap-2.5 px-3 py-2 w-full rounded-xl transition-all text-xs font-bold border border-cardAccent ${
                  isActive
                    ? 'bg-primary/10 text-primary border-primary/30'
                    : 'bg-surface text-secondary hover:text-textPrimary hover:bg-cardAccent/50'
                } ${isCollapsed ? 'px-0 w-12 h-10' : ''}`
              }
            >
              <InfoIcon size={16} className="shrink-0" />
              {!isCollapsed && <span>{language === 'ar' ? 'عن النظام' : 'About System'}</span>}
            </NavLink>
          )}
          <button
            onClick={handleLogoutClick}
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
          <div className="flex items-center gap-3 md:gap-4 flex-1 min-w-0">
            <button className="md:hidden shrink-0 p-2 text-textPrimary bg-background rounded-xl border border-cardAccent" onClick={() => setIsSidebarOpen(true)}>
              <MenuIcon size={24} />
            </button>
            <div className="flex items-center gap-2 md:gap-4 flex-1 min-w-0">
              <h2 className="text-lg font-black text-textPrimary truncate min-w-0" title={getPageTitle()}>{getPageTitle()}</h2>
              {pendingOutboxCount > 0 && (
                <span
                  data-testid="pending-outbox-badge"
                  className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-black whitespace-nowrap"
                >
                  {pendingOutboxCount} {language === 'ar' ? 'مبيعات معلّقة' : 'pending sync'}
                </span>
              )}
              {!!outbox?.blocked && (
                <span role="alert" title={outbox.blockedReason} className="block min-w-[5rem] truncate px-2.5 py-1 rounded-xl bg-red-500/15 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-black">
                  {language === 'ar' ? `${outbox.blocked} رفضها الخادم: ${outbox.blockedReason ?? ''}` : `${outbox.blocked} refused by the server: ${outbox.blockedReason ?? ''}`}
                </span>
              )}
              {!!outbox?.others.length && (
                <span data-testid="outbox-others" title={outbox.others.map((o) => o.userName).join('، ')} className="block min-w-[5rem] truncate px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-black">
                  {language === 'ar'
                    ? `مبيعات معلّقة للموظف ${outbox.others.map((o) => o.userName).join('، ')}: تُرسل عند دخوله من هذا الجهاز`
                    : `Pending sales of ${outbox.others.map((o) => o.userName).join(', ')}: sent when they sign in here`}
                </span>
              )}
              <button
                onClick={() => setIsCommandOpen(true)}
                className="hidden md:flex shrink-0 items-center gap-3 px-4 py-2 bg-background border border-cardAccent rounded-2xl text-secondary hover:text-textPrimary transition-all group"
              >
                <Search size={14} className="group-hover:text-primary transition-colors" />
                <span className="text-xs font-black uppercase tracking-widest">
                  {language === 'ar' ? 'بحث (Ctrl+K)' : 'Search (Ctrl+K)'}
                </span>
              </button>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 md:gap-4 relative ms-2">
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
        <HubTabs hub={activeHub} icons={SIDEBAR_ICONS} />
        <main className="flex-1 overflow-x-hidden overflow-y-auto p-4 md:p-5 custom-scrollbar relative">
          <ErrorBoundary resetKey={location.pathname}><Outlet /></ErrorBoundary>
          <DocumentViewer />
        </main>
      </div>
    </div>
  );
};

export default Layout;

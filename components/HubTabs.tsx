import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { findPage } from '../core/modules/registry';
import { resolveHubTabsForPath, type BuiltHub } from '../core/modules/hubs';

export interface HubTabsProps {
  hub: BuiltHub | undefined;
  icons?: Record<string, React.ComponentType<{ size?: number; className?: string }>>;
}

export const HubTabs: React.FC<HubTabsProps> = ({ hub, icons }) => {
  const { language, isRTL } = useLanguage();
  const ar = language === 'ar';
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const [canScrollStart, setCanScrollStart] = useState(false);
  const [canScrollEnd, setCanScrollEnd] = useState(false);

  const activePageId = useMemo(() => {
    const pg = findPage(location.pathname);
    return pg ? (pg.aliasOf ?? pg.id) : null;
  }, [location.pathname]);

  const updateScrollEdges = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 2) {
      setCanScrollStart(false);
      setCanScrollEnd(false);
      return;
    }
    const left = Math.abs(el.scrollLeft);
    setCanScrollStart(left > 2);
    setCanScrollEnd(left < maxScroll - 2);
  }, []);

  useEffect(() => {
    const activeEl = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    activeEl?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    updateScrollEdges();
  }, [location.pathname, hub?.id, updateScrollEdges]);

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    updateScrollEdges();
    el.addEventListener('scroll', updateScrollEdges, { passive: true });
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateScrollEdges);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', updateScrollEdges);
      ro?.disconnect();
    };
  }, [hub?.id, updateScrollEdges]);

  const tabs = useMemo(() => resolveHubTabsForPath(hub, location.pathname), [hub, location.pathname]);

  if (!hub || (!hub.showTabs && tabs.length <= 1)) return null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLAnchorElement>, index: number) => {
    const nextKey = isRTL ? 'ArrowLeft' : 'ArrowRight';
    const prevKey = isRTL ? 'ArrowRight' : 'ArrowLeft';
    if (e.key !== nextKey && e.key !== prevKey) return;

    e.preventDefault();
    const links = navRef.current?.querySelectorAll<HTMLAnchorElement>('a[data-hub-tab]');
    if (!links || links.length === 0) return;

    const delta = e.key === nextKey ? 1 : -1;
    const nextIndex = (index + delta + links.length) % links.length;
    const target = links[nextIndex];
    target?.focus();
    target?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  };

  return (
    <div className="px-4 md:px-5 py-2.5 bg-background/80 backdrop-blur-sm border-b border-cardAccent/80 shrink-0 no-print">
      <div className="relative w-fit max-w-full mx-auto rounded-2xl overflow-hidden">
        <nav
          ref={navRef}
          aria-label={ar ? hub.labelAr : hub.labelEn}
          className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-surface border border-cardAccent shadow-sm overflow-x-auto no-scrollbar max-w-full"
        >
          {tabs.map((tab, index) => {
            const Icon = tab.page.icon && icons ? icons[tab.page.icon] : undefined;
            const isTabActive =
              activePageId !== null &&
              (tab.coveredPageIds.includes(activePageId) ||
                (activePageId === 'inventory.warehouses' && tab.coveredPageIds.includes('basic-data.branches')));
            return (
              <Link
                key={tab.pageId}
                to={tab.path}
                aria-current={isTabActive ? 'page' : undefined}
                data-hub-tab=""
                onKeyDown={(e) => handleKeyDown(e, index)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm whitespace-nowrap transition-all duration-200 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                  isTabActive
                    ? 'bg-primary text-white shadow-md shadow-primary/25 font-black'
                    : 'text-secondary hover:text-textPrimary hover:bg-background font-bold'
                }`}
              >
                {Icon && <Icon size={15} className="shrink-0" />}
                <span>{ar ? tab.labelAr : tab.labelEn}</span>
              </Link>
            );
          })}
        </nav>
        {canScrollStart && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-1 start-1 w-8 rounded-s-xl bg-gradient-to-e from-surface via-surface/80 to-transparent"
          />
        )}
        {canScrollEnd && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-1 end-1 w-8 rounded-e-xl bg-gradient-to-s from-surface via-surface/80 to-transparent"
          />
        )}
      </div>
    </div>
  );
};

export default HubTabs;

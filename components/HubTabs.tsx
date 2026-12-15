import React, { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import type { BuiltHub } from '../core/modules/hubs';

export interface HubTabsProps {
  hub: BuiltHub | undefined;
}

export const HubTabs: React.FC<HubTabsProps> = ({ hub }) => {
  const { language, isRTL } = useLanguage();
  const ar = language === 'ar';
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const activeEl = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    activeEl?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [location.pathname, hub?.id]);

  if (!hub || !hub.showTabs) return null;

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
    <nav
      ref={navRef}
      aria-label={ar ? hub.labelAr : hub.labelEn}
      className="flex items-center gap-1 overflow-x-auto no-scrollbar px-4 md:px-5 py-2 bg-surface border-b border-cardAccent shrink-0 no-print"
    >
      {hub.tabs.map((tab, index) => (
        <NavLink
          key={tab.pageId}
          to={tab.path}
          end
          data-hub-tab=""
          onKeyDown={(e) => handleKeyDown(e, index)}
          className={({ isActive }) =>
            `px-3.5 py-1.5 rounded-xl text-sm font-bold whitespace-nowrap transition-all shrink-0 ${
              isActive
                ? 'bg-primary/10 text-primary'
                : 'text-secondary hover:text-textPrimary hover:bg-cardAccent/50'
            }`
          }
        >
          {ar ? tab.labelAr : tab.labelEn}
        </NavLink>
      ))}
    </nav>
  );
};

export default HubTabs;

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../context/LanguageContext', () => ({
  useLanguage: () => ({ language: 'ar', isRTL: true }),
}));

import { HubTabs } from '../components/HubTabs';
import { buildHubs, findHubForPath } from '../core/modules/hubs';
import { legacyAccessContext } from '../security/legacyPermissions';

describe('HubTabs active tab resolution (R4-3)', () => {
  const hubs = buildHubs(legacyAccessContext('admin'), { isWeb: true });

  it.each([
    ['/sales', '/invoices/sales'],
    ['/purchases', '/invoices/purchases'],
    ['/menu', '/basic-data/items'],
    ['/categories', '/basic-data/categories'],
    ['/inventory', '/inventory/balances'],
    ['/treasury', '/treasury/cash'],
    ['/employees', '/hr/employees'],
    ['/settings', '/settings/system'],
    ['/invoices/sales-returns', '/invoices/sales-returns'],
  ])('highlights primary tab %s when visiting %s', (visitPath, expectedTabHref) => {
    const hub = findHubForPath(visitPath, hubs);
    expect(hub?.showTabs).toBe(true);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: [visitPath] },
        React.createElement(HubTabs, { hub }),
      ),
    );

    const activeHrefMatch = html.match(/<a[^>]*aria-current="page"[^>]*href="([^"]+)"|<a[^>]*href="([^"]+)"[^>]*aria-current="page"/);
    const activeHref = activeHrefMatch?.[1] ?? activeHrefMatch?.[2];
    expect(activeHref).toBe(expectedTabHref);
  });
});

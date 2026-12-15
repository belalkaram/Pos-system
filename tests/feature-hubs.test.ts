import { describe, it, expect } from 'vitest';
import {
  HUBS,
  HUB_BY_ID,
  HUB_BY_PAGE_ID,
  HUB_EXCLUDED_PAGE_IDS,
  HUB_SECTIONS,
  buildHubs,
  findHubForPath,
} from '../core/modules/hubs';
import { buildNavigation, type AccessContext } from '../core/modules/navigation';
import { MODULES, VERTICAL_IDS, type Vertical } from '../core/modules/registry';
import { compilePermissions } from '../core/permissions/engine';
import { ROLE_TEMPLATES } from '../core/roles/templates';
import { effectiveModules, type TenantConfig } from '../core/tenancy/tenancy';

function makeCtx(roleSlug: string, vertical: Vertical, planId = 'enterprise'): AccessContext {
  const tenant: TenantConfig = { id: 't1', vertical, planId, status: 'active' };
  const role = ROLE_TEMPLATES[roleSlug];
  if (!role) throw new Error(`Unknown role template: ${roleSlug}`);
  return {
    permissions: compilePermissions([role]),
    modules: effectiveModules(tenant),
  };
}

describe('H1 hubs engine', () => {
  it('defines 19 active hubs with valid sections and unique IDs', () => {
    expect(HUBS).toHaveLength(19);
    expect(HUB_BY_ID.size).toBe(19);
    for (const hub of HUBS) {
      expect(HUB_SECTIONS[hub.section]).toBeDefined();
      expect(hub.tabs.length).toBeGreaterThan(0);
    }
  });

  it('covers every non-hidden active tenant page in MODULES exactly once (excluding HUB_EXCLUDED_PAGE_IDS)', () => {
    const activeVisibleTenantPageIds = MODULES.filter((m) => !m.platform && m.status !== 'planned')
      .flatMap((m) => m.pages)
      .filter((pg) => !pg.hidden && !HUB_EXCLUDED_PAGE_IDS.has(pg.id))
      .map((pg) => pg.id);

    const hubTabPageIds: string[] = [];
    const seen = new Map<string, string>();
    for (const hub of HUBS) {
      for (const tab of hub.tabs) {
        const ids = tab.mergedWith ? [tab.pageId, tab.mergedWith.pageId] : [tab.pageId];
        for (const pid of ids) {
          hubTabPageIds.push(pid);
          expect(seen.has(pid), `Duplicate pageId ${pid} in ${hub.id} and ${seen.get(pid)}`).toBe(false);
          seen.set(pid, hub.id);
        }
      }
    }

    const missing = activeVisibleTenantPageIds.filter((id) => !seen.has(id));
    const extra = hubTabPageIds.filter((id) => !activeVisibleTenantPageIds.includes(id));

    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
    expect(HUB_BY_PAGE_ID.size).toBe(activeVisibleTenantPageIds.length);
  });

  it('matches buildNavigation page set across all roles × verticals × plans', () => {
    const roles = Object.keys(ROLE_TEMPLATES);
    const plans = ['enterprise', 'basic'];

    for (const planId of plans) {
      for (const vertical of VERTICAL_IDS) {
        for (const roleSlug of roles) {
          const ctx = makeCtx(roleSlug, vertical, planId);
          const hubs = buildHubs(ctx);
          const nav = buildNavigation(ctx);

          const hubPageIds = new Set(hubs.flatMap((h) => h.tabs.flatMap((t) => t.coveredPageIds)));
          const navPageIds = new Set(
            nav
              .flatMap((g) => g.modules.flatMap((m) => m.pages.map((p) => p.id)))
              .filter((id) => !HUB_EXCLUDED_PAGE_IDS.has(id)),
          );

          expect(hubPageIds).toEqual(navPageIds);
        }
      }
    }
  });

  it('applies soloFallback to fold basic-data.agents into hr for restaurant and cafe owners', () => {
    for (const vertical of ['restaurant', 'cafe'] as const) {
      const hubs = buildHubs(makeCtx('owner', vertical, 'enterprise'));
      expect(hubs.find((h) => h.id === 'sales-team')).toBeUndefined();
      const hr = hubs.find((h) => h.id === 'hr');
      expect(hr).toBeDefined();
      expect(hr!.tabs.some((t) => t.pageId === 'basic-data.agents')).toBe(true);
    }

    // In supermarket, sales-team has 4 tabs so it stays its own hub
    const marketHubs = buildHubs(makeCtx('owner', 'supermarket', 'enterprise'));
    const salesTeam = marketHubs.find((h) => h.id === 'sales-team');
    expect(salesTeam).toBeDefined();
    expect(salesTeam!.showTabs).toBe(true);
    expect(salesTeam!.tabs).toHaveLength(4);
  });

  it('does not fold soloFallback if targetHubId (hr) has 0 accessible tabs', () => {
    const ctx: AccessContext = {
      permissions: compilePermissions([
        {
          slug: 'agents_only',
          nameAr: 'مندوبون فقط',
          nameEn: 'Agents Only',
          grants: [{ resource: 'agents', action: 'view', scope: 'all' }],
        },
      ]),
      modules: effectiveModules({ id: 't1', vertical: 'restaurant', planId: 'enterprise', status: 'active' }),
    };

    const hubs = buildHubs(ctx);
    const salesTeam = hubs.find((h) => h.id === 'sales-team');
    expect(salesTeam).toBeDefined();
    expect(salesTeam!.showTabs).toBe(false);
    expect(salesTeam!.labelAr).toBe('مندوبو المبيعات');
    expect(salesTeam!.labelEn).toBe('Sales Agents');
  });

  it('sets showTabs=false and uses page label for single-tab hubs', () => {
    const hubs = buildHubs(makeCtx('owner', 'supermarket', 'enterprise'));
    const home = hubs.find((h) => h.id === 'home')!;
    const pos = hubs.find((h) => h.id === 'pos')!;
    const shifts = hubs.find((h) => h.id === 'shifts')!;
    const sales = hubs.find((h) => h.id === 'sales')!;

    for (const solo of [home, pos, shifts]) {
      expect(solo.tabs).toHaveLength(1);
      expect(solo.showTabs).toBe(false);
      expect(solo.labelAr).toBe(solo.tabs[0].page.labelAr);
      expect(solo.labelEn).toBe(solo.tabs[0].page.labelEn);
      expect(solo.defaultPath).toBe(solo.tabs[0].path);
    }

    expect(sales.showTabs).toBe(true);
    expect(sales.labelAr).toBe('المبيعات');
    expect(sales.labelEn).toBe('Sales');
    expect(sales.defaultPath).toBe('/invoices/sales');
  });

  it('hides webOnly pages (promotions.list and expiry.dates) when isWeb is false', () => {
    const ctx = makeCtx('owner', 'supermarket', 'enterprise');
    const webHubs = buildHubs(ctx, { isWeb: true });
    expect(webHubs.find((h) => h.id === 'items')!.tabs.some((t) => t.pageId === 'promotions.list')).toBe(true);
    expect(webHubs.find((h) => h.id === 'inventory')!.tabs.some((t) => t.pageId === 'expiry.dates')).toBe(true);

    const desktopHubs = buildHubs(ctx, { isWeb: false });
    expect(desktopHubs.find((h) => h.id === 'items')!.tabs.some((t) => t.pageId === 'promotions.list')).toBe(false);
    expect(desktopHubs.find((h) => h.id === 'inventory')!.tabs.some((t) => t.pageId === 'expiry.dates')).toBe(false);
  });

  it('findHubForPath resolves aliases and exact paths without startsWith bugs', () => {
    const ownerRestHubs = buildHubs(makeCtx('owner', 'restaurant', 'enterprise'));

    const aliasExpectations: Array<[string, string]> = [
      ['/sales', 'sales'],
      ['/purchases', 'purchases'],
      ['/menu', 'items'],
      ['/categories', 'items'],
      ['/inventory', 'inventory'],
      ['/treasury', 'treasury'],
      ['/employees', 'hr'],
      ['/settings', 'settings'],
      ['/shifts', 'shifts'],
      ['/tables', 'tables'],
      ['/kitchen', 'kitchen'],
      ['/warehouses', 'inventory'],
      ['/reports', 'reports'],
    ];

    for (const [aliasPath, expectedHubId] of aliasExpectations) {
      expect(findHubForPath(aliasPath)?.id).toBe(expectedHubId);
      expect(findHubForPath(aliasPath, ownerRestHubs)?.id).toBe(expectedHubId);
    }

    expect(findHubForPath('/presentation')).toBeUndefined();
    expect(findHubForPath('/unknown-route')).toBeUndefined();
    expect(findHubForPath('/pos/kitchen')?.id).toBe('kitchen');
    expect(findHubForPath('/pos')?.id).toBe('pos');
  });

  it('matches exact hub counts from H-1', () => {
    const cases: Array<[string, Vertical, string, number]> = [
      ['owner', 'supermarket', 'enterprise', 16],
      ['owner', 'restaurant', 'enterprise', 17],
      ['owner', 'cafe', 'enterprise', 17],
      ['branch_manager', 'supermarket', 'enterprise', 13],
      ['branch_manager', 'restaurant', 'enterprise', 16],
      ['accountant', 'supermarket', 'enterprise', 10],
      ['cashier', 'supermarket', 'enterprise', 5],
      ['cashier', 'restaurant', 'enterprise', 7],
      // Basic plan excludes `hr` and `sales-team`, so `basic-data.agents` (from core `basic-data`)
      // cannot fold into `hr` and remains a solo hub (+1 compared to H-1's 12/14 estimate).
      ['owner', 'supermarket', 'basic', 13],
      ['owner', 'restaurant', 'basic', 15],
    ];

    for (const [role, vertical, plan, expectedCount] of cases) {
      const hubs = buildHubs(makeCtx(role, vertical, plan));
      expect(hubs.length, `${plan} ${role} (${vertical})`).toBe(expectedCount);
    }
  });

  describe('disabledPages', () => {
    it('hides only the locked tab when one tab is disabled (invoices.deleted)', () => {
      const base = makeCtx('owner', 'supermarket', 'enterprise');
      const hubs = buildHubs({ ...base, disabledPages: new Set(['invoices.deleted']) });
      const sales = hubs.find((h) => h.id === 'sales')!;
      expect(sales).toBeDefined();
      expect(sales.tabs.map((t) => t.pageId)).toEqual(['invoices.sales', 'invoices.sales-returns']);
    });

    it('shifts defaultPath to the next tab when the first tab is disabled (invoices.purchases)', () => {
      const base = makeCtx('owner', 'supermarket', 'enterprise');
      const hubs = buildHubs({ ...base, disabledPages: new Set(['invoices.purchases']) });
      const purchases = hubs.find((h) => h.id === 'purchases')!;
      expect(purchases).toBeDefined();
      expect(purchases.tabs.map((t) => t.pageId)).toEqual(['invoices.purchase-returns']);
      expect(purchases.defaultPath).toBe('/invoices/purchase-returns');
    });

    it('removes the hub completely when all its tabs are disabled (manufacturing.*)', () => {
      const base = makeCtx('owner', 'supermarket', 'enterprise');
      const hubs = buildHubs({
        ...base,
        disabledPages: new Set(['manufacturing.bom', 'manufacturing.orders', 'manufacturing.movement']),
      });
      expect(hubs.find((h) => h.id === 'manufacturing')).toBeUndefined();
    });

    it('keeps basic-data.agents as a solo hub when all hr pages are disabled', () => {
      const base = makeCtx('owner', 'restaurant', 'enterprise');
      const hubs = buildHubs({
        ...base,
        disabledPages: new Set(['hr.employees', 'hr.attendance', 'hr.payroll', 'hr.loans']),
      });
      expect(hubs.find((h) => h.id === 'hr')).toBeUndefined();
      const salesTeam = hubs.find((h) => h.id === 'sales-team');
      expect(salesTeam).toBeDefined();
      expect(salesTeam!.showTabs).toBe(false);
      expect(salesTeam!.tabs.map((t) => t.pageId)).toEqual(['basic-data.agents']);
    });
  });

  it('R4-1: never duplicates tab labels within any hub across all roles, verticals, and plans, and uses المندوبون in hr', () => {
    const restHr = buildHubs(makeCtx('owner', 'restaurant', 'enterprise')).find((h) => h.id === 'hr')!;
    const agentsTab = restHr.tabs.find((t) => t.pageId === 'basic-data.agents')!;
    expect(agentsTab.labelAr).toBe('المندوبون');
    expect(agentsTab.labelEn).toBe('Sales Agents');

    for (const roleSlug of Object.keys(ROLE_TEMPLATES)) {
      for (const vertical of VERTICAL_IDS) {
        for (const planId of ['enterprise', 'basic']) {
          const hubs = buildHubs(makeCtx(roleSlug, vertical, planId));
          for (const h of hubs) {
            const arLabels = h.tabs.map((t) => t.labelAr);
            const enLabels = h.tabs.map((t) => t.labelEn);
            expect(new Set(arLabels).size, `${planId}/${vertical}/${roleSlug}/${h.id} AR: ${arLabels.join(', ')}`).toBe(arLabels.length);
            expect(new Set(enLabels).size, `${planId}/${vertical}/${roleSlug}/${h.id} EN: ${enLabels.join(', ')}`).toBe(enLabels.length);
          }
        }
      }
    }
  });
});

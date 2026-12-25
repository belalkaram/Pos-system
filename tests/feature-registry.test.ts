import { describe, it, expect } from 'vitest';
import {
  ALL_PAGES,
  CAPABILITIES,
  CAPABILITY_BY_ID,
  MODULES,
  PAGE_BY_ID,
  RESOURCE_MODULE,
} from '../core/modules/registry';
import { canAccessPath } from '../core/modules/navigation';
import { buildHubs } from '../core/modules/hubs';
import { can } from '../core/permissions/engine';
import { ROLE_TEMPLATES } from '../core/roles/templates';
import { legacyAccessContext } from '../security/legacyPermissions';
import type { Role } from '../security/routeGuard';
import { SIDEBAR_ICONS } from '../components/Layout';

const LEGACY_FULL_PATHS: readonly string[] = [
  '/', '/presentation',
  '/basic-data/customers', '/basic-data/suppliers', '/basic-data/branches', '/basic-data/categories',
  '/basic-data/items', '/basic-data/price-lists', '/basic-data/banks', '/basic-data/agents',
  '/customers/receipts', '/customers/accounts', '/customers/pricing', '/customers/discounts',
  '/suppliers/payments', '/suppliers/accounts', '/suppliers/discounts',
  '/invoices/sales', '/invoices/purchases', '/invoices/sales-returns', '/invoices/purchase-returns',
  '/invoices/reports', '/invoices/deleted',
  '/inventory/balances', '/inventory/movement', '/inventory/orders', '/inventory/count',
  '/inventory/shortage', '/inventory/barcode', '/inventory/profits', '/inventory/expiry',
  '/manufacturing/orders', '/manufacturing/movement',
  '/sales-team/dashboard', '/sales-team/targets', '/sales-team/commissions',
  '/mobile-sales/vehicles', '/mobile-sales/inventory', '/mobile-sales/operations',
  '/mobile-sales/routes', '/mobile-sales/settlements',
  '/pos', '/pos/kitchen', '/pos/tables', '/pos/shifts', '/pos/reports', '/pos/promotions', '/pos/reservations', '/delivery', '/delivery/settlement', '/delivery/drivers', '/delivery/zones',
  '/treasury/cash', '/treasury/daily', '/treasury/monthly-profits', '/treasury/installments',
  '/treasury/transfers', '/treasury/bank-statements', '/treasury/reconciliation', '/treasury/checks',
  '/accounting/chart', '/accounting/journal', '/accounting/ledger', '/accounting/cost-centers',
  '/accounting/fixed-assets', '/accounting/trial-balance', '/accounting/balance-sheet', '/accounting/income-statement',
  '/hr/employees', '/hr/attendance', '/hr/payroll', '/hr/loans',
  '/settings/users', '/settings/system', '/settings/import', '/settings/audit', '/settings/backup',
];

const WEB_ONLY = new Set(['/inventory/expiry', '/pos/promotions', '/pos/reservations', '/delivery', '/delivery/settlement', '/delivery/drivers', '/delivery/zones']);

function legacyExpectedFor(role: Role, isWeb: boolean): string[] {
  const ctx = legacyAccessContext(role);
  const allow = (p: string) => {
    const pg = ALL_PAGES.find((x) => x.path === p);
    if (!pg) return false;
    if (!isWeb && WEB_ONLY.has(p)) return false;
    if (!ctx.modules.has(pg.moduleId)) return false;
    if (pg.resource === null) return true;
    return can(ctx.permissions, pg.resource, 'view');
  };
  return LEGACY_FULL_PATHS.filter(allow);
}

describe('feature registry invariants (F1)', () => {
  it('every page has a unique non-empty id', () => {
    const ids = ALL_PAGES.map((p) => p.id);
    expect(ids.every((id) => id.trim().length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every aliasOf points to an existing non-hidden primary page', () => {
    for (const pg of ALL_PAGES) {
      if (!pg.aliasOf) continue;
      const target = PAGE_BY_ID.get(pg.aliasOf);
      expect(target, `${pg.id} -> ${pg.aliasOf}`).toBeDefined();
      expect(target!.hidden, `${pg.id} target ${pg.aliasOf} should not be hidden`).toBeFalsy();
    }
  });

  it('every non-alias page with a resource owns a unique resource (Decision #6)', () => {
    const seen = new Map<string, string>();
    for (const pg of ALL_PAGES) {
      if (pg.aliasOf || pg.resource === null) continue;
      const prev = seen.get(pg.resource);
      expect(prev, `resource "${pg.resource}" shared between ${prev} and ${pg.id}`).toBeUndefined();
      seen.set(pg.resource, pg.id);
    }
  });

  it('financial_statements is split into trial_balance, balance_sheet, income_statement', () => {
    expect(RESOURCE_MODULE.has('financial_statements')).toBe(false);
    expect(RESOURCE_MODULE.get('trial_balance')).toBe('accounting');
    expect(RESOURCE_MODULE.get('balance_sheet')).toBe('accounting');
    expect(RESOURCE_MODULE.get('income_statement')).toBe('accounting');

    const accGrants = new Set(ROLE_TEMPLATES.accountant.grants.map((g) => g.resource));
    expect(accGrants.has('financial_statements')).toBe(false);
    expect(accGrants.has('trial_balance')).toBe(true);
    expect(accGrants.has('balance_sheet')).toBe(true);
    expect(accGrants.has('income_statement')).toBe(true);
  });

  it('locked pages enforce Owner Decision #2', () => {
    expect(PAGE_BY_ID.get('invoices.sales')?.lock).toBe('locked');
    expect(PAGE_BY_ID.get('settings.system')?.lock).toBe('locked');
    expect(PAGE_BY_ID.get('basic-data.items')?.lock).toBe('locked');
    expect(PAGE_BY_ID.get('basic-data.branches')?.lock).toBe('locked');
    expect(PAGE_BY_ID.get('pos.cashier')?.lock).toBe('locked');
    expect(PAGE_BY_ID.get('settings.users')?.lock).toBe('locked');
  });

  it('capabilities reference valid pages and have unique ids', () => {
    expect(CAPABILITIES.length).toBe(7);
    expect(CAPABILITY_BY_ID.size).toBe(CAPABILITIES.length);
    for (const c of CAPABILITIES) {
      expect(PAGE_BY_ID.has(c.pageId), c.id).toBe(true);
    }
  });

  it('every visible page and module icon exists in SIDEBAR_ICONS', () => {
    for (const m of MODULES) {
      if (m.platform || m.status === 'planned' || !m.pages.some((pg) => !pg.hidden)) continue;
      if (m.icon) expect(SIDEBAR_ICONS[m.icon], `module ${m.id} icon ${m.icon}`).toBeDefined();
      for (const pg of m.pages) {
        if (pg.hidden) continue;
        expect(pg.icon, `page ${pg.id} missing icon`).toBeTruthy();
        expect(SIDEBAR_ICONS[pg.icon!], `page ${pg.id} icon ${pg.icon}`).toBeDefined();
      }
    }
  });

  const roles: Role[] = ['admin', 'manager', 'accountant', 'cashier', 'chef'];
  for (const role of roles) {
    for (const isWeb of [false, true]) {
      it(`sidebar equivalence for ${role} (${isWeb ? 'web' : 'desktop'}): identical path set`, () => {
        const ctx = legacyAccessContext(role);
        const hubs = buildHubs(ctx, { isWeb });
        const actualPaths = hubs.flatMap((h) =>
          h.tabs.flatMap((t) => [t.path, ...(t.extraPages?.map((ep) => ep.path) ?? [])]),
        );
        if (canAccessPath(ctx, '/presentation')) actualPaths.push('/presentation');
        expect(new Set(actualPaths)).toEqual(new Set(legacyExpectedFor(role, isWeb)));
      });
    }
  }
});

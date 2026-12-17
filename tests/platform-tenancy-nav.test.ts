import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { effectiveModules, tenantAccess, withinLimit, planById, type TenantConfig } from '../core/tenancy/tenancy';
import { buildNavigation, canAccessPath, firstAccessiblePath } from '../core/modules/navigation';
import { buildHubs } from '../core/modules/hubs';
import { compilePermissions } from '../core/permissions/engine';
import { ROLE_TEMPLATES } from '../core/roles/templates';
import { ALL_PAGES, findPage } from '../core/modules/registry';
import { canAccessPath as legacyCanAccessPath, PATH_GROUPS, type Role } from '../security/routeGuard';
import { legacyAccessContext, LEGACY_TENANT } from '../security/legacyPermissions';

const tenant = (t: Partial<TenantConfig>): TenantConfig => ({ id: 't', vertical: 'supermarket', planId: 'enterprise', status: 'active', ...t });

describe('tenant modules', () => {
  it('verticals get different module sets', () => {
    const market = effectiveModules(tenant({ vertical: 'supermarket' }));
    const rest = effectiveModules(tenant({ vertical: 'restaurant' }));
    const cafe = effectiveModules(tenant({ vertical: 'cafe' }));
    expect(market.has('tables')).toBe(false);
    expect(market.has('mobile-sales')).toBe(true);
    expect(market.has('expiry')).toBe(true); // supermarket only
    expect(rest.has('expiry')).toBe(false);
    expect(rest.has('tables')).toBe(true);
    expect(rest.has('kitchen')).toBe(true);
    expect(cafe.has('kitchen')).toBe(true);
    expect(cafe.has('tables')).toBe(true); // cafes seat guests too (2026-12-11)
    for (const s of [market, rest, cafe]) {
      expect(s.has('pos')).toBe(true); // core
      expect(s.has('platform')).toBe(false); // never tenant-level
      expect(s.has('promotions')).toBe(true); // R7: every vertical
    }
  });

  it('plan restricts modules; core modules stay; overrides enable/disable', () => {
    const basic = effectiveModules(tenant({ vertical: 'restaurant', planId: 'basic' }));
    expect(basic.has('accounting')).toBe(false);
    expect(basic.has('tables')).toBe(true);
    expect(basic.has('invoices')).toBe(true);
    const custom = effectiveModules(tenant({ vertical: 'restaurant', planId: 'basic', moduleOverrides: { enable: ['accounting'], disable: ['tables', 'pos'] } }));
    expect(custom.has('accounting')).toBe(true);
    expect(custom.has('tables')).toBe(false);
    expect(custom.has('pos')).toBe(true); // core cannot be disabled
  });

  it('modules with unmet dependencies are dropped', () => {
    const s = effectiveModules(tenant({ vertical: 'restaurant', moduleOverrides: { disable: ['manufacturing'] } }));
    expect(s.has('manufacturing')).toBe(false);
    // kitchen requires pos (core) so it stays
    expect(s.has('kitchen')).toBe(true);
  });

  it('unknown plan ⇒ only core modules', () => {
    const s = effectiveModules(tenant({ planId: 'nope' }));
    expect(s.has('accounting')).toBe(false);
    expect(s.has('pos')).toBe(true);
  });

  it('tenant access states', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    expect(tenantAccess({ status: 'active' }, now)).toEqual({ allowed: true, readOnly: false });
    expect(tenantAccess({ status: 'suspended' }, now)).toEqual({ allowed: false, reason: 'SUSPENDED' });
    expect(tenantAccess({ status: 'trial', trialEndsAt: '2026-12-01T00:00:00Z' }, now)).toEqual({ allowed: false, reason: 'TRIAL_EXPIRED' });
    expect(tenantAccess({ status: 'trial', trialEndsAt: null }, now)).toEqual({ allowed: false, reason: 'TRIAL_EXPIRED' });
    expect(tenantAccess({ status: 'trial', trialEndsAt: '2026-12-11T00:00:00Z' }, now)).toEqual({ allowed: true, readOnly: false, trialDaysLeft: 3 });
  });

  it('plan limits', () => {
    expect(withinLimit(planById('basic'), 'maxUsers', 4)).toBe(true);
    expect(withinLimit(planById('basic'), 'maxUsers', 5)).toBe(false);
    expect(withinLimit(planById('enterprise'), 'maxBranches', 10_000)).toBe(true);
    expect(withinLimit(undefined, 'maxUsers', 0)).toBe(false);
  });
});

describe('navigation & route access', () => {
  const ctxFor = (slug: string, t: TenantConfig) => ({ permissions: compilePermissions([ROLE_TEMPLATES[slug]]), modules: effectiveModules(t) });

  it('longest-prefix page matching', () => {
    expect(findPage('/pos/kitchen')?.resource).toBe('kitchen');
    expect(findPage('/pos')?.resource).toBe('pos');
    expect(findPage('/pos/tables/')?.resource).toBe('tables');
    expect(findPage('/')?.resource).toBe('dashboard');
    expect(findPage('/does-not-exist')).toBeUndefined();
  });

  it('unknown paths are denied even for the owner', () => {
    const ctx = ctxFor('owner', tenant({}));
    expect(canAccessPath(ctx, '/does-not-exist')).toBe(false);
    expect(canAccessPath(ctx, '/accounting/chart')).toBe(true);
  });

  it('a disabled module is unreachable even for the owner', () => {
    const ctx = ctxFor('owner', tenant({ vertical: 'supermarket' }));
    expect(canAccessPath(ctx, '/pos/tables')).toBe(false);
    expect(buildNavigation(ctx).flatMap((g) => g.modules.map((m) => m.id))).not.toContain('tables');
  });

  it('cashier navigation shows only what the cashier may open', () => {
    const ctx = ctxFor('cashier', tenant({ vertical: 'restaurant' }));
    const paths = buildNavigation(ctx).flatMap((g) => g.modules.flatMap((m) => m.pages.map((p) => p.path)));
    expect(paths).toContain('/pos');
    expect(paths).toContain('/pos/tables');
    expect(paths).not.toContain('/settings/users');
    expect(paths).not.toContain('/accounting/chart');
    expect(paths.every((p) => canAccessPath(ctx, p))).toBe(true);
    expect(firstAccessiblePath(ctx)).toBeTruthy();
  });

  it('hidden legacy aliases never appear in navigation', () => {
    const ctx = ctxFor('owner', tenant({ vertical: 'restaurant' }));
    const paths = buildNavigation(ctx).flatMap((g) => g.modules.flatMap((m) => m.pages.map((p) => p.path)));
    expect(paths).not.toContain('/menu');
    expect(paths).not.toContain('/super-admin');
  });
});

describe('legacy equivalence (new engine == security/routeGuard for the 5 built-in roles)', () => {
  const roles: Role[] = ['admin', 'manager', 'accountant', 'cashier', 'chef'];
  const appRoutes = (() => {
    // tenant routes only: /super-admin children are relative to /super-admin (platform module)
    const src = fs.readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8').split('Super Admin Routes')[0];
    // redirects (element={<Navigate …/>}) are not pages, so they are skipped
    const nested = [...src.matchAll(/<Route path="([^"*]+)"([^\n]*)/g)].filter((m) => !m[2].includes('<Navigate')).map((m) => m[1]).filter((p) => p !== '/login' && p !== '/login/demo'); // public sign-in pages (demo one is dev-only)
    return nested.map((p) => (p.startsWith('/') ? p : '/' + p));
  })();
  const paths = [...new Set(['/', ...PATH_GROUPS.map(([p]) => p), ...ALL_PAGES.map((p) => p.path), ...appRoutes])];

  it('every route declared in App.tsx is registered', () => {
    for (const p of appRoutes) expect(findPage(p), p).toBeTruthy();
  });

  it('sidebar is generated from registry (no hardcoded MENU_GROUPS) and every entry is registered', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'Layout.tsx'), 'utf8');
    expect(src).not.toContain('MENU_GROUPS');
    const hubs = buildHubs(legacyAccessContext('admin'), { isWeb: true });
    const menu = hubs.flatMap((h) => h.tabs.map((t) => t.path));
    expect(menu.length).toBeGreaterThan(50);
    for (const p of menu) expect(findPage(p), p).toBeTruthy();
    // admin keeps every sidebar entry it has today
    for (const p of menu) expect(canAccessPath(legacyAccessContext('admin'), p), p).toBe(true);
  });

  it('LEGACY_TENANT enables every active module', () => {
    const mods = legacyAccessContext('admin').modules;
    for (const p of ALL_PAGES) if (p.moduleId !== 'platform') expect(mods.has(p.moduleId), p.moduleId).toBe(true);
    expect(LEGACY_TENANT.vertical).toBe('restaurant');
  });

  for (const r of roles) {
    it(`${r}: same decision on every known path`, () => {
      const ctx = legacyAccessContext(r);
      for (const p of paths) {
        if (!findPage(p)) continue; // group prefixes like /basic-data are not pages
        expect(canAccessPath(ctx, p), `${r} ${p}`).toBe(legacyCanAccessPath(r, p));
      }
    });
  }
});

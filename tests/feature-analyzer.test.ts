import { describe, it, expect } from 'vitest';
import {
  analyzeFeatureChange,
  effectiveFeatures,
  effectiveModules,
  type TenantConfig,
} from '../core/tenancy/tenancy';
import { ALL_PAGES } from '../core/modules/registry';
import { buildNavigation, canAccessPath, hasCapability } from '../core/modules/navigation';
import { compilePermissions } from '../core/permissions/engine';
import { ROLE_TEMPLATES } from '../core/roles/templates';

const tenant = (t: Partial<TenantConfig> = {}): TenantConfig => ({
  id: 't-f3',
  vertical: 'supermarket',
  planId: 'enterprise',
  status: 'active',
  ...t,
});

describe('effectiveFeatures & analyzeFeatureChange (F3)', () => {
  it('disabling basic-data.agents cascades to sales-team and pos.agent_select', () => {
    const a = analyzeFeatureChange(tenant(), [{ key: 'page:basic-data.agents', enabled: false }]);
    expect(a.ok).toBe(true);
    expect(a.cascades.map((c) => c.key)).toContain('module:sales-team');
    expect(a.cascades.map((c) => c.key)).toContain('cap:pos.agent_select');
    expect(a.next.modules.has('sales-team')).toBe(false);
    expect(a.next.capabilities.has('pos.agent_select')).toBe(false);
  });

  it('disabling basic-data.customers cascades to customers, installments, mobile-sales operations/routes, and pos.credit_sale + warns POS', () => {
    const a = analyzeFeatureChange(tenant(), [{ key: 'page:basic-data.customers', enabled: false }]);
    expect(a.ok).toBe(true);
    const cascadeKeys = a.cascades.map((c) => c.key);
    expect(cascadeKeys).toContain('module:customers');
    expect(cascadeKeys).toContain('page:treasury.installments');
    expect(cascadeKeys).toContain('page:mobile-sales.operations');
    expect(cascadeKeys).toContain('page:mobile-sales.routes');
    expect(cascadeKeys).toContain('cap:pos.credit_sale');
    expect(a.warnings.some((w) => w.key === 'page:pos.cashier' && w.causeKey === 'page:basic-data.customers')).toBe(true);
  });

  it('disabling basic-data.price-lists cascades to pos.price_list_select', () => {
    const a = analyzeFeatureChange(tenant(), [{ key: 'page:basic-data.price-lists', enabled: false }]);
    expect(a.ok).toBe(true);
    expect(a.cascades.map((c) => c.key)).toContain('cap:pos.price_list_select');
    expect(a.next.capabilities.has('pos.price_list_select')).toBe(false);
  });

  it('disabling invoices.purchases and inventory.orders together is blocked', () => {
    const a = analyzeFeatureChange(tenant(), [
      { key: 'page:invoices.purchases', enabled: false },
      { key: 'page:inventory.orders', enabled: false },
    ]);
    expect(a.ok).toBe(false);
    expect(a.blocked.length).toBeGreaterThan(0);
  });

  it('disabling locked pages (invoices.sales, settings.system, basic-data.items, pos.cashier) is always blocked', () => {
    for (const pageId of ['invoices.sales', 'settings.system', 'basic-data.items', 'pos.cashier', 'basic-data.branches', 'settings.users']) {
      const a = analyzeFeatureChange(tenant(), [{ key: `page:${pageId}`, enabled: false }]);
      expect(a.ok, pageId).toBe(false);
      expect(a.blocked.some((b) => b.key === `page:${pageId}`), pageId).toBe(true);
      const eff = effectiveFeatures(tenant({ featureOverrides: { [`page:${pageId}`]: false } }));
      expect(eff.disabledPages.has(pageId), pageId).toBe(false);
    }
  });

  it('re-enabling sales-team while basic-data.agents is disabled proposes reverse cascade to enable agents', () => {
    const t = tenant({
      moduleOverrides: { disable: ['sales-team'] },
      featureOverrides: { 'page:basic-data.agents': false },
    });
    const a = analyzeFeatureChange(t, [{ key: 'module:sales-team', enabled: true }]);
    expect(a.ok).toBe(true);
    expect(a.cascades.some((c) => c.key === 'page:basic-data.agents')).toBe(true);
    expect(a.next.modules.has('sales-team')).toBe(true);
    expect(a.next.disabledPages.has('basic-data.agents')).toBe(false);
  });

  it('aliases follow their primary page (/menu -> basic-data.items, /purchases -> invoices.purchases)', () => {
    const eff = effectiveFeatures(tenant({ featureOverrides: { 'page:invoices.purchases': false } }));
    expect(eff.disabledPages.has('invoices.purchases')).toBe(true);
    expect(eff.disabledPages.has('invoices.purchases-alias')).toBe(true);
    const owner = compilePermissions([ROLE_TEMPLATES.owner]);
    const ctx = { permissions: owner, modules: eff.modules, disabledPages: eff.disabledPages, capabilities: eff.capabilities };
    expect(canAccessPath(ctx, '/purchases')).toBe(false);
    expect(canAccessPath(ctx, '/menu')).toBe(true); // basic-data.items is locked
  });

  it('disabling accounting.trial-balance only disables trial_balance resource, leaving balance_sheet & income_statement intact', () => {
    const eff = effectiveFeatures(tenant({ featureOverrides: { 'page:accounting.trial-balance': false } }));
    expect(eff.disabledResources.has('trial_balance')).toBe(true);
    expect(eff.disabledResources.has('balance_sheet')).toBe(false);
    expect(eff.disabledResources.has('income_statement')).toBe(false);
  });

  it('superuser cannot access a disabled page or disabled capability', () => {
    const eff = effectiveFeatures(tenant({
      featureOverrides: { 'page:basic-data.suppliers': false, 'cap:pos.split_payment': false },
    }));
    const owner = compilePermissions([ROLE_TEMPLATES.owner]);
    const ctx = { permissions: owner, modules: eff.modules, disabledPages: eff.disabledPages, capabilities: eff.capabilities };
    expect(canAccessPath(ctx, '/basic-data/suppliers')).toBe(false);
    expect(hasCapability(ctx, 'pos.split_payment')).toBe(false);
    expect(hasCapability(ctx, 'purchases.credit')).toBe(false); // cascaded from suppliers
  });

  it('backward compatibility: tenant without featureOverrides matches effectiveModules and full navigation', () => {
    const t = tenant({ vertical: 'restaurant', planId: 'pro' });
    const eff = effectiveFeatures(t);
    expect(eff.modules).toEqual(effectiveModules(t));
    // Only pages of disabled modules (sales-team, mobile-sales, expiry) are in disabledPages
    for (const pg of ALL_PAGES) {
      if (eff.modules.has(pg.moduleId)) {
        expect(eff.disabledPages.has(pg.id), pg.id).toBe(false);
      }
    }
    const owner = compilePermissions([ROLE_TEMPLATES.owner]);
    const navWithEff = buildNavigation({ permissions: owner, modules: eff.modules, disabledPages: eff.disabledPages, capabilities: eff.capabilities });
    const navLegacy = buildNavigation({ permissions: owner, modules: effectiveModules(t) });
    expect(navWithEff).toEqual(navLegacy);
  });

  it('suggests re-enabling cascade-disabled features when the source is re-enabled', () => {
    const t = tenant({
      moduleOverrides: { disable: ['sales-team'] },
      featureOverrides: { 'page:basic-data.agents': false, 'cap:pos.agent_select': false },
      featureReasons: {
        'page:basic-data.agents': 'manual',
        'module:sales-team': 'cascade:page:basic-data.agents',
        'cap:pos.agent_select': 'cascade:page:basic-data.agents',
      },
    });
    const a = analyzeFeatureChange(t, [{ key: 'page:basic-data.agents', enabled: null }]);
    expect(a.reenableSuggestions.map((s) => s.key)).toContain('module:sales-team');
    expect(a.reenableSuggestions.map((s) => s.key)).toContain('cap:pos.agent_select');
  });

  it('hides disabled pages and empty modules/groups from buildNavigation', () => {
    const eff = effectiveFeatures(tenant({
      featureOverrides: {
        'page:hr.employees': false,
        'page:basic-data.suppliers': false,
      },
    }));
    const owner = compilePermissions([ROLE_TEMPLATES.owner]);
    const nav = buildNavigation({ permissions: owner, modules: eff.modules, disabledPages: eff.disabledPages, capabilities: eff.capabilities });
    const paths = nav.flatMap((g) => g.modules.flatMap((m) => m.pages.map((p) => p.path)));
    expect(paths).not.toContain('/basic-data/suppliers');
    expect(paths).not.toContain('/hr/employees');
    expect(paths).not.toContain('/hr/payroll'); // cascaded from hr.employees
    expect(nav.some((g) => g.id === 'hr')).toBe(false); // empty group dropped
  });
});

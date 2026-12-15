import { describe, it, expect } from 'vitest';
import { buildHubs, findHubForPath } from '../core/modules/hubs';
import { canAccessPath, type AccessContext } from '../core/modules/navigation';
import { compilePermissions } from '../core/permissions/engine';
import { effectiveModules } from '../core/tenancy/tenancy';

function makeAccessCtx(resources: string[], disabledPages?: string[]): AccessContext {
  return {
    permissions: compilePermissions([
      {
        slug: 'custom',
        nameAr: 'مخصص',
        nameEn: 'Custom',
        grants: resources.map((resource) => ({ resource, action: 'view' as const, scope: 'all' as const })),
      },
    ]),
    modules: effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'enterprise', status: 'active' }),
    disabledPages: disabledPages ? new Set(disabledPages) : undefined,
  };
}

describe('H3-c: Customer Pricing & Discounts merged into one tab', () => {
  it('handles all 4 permission and feature-lock cases independently', () => {
    // 1. Both allowed -> single tab "أسعار وخصومات" / "Pricing & Discounts"
    const bothCtx = makeAccessCtx(['customer_pricing', 'customer_discounts']);
    const bothHub = buildHubs(bothCtx).find((h) => h.id === 'customers')!;
    expect(bothHub.tabs).toHaveLength(1);
    expect(bothHub.tabs[0].labelAr).toBe('أسعار وخصومات');
    expect(bothHub.tabs[0].labelEn).toBe('Pricing & Discounts');
    expect(bothHub.tabs[0].coveredPageIds).toEqual(['customers.pricing', 'customers.discounts']);
    expect(bothHub.tabs[0].path).toBe('/customers/pricing');
    expect(bothHub.tabs[0].extraPages?.map((p) => p.path)).toEqual(['/customers/discounts']);
    expect(findHubForPath('/customers/discounts', [bothHub])?.id).toBe('customers');

    // 2. First only (customer_pricing)
    const pricingOnly = makeAccessCtx(['customer_pricing']);
    const pricingHub = buildHubs(pricingOnly).find((h) => h.id === 'customers')!;
    expect(pricingHub.tabs[0].labelAr).toBe('الأسعار الخاصة');
    expect(pricingHub.tabs[0].coveredPageIds).toEqual(['customers.pricing']);
    expect(canAccessPath(pricingOnly, '/customers/pricing')).toBe(true);
    expect(canAccessPath(pricingOnly, '/customers/discounts')).toBe(false);

    // 3. Second only (customer_discounts)
    const discountsOnly = makeAccessCtx(['customer_discounts']);
    const discountsHub = buildHubs(discountsOnly).find((h) => h.id === 'customers')!;
    expect(discountsHub.tabs[0].labelAr).toBe('الخصومات');
    expect(discountsHub.tabs[0].coveredPageIds).toEqual(['customers.discounts']);
    expect(discountsHub.tabs[0].path).toBe('/customers/discounts');
    expect(canAccessPath(discountsOnly, '/customers/pricing')).toBe(false);
    expect(canAccessPath(discountsOnly, '/customers/discounts')).toBe(true);

    // 4. Locking either keeps the other working
    const lockDiscounts = makeAccessCtx(['customer_pricing', 'customer_discounts'], ['customers.discounts']);
    expect(canAccessPath(lockDiscounts, '/customers/pricing')).toBe(true);
    expect(canAccessPath(lockDiscounts, '/customers/discounts')).toBe(false);
    const afterLockDiscounts = buildHubs(lockDiscounts).find((h) => h.id === 'customers')!;
    expect(afterLockDiscounts.tabs[0].labelAr).toBe('الأسعار الخاصة');
    expect(afterLockDiscounts.tabs[0].coveredPageIds).toEqual(['customers.pricing']);

    const lockPricing = makeAccessCtx(['customer_pricing', 'customer_discounts'], ['customers.pricing']);
    expect(canAccessPath(lockPricing, '/customers/pricing')).toBe(false);
    expect(canAccessPath(lockPricing, '/customers/discounts')).toBe(true);
    const afterLockPricing = buildHubs(lockPricing).find((h) => h.id === 'customers')!;
    expect(afterLockPricing.tabs[0].labelAr).toBe('الخصومات');
    expect(afterLockPricing.tabs[0].path).toBe('/customers/discounts');
    expect(afterLockPricing.tabs[0].coveredPageIds).toEqual(['customers.discounts']);
  });
});

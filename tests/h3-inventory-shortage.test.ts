import { describe, it, expect } from 'vitest';
import { computeStockShortage, DEFAULT_MIN_STOCK_LEVEL, effectiveMinStock } from '../services/inventoryShortage';
import { buildHubs, findHubForPath } from '../core/modules/hubs';
import { canAccessPath, type AccessContext } from '../core/modules/navigation';
import { compilePermissions } from '../core/permissions/engine';
import { ROLE_TEMPLATES } from '../core/roles/templates';
import { effectiveModules } from '../core/tenancy/tenancy';
import type { InventoryItem } from '../types';

function makeAccessCtx(
  grants: Array<{ resource: string; action: 'view' | 'create' | 'update' | 'delete'; scope?: 'all' }>,
  disabledPages?: string[],
): AccessContext {
  return {
    permissions: compilePermissions([
      {
        slug: 'custom',
        nameAr: 'مخصص',
        nameEn: 'Custom',
        grants: grants.map((g) => ({ resource: g.resource, action: g.action, scope: g.scope ?? 'all' })),
      },
    ]),
    modules: effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'enterprise', status: 'active' }),
    disabledPages: disabledPages ? new Set(disabledPages) : undefined,
  };
}

describe('H3-a: Stock Shortage merged into Inventory', () => {
  it('unifies default alert threshold at 10 when minLevel is undefined, while preserving explicit 0', () => {
    expect(DEFAULT_MIN_STOCK_LEVEL).toBe(10);
    expect(effectiveMinStock({ minLevel: undefined as unknown as number })).toBe(10);
    expect(effectiveMinStock({ minLevel: 0 })).toBe(0);
    expect(effectiveMinStock({ minLevel: 5 })).toBe(5);
  });

  it('computes shortage identically to legacy StockShortage: sorted ascending, split outOfStock vs lowStock', () => {
    const items: InventoryItem[] = [
      { id: '1', nameAr: 'سكر', nameEn: 'Sugar', unit: 'kg', minLevel: 5, costPerUnit: 12, warehouseQuantities: { w1: 3, w2: 1 } }, // qty=4 <= 5 -> low
      { id: '2', nameAr: 'ملح', nameEn: 'Salt', unit: 'kg', minLevel: 5, costPerUnit: 5, warehouseQuantities: { w1: 0, w2: 0 } }, // qty=0 -> out
      { id: '3', nameAr: 'دقيق', nameEn: 'Flour', unit: 'kg', minLevel: undefined as unknown as number, costPerUnit: 8, warehouseQuantities: { w1: 9 } }, // qty=9 <= 10 -> low
      { id: '4', nameAr: 'زيت', nameEn: 'Oil', unit: 'l', minLevel: 5, costPerUnit: 20, warehouseQuantities: { w1: 12 } }, // ok
      { id: '5', nameAr: 'بن', nameEn: 'Coffee', unit: 'kg', minLevel: 5, costPerUnit: 50, warehouseQuantities: { w1: -2 } }, // qty=-2 -> out
    ];

    const summary = computeStockShortage(items, 'all');
    expect(summary.totalItems).toBe(5);
    expect(summary.items.map((i) => i.item.id)).toEqual(['5', '2', '1', '3']);
    expect(summary.outOfStock.map((i) => i.item.id)).toEqual(['5', '2']);
    expect(summary.lowStock.map((i) => i.item.id)).toEqual(['1', '3']);

    // Warehouse filter
    const w2Summary = computeStockShortage(items, 'w2');
    expect(w2Summary.outOfStock.map((i) => i.item.id)).toEqual(['2', '3', '4', '5']);
    expect(w2Summary.lowStock.map((i) => i.item.id)).toEqual(['1']);
  });

  it('handles all 4 permission/lock cases cleanly in hubs and route access', () => {
    // 1. Both stock_balances and stock_shortage
    const bothCtx = makeAccessCtx([
      { resource: 'stock_balances', action: 'view' },
      { resource: 'stock_shortage', action: 'view' },
    ]);
    const bothHub = buildHubs(bothCtx).find((h) => h.id === 'inventory')!;
    expect(bothHub.tabs).toHaveLength(1);
    expect(bothHub.tabs[0].coveredPageIds).toEqual(['inventory.balances', 'inventory.shortage']);
    expect(bothHub.tabs[0].path).toBe('/inventory/balances');
    expect(bothHub.tabs[0].extraPages?.map((p) => p.path)).toEqual(['/inventory/shortage']);
    expect(findHubForPath('/inventory/shortage', [bothHub])?.id).toBe('inventory');

    // 2. First only (stock_balances only, e.g. chef)
    const chefCtx: AccessContext = {
      permissions: compilePermissions([ROLE_TEMPLATES.chef]),
      modules: effectiveModules({ id: 't1', vertical: 'restaurant', planId: 'enterprise', status: 'active' }),
    };
    const chefInv = buildHubs(chefCtx).find((h) => h.id === 'inventory')!;
    expect(chefInv.tabs[0].coveredPageIds).toEqual(['inventory.balances']);
    expect(chefInv.tabs[0].path).toBe('/inventory/balances');
    expect(canAccessPath(chefCtx, '/inventory/balances')).toBe(true);
    expect(canAccessPath(chefCtx, '/inventory/shortage')).toBe(false);

    // 3. Second only (stock_shortage only)
    const shortageOnlyCtx = makeAccessCtx([{ resource: 'stock_shortage', action: 'view' }]);
    const shortageHub = buildHubs(shortageOnlyCtx).find((h) => h.id === 'inventory')!;
    expect(shortageHub.tabs[0].coveredPageIds).toEqual(['inventory.shortage']);
    expect(shortageHub.tabs[0].path).toBe('/inventory/shortage');
    expect(shortageHub.tabs[0].labelAr).toBe('النواقص');
    expect(canAccessPath(shortageOnlyCtx, '/inventory/shortage')).toBe(true);
    expect(canAccessPath(shortageOnlyCtx, '/inventory/balances')).toBe(false);

    // 4. Locking one keeps the other working
    const lockShortageCtx = makeAccessCtx(
      [
        { resource: 'stock_balances', action: 'view' },
        { resource: 'stock_shortage', action: 'view' },
      ],
      ['inventory.shortage'],
    );
    expect(canAccessPath(lockShortageCtx, '/inventory/balances')).toBe(true);
    expect(canAccessPath(lockShortageCtx, '/inventory/shortage')).toBe(false);
    expect(buildHubs(lockShortageCtx).find((h) => h.id === 'inventory')!.tabs[0].coveredPageIds).toEqual(['inventory.balances']);

    const lockBalancesCtx = makeAccessCtx(
      [
        { resource: 'stock_balances', action: 'view' },
        { resource: 'stock_shortage', action: 'view' },
      ],
      ['inventory.balances'],
    );
    expect(canAccessPath(lockBalancesCtx, '/inventory/balances')).toBe(false);
    expect(canAccessPath(lockBalancesCtx, '/inventory/shortage')).toBe(true);
    const afterLockHub = buildHubs(lockBalancesCtx).find((h) => h.id === 'inventory')!;
    expect(afterLockHub.tabs[0].coveredPageIds).toEqual(['inventory.shortage']);
    expect(afterLockHub.tabs[0].path).toBe('/inventory/shortage');
  });

  it('R5-6: uses DEFAULT_MIN_STOCK_LEVEL (10) consistently when minLevel is undefined', () => {
    const itemWithoutMin: InventoryItem = {
      id: 'i-undef',
      nameAr: 'صنف',
      nameEn: 'Item',
      unit: 'kg',
      costPerUnit: 10,
      minLevel: undefined as unknown as number,
      warehouseQuantities: { w1: 8 },
    };
    const summary = computeStockShortage([itemWithoutMin]);
    expect(summary.items).toHaveLength(1);
    expect(summary.items[0].minStock).toBe(10);
    expect(summary.items[0].quantity).toBe(8);
  });
});

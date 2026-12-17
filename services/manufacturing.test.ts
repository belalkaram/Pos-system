import { describe, it, expect } from 'vitest';
import type { MenuItem, ManufacturingOrder } from '../types';
import { processProduction, processSale, BusinessState, Result } from './business';
import { makeState, makeOrder, opts } from './testFixtures';
import { productionInputFor, convertLegacyManufacturing, hasRecipe, LegacyBomRecipe } from './manufacturing';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };

const menuItem = (over: Partial<MenuItem>): MenuItem => ({
  id: 'm-burger', nameEn: 'Burger', nameAr: 'برجر', basePrice: 30, cost: 0, categoryId: 'cat', image: '',
  available: true, variants: [], addons: [], recipe: [], ...over,
} as MenuItem);

const order = (over: Partial<ManufacturingOrder> = {}): Pick<ManufacturingOrder, 'id' | 'outputItemId' | 'outputName' | 'quantity'> => ({
  id: 'MO-1', outputItemId: 'm-burger', outputName: 'برجر', quantity: 4, ...over,
});

describe('recipes on menu items', () => {
  it('hasRecipe is true only with a line that has an item and a positive quantity', () => {
    expect(hasRecipe(menuItem({ recipe: [] }))).toBe(false);
    expect(hasRecipe(menuItem({ recipe: [{ inventoryItemId: '', quantity: 1 }] }))).toBe(false);
    expect(hasRecipe(menuItem({ recipe: [{ inventoryItemId: 'x', quantity: 0 }] }))).toBe(false);
    expect(hasRecipe(menuItem({ recipe: [{ inventoryItemId: 'x', quantity: 0.2 }] }))).toBe(true);
  });

  it('production of N units consumes N x the per-unit recipe and adds N finished units at cost', () => {
    const st = makeState();
    const raw = st.inventory[0]; // kg
    const before = raw.warehouseQuantities['w1'] ?? 0;
    const item = menuItem({ recipe: [{ inventoryItemId: raw.id, quantity: 0.15 }] });
    const input = productionInputFor(order({ quantity: 4 }), item, st.inventory);
    expect(input.recipeYield).toBe(1);
    const s = ok(processProduction(st, input, opts({ menuItems: [item] })));
    expect(s.inventory.find(i => i.id === raw.id)!.warehouseQuantities['w1']).toBeCloseTo(before - 0.6, 3);
    expect(s.inventory.find(i => i.id === 'FG-m-burger')!.warehouseQuantities['w1']).toBe(4);
  });

  it('the finished product is then sold from stock (FG-*) instead of re-deducting the recipe', () => {
    const st = makeState();
    const raw = st.inventory[0];
    // m3 exists in the fixture menu, so the sale can price it
    const item = menuItem({ id: 'm3', recipe: [{ inventoryItemId: raw.id, quantity: 0.15 }] });
    let s = ok(processProduction(st, productionInputFor(order({ quantity: 4, outputItemId: 'm3' }), item, st.inventory), opts({ menuItems: [item] })));
    const rawAfterProduction = s.inventory.find(i => i.id === raw.id)!.warehouseQuantities['w1'];
    s = ok(processSale(s, makeOrder('S-1', [['m3', 2]], 'cash'), opts({ menuItems: [item] })));
    expect(s.inventory.find(i => i.id === 'FG-m3')!.warehouseQuantities['w1']).toBe(2);
    expect(s.inventory.find(i => i.id === raw.id)!.warehouseQuantities['w1']).toBe(rawAfterProduction);
  });
});

describe('convertLegacyManufacturing (old BOM documents)', () => {
  const inv = makeState().inventory;
  const meat = inv[0]; // kg

  it('turns a BOM into the output item recipe per one unit (ingredient / outputQuantity, in the raw unit)', () => {
    const recipes: LegacyBomRecipe[] = [{
      id: 'r1', name: 'وصفة برجر', outputItemId: 'm-burger', outputQuantity: 10,
      ingredients: [{ itemId: meat.id, quantity: 1.5, unit: 'kg' }],
    }];
    const res = convertLegacyManufacturing({ recipes, orders: [], menuItems: [menuItem({})], inventory: inv, existingOrders: [] });
    expect(res.menuItems[0].recipe).toEqual([{ inventoryItemId: meat.id, quantity: 0.15 }]);
    expect(res.skippedRecipes).toEqual([]);
  });

  it('converts grams to the kg inventory unit', () => {
    const recipes: LegacyBomRecipe[] = [{
      id: 'r1', name: 'x', outputItemId: 'm-burger', outputQuantity: 1,
      ingredients: [{ itemId: meat.id, quantity: 250, unit: 'g' }],
    }];
    const res = convertLegacyManufacturing({ recipes, orders: [], menuItems: [menuItem({})], inventory: inv, existingOrders: [] });
    expect(res.menuItems[0].recipe).toEqual([{ inventoryItemId: meat.id, quantity: 0.25 }]);
  });

  it('keeps an existing item recipe and reports recipes that cannot be attached', () => {
    const existing = menuItem({ recipe: [{ inventoryItemId: 'keep', quantity: 1 }] });
    const recipes: LegacyBomRecipe[] = [
      { id: 'r1', name: 'a', outputItemId: 'm-burger', outputQuantity: 1, ingredients: [{ itemId: meat.id, quantity: 1, unit: 'kg' }] },
      { id: 'r2', name: 'orphan', outputItemId: 'missing', outputQuantity: 1, ingredients: [{ itemId: meat.id, quantity: 1, unit: 'kg' }] },
    ];
    const res = convertLegacyManufacturing({ recipes, orders: [], menuItems: [existing], inventory: inv, existingOrders: [] });
    expect(res.menuItems[0].recipe).toEqual([{ inventoryItemId: 'keep', quantity: 1 }]);
    expect(res.skippedRecipes).toEqual(['a', 'orphan']);
  });

  it('maps old orders to the new shape and does not duplicate ids on a second run', () => {
    const recipes: LegacyBomRecipe[] = [{ id: 'r1', name: 'وصفة برجر', outputItemId: 'm-burger', outputQuantity: 1, ingredients: [] }];
    const orders = [{ id: 'o1', orderNumber: 'MO-1', recipeId: 'r1', recipeName: 'وصفة برجر', quantity: 3, status: 'completed' as const, createdAt: '2026-01-01T00:00:00.000Z' }];
    const first = convertLegacyManufacturing({ recipes, orders, menuItems: [menuItem({})], inventory: inv, existingOrders: [] });
    expect(first.orders[0]).toMatchObject({ id: 'o1', outputItemId: 'm-burger', outputName: 'وصفة برجر', quantity: 3, status: 'completed' });
    const second = convertLegacyManufacturing({ recipes, orders, menuItems: first.menuItems, inventory: inv, existingOrders: first.orders });
    expect(second.orders).toEqual([]);
  });
});

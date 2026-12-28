// Manufacturing (production orders). Recipes live on the menu item (MenuItem.recipe) - the same recipe the POS
// uses to deduct raw materials on sale. This module holds the pure logic; DataContext performs the writes.
import type { InventoryItem, ManufacturingOrder, MenuItem } from '../types';
import { convertQty } from './inventory';
import type { ProductionInput } from './business';

/** Shape of the pre-migration BOM record stored as the `bom_recipes` key/value document. */
export interface LegacyBomRecipe {
  id: string;
  name: string;
  outputItemId: string;
  outputQuantity: number;
  ingredients: { itemId: string; quantity: number; unit?: string }[];
  notes?: string;
  createdAt?: string;
}

/** Shape of the pre-migration order record stored under `manufacturing_orders`. */
export interface LegacyManufacturingOrder {
  id: string;
  orderNumber: string;
  recipeId?: string;
  recipeName: string;
  quantity: number;
  status: ManufacturingOrder['status'];
  startDate?: string;
  endDate?: string;
  notes?: string;
  createdAt: string;
}

/** Recipe of a menu item is stored per ONE unit of that item. */
export const hasRecipe = (item: MenuItem): boolean => (item.recipe ?? []).some(r => r.inventoryItemId && r.quantity > 0);

/**
 * Production input for `quantity` units of a menu item. The recipe is per one unit, so `recipeYield` is 1 and the
 * quantities are scaled by processProduction (quantity / recipeYield).
 */
export function productionInputFor(
  order: Pick<ManufacturingOrder, 'id' | 'outputItemId' | 'outputName' | 'quantity'>,
  item: MenuItem,
  inventory: InventoryItem[],
): ProductionInput {
  const ingredients = (item.recipe ?? [])
    .filter(r => r.inventoryItemId && r.quantity > 0)
    .map(r => ({ itemId: r.inventoryItemId, quantity: r.quantity, unit: r.unit ?? inventory.find(i => i.id === r.inventoryItemId)?.unit }));
  return {
    orderId: order.id,
    outputItemId: item.id,
    outputName: order.outputName,
    recipeYield: 1,
    ingredients,
    quantity: order.quantity,
  };
}

export interface LegacyConversion {
  menuItems: MenuItem[];
  orders: ManufacturingOrder[];
  /** recipes that could not be attached (output item missing or already has a recipe) */
  skippedRecipes: string[];
}

/**
 * One-time conversion of the old BOM documents into the new model.
 *  - A BOM recipe becomes the recipe of its output menu item, per 1 unit (ingredient quantity / outputQuantity,
 *    converted to the raw material's unit). An item that already has a recipe keeps its own recipe.
 *  - Old orders keep their numbers and status; the recipe they used is resolved to its output item.
 *  - Ids already present in `existingOrders` are not duplicated, so a re-run is harmless.
 */
export function convertLegacyManufacturing(input: {
  recipes: LegacyBomRecipe[];
  orders: LegacyManufacturingOrder[];
  menuItems: MenuItem[];
  inventory: InventoryItem[];
  existingOrders: ManufacturingOrder[];
}): LegacyConversion {
  const skippedRecipes: string[] = [];
  const menuItems = input.menuItems.map(m => ({ ...m }));
  const perUnit = new Map<string, MenuItem['recipe']>();

  for (const rec of input.recipes) {
    const target = menuItems.find(m => m.id === rec.outputItemId);
    if (!target || hasRecipe(target) || perUnit.has(target.id) || !(rec.outputQuantity > 0)) {
      skippedRecipes.push(rec.name);
      continue;
    }
    const lines = rec.ingredients
      .filter(i => i.itemId && i.quantity > 0)
      .map(i => {
        const inv = input.inventory.find(x => x.id === i.itemId);
        const inInvUnit = convertQty(i.quantity, i.unit, inv?.unit);
        return { inventoryItemId: i.itemId, quantity: Math.round((inInvUnit / rec.outputQuantity) * 1000) / 1000 };
      })
      .filter(l => l.quantity > 0);
    if (!lines.length) { skippedRecipes.push(rec.name); continue; }
    perUnit.set(target.id, lines);
  }
  for (const m of menuItems) {
    const r = perUnit.get(m.id);
    if (r) m.recipe = r;
  }

  const existing = new Set(input.existingOrders.map(o => o.id));
  const orders: ManufacturingOrder[] = [];
  for (const o of input.orders) {
    if (existing.has(o.id)) continue;
    const rec = input.recipes.find(r => (o.recipeId && r.id === o.recipeId) || r.name === o.recipeName);
    orders.push({
      id: o.id,
      orderNumber: o.orderNumber,
      outputItemId: rec?.outputItemId ?? '',
      outputName: o.recipeName,
      quantity: o.quantity,
      status: o.status,
      startDate: o.startDate,
      endDate: o.endDate,
      notes: o.notes,
      createdAt: o.createdAt,
    });
  }
  return { menuItems, orders, skippedRecipes };
}

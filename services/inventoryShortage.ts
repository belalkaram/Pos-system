import type { InventoryItem } from '../types';

export const DEFAULT_MIN_STOCK_LEVEL = 10;

export function effectiveMinStock(item: Pick<InventoryItem, 'minLevel'>): number {
  return item.minLevel ?? DEFAULT_MIN_STOCK_LEVEL;
}

export function getItemQuantity(
  item: Pick<InventoryItem, 'warehouseQuantities'>,
  warehouseFilter = 'all',
): number {
  const quantities = item.warehouseQuantities || {};
  if (warehouseFilter === 'all') {
    return Object.values(quantities).reduce((sum, qty) => sum + qty, 0);
  }
  return quantities[warehouseFilter] ?? 0;
}

export type StockLevelStatus = 'ok' | 'low' | 'out';

export function classifyStockLevel(qty: number, minStock: number): StockLevelStatus {
  if (qty > minStock) return 'ok';
  if (qty <= 0) return 'out';
  return 'low';
}

export interface ShortageItemView {
  item: InventoryItem;
  quantity: number;
  minStock: number;
  status: Exclude<StockLevelStatus, 'ok'>;
}

export interface StockShortageSummary {
  totalItems: number;
  items: ShortageItemView[];
  outOfStock: ShortageItemView[];
  lowStock: ShortageItemView[];
}

export function computeStockShortage(
  inventory: readonly InventoryItem[],
  warehouseFilter = 'all',
): StockShortageSummary {
  const items: ShortageItemView[] = [];
  for (const item of inventory) {
    const quantity = getItemQuantity(item, warehouseFilter);
    const minStock = effectiveMinStock(item);
    const status = classifyStockLevel(quantity, minStock);
    if (status !== 'ok') {
      items.push({ item, quantity, minStock, status });
    }
  }
  items.sort((a, b) => a.quantity - b.quantity);
  return {
    totalItems: inventory.length,
    items,
    outOfStock: items.filter((i) => i.status === 'out'),
    lowStock: items.filter((i) => i.status === 'low'),
  };
}

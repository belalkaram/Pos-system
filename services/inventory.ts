import type { InventoryItem, MenuItem, StockMovement } from '../types';
import { round2 } from './money';
import { STOCK_ADJ_PREFIX } from './treasuryPrefixes';

export interface StockLine { itemId: string; quantity: number }
export interface StockShortage { itemId: string; warehouseId: string; required: number; available: number }

const EPS = 1e-9;
const q3 = (n: number) => Math.round(n * 1000) / 1000; // quantities keep 3 decimals (kg, litres)

const normUnit = (u?: string): string => {
  const s = (u ?? '').trim().toLowerCase();
  if (s === 'g' || s === 'gm' || s === 'gram' || s === 'grams' || s === 'جرام' || s === 'جم') return 'g';
  if (s === 'kg' || s === 'kilo' || s === 'كجم' || s === 'كيلو') return 'kg';
  if (s === 'ml' || s === 'مل') return 'ml';
  if (s === 'l' || s === 'liter' || s === 'litre' || s === 'لتر') return 'l';
  return s;
};

/** Convert quantity between compatible weight (g <-> kg) and volume (ml <-> l) units; returns qty unchanged if matching or unknown. */
export const convertQty = (qty: number, fromUnit?: string, toUnit?: string): number => {
  if (!fromUnit || !toUnit) return qty;
  const f = normUnit(fromUnit);
  const t = normUnit(toUnit);
  if (!f || !t || f === t) return qty;
  if (f === 'g' && t === 'kg') return Number((qty / 1000).toPrecision(12));
  if (f === 'kg' && t === 'g') return Number((qty * 1000).toPrecision(12));
  if (f === 'ml' && t === 'l') return Number((qty / 1000).toPrecision(12));
  if (f === 'l' && t === 'ml') return Number((qty * 1000).toPrecision(12));
  return qty;
};

/** Units a recipe may be written in for a stock item kept in `stockUnit` (the stock unit first). */
export const recipeUnits = (stockUnit?: string): string[] => {
  const pair = ({ kg: ['g'], g: ['kg'], l: ['ml'], ml: ['l'] } as Record<string, string[]>)[normUnit(stockUnit)];
  return pair && stockUnit ? [stockUnit, ...pair] : [];
};

/** Quantity of one recipe line expressed in the stock item's unit. */
export const recipeQty = (r: { inventoryItemId: string; quantity: number; unit?: string }, inventory?: InventoryItem[]): number =>
  convertQty(r.quantity, r.unit, inventory?.find(i => i.id === r.inventoryItemId)?.unit);

/** Ingredient cost of one unit of a menu item at current average costs (not rounded). */
export const recipeCost = (recipe: MenuItem['recipe'], inventory: InventoryItem[]): number =>
  (recipe ?? []).reduce((s, r) => s + recipeQty(r, inventory) * (inventory.find(i => i.id === r.inventoryItemId)?.costPerUnit ?? 0), 0);

export const getQty = (inv: InventoryItem | undefined, warehouseId: string): number =>
  inv?.warehouseQuantities?.[warehouseId] ?? 0;

const totalQty = (inv: InventoryItem): number =>
  Object.values(inv.warehouseQuantities ?? {}).reduce((s, q) => s + (q || 0), 0);

/** Update weighted-moving-average costPerUnit for purchased lines (before quantities are added). */
export const applyPurchaseCost = (
  inventory: InventoryItem[],
  lines: { itemId: string; quantity: number; unitCost: number }[],
): InventoryItem[] =>
  inventory.map(item => {
    const mine = lines.filter(l => l.itemId === item.id && l.quantity > 0);
    if (!mine.length) return item;
    let runningQty = Math.max(0, totalQty(item));
    let runningCost = item.costPerUnit || 0;
    for (const line of mine) {
      const denom = runningQty + line.quantity;
      runningCost = denom > 0
        ? round2((runningQty * runningCost + line.quantity * line.unitCost) / denom)
        : round2(line.unitCost);
      runningQty = q3(runningQty + line.quantity);
    }
    return { ...item, costPerUnit: runningCost };
  });

/** Aggregate the ingredients required by sold menu items (preferring stocked FG-<id>, then recipe, then FG-<id>, then direct retail item). */
export const recipeRequirements = (
  sold: { id: string; quantity: number }[],
  menuItems: MenuItem[],
  inventory?: InventoryItem[],
): StockLine[] => {
  const acc = new Map<string, number>();
  for (const line of sold) {
    const menu = menuItems.find(m => m.id === line.id);
    const fgId = `FG-${line.id}`;
    const fgItem = inventory?.find(i => i.id === fgId);
    if (fgItem && totalQty(fgItem) > 0) {
      acc.set(fgId, q3((acc.get(fgId) ?? 0) + line.quantity));
    } else if (menu?.recipe && menu.recipe.length > 0) {
      for (const r of menu.recipe) {
        acc.set(r.inventoryItemId, q3((acc.get(r.inventoryItemId) ?? 0) + recipeQty(r, inventory) * line.quantity));
      }
    } else if (fgItem) {
      acc.set(fgId, q3((acc.get(fgId) ?? 0) + line.quantity));
    } else if (inventory?.some(i => i.id === line.id)) {
      acc.set(line.id, q3((acc.get(line.id) ?? 0) + line.quantity));
    }
  }
  return [...acc].map(([itemId, quantity]) => ({ itemId, quantity }));
};

export const findShortages = (inventory: InventoryItem[], lines: StockLine[], warehouseId: string): StockShortage[] =>
  lines.flatMap(l => {
    const available = getQty(inventory.find(i => i.id === l.itemId), warehouseId);
    return available + EPS < l.quantity ? [{ itemId: l.itemId, warehouseId, required: l.quantity, available }] : [];
  });

/** Apply signed deltas (+in / -out). Pure: returns a new inventory array. */
export const applyDeltas = (
  inventory: InventoryItem[],
  deltas: { itemId: string; warehouseId: string; delta: number }[],
): InventoryItem[] =>
  inventory.map(inv => {
    const mine = deltas.filter(d => d.itemId === inv.id);
    if (!mine.length) return inv;
    const wq = { ...inv.warehouseQuantities };
    for (const d of mine) wq[d.warehouseId] = q3((wq[d.warehouseId] ?? 0) + d.delta);
    return { ...inv, warehouseQuantities: wq };
  });

const mv = (
  seed: string, itemId: string, warehouseId: string, type: StockMovement['type'], quantity: number, date: string, notes?: string,
): StockMovement => ({ id: `${seed}-${itemId}-${warehouseId}-${type}`, itemId, warehouseId, type, quantity, date, notes });

export interface StockResult {
  ok: boolean;
  shortages: StockShortage[];
  inventory: InventoryItem[];
  movements: StockMovement[];
}

/** Deduct stock for a sale. Fails (no changes) on shortage unless allowNegative. */
export const deductForSale = (
  inventory: InventoryItem[], lines: StockLine[], warehouseId: string,
  opts: { allowNegative: boolean; refId: string; date: string },
): StockResult => {
  const shortages = findShortages(inventory, lines, warehouseId);
  if (shortages.length && !opts.allowNegative) return { ok: false, shortages, inventory, movements: [] };
  return {
    ok: true, shortages,
    inventory: applyDeltas(inventory, lines.map(l => ({ itemId: l.itemId, warehouseId, delta: -l.quantity }))),
    movements: lines.map(l => mv(opts.refId, l.itemId, warehouseId, 'sale', l.quantity, opts.date, `بيع ${opts.refId}`)),
  };
};

/** Put stock back (cancelled/returned sale). Movement type 'adjustment' with positive qty and a note. */
export const restoreForSaleReturn = (
  inventory: InventoryItem[], lines: StockLine[], warehouseId: string, opts: { refId: string; date: string },
): StockResult => ({
  ok: true, shortages: [],
  inventory: applyDeltas(inventory, lines.map(l => ({ itemId: l.itemId, warehouseId, delta: l.quantity }))),
  movements: lines.map(l => mv(`${STOCK_ADJ_PREFIX.RETURN}${opts.refId}`, l.itemId, warehouseId, 'adjustment', l.quantity, opts.date, `مرتجع/إلغاء بيع ${opts.refId}`)),
});

export const receivePurchase = (
  inventory: InventoryItem[], lines: StockLine[], warehouseId: string, opts: { refId: string; date: string },
): StockResult => ({
  ok: true, shortages: [],
  inventory: applyDeltas(inventory, lines.map(l => ({ itemId: l.itemId, warehouseId, delta: l.quantity }))),
  movements: lines.map(l => mv(opts.refId, l.itemId, warehouseId, 'purchase', l.quantity, opts.date, `شراء ${opts.refId}`)),
});

/** Return goods to supplier / cancel purchase: stock goes out; blocked if it would go negative. */
export const returnPurchase = (
  inventory: InventoryItem[], lines: StockLine[], warehouseId: string,
  opts: { allowNegative: boolean; refId: string; date: string },
): StockResult => {
  const shortages = findShortages(inventory, lines, warehouseId);
  if (shortages.length && !opts.allowNegative) return { ok: false, shortages, inventory, movements: [] };
  return {
    ok: true, shortages,
    inventory: applyDeltas(inventory, lines.map(l => ({ itemId: l.itemId, warehouseId, delta: -l.quantity }))),
    movements: lines.map(l => mv(`${STOCK_ADJ_PREFIX.RETURN}${opts.refId}`, l.itemId, warehouseId, 'adjustment', -l.quantity, opts.date, `مرتجع/إلغاء شراء ${opts.refId}`)),
  };
};

export const transfer = (
  inventory: InventoryItem[], itemId: string, from: string, to: string, quantity: number,
  opts: { allowNegative: boolean; refId: string; date: string; notes?: string },
): StockResult => {
  if (from === to || !(quantity > 0)) return { ok: false, shortages: [], inventory, movements: [] };
  const shortages = findShortages(inventory, [{ itemId, quantity }], from);
  if (shortages.length && !opts.allowNegative) return { ok: false, shortages, inventory, movements: [] };
  return {
    ok: true, shortages,
    inventory: applyDeltas(inventory, [{ itemId, warehouseId: from, delta: -quantity }, { itemId, warehouseId: to, delta: quantity }]),
    movements: [
      mv(opts.refId, itemId, from, 'transfer_out', quantity, opts.date, opts.notes),
      mv(opts.refId, itemId, to, 'transfer_in', quantity, opts.date, opts.notes),
    ],
  };
};

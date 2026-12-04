import type { InventoryItem, MenuItem, StockMovement } from '../types';

export interface StockLine { itemId: string; quantity: number }
export interface StockShortage { itemId: string; warehouseId: string; required: number; available: number }

const EPS = 1e-9;
const q3 = (n: number) => Math.round(n * 1000) / 1000; // quantities keep 3 decimals (kg, litres)

export const getQty = (inv: InventoryItem | undefined, warehouseId: string): number =>
  inv?.warehouseQuantities?.[warehouseId] ?? 0;

/** Aggregate the ingredients required by sold menu items (via recipe). Items without recipe consume nothing. */
export const recipeRequirements = (
  sold: { id: string; quantity: number }[],
  menuItems: MenuItem[],
): StockLine[] => {
  const acc = new Map<string, number>();
  for (const line of sold) {
    const menu = menuItems.find(m => m.id === line.id);
    for (const r of menu?.recipe ?? []) {
      acc.set(r.inventoryItemId, q3((acc.get(r.inventoryItemId) ?? 0) + r.quantity * line.quantity));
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
  movements: lines.map(l => mv(`ret-${opts.refId}`, l.itemId, warehouseId, 'adjustment', l.quantity, opts.date, `مرتجع/إلغاء بيع ${opts.refId}`)),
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
    movements: lines.map(l => mv(`ret-${opts.refId}`, l.itemId, warehouseId, 'adjustment', -l.quantity, opts.date, `مرتجع/إلغاء شراء ${opts.refId}`)),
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

// Modifier groups ("milk: pick one", "extras: up to three"): selection rules, the snapshot stored on the sale line,
// and the stock it consumes. Pure functions shared by the POS, the sale / return logic and the server.
import type { CartItem, InventoryItem, ProductAddon } from '../../types';
import { convertQty, type StockLine } from '../inventory';

export interface ModifierOption {
  id: string; nameAr: string; nameEn: string;
  /** VAT-inclusive surcharge, like menu prices */
  price: number;
  inventoryItemId?: string | null; inventoryQty?: number | null; inventoryUnit?: string | null;
}
export interface ModifierGroup {
  id: string; nameAr: string; nameEn: string;
  min: number; max: number;
  options: ModifierOption[];
}
export interface ModifierConfig {
  groups: ModifierGroup[];
  /** menu item id -> linked group ids, in display order */
  items: Record<string, string[]>;
}
export const NO_MODIFIERS: ModifierConfig = { groups: [], items: {} };

/** Groups a menu item asks about (a group without options cannot be asked). */
export const groupsForItem = (config: ModifierConfig, itemId: string): ModifierGroup[] => {
  const byId = new Map(config.groups.map((g) => [g.id, g]));
  return (config.items[itemId] ?? []).map((id) => byId.get(id)).filter((g): g is ModifierGroup => !!g && g.options.length > 0);
};

const chosenIn = (g: ModifierGroup, selected: ReadonlySet<string>) => g.options.filter((o) => selected.has(o.id));
/** A minimum larger than the number of options would make the item impossible to sell. */
const minOf = (g: ModifierGroup) => Math.min(g.min, g.options.length);

export interface SelectionProblem { groupId: string; problem: 'min' | 'max' }

export const selectionProblems = (groups: ModifierGroup[], selected: ReadonlySet<string>): SelectionProblem[] =>
  groups.flatMap((g): SelectionProblem[] => {
    const n = chosenIn(g, selected).length;
    if (n < minOf(g)) return [{ groupId: g.id, problem: 'min' }];
    return n > g.max ? [{ groupId: g.id, problem: 'max' }] : [];
  });

/** A tap on an option: a "pick one" group swaps the choice, a full group ignores further picks. */
export const toggleOption = (g: ModifierGroup, selected: ReadonlySet<string>, optionId: string): Set<string> => {
  const next = new Set(selected);
  if (next.has(optionId)) { next.delete(optionId); return next; }
  if (g.max === 1) for (const o of g.options) next.delete(o.id);
  if (chosenIn(g, next).length < g.max) next.add(optionId);
  return next;
};

/** The choice as stored on the sale line: a copy, so later edits of the group never change an old invoice. */
export const toAddons = (groups: ModifierGroup[], selected: ReadonlySet<string>): ProductAddon[] =>
  groups.flatMap((g) => chosenIn(g, selected).map((o): ProductAddon => ({
    id: o.id, nameAr: o.nameAr, nameEn: o.nameEn || o.nameAr, price: o.price, groupId: g.id,
    ...(o.inventoryItemId && Number(o.inventoryQty) > 0
      ? { stock: { itemId: o.inventoryItemId, qty: Number(o.inventoryQty), ...(o.inventoryUnit ? { unit: o.inventoryUnit } : {}) } }
      : {}),
  })));

/**
 * Stock the chosen options of these sale lines consume, per menu item id and in the stock item's own unit.
 * Comes from the snapshot on the line, never from today's group settings.
 */
export const modifierStockByItem = (lines: readonly CartItem[], inventory: InventoryItem[]): Map<string, Map<string, number>> => {
  const out = new Map<string, Map<string, number>>();
  for (const line of lines) {
    for (const a of line.selectedAddons ?? []) {
      if (!a.stock || !(a.stock.qty > 0)) continue;
      const unit = inventory.find((i) => i.id === a.stock!.itemId)?.unit;
      const qty = convertQty(a.stock.qty, a.stock.unit, unit) * line.quantity;
      const mine = out.get(line.id) ?? new Map<string, number>();
      mine.set(a.stock.itemId, (mine.get(a.stock.itemId) ?? 0) + qty);
      out.set(line.id, mine);
    }
  }
  return out;
};

const q3 = (n: number) => Math.round(n * 1000) / 1000;

/** Sum of several stock line lists, one line per stock item. */
export const addStockLines = (...lists: StockLine[][]): StockLine[] => {
  const acc = new Map<string, number>();
  for (const l of lists.flat()) acc.set(l.itemId, q3((acc.get(l.itemId) ?? 0) + l.quantity));
  return [...acc].map(([itemId, quantity]) => ({ itemId, quantity })).filter((l) => l.quantity !== 0);
};

/** Stock all chosen options of an invoice consume. */
export const modifierSaleLines = (lines: readonly CartItem[], inventory: InventoryItem[]): StockLine[] =>
  addStockLines([...modifierStockByItem(lines, inventory).values()].flatMap((m) => [...m].map(([itemId, quantity]) => ({ itemId, quantity }))));

/**
 * Modifier stock to put back when `want` more units of each menu item come back, `prior` having come back before.
 *
 * Returns are by menu item, and one item may have been sold on several lines with different choices (a latte with
 * almond milk and a plain one): which cup came back is unknown, so each option is given back in proportion,
 * returned units / sold units of that item. Computed as (share after) - (share before), so returning everything in
 * several steps restores exactly what was consumed.
 */
export const modifierRestoreLines = (
  lines: readonly CartItem[], inventory: InventoryItem[], want: ReadonlyMap<string, number>, prior: Record<string, number> = {},
): StockLine[] => {
  const sold = new Map<string, number>();
  for (const l of lines) sold.set(l.id, (sold.get(l.id) ?? 0) + l.quantity);
  const out: StockLine[] = [];
  for (const [menuId, stockByItem] of modifierStockByItem(lines, inventory)) {
    const total = sold.get(menuId) ?? 0;
    const back = want.get(menuId) ?? 0;
    if (!(total > 0) || !(back > 0)) continue;
    const before = prior[menuId] ?? 0;
    for (const [itemId, qty] of stockByItem) {
      out.push({ itemId, quantity: q3(q3((qty * (before + back)) / total) - q3((qty * before) / total)) });
    }
  }
  return addStockLines(out);
};

/**
 * How the choices on new sale lines differ from the current settings. The sale is never refused for this (the
 * till may have been offline while a price changed); the server records it for the owner to review.
 */
export const modifierDifferences = (lines: readonly CartItem[], config: ModifierConfig): string[] => {
  const out: string[] = [];
  for (const line of lines) {
    const groups = groupsForItem(config, line.id);
    const chosen = (line.selectedAddons ?? []).filter((a) => a.groupId);
    for (const a of chosen) {
      const option = groups.find((g) => g.id === a.groupId)?.options.find((o) => o.id === a.id);
      if (!option) { out.push(`${line.id}: option ${a.id} is not offered for this item`); continue; }
      if (option.price !== a.price) out.push(`${line.id}: price of ${a.id} is ${a.price}, settings say ${option.price}`);
      const want = option.inventoryItemId && Number(option.inventoryQty) > 0 ? `${option.inventoryItemId}:${Number(option.inventoryQty)}:${option.inventoryUnit ?? ''}` : '';
      const got = a.stock ? `${a.stock.itemId}:${a.stock.qty}:${a.stock.unit ?? ''}` : '';
      if (want !== got) out.push(`${line.id}: stock of ${a.id} differs`);
    }
    for (const p of selectionProblems(groups, new Set(chosen.map((a) => a.id)))) out.push(`${line.id}: group ${p.groupId} ${p.problem} not met`);
  }
  return out;
};

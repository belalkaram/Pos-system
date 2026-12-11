// Table tabs (restaurant / cafe): an open, unpaid bill on a table.
// Rounds of items are sent to the kitchen as batches; the bill is then paid in full or split by items,
// can be moved to another table, or merged with another table's bill. Pure functions, no React, no I/O.
import type { CartItem, Table, TableTab, TableTabBatch } from '../../types';
import { calculateTotals, lineTotal, type Totals } from '../totals';

export type TabResult<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T,>(value: T): TabResult<T> => ({ ok: true, value });
const fail = <T,>(error: string): TabResult<T> => ({ ok: false, error });

/** Quantities are kept to 3 decimals (weighed items); never floating noise. */
const q3 = (n: number) => Math.round(n * 1000) / 1000;

/** Two lines are "the same" when item, size, add-ons, note and unit price match. */
export function lineKey(l: CartItem): string {
  const addons = (l.selectedAddons ?? []).map((a) => a.id).sort().join(',');
  return [l.id, l.selectedVariant?.id ?? '', addons, (l.notes ?? '').trim(), l.totalItemPrice].join('|');
}

/** Stored copy of a line: drops the picture (can be a large data URL) to keep the table record small. */
function slim(l: CartItem): CartItem {
  const { image: _image, ...rest } = l;
  return { ...rest, image: '' } as CartItem;
}

/** Same lines combined into one, keeping first-seen order. */
export function mergeLines(lines: readonly CartItem[]): CartItem[] {
  const out: CartItem[] = [];
  const at = new Map<string, number>();
  for (const l of lines) {
    if (!(l.quantity > 0)) continue;
    const k = lineKey(l);
    const i = at.get(k);
    if (i === undefined) { at.set(k, out.length); out.push({ ...l }); }
    else out[i] = { ...out[i], quantity: q3(out[i].quantity + l.quantity) };
  }
  return out;
}

export const hasTab = (t: Table | undefined | null): boolean => !!t?.tab && t.tab.batches.some((b) => b.lines.length > 0);

/** Every line still unpaid on the table, combined. */
export function tabLines(t: Table | undefined | null): CartItem[] {
  if (!t?.tab) return [];
  return mergeLines(t.tab.batches.flatMap((b) => b.lines));
}

/** Add a round of items to the table (opens the tab if needed). The new batch starts as 'pending' for the kitchen. */
export function sendToTable(t: Table, lines: readonly CartItem[], now: string, batchId: string): TabResult<Table> {
  const clean = mergeLines(lines).map(slim);
  if (clean.length === 0) return fail('empty');
  if (t.status === 'occupied' && !t.tab && t.currentOrderId) return fail('table_busy');
  const tab: TableTab = t.tab ?? { openedAt: now, batches: [] };
  const batch: TableTabBatch = { id: batchId, sentAt: now, lines: clean, status: 'pending' };
  return ok({ ...t, status: 'occupied', tab: { ...tab, batches: [...tab.batches, batch] } });
}

export function setBatchStatus(t: Table, batchId: string, status: TableTabBatch['status']): Table {
  if (!t.tab) return t;
  return { ...t, tab: { ...t.tab, batches: t.tab.batches.map((b) => (b.id === batchId ? { ...b, status } : b)) } };
}

/** The table is empty again. */
export function freeTable(t: Table): Table {
  const { tab: _tab, currentOrderId: _o, ...rest } = t;
  return { ...rest, status: 'available' };
}

/** Move the whole bill to an empty table. */
export function transferTab(from: Table, to: Table): TabResult<[Table, Table]> {
  if (from.id === to.id) return fail('same_table');
  if (!hasTab(from)) return fail('no_tab');
  if (to.status !== 'available' || hasTab(to)) return fail('target_busy');
  return ok([freeTable(from), { ...to, status: 'occupied', tab: from.tab }]);
}

/** Merge `source`'s bill into `target`'s; `source` becomes empty. */
export function mergeTabs(target: Table, source: Table): TabResult<[Table, Table]> {
  if (target.id === source.id) return fail('same_table');
  if (!hasTab(source)) return fail('no_tab');
  if (!hasTab(target)) return fail('no_tab');
  const tt = target.tab!; const st = source.tab!;
  const openedAt = tt.openedAt <= st.openedAt ? tt.openedAt : st.openedAt;
  return ok([{ ...target, status: 'occupied', tab: { openedAt, batches: [...tt.batches, ...st.batches] } }, freeTable(source)]);
}

/**
 * Pick part of a bill: `picks[i]` is how much of `lines[i]` to take (0..quantity).
 * Returns the taken lines and the rest. Used by "split the bill".
 */
export function takeLines(lines: readonly CartItem[], picks: readonly number[]): TabResult<{ taken: CartItem[]; rest: CartItem[] }> {
  const taken: CartItem[] = []; const rest: CartItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; const p = q3(Number(picks[i] ?? 0));
    if (!Number.isFinite(p) || p < 0 || p > l.quantity + 1e-9) return fail('bad_quantity');
    if (p > 0) taken.push({ ...l, quantity: p });
    const left = q3(l.quantity - p);
    if (left > 0) rest.push({ ...l, quantity: left });
  }
  if (taken.length === 0) return fail('nothing_selected');
  return ok({ taken, rest });
}

/** Remove paid lines from the table's batches (oldest first). An empty tab frees the table. */
export function removeFromTab(t: Table, paid: readonly CartItem[]): TabResult<Table> {
  if (!t.tab) return fail('no_tab');
  const need = new Map<string, number>();
  for (const l of paid) need.set(lineKey(l), q3((need.get(lineKey(l)) ?? 0) + l.quantity));
  const have = new Map<string, number>();
  for (const l of tabLines(t)) have.set(lineKey(l), l.quantity);
  for (const [k, n] of need) if ((have.get(k) ?? 0) + 1e-9 < n) return fail('not_on_table');

  const batches: TableTabBatch[] = [];
  for (const b of t.tab.batches) {
    const lines: CartItem[] = [];
    for (const l of b.lines) {
      const k = lineKey(l); const want = need.get(k) ?? 0;
      const used = Math.min(want, l.quantity);
      if (used > 0) need.set(k, q3(want - used));
      const left = q3(l.quantity - used);
      if (left > 0) lines.push({ ...l, quantity: left });
    }
    if (lines.length) batches.push({ ...b, lines });
  }
  if (batches.length === 0) return ok(freeTable(t));
  return ok({ ...t, status: 'occupied', tab: { ...t.tab, batches } });
}

/** Unserved kitchen rounds (anything not yet 'ready' / 'served'). */
export const pendingBatches = (t: Table): TableTabBatch[] =>
  (t.tab?.batches ?? []).filter((b) => b.lines.length > 0 && (b.status === 'pending' || b.status === 'preparing'));

/** Totals of a set of lines with the store's rates (VAT-inclusive menu prices, service on dine-in). */
export function billTotals(lines: readonly CartItem[], rates: { taxRate: number; serviceRate: number }, applyService: boolean, discount = 0): Totals {
  const itemsGross = lines.reduce((n, l) => n + lineTotal(l.totalItemPrice, l.quantity), 0);
  return calculateTotals({ itemsGross, discount, serviceRate: rates.serviceRate, applyService, taxRate: rates.taxRate, pricesIncludeTax: true });
}

/** Split a bill into `n` equal-ish money shares (halala-exact; the first shares carry the remainder). */
export function equalShares(total: number, n: number): number[] {
  const parts = Math.max(1, Math.floor(n));
  const minor = Math.round(total * 100);
  const base = Math.floor(minor / parts); const extra = minor - base * parts;
  return Array.from({ length: parts }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

export const TAB_ERRORS: Record<string, string> = {
  empty: 'لا توجد أصناف لإرسالها',
  table_busy: 'الطاولة مشغولة بطلب مدفوع لم يكتمل في المطبخ',
  same_table: 'اختر طاولة أخرى',
  no_tab: 'لا توجد فاتورة مفتوحة على الطاولة',
  target_busy: 'الطاولة المختارة مشغولة',
  bad_quantity: 'كمية غير صحيحة',
  nothing_selected: 'اختر أصنافاً للدفع',
  not_on_table: 'الأصناف المختارة غير موجودة على الطاولة',
};

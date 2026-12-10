// Promotions (R7): pure engine, integer halalas. Each cart line gets at most ONE promotion - the one that saves the
// customer the most - so promotions never stack on the same units. Discounts are VAT-inclusive like menu prices,
// and are passed to services/totals as the invoice discount.
import { fromMinor, toMinor } from '../money';

export type PromotionKind = 'percent' | 'amount' | 'buy_get';
export interface Promotion {
  id: string;
  name: string;
  kind: PromotionKind;
  /** percent: 0-100; amount: SAR off per unit (per kg for weighed items) */
  value?: number | null;
  /** buy_get: buy `buyQty`, get `getQty` more of the same item free */
  buyQty?: number | null;
  getQty?: number | null;
  /** target: an item, or a category, or neither = every item */
  itemId?: string | null;
  categoryId?: string | null;
  startsOn?: string | null; // YYYY-MM-DD, inclusive
  endsOn?: string | null;   // YYYY-MM-DD, inclusive
  isActive?: boolean | null;
}
export interface PromoLine { itemId: string; categoryId?: string; unitPrice: number; quantity: number }
export interface PromoResult { discount: number; applied: { promotionId: string; name: string; amount: number }[] }

/** Is the promotion valid on `today` (YYYY-MM-DD in the store's local time)? */
export function isLive(p: Promotion, today: string): boolean {
  if (p.isActive === false) return false;
  if (p.startsOn && today < p.startsOn) return false;
  if (p.endsOn && today > p.endsOn) return false;
  return true;
}

const targets = (p: Promotion, l: PromoLine) =>
  p.itemId ? p.itemId === l.itemId : p.categoryId ? p.categoryId === l.categoryId : true;

/** Saving in halalas that promotion `p` gives on line `l` (0 if it does not apply or is malformed). */
export function lineSaving(p: Promotion, l: PromoLine): number {
  if (!targets(p, l) || !(l.quantity > 0) || !(l.unitPrice >= 0)) return 0;
  const lineMinor = Math.round(toMinor(l.unitPrice) * l.quantity);
  let save = 0;
  if (p.kind === 'percent') {
    const pct = Number(p.value);
    if (!(pct > 0 && pct <= 100)) return 0;
    save = Math.round((lineMinor * Math.round(pct * 100)) / 10000);
  } else if (p.kind === 'amount') {
    const off = Number(p.value);
    if (!(off > 0)) return 0;
    save = Math.round(toMinor(off) * l.quantity);
  } else if (p.kind === 'buy_get') {
    const buy = Math.trunc(Number(p.buyQty)), get = Math.trunc(Number(p.getQty));
    if (!(buy >= 1 && get >= 1) || !Number.isInteger(l.quantity)) return 0; // whole units only (not weighed items)
    const free = Math.floor(l.quantity / (buy + get)) * get;
    save = free * toMinor(l.unitPrice);
  }
  return Math.max(0, Math.min(save, lineMinor));
}

export function applyPromotions(lines: PromoLine[], promos: Promotion[], today: string): PromoResult {
  const live = promos.filter((p) => isLive(p, today));
  const byPromo = new Map<string, { name: string; minor: number }>();
  let total = 0;
  for (const l of lines) {
    let best: Promotion | null = null;
    let bestSave = 0;
    for (const p of live) {
      const s = lineSaving(p, l);
      if (s > bestSave) { best = p; bestSave = s; }
    }
    if (!best) continue;
    total += bestSave;
    const cur = byPromo.get(best.id) ?? { name: best.name, minor: 0 };
    cur.minor += bestSave;
    byPromo.set(best.id, cur);
  }
  return {
    discount: fromMinor(total),
    applied: [...byPromo.entries()].map(([promotionId, v]) => ({ promotionId, name: v.name, amount: fromMinor(v.minor) })),
  };
}

/** Local calendar date (the store's day, not UTC). */
export const localToday = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

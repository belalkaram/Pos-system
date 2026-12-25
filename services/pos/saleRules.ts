// The lowest unit price and the largest discount an invoice may carry without a pricing permission. Pure: the server
// loads the store's prices (today's and the ones of the last days, because a till may have been offline) and asks here.
// Every rule is one-sided: charging the catalogue price or more is always fine.
import { customerDiscountAmount, type CustomerDiscount, type CustomerPrice, type PriceList } from '../pricing';
import { isServiceLine } from '../delivery';
import { fromMinor, round2, toMinor } from '../money';
import { lineTotal } from '../totals';
import { isLive, lineSaving, type Promotion } from './promotions';

interface Surcharge { id?: string; nameAr?: string; price?: number }
export interface ItemVersion { price: number; categoryId: string | null; variants: Surcharge[]; addons: Surcharge[] }
export interface SaleFacts {
  /** versions of each sold item by the id on the line; promotions target `key` */
  items: ReadonlyMap<string, { key: string; versions: ItemVersion[] }>;
  /** prices of modifier options by option id */
  options: ReadonlyMap<string, number[]>;
  /** each entry is one saved state of that list; empty when the store has the feature switched off */
  customerPrices: CustomerPrice[][];
  priceLists: PriceList[][];
  customerDiscounts: CustomerDiscount[][];
  promotions: Promotion[];
  /** local dates the sale may belong to (YYYY-MM-DD) */
  days: string[];
}

export type Line = Record<string, any>;
/** Rounding slack in halalas. */
const SLACK = 1;
const listOf = (v: unknown): Line[] => (Array.isArray(v) ? v.filter((x): x is Line => !!x && typeof x === 'object') : []);
const same = (a: Surcharge, b: Line) => (a.id !== undefined && b.id !== undefined ? String(a.id) === String(b.id) : !!a.nameAr && a.nameAr === b.nameAr);
const lowest = (list: Surcharge[], chosen: Line): number | null => {
  const prices = list.filter((x) => same(x, chosen)).map((x) => Number(x.price) || 0);
  return prices.length ? Math.min(...prices) : null;
};

/** Lowest unit price for the line, or the reason it cannot be priced. */
export function lowestUnitPrice(line: Line, customerId: string | undefined, f: SaleFacts): number | string {
  const id = String(line.id ?? '');
  const item = f.items.get(id);
  if (!item?.versions.length) return 'صنف غير مسجّل';
  const bases = item.versions.map((v) => v.price);
  const candidates = [...bases];
  for (const p of f.customerPrices.flat()) {
    if (customerId && p?.customerId === customerId && p.itemId === id && Number(p.customPrice) >= 0) candidates.push(Number(p.customPrice));
  }
  for (const l of f.priceLists.flat()) {
    if (!l || l.isActive === false) continue;
    const own = l.items?.find((i) => i.itemId === id);
    if (own && Number(own.customPrice) >= 0) candidates.push(Number(own.customPrice));
    else if (Number(l.discountPercent) > 0) candidates.push(...bases.map((b) => round2(b * (1 - Number(l.discountPercent) / 100))));
  }
  let extra = 0;
  if (line.selectedVariant && typeof line.selectedVariant === 'object') {
    const v = lowest(item.versions.flatMap((x) => x.variants), line.selectedVariant);
    if (v === null) return 'حجم غير مسجّل للصنف';
    extra += v;
  }
  for (const a of listOf(line.selectedAddons)) {
    const known = a.groupId ? f.options.get(String(a.id)) : undefined;
    const price = a.groupId ? (known?.length ? Math.min(...known) : null) : lowest(item.versions.flatMap((x) => x.addons), a);
    if (price === null) return 'إضافة غير مسجّلة للصنف';
    extra += price;
  }
  return round2(Math.min(...candidates) + extra);
}

/** First line sold below what the store allows, or null. */
export function priceProblem(order: Record<string, any>, f: SaleFacts): string | null {
  for (const l of listOf(order.items)) {
    const name = String(l.nameAr ?? l.name ?? l.id ?? '');
    if (isServiceLine(l as { id: string })) {
      if (order.type === 'delivery') continue; // the fee itself is compared with the zone
      return `${name}: رسوم توصيل على فاتورة ليست توصيلاً`;
    }
    const min = lowestUnitPrice(l, order.customerId ? String(order.customerId) : undefined, f);
    if (typeof min === 'string') return `${name}: ${min}`;
    if (toMinor(Number(l.totalItemPrice)) + SLACK < toMinor(min)) return `${name}: السعر ${Number(l.totalItemPrice)} أقل من المسجّل ${min}`;
  }
  return null;
}

const goods = (lines: Line[]) => lines.filter((l) => !isServiceLine(l as { id: string }) && Number(l.quantity) > 0);
const grossOf = (lines: Line[], price: (l: Line) => number) => lines.reduce((n, l) => n + toMinor(lineTotal(price(l), Number(l.quantity))), 0);
const sentPrice = (l: Line) => Number(l.totalItemPrice) || 0;

/** Customer discount + promotions these lines can earn, in halalas. */
function earned(lines: Line[], customerId: string | undefined, f: SaleFacts): number {
  const gross = grossOf(lines, sentPrice);
  const customer = Math.max(0, ...f.customerDiscounts.map((list) => toMinor(customerDiscountAmount(fromMinor(gross), customerId, list))));
  const live = f.promotions.filter((p) => f.days.some((d) => isLive(p, d)));
  let promo = 0;
  for (const l of lines) {
    const item = f.items.get(String(l.id));
    const categories = item ? [...new Set(item.versions.map((v) => v.categoryId ?? undefined))] : [undefined];
    promo += Math.max(0, ...live.flatMap((p) => categories.map((categoryId) =>
      lineSaving(p, { itemId: item?.key ?? '', categoryId, unitPrice: sentPrice(l), quantity: Number(l.quantity) }))));
  }
  return Math.min(gross, customer + promo);
}

/**
 * Largest discount for the invoice. `restOfBill` is what stays open on the table after this payment: when a bill is
 * split, its discount is shared by value, so a part may carry a discount its own lines would not earn.
 */
export function largestDiscount(order: Record<string, any>, f: SaleFacts, restOfBill: Line[] = []): number {
  const customerId = order.customerId ? String(order.customerId) : undefined;
  const mine = goods(listOf(order.items));
  const own = earned(mine, customerId, f);
  const rest = goods(restOfBill);
  if (!rest.length) return fromMinor(own);
  const gross = grossOf(mine, sentPrice);
  // the rest is stored at menu prices, the till may have shared at the customer's lower ones
  const restGross = grossOf(rest, (l) => {
    const min = lowestUnitPrice(l, customerId, f);
    return typeof min === 'number' ? Math.min(min, sentPrice(l)) : sentPrice(l);
  });
  const share = Math.round((earned([...mine, ...rest], customerId, f) * gross) / Math.max(1, gross + restGross));
  return fromMinor(Math.min(gross, Math.max(own, share)));
}

export function discountProblem(order: Record<string, any>, f: SaleFacts, restOfBill: Line[] = []): string | null {
  const discount = Number(order.discount) || 0;
  if (discount <= 0) return null;
  const max = largestDiscount(order, f, restOfBill);
  return toMinor(discount) > toMinor(max) + SLACK ? `الخصم ${discount} أكبر من المستحق ${max} حسب العروض وخصم العميل` : null;
}

// Dashboard aggregates over orders for a resolved date/time range. Pure logic, unit-tested.
// Money is summed in minor units (halalas) and converted once at the end.
import { isServiceLine } from '../delivery';
import type { Category, Order } from '../../types';
import { fromMinor, toMinor } from '../money';
import { addDays, inRange, localDateKey, ResolvedRange, spanDays, startOfDay } from './range';

type OrderExtra = Order & { refunded?: { total?: number; tax?: number }; returnedQty?: Record<string, number> };
type OrderItem = Order['items'][number];

export const CHART_COLORS = ['#FF9F43', '#00CFDE', '#28C76F', '#EA5455', '#7367F0', '#F1C40F'];

/** Net of refunds, in minor units. */
export const orderNetMinor = (o: Order): number => {
  const refunded = (o as OrderExtra).refunded?.total ?? 0;
  return Math.max(0, toMinor(o.total) - toMinor(refunded));
};

export const refundMinor = (o: Order): number => {
  const refunded = (o as OrderExtra).refunded?.total ?? 0;
  return Math.max(0, toMinor(refunded));
};

/** VAT that is still due after returns, in minor units (like orderNetMinor for the total). */
export const orderNetVatMinor = (o: Order): number =>
  Math.max(0, toMinor(o.tax || 0) - toMinor((o as OrderExtra).refunded?.tax ?? 0));

/**
 * Quantity of one order line after returns. Returns are recorded per line on the order; a return is
 * deducted once, from the first lines that still have quantity.
 */
export const netOrderItemQty = (order: Order, item: OrderItem, usedReturned: Record<string, number>): number => {
  const returnedMap = (order as OrderExtra).returnedQty;
  if (!returnedMap || !returnedMap[item.id]) return item.quantity;
  const alreadyDeducted = usedReturned[item.id] ?? 0;
  const remainingReturn = Math.max(0, returnedMap[item.id] - alreadyDeducted);
  const deductedHere = Math.min(item.quantity, remainingReturn);
  usedReturned[item.id] = alreadyDeducted + deductedHere;
  return Math.max(0, item.quantity - deductedHere);
};

/** Orders that count for a range: cancelled orders never count; an unbounded range keeps every other order. */
export function ordersInRange(orders: Order[], range: ResolvedRange): Order[] {
  const live = orders.filter(o => o.status !== 'cancelled');
  if (!range.from && !range.to) return live;
  return live.filter(o => inRange(new Date(o.createdAt), range));
}

/** Refund factor used for lines of orders that have no per-line return record. */
function refundScale(order: Order): number {
  const hasReturnedQty = !!(order as OrderExtra).returnedQty;
  if (hasReturnedQty || !(order.total > 0)) return 1;
  return orderNetMinor(order) / toMinor(order.total);
}

export interface KpiSummary {
  salesMinor: number;
  invoices: number;
  avgInvoiceMinor: number;
  refundsMinor: number;
  refundsCount: number;
  /** as given on the invoices; returns do not reduce it */
  discountsMinor: number;
  /** after returns */
  vatMinor: number;
}

export function kpiSummary(orders: Order[], range: ResolvedRange): KpiSummary {
  const list = ordersInRange(orders, range);
  let sales = 0, refunds = 0, refundsCount = 0, discounts = 0, vat = 0;
  for (const o of list) {
    sales += orderNetMinor(o);
    discounts += toMinor(o.discount || 0);
    vat += orderNetVatMinor(o);
    const r = refundMinor(o);
    if (r > 0) { refunds += r; refundsCount++; }
  }
  const invoices = list.length;
  return {
    salesMinor: sales,
    invoices,
    avgInvoiceMinor: invoices > 0 ? Math.round(sales / invoices) : 0,
    refundsMinor: refunds,
    refundsCount,
    discountsMinor: discounts,
    vatMinor: vat,
  };
}

export interface PaymentSplit { cashMinor: number; cardMinor: number; creditMinor: number }

export function paymentSplit(orders: Order[], range: ResolvedRange): PaymentSplit {
  let cash = 0, card = 0, credit = 0;
  for (const o of ordersInRange(orders, range)) {
    const net = orderNetMinor(o);
    if (o.paymentMethod === 'cash') cash += net;
    else if (o.paymentMethod === 'card') card += net;
    else if (o.paymentMethod === 'credit') credit += net;
    else if (o.paymentMethod === 'split' && o.splitPayment) {
      const c = toMinor(o.splitPayment.cash || 0);
      const k = toMinor(o.splitPayment.card || 0);
      cash += Math.min(c, net);
      card += Math.max(0, Math.min(k, net - Math.min(c, net)));
    } else cash += net;
  }
  return { cashMinor: cash, cardMinor: card, creditMinor: credit };
}

export interface CategorySlice { name: string; value: number; percentage: number; color: string }

export function categoryDistribution(
  orders: Order[], range: ResolvedRange, categories: Category[], language: 'ar' | 'en', limit = 6,
): CategorySlice[] {
  const list = ordersInRange(orders, range);
  if (list.length === 0) return [];
  const stats = new Map<string, number>();
  let grand = 0;
  for (const order of list) {
    const usedReturned: Record<string, number> = {};
    const scale = refundScale(order);
    for (const item of order.items) {
      if (isServiceLine(item)) continue;
      const netQty = netOrderItemQty(order, item, usedReturned);
      if (netQty <= 0) continue;
      const cat = categories.find(c => c.id === item.categoryId);
      const name = cat ? (language === 'ar' ? cat.nameAr : cat.nameEn) : (language === 'ar' ? 'أخرى' : 'Other');
      const amount = Math.round(toMinor(item.totalItemPrice) * netQty * scale);
      stats.set(name, (stats.get(name) ?? 0) + amount);
      grand += amount;
    }
  }
  return [...stats.entries()]
    .map(([name, minor]) => ({ name, value: fromMinor(minor), minor }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
    .map((s, idx) => ({
      name: s.name,
      value: s.value,
      percentage: grand > 0 ? Math.round((s.minor / grand) * 100) : 0,
      color: CHART_COLORS[idx % CHART_COLORS.length],
    }));
}

export interface ProductRow { id: string; name: string; qty: number; revenue: number; percentage: number }

export function topProducts(orders: Order[], range: ResolvedRange, language: 'ar' | 'en', limit = 5): ProductRow[] {
  const list = ordersInRange(orders, range);
  const stats = new Map<string, { name: string; qty: number; revenueMinor: number }>();
  for (const order of list) {
    const usedReturned: Record<string, number> = {};
    const scale = refundScale(order);
    for (const item of order.items) {
      if (isServiceLine(item)) continue;
      const netQty = netOrderItemQty(order, item, usedReturned);
      if (netQty <= 0) continue;
      const row = stats.get(item.id) ?? { name: language === 'ar' ? item.nameAr : item.nameEn, qty: 0, revenueMinor: 0 };
      row.qty += netQty;
      row.revenueMinor += Math.round(toMinor(item.totalItemPrice) * netQty * scale);
      stats.set(item.id, row);
    }
  }
  const sorted = [...stats.entries()]
    .map(([id, r]) => ({ id, name: r.name, qty: r.qty, revenue: fromMinor(r.revenueMinor) }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name))
    .slice(0, limit);
  const maxQty = sorted[0]?.qty || 1;
  return sorted.map(p => ({ ...p, percentage: Math.round((p.qty / maxQty) * 100) }));
}

export type SeriesGranularity = 'hour' | 'day' | 'month';
export interface SeriesPoint { key: string; label: string; totalMinor: number; total: number }

/** Granularity follows the span: one day → hours; up to 62 days → days; longer → months. */
export function seriesGranularity(range: ResolvedRange): SeriesGranularity {
  const span = spanDays(range);
  if (span === null) return 'month';
  if (span <= 1) return 'hour';
  if (span <= 62) return 'day';
  return 'month';
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * Zero-filled sales series for charts. Buckets cover the whole range, so an empty day or hour shows as 0.
 * Unbounded ranges (all time) span from the oldest order's month to now, capped at the last 36 months.
 */
export function salesSeries(orders: Order[], range: ResolvedRange, locale: string, now: Date = new Date()): SeriesPoint[] {
  const list = ordersInRange(orders, range);
  const gran = seriesGranularity(range);
  const buckets: { key: string; label: string; start: Date; end: Date }[] = [];

  if (gran === 'hour') {
    const day = range.from ? startOfDay(range.from) : startOfDay(now);
    for (let h = 0; h < 24; h++) {
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, 0, 0, 0);
      const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, 59, 59, 999);
      buckets.push({ key: `${localDateKey(day)} ${String(h).padStart(2, '0')}`, label: `${String(h).padStart(2, '0')}:00`, start, end });
    }
  } else if (gran === 'day') {
    const first = startOfDay(range.from as Date);
    const last = startOfDay(range.to as Date);
    const span = spanDays(range) ?? 0;
    const weekday = span <= 7;
    for (let d = first; d.getTime() <= last.getTime(); d = addDays(d, 1)) {
      buckets.push({
        key: localDateKey(d),
        label: d.toLocaleDateString(locale, weekday ? { weekday: 'short' } : { day: '2-digit', month: '2-digit' }),
        start: startOfDay(d),
        end: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999),
      });
    }
  } else {
    let first: Date;
    let last: Date;
    if (range.from && range.to) {
      first = new Date(range.from.getFullYear(), range.from.getMonth(), 1);
      last = new Date(range.to.getFullYear(), range.to.getMonth(), 1);
    } else {
      const times = list.map(o => new Date(o.createdAt).getTime()).filter(t => !Number.isNaN(t));
      if (times.length === 0) return [];
      first = new Date(Math.min(...times));
      first = new Date(first.getFullYear(), first.getMonth(), 1);
      last = new Date(now.getFullYear(), now.getMonth(), 1);
      const cap = new Date(last.getFullYear(), last.getMonth() - 35, 1);
      if (first.getTime() < cap.getTime()) first = cap;
    }
    for (let m = first; m.getTime() <= last.getTime(); m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
      const end = new Date(m.getFullYear(), m.getMonth() + 1, 0, 23, 59, 59, 999);
      buckets.push({ key: monthKey(m), label: m.toLocaleDateString(locale, { month: 'short', year: '2-digit' }), start: m, end });
    }
  }

  const totals = new Map<string, number>();
  for (const o of list) {
    const d = new Date(o.createdAt);
    const b = buckets.find(x => d.getTime() >= x.start.getTime() && d.getTime() <= x.end.getTime());
    if (!b) continue;
    totals.set(b.key, (totals.get(b.key) ?? 0) + orderNetMinor(o));
  }
  return buckets.map(b => {
    const minor = totals.get(b.key) ?? 0;
    return { key: b.key, label: b.label, totalMinor: minor, total: fromMinor(minor) };
  });
}

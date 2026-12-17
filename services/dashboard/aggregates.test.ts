import { describe, expect, it } from 'vitest';
import type { Category, Order } from '../../types';
import {
  kpiSummary, paymentSplit, categoryDistribution, topProducts, salesSeries, ordersInRange, seriesGranularity,
} from './aggregates';
import { resolvePreset, resolveCustom, ResolvedRange } from './range';

const NOW = new Date(2026, 11, 17, 12, 0, 0, 0);

type Line = { id: string; nameAr: string; nameEn: string; quantity: number; totalItemPrice: number; categoryId?: string };

/** Builds an order. totalItemPrice is the unit price, as the POS stores it. */
const order = (
  id: string,
  at: Date,
  opts: Partial<Omit<Order, 'items' | 'createdAt'>> & { lines?: Line[] } = {},
): Order => {
  const lines = opts.lines ?? [{ id: 'p1', nameAr: 'قهوة', nameEn: 'Coffee', quantity: 1, totalItemPrice: 10, categoryId: 'c1' }];
  const total = opts.total ?? lines.reduce((s, l) => s + l.quantity * l.totalItemPrice, 0);
  return {
    id,
    items: lines as unknown as Order['items'],
    subtotal: total,
    discount: 0,
    tax: 0,
    serviceCharge: 0,
    total,
    paymentMethod: 'cash',
    type: 'takeaway',
    status: 'completed',
    createdAt: at.toISOString(),
    ...opts,
  } as Order;
};

const cats: Category[] = [
  { id: 'c1', nameAr: 'مشروبات', nameEn: 'Drinks' },
  { id: 'c2', nameAr: 'حلويات', nameEn: 'Sweets' },
];

const last7 = resolvePreset('last7', NOW);
const day = (n: number, h = 12) => new Date(2026, 11, 17 - n, h, 0, 0, 0);

describe('which orders count', () => {
  it('excludes cancelled orders everywhere', () => {
    const orders = [order('a', day(0), { status: 'cancelled' }), order('b', day(0))];
    expect(ordersInRange(orders, last7).map(o => o.id)).toEqual(['b']);
    expect(kpiSummary(orders, last7).invoices).toBe(1);
  });

  it('excludes orders outside the range and keeps those at the edges', () => {
    const edgeStart = new Date(2026, 11, 11, 0, 0, 0, 0);
    const edgeEnd = new Date(2026, 11, 17, 23, 59, 59, 999);
    const before = new Date(2026, 11, 10, 23, 59, 59, 999);
    const after = new Date(2026, 11, 18, 0, 0, 0, 0);
    const ids = ordersInRange(
      [order('s', edgeStart), order('e', edgeEnd), order('x', before), order('y', after)],
      last7,
    ).map(o => o.id);
    expect(ids.sort()).toEqual(['e', 's']);
  });

  it('a custom time range respects the hour, not only the day', () => {
    const r = resolveCustom({ fromDate: '2026-12-17', fromTime: '10:00', toDate: '2026-12-17', toTime: '11:00' });
    const range = r.ok ? r.range : { from: null, to: null } as ResolvedRange;
    const orders = [order('early', new Date(2026, 11, 17, 9, 59)), order('in', new Date(2026, 11, 17, 10, 30)), order('late', new Date(2026, 11, 17, 11, 1))];
    expect(ordersInRange(orders, range).map(o => o.id)).toEqual(['in']);
  });

  it('an unbounded range keeps all non-cancelled orders', () => {
    const orders = [order('old', new Date(2019, 0, 1)), order('new', day(0))];
    expect(ordersInRange(orders, { from: null, to: null }).length).toBe(2);
  });
});

describe('kpi summary', () => {
  it('sums net sales in halalas and subtracts refunds', () => {
    const orders = [
      order('a', day(1), { total: 100 }),
      order('b', day(2), { total: 50.5, refunded: { total: 20.25 } } as Partial<Order>),
    ];
    const s = kpiSummary(orders, last7);
    expect(s.salesMinor).toBe(10000 + 3025);
    expect(s.invoices).toBe(2);
    expect(s.refundsMinor).toBe(2025);
    expect(s.refundsCount).toBe(1);
  });

  it('average invoice uses integer halalas and is zero with no orders', () => {
    expect(kpiSummary([], last7).avgInvoiceMinor).toBe(0);
    const s = kpiSummary([order('a', day(1), { total: 10 }), order('b', day(1), { total: 0.01 })], last7);
    expect(s.avgInvoiceMinor).toBe(Math.round((1000 + 1) / 2));
  });

  it('never reports negative net sales when a refund exceeds the total', () => {
    const s = kpiSummary([order('a', day(1), { total: 10, refunded: { total: 15 } } as Partial<Order>)], last7);
    expect(s.salesMinor).toBe(0);
  });

  it('avoids floating-point drift in sums (0.1 + 0.2)', () => {
    const orders = [order('a', day(1), { total: 0.1 }), order('b', day(1), { total: 0.2 })];
    expect(kpiSummary(orders, last7).salesMinor).toBe(30);
  });
});

describe('returns on line items', () => {
  it('deducts returned quantity from the first lines that have it', () => {
    const o = order('r', day(1), {
      lines: [{ id: 'p1', nameAr: 'قهوة', nameEn: 'Coffee', quantity: 3, totalItemPrice: 10, categoryId: 'c1' }],
      total: 30,
      returnedQty: { p1: 1 },
    } as Partial<Order> & { lines: Line[] });
    const top = topProducts([o], last7, 'en');
    expect(top[0].qty).toBe(2);
    expect(top[0].revenue).toBe(20);
  });

  it('a fully returned line contributes nothing', () => {
    const o = order('r', day(1), {
      lines: [{ id: 'p1', nameAr: 'قهوة', nameEn: 'Coffee', quantity: 2, totalItemPrice: 5, categoryId: 'c1' }],
      total: 10,
      returnedQty: { p1: 2 },
    } as Partial<Order> & { lines: Line[] });
    expect(topProducts([o], last7, 'en')).toEqual([]);
  });
});

describe('category distribution', () => {
  it('percentages follow the revenue share and are sorted by value', () => {
    const orders = [
      order('a', day(1), {
        lines: [
          { id: 'p1', nameAr: 'قهوة', nameEn: 'Coffee', quantity: 3, totalItemPrice: 10, categoryId: 'c1' },
          { id: 'p2', nameAr: 'كيك', nameEn: 'Cake', quantity: 1, totalItemPrice: 10, categoryId: 'c2' },
        ],
      }),
    ];
    const d = categoryDistribution(orders, last7, cats, 'en');
    expect(d.map(x => [x.name, x.percentage])).toEqual([['Drinks', 75], ['Sweets', 25]]);
  });

  it('is empty when the period has no orders', () => {
    expect(categoryDistribution([], last7, cats, 'en')).toEqual([]);
  });

  it('a category missing from the list falls back to Other', () => {
    const d = categoryDistribution([order('a', day(1), { lines: [{ id: 'p', nameAr: 'x', nameEn: 'x', quantity: 1, totalItemPrice: 5, categoryId: 'gone' }] })], last7, cats, 'en');
    expect(d[0].name).toBe('Other');
  });
});

describe('top products', () => {
  it('ranks by quantity across the range only', () => {
    const orders = [
      order('old', day(40), { lines: [{ id: 'p1', nameAr: 'أ', nameEn: 'A', quantity: 99, totalItemPrice: 1 }] }),
      order('a', day(1), { lines: [{ id: 'p2', nameAr: 'ب', nameEn: 'B', quantity: 4, totalItemPrice: 1 }] }),
      order('b', day(2), { lines: [{ id: 'p3', nameAr: 'ج', nameEn: 'C', quantity: 2, totalItemPrice: 1 }] }),
    ];
    const top = topProducts(orders, last7, 'en');
    expect(top.map(t => t.name)).toEqual(['B', 'C']);
    expect(top[0].percentage).toBe(100);
    expect(top[1].percentage).toBe(50);
  });
});

describe('payment split', () => {
  it('splits a split-payment order between cash and card, capped at the net total', () => {
    const orders = [
      order('s', day(1), { total: 100, paymentMethod: 'split', splitPayment: { cash: 30, card: 70 } }),
      order('c', day(1), { total: 40, paymentMethod: 'card' }),
      order('k', day(1), { total: 25, paymentMethod: 'credit' }),
    ];
    const p = paymentSplit(orders, last7);
    expect(p.cashMinor).toBe(3000);
    expect(p.cardMinor).toBe(7000 + 4000);
    expect(p.creditMinor).toBe(2500);
  });
});

describe('sales series', () => {
  it('last 7 days produces 7 zero-filled day buckets', () => {
    const s = salesSeries([order('a', day(0), { total: 12.5 })], last7, 'en', NOW);
    expect(s.length).toBe(7);
    expect(s[6].totalMinor).toBe(1250);
    expect(s.slice(0, 6).every(p => p.totalMinor === 0)).toBe(true);
  });

  it('last 10 days produces 10 buckets, not 7', () => {
    const r = resolvePreset('last10', NOW);
    expect(salesSeries([], r, 'en', NOW).length).toBe(10);
  });

  it('a one-day range uses 24 hour buckets', () => {
    const r = resolvePreset('today', NOW);
    expect(seriesGranularity(r)).toBe('hour');
    const s = salesSeries([order('a', new Date(2026, 11, 17, 14, 30), { total: 7 })], r, 'en', NOW);
    expect(s.length).toBe(24);
    expect(s[14].totalMinor).toBe(700);
  });

  it('long ranges group by month', () => {
    const r = resolveCustom({ fromDate: '2026-01-15', fromTime: '00:00', toDate: '2026-06-10', toTime: '00:00' });
    const range = r.ok ? r.range : { from: null, to: null } as ResolvedRange;
    expect(seriesGranularity(range)).toBe('month');
    expect(salesSeries([], range, 'en', NOW).length).toBe(6);
  });

  it('the bucket totals add up to the KPI total for the same range', () => {
    const orders = [order('a', day(0), { total: 3.33 }), order('b', day(3), { total: 6.67 }), order('c', day(9), { total: 99 })];
    const series = salesSeries(orders, last7, 'en', NOW);
    const sum = series.reduce((s, p) => s + p.totalMinor, 0);
    expect(sum).toBe(kpiSummary(orders, last7).salesMinor);
  });
});

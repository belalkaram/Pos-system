// Sales & product profitability MCP report tools (6 tools from MCP_PLAN §6.3).
import * as z from 'zod/v4';
import {
  categoryDistribution,
  kpiSummary,
  orderNetMinor,
  ordersInRange,
  paymentSplit,
  topProducts,
} from '../../../services/dashboard/aggregates';
import { computeItemProfitability } from '../../../services/inventory/itemProfitability';
import { fromMinor } from '../../../services/money';
import type { Category, InventoryItem, MenuItem, Order } from '../../../types';
import { readAll } from '../../bridge/typedCollections';
import type { TenantMcpToolDef } from '../contracts';
import { previousPeriodRange, storeDateKey, storeHour, storeMonthKey } from '../time';
import {
  buildMeta,
  languageField,
  limitField,
  paginateRows,
  rangeInputFields,
  readBridgeCollection,
  readBridgePeriod,
  requireModule,
  resolveRangeFromInput,
} from './reportHelpers';

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function enumerateDays(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  let cur = fromDate;
  while (cur <= toDate) {
    out.push(cur);
    cur = addDaysYmd(cur, 1);
  }
  return out;
}

function enumerateMonths(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  let y = Number(fromDate.slice(0, 4));
  let m = Number(fromDate.slice(5, 7));
  const endYm = toDate.slice(0, 7);
  while (true) {
    const ym = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    out.push(ym);
    if (ym >= endYm) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export const salesSummaryTool: TenantMcpToolDef = {
  name: 'sales_summary',
  title: 'Sales Summary',
  description:
    'Get total sales (after returns), invoice count, average invoice value, refunds, discounts given, VAT after returns, and payment method split (cash/card/credit) with previous-period comparison. ملخص المبيعات والفواتير والمرتجعات وطرق الدفع مع مقارنة بالفترة السابقة.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      comparePrevious: z
        .boolean()
        .optional()
        .default(true)
        .describe('Include previous period comparison (default true).'),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'pos', 'pos_reports');
    const resolved = resolveRangeFromInput(ctx, input, 'today');
    const prev = previousPeriodRange(resolved);

    const readRange = { fromDate: input.comparePrevious ? prev.fromDate : resolved.fromDate, toDate: resolved.toDate };
    const orders = await ctx.runReadOnly((q) => readBridgePeriod<Order>(q, 'orders', readRange, { withoutItems: true }));
    const kpi = kpiSummary(orders, resolved.range);
    const split = paymentSplit(orders, resolved.range);

    let previous: Record<string, unknown> | null = null;
    if (input.comparePrevious) {
      const prevKpi = kpiSummary(orders, prev.range);
      const prevSplit = paymentSplit(orders, prev.range);
      const salesDeltaMinor = kpi.salesMinor - prevKpi.salesMinor;
      const salesDeltaPercent =
        prevKpi.salesMinor > 0
          ? Math.round((salesDeltaMinor / prevKpi.salesMinor) * 10000) / 100
          : null;
      const invoicesDelta = kpi.invoices - prevKpi.invoices;
      const invoicesDeltaPercent =
        prevKpi.invoices > 0
          ? Math.round((invoicesDelta / prevKpi.invoices) * 10000) / 100
          : null;

      previous = {
        period: { from: prev.fromDate, to: prev.toDate },
        totalSales: fromMinor(prevKpi.salesMinor),
        invoices: prevKpi.invoices,
        avgInvoice: fromMinor(prevKpi.avgInvoiceMinor),
        refunds: fromMinor(prevKpi.refundsMinor),
        refundsCount: prevKpi.refundsCount,
        paymentSplit: {
          cash: fromMinor(prevSplit.cashMinor),
          card: fromMinor(prevSplit.cardMinor),
          credit: fromMinor(prevSplit.creditMinor),
        },
        delta: {
          sales: fromMinor(salesDeltaMinor),
          salesPercent: salesDeltaPercent,
          invoices: invoicesDelta,
          invoicesPercent: invoicesDeltaPercent,
        },
      };
    }

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved }),
        totalSales: fromMinor(kpi.salesMinor),
        invoices: kpi.invoices,
        avgInvoice: fromMinor(kpi.avgInvoiceMinor),
        refunds: fromMinor(kpi.refundsMinor),
        refundsCount: kpi.refundsCount,
        discounts: fromMinor(kpi.discountsMinor),
        vat: fromMinor(kpi.vatMinor),
        paymentSplit: {
          cash: fromMinor(split.cashMinor),
          card: fromMinor(split.cardMinor),
          credit: fromMinor(split.creditMinor),
        },
        ...(previous ? { previous } : {}),
      },
      rowCount: 1,
    };
  },
};

export const salesTrendTool: TenantMcpToolDef = {
  name: 'sales_trend',
  title: 'Sales Trend',
  description:
    'Get time-series sales trend grouped by hour, day, or month in the store timezone. اتجاه المبيعات بالساعة أو اليوم أو الشهر.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      granularity: z
        .enum(['auto', 'hour', 'day', 'month'])
        .optional()
        .default('auto')
        .describe('Time bucket granularity (auto picks hour for 1 day, day up to 62 days, else month).'),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'pos', 'pos_reports');
    const resolved = resolveRangeFromInput(ctx, input, 'last_7_days');
    const gran =
      input.granularity === 'auto'
        ? resolved.days <= 1
          ? 'hour'
          : resolved.days <= 62
            ? 'day'
            : 'month'
        : input.granularity;

    const orders = await ctx.runReadOnly((q) => readBridgePeriod<Order>(q, 'orders', resolved, { withoutItems: true }));
    const list = ordersInRange(orders, resolved.range);
    const tz = ctx.store.timezone;

    const buckets = new Map<string, { label: string; salesMinor: number; invoices: number }>();
    if (gran === 'hour') {
      const days = enumerateDays(resolved.fromDate, resolved.toDate);
      for (const d of days) {
        for (let h = 0; h < 24; h++) {
          const hh = String(h).padStart(2, '0');
          const key = days.length === 1 ? `${d} ${hh}` : `${d} ${hh}`;
          const label = days.length === 1 ? `${hh}:00` : `${d} ${hh}:00`;
          buckets.set(key, { label, salesMinor: 0, invoices: 0 });
        }
      }
      for (const o of list) {
        const d = storeDateKey(o.createdAt, tz);
        const hh = String(storeHour(o.createdAt, tz)).padStart(2, '0');
        const b = buckets.get(`${d} ${hh}`);
        if (b) {
          b.salesMinor += orderNetMinor(o);
          b.invoices += 1;
        }
      }
    } else if (gran === 'day') {
      for (const d of enumerateDays(resolved.fromDate, resolved.toDate)) {
        buckets.set(d, { label: d, salesMinor: 0, invoices: 0 });
      }
      for (const o of list) {
        const d = storeDateKey(o.createdAt, tz);
        const b = buckets.get(d);
        if (b) {
          b.salesMinor += orderNetMinor(o);
          b.invoices += 1;
        }
      }
    } else {
      for (const ym of enumerateMonths(resolved.fromDate, resolved.toDate)) {
        buckets.set(ym, { label: ym, salesMinor: 0, invoices: 0 });
      }
      for (const o of list) {
        const ym = storeMonthKey(o.createdAt, tz);
        const b = buckets.get(ym);
        if (b) {
          b.salesMinor += orderNetMinor(o);
          b.invoices += 1;
        }
      }
    }

    const rows = [...buckets.entries()].map(([key, b]) => ({
      key,
      label: b.label,
      sales: fromMinor(b.salesMinor),
      invoices: b.invoices,
    }));

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, rowCount: rows.length }),
        granularity: gran,
        rows,
      },
      rowCount: rows.length,
    };
  },
};

export const topProductsTool: TenantMcpToolDef = {
  name: 'top_products',
  title: 'Top Selling Products',
  description:
    'Get top selling products ranked by quantity sold and revenue for a date range. أكثر المنتجات مبيعاً حسب الكمية والإيرادات.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      language: languageField,
      limit: limitField(20),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'pos', 'pos_reports');
    const resolved = resolveRangeFromInput(ctx, input, 'last_30_days');
    const orders = await ctx.runReadOnly((q) => readBridgePeriod<Order>(q, 'orders', resolved));
    const rows = topProducts(orders, resolved.range, input.language, input.limit);
    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, rowCount: rows.length }),
        rows,
      },
      rowCount: rows.length,
    };
  },
};

export const salesByCategoryTool: TenantMcpToolDef = {
  name: 'sales_by_category',
  title: 'Sales by Category',
  description:
    'Get sales distribution across product categories for a date range. توزيع المبيعات حسب الفئات والأقسام.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      language: languageField,
      limit: limitField(20),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'pos', 'pos_reports');
    const resolved = resolveRangeFromInput(ctx, input, 'last_30_days');
    const { orders, categories } = await ctx.runReadOnly(async (q) => ({
      orders: await readBridgePeriod<Order>(q, 'orders', resolved),
      categories: (await readAll(q, 'categories')).map((r) => r.data as unknown as Category),
    }));
    const rows = categoryDistribution(orders, resolved.range, categories, input.language, input.limit);
    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, rowCount: rows.length }),
        rows,
      },
      rowCount: rows.length,
    };
  },
};

export const salesBreakdownTool: TenantMcpToolDef = {
  name: 'sales_breakdown',
  title: 'Sales Breakdown',
  description:
    'Break down sales by cashier, branch, order type (dine-in/takeaway/delivery), hour of day, or payment method. تفصيل المبيعات حسب الكاشير أو الفرع أو نوع الطلب أو الساعة أو طريقة الدفع.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      groupBy: z
        .enum(['cashier', 'branch', 'order_type', 'hour', 'payment_method'])
        .describe('Dimension to group sales by.'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'pos', 'pos_reports');
    const resolved = resolveRangeFromInput(ctx, input, 'today');
    const tz = ctx.store.timezone;

    const { orders, branchNames } = await ctx.runReadOnly(async (q) => {
      const ords = await readBridgePeriod<Order>(q, 'orders', resolved, { withoutItems: true });
      const names = new Map<string, string>();
      if (input.groupBy === 'branch') {
        const br = await q.query<{ id: string; code: string; name: string }>('SELECT id::text, code, name FROM branches');
        for (const r of br.rows) {
          names.set(r.id, r.name || r.code);
        }
      }
      return { orders: ords, branchNames: names };
    });

    const list = ordersInRange(orders, resolved.range);
    const acc = new Map<string, { key: string; label: string; salesMinor: number; invoices: number }>();
    let grandMinor = 0;

    for (const o of list) {
      const net = orderNetMinor(o);
      grandMinor += net;
      let key: string;
      let label: string;
      switch (input.groupBy) {
        case 'cashier':
          key = o.performedBy?.name || 'unknown';
          label = o.performedBy?.name || 'غير محدد';
          break;
        case 'branch':
          key = o.branchId || 'default';
          label = o.branchId ? (branchNames.get(o.branchId) ?? o.branchId) : 'بدون فرع محدد';
          break;
        case 'order_type':
          key = o.type || 'takeaway';
          label = key;
          break;
        case 'hour': {
          const h = String(storeHour(o.createdAt, tz)).padStart(2, '0');
          key = h;
          label = `${h}:00`;
          break;
        }
        case 'payment_method':
          key = o.paymentMethod || 'cash';
          label = key;
          break;
      }
      const cur = acc.get(key) ?? { key, label, salesMinor: 0, invoices: 0 };
      cur.salesMinor += net;
      cur.invoices += 1;
      acc.set(key, cur);
    }

    const sorted = [...acc.values()].sort((a, b) =>
      input.groupBy === 'hour' ? a.key.localeCompare(b.key) : b.salesMinor - a.salesMinor,
    );

    const paged = paginateRows(
      sorted.map((r) => ({
        key: r.key,
        label: r.label,
        sales: fromMinor(r.salesMinor),
        invoices: r.invoices,
        sharePercent: grandMinor > 0 ? Math.round((r.salesMinor / grandMinor) * 10000) / 100 : 0,
      })),
      input.limit,
    );

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated: paged.truncated, rowCount: paged.rows.length }),
        groupBy: input.groupBy,
        totalSales: fromMinor(grandMinor),
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const itemProfitabilityTool: TenantMcpToolDef = {
  name: 'item_profitability',
  title: 'Item Profitability',
  description:
    'Calculate revenue, cost, profit, and profit margin per menu item using the exact Item Profits calculation. تحليل أرباح الأصناف وهامش الربح والتكلفة.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      language: languageField,
      onlySold: z.boolean().optional().default(false).describe('Return only items with sales > 0.'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'inventory', 'item_profits');
    const resolved = resolveRangeFromInput(ctx, input, 'last_30_days');

    const { menuItems, inventory, orders } = await ctx.runReadOnly(async (q) => ({
      menuItems: (await readAll(q, 'menuItems')).map((r) => r.data as unknown as MenuItem),
      inventory: await readBridgeCollection<InventoryItem>(q, 'inventory'),
      orders: await readBridgePeriod<Order>(q, 'orders', resolved),
    }));

    const result = computeItemProfitability({
      menuItems,
      inventory,
      orders,
      language: input.language,
      range: resolved.range,
    });

    const filtered = input.onlySold ? result.items.filter((i) => i.totalSold > 0) : result.items;
    const paged = paginateRows(filtered, input.limit);

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated: paged.truncated, rowCount: paged.rows.length }),
        stats: result.stats,
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const SALES_REPORT_TOOLS: readonly TenantMcpToolDef[] = [
  salesSummaryTool,
  salesTrendTool,
  topProductsTool,
  salesByCategoryTool,
  salesBreakdownTool,
  itemProfitabilityTool,
];

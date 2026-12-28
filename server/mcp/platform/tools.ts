// Super-Admin Platform MCP tools (§14.4, S10).
// Reads ONLY from directory and vertical hub databases via ctx.runDirectoryReadOnly and ctx.runHubReadOnly.
// Never opens any store database and never imports store-level MCP tools.
import * as z from 'zod/v4';
import { VERTICAL_IDS, type Vertical } from '../../../core/modules/registry';
import { fromMinor } from '../../../services/money';
import { DEMO_STORES } from '../../demo/demoData';
import { MCP_LIMITS } from '../config';
import { mcpLog } from '../log';
import {
  McpToolUserError,
  type MissingStoreSummary,
  type PlatformMcpContext,
  type PlatformMcpResultMeta,
  type PlatformMcpToolDef,
} from '../contracts';
import { MCP_RANGE_PRESETS, previousPeriodRange, resolveStoreRange, type ResolvedStoreRange } from '../time';

const DEMO_SLUGS = new Set(DEMO_STORES.map((d) => d.slug));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rangeSchema = {
  preset: z.enum(MCP_RANGE_PRESETS).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
};

interface HubTenantRow {
  tenantId: string;
  slug: string;
  name: string;
  vertical: Vertical;
  status: string;
  planId: string;
  planNameEn: string;
  planNameAr: string;
  priceMonthlyMinor: number;
  trialEndsAt: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  phone: string | null;
  suspendedReason: string | null;
  createdAt: string;
  dbStatus: string | null;
  schemaVersion: string | null;
  dbLastError: string | null;
}

interface StoreStatsRow {
  tenantId: string;
  users: number;
  branches: number;
  items: number;
  customers: number;
  lastOrderAt: string | null;
  lastActivityAt: string | null;
  databaseBytes: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastFullAt: string | null;
}

interface DailyMetricRow {
  tenantId: string;
  vertical: Vertical;
  day: string;
  currency: string;
  orders: number;
  netSalesMinor: number;
  refundsMinor: number;
  discountsMinor: number;
  vatMinor: number;
  cashMinor: number;
  cardMinor: number;
  creditMinor: number;
  purchasesMinor: number;
}

interface HubTenants {
  tenants: HubTenantRow[];
  /** Verticals whose hub could not be read: their stores are missing from every total. */
  unavailableVerticals: Vertical[];
}

async function loadAllHubTenants(ctx: PlatformMcpContext, includeDemo: boolean): Promise<HubTenants> {
  const all: HubTenantRow[] = [];
  const unavailableVerticals: Vertical[] = [];
  for (const vertical of VERTICAL_IDS) {
    let rows: Array<{
      id: string;
      slug: string;
      name: string;
      status: string;
      plan_id: string;
      plan_name_en: string;
      plan_name_ar: string;
      price_monthly: string | number;
      trial_ends_at: string | Date | null;
      owner_name: string | null;
      owner_email: string | null;
      phone: string | null;
      suspended_reason: string | null;
      created_at: string | Date;
      db_status: string | null;
      schema_version: string | null;
      db_last_error: string | null;
    }> = [];
    try {
      const res = await ctx.runHubReadOnly(vertical, (q) =>
        q.query(
          `SELECT t.id::text AS id, t.slug, t.name, t.status, t.plan_id,
                  p.name_en AS plan_name_en, p.name_ar AS plan_name_ar, p.price_monthly,
                  t.trial_ends_at, t.owner_name, t.owner_email, t.phone, t.suspended_reason, t.created_at,
                  td.status AS db_status, td.schema_version, td.last_error AS db_last_error
             FROM tenants t
             JOIN plans p ON p.id = t.plan_id
             LEFT JOIN tenant_databases td ON td.tenant_id = t.id
            WHERE t.deleted_at IS NULL
            ORDER BY t.created_at DESC`,
        ),
      );
      rows = res.rows as typeof rows;
    } catch (e) {
      mcpLog('error', 'platform hub could not be read', { vertical, error: String((e as Error)?.message ?? e) });
      unavailableVerticals.push(vertical);
      continue;
    }

    for (const r of rows) {
      if (!includeDemo && DEMO_SLUGS.has(r.slug)) continue;
      all.push({
        tenantId: r.id,
        slug: r.slug,
        name: r.name,
        vertical,
        status: r.status,
        planId: r.plan_id,
        planNameEn: r.plan_name_en,
        planNameAr: r.plan_name_ar,
        priceMonthlyMinor: Number(r.price_monthly ?? 0),
        trialEndsAt: r.trial_ends_at ? new Date(r.trial_ends_at).toISOString() : null,
        ownerName: r.owner_name,
        ownerEmail: r.owner_email,
        phone: r.phone,
        suspendedReason: r.suspended_reason,
        createdAt: new Date(r.created_at).toISOString(),
        dbStatus: r.db_status,
        schemaVersion: r.schema_version,
        dbLastError: r.db_last_error,
      });
    }
  }
  return { tenants: all, unavailableVerticals };
}

async function loadDirectoryStats(
  ctx: PlatformMcpContext,
): Promise<{ statsMap: Map<string, StoreStatsRow>; asOf: string | null }> {
  const res = await ctx.runDirectoryReadOnly((q) =>
    q.query<{
      tenant_id: string;
      users: number;
      branches: number;
      items: number;
      customers: number;
      last_order_at: string | Date | null;
      last_activity_at: string | Date | null;
      database_bytes: string | number;
      last_success_at: string | Date | null;
      last_error: string | null;
      last_full_at: string | Date | null;
    }>('SELECT * FROM platform_store_stats'),
  );

  const statsMap = new Map<string, StoreStatsRow>();
  let maxMs = 0;
  for (const r of res.rows) {
    const lastSuccessAt = r.last_success_at ? new Date(r.last_success_at).toISOString() : null;
    if (lastSuccessAt) {
      const ms = Date.parse(lastSuccessAt);
      if (ms > maxMs) maxMs = ms;
    }
    statsMap.set(r.tenant_id, {
      tenantId: r.tenant_id,
      users: Number(r.users ?? 0),
      branches: Number(r.branches ?? 0),
      items: Number(r.items ?? 0),
      customers: Number(r.customers ?? 0),
      lastOrderAt: r.last_order_at ? new Date(r.last_order_at).toISOString() : null,
      lastActivityAt: r.last_activity_at ? new Date(r.last_activity_at).toISOString() : null,
      databaseBytes: Number(r.database_bytes ?? 0),
      lastSuccessAt,
      lastError: r.last_error,
      lastFullAt: r.last_full_at ? new Date(r.last_full_at).toISOString() : null,
    });
  }

  return {
    statsMap,
    asOf: maxMs > 0 ? new Date(maxMs).toISOString() : null,
  };
}

async function loadDailyMetrics(
  ctx: PlatformMcpContext,
  fromDate: string,
  toDate: string,
): Promise<DailyMetricRow[]> {
  const res = await ctx.runDirectoryReadOnly((q) =>
    q.query<{
      tenant_id: string;
      vertical: Vertical;
      day: string | Date;
      currency: string;
      orders: number;
      net_sales: string | number;
      refunds: string | number;
      discounts: string | number;
      vat: string | number;
      cash: string | number;
      card: string | number;
      credit: string | number;
      purchases: string | number;
    }>(
      `SELECT tenant_id::text, vertical, day::text, currency, orders,
              net_sales, refunds, discounts, vat, cash, card, credit, purchases
         FROM platform_daily_metrics
        WHERE day >= $1::date AND day <= $2::date`,
      [fromDate, toDate],
    ),
  );
  return res.rows.map((r) => ({
    tenantId: r.tenant_id,
    vertical: r.vertical,
    day: typeof r.day === 'string' ? r.day.slice(0, 10) : new Date(r.day).toISOString().slice(0, 10),
    currency: r.currency,
    orders: Number(r.orders ?? 0),
    netSalesMinor: Number(r.net_sales ?? 0),
    refundsMinor: Number(r.refunds ?? 0),
    discountsMinor: Number(r.discounts ?? 0),
    vatMinor: Number(r.vat ?? 0),
    cashMinor: Number(r.cash ?? 0),
    cardMinor: Number(r.card ?? 0),
    creditMinor: Number(r.credit ?? 0),
    purchasesMinor: Number(r.purchases ?? 0),
  }));
}

function computeMissingStores(
  tenants: readonly HubTenantRow[],
  statsMap: ReadonlyMap<string, StoreStatsRow>,
): MissingStoreSummary[] {
  const missing: MissingStoreSummary[] = [];
  for (const t of tenants) {
    if (t.status === 'cancelled' || t.status === 'provisioning') continue;
    const st = statsMap.get(t.tenantId);
    if (t.dbStatus !== 'ready') {
      missing.push({
        tenantId: t.tenantId,
        slug: t.slug,
        name: t.name,
        vertical: t.vertical,
        reason: t.dbLastError ?? `db_status:${t.dbStatus ?? 'missing'}`,
      });
    } else if (st?.lastError) {
      missing.push({
        tenantId: t.tenantId,
        slug: t.slug,
        name: t.name,
        vertical: t.vertical,
        reason: st.lastError,
      });
    } else if (!st?.lastSuccessAt) {
      missing.push({
        tenantId: t.tenantId,
        slug: t.slug,
        name: t.name,
        vertical: t.vertical,
        reason: 'not_aggregated_yet',
      });
    }
  }
  return missing;
}

function buildPlatformMeta(
  asOf: string | null,
  missingStores: MissingStoreSummary[],
  includeDemo: boolean,
  unavailableVerticals: Vertical[],
  opts: { resolved?: ResolvedStoreRange; truncated?: boolean; nextCursor?: string | null } = {},
): PlatformMcpResultMeta {
  return {
    asOf,
    missingStores,
    unavailableVerticals,
    includeDemo,
    ...(opts.resolved
      ? {
          period: {
            ...(opts.resolved.preset ? { preset: opts.resolved.preset } : {}),
            from: opts.resolved.fromDate,
            to: opts.resolved.toDate,
          },
        }
      : {}),
    truncated: opts.truncated ?? false,
    nextCursor: opts.nextCursor ?? null,
  };
}

function redactContacts(
  ctx: PlatformMcpContext,
  t: { ownerName: string | null; ownerEmail: string | null; phone: string | null },
): Record<string, unknown> {
  if (!ctx.scopes.has('platform:contacts')) {
    return {};
  }
  return {
    ownerName: t.ownerName,
    ownerEmail: t.ownerEmail,
    phone: t.phone,
  };
}

function formatMetricBucket(b: {
  orders: number;
  netSalesMinor: number;
  refundsMinor: number;
  discountsMinor: number;
  vatMinor: number;
  cashMinor: number;
  cardMinor: number;
  creditMinor: number;
  purchasesMinor: number;
}) {
  return {
    orders: b.orders,
    netSales: fromMinor(b.netSalesMinor),
    refunds: fromMinor(b.refundsMinor),
    discounts: fromMinor(b.discountsMinor),
    vat: fromMinor(b.vatMinor),
    cash: fromMinor(b.cashMinor),
    card: fromMinor(b.cardMinor),
    credit: fromMinor(b.creditMinor),
    purchases: fromMinor(b.purchasesMinor),
  };
}

export const PLATFORM_MCP_TOOLS: readonly PlatformMcpToolDef[] = [
  {
    name: 'platform_overview',
    title: 'Platform Overview',
    description:
      'Get platform-wide store counts by status, vertical, and plan, plus total sales and order counts per currency for a period. (نظرة عامة على المنصة، عدد المتاجر، إجمالي المبيعات)',
    inputSchema: z
      .object({
        ...rangeSchema,
        include_demo: z.boolean().optional().default(false),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const resolved = resolveStoreRange(input, { defaultPreset: 'this_month', enforceMaxDays: true });
      const [{ tenants, unavailableVerticals }, { statsMap, asOf }, metrics] = await Promise.all([
        loadAllHubTenants(ctx, input.include_demo),
        loadDirectoryStats(ctx),
        loadDailyMetrics(ctx, resolved.fromDate, resolved.toDate),
      ]);

      const tenantIds = new Set(tenants.map((t) => t.tenantId));
      const missingStores = computeMissingStores(tenants, statsMap);

      const storesByStatus: Record<string, number> = {};
      const storesByVertical: Record<string, number> = {};
      const storesByPlan: Record<string, number> = {};
      for (const t of tenants) {
        storesByStatus[t.status] = (storesByStatus[t.status] ?? 0) + 1;
        storesByVertical[t.vertical] = (storesByVertical[t.vertical] ?? 0) + 1;
        storesByPlan[t.planId] = (storesByPlan[t.planId] ?? 0) + 1;
      }

      // Never sum different currencies together
      const byCurrency = new Map<
        string,
        { orders: number; netSalesMinor: number; refundsMinor: number; discountsMinor: number; vatMinor: number; cashMinor: number; cardMinor: number; creditMinor: number; purchasesMinor: number }
      >();
      for (const m of metrics) {
        if (!tenantIds.has(m.tenantId)) continue;
        const cur = byCurrency.get(m.currency) ?? {
          orders: 0,
          netSalesMinor: 0,
          refundsMinor: 0,
          discountsMinor: 0,
          vatMinor: 0,
          cashMinor: 0,
          cardMinor: 0,
          creditMinor: 0,
          purchasesMinor: 0,
        };
        cur.orders += m.orders;
        cur.netSalesMinor += m.netSalesMinor;
        cur.refundsMinor += m.refundsMinor;
        cur.discountsMinor += m.discountsMinor;
        cur.vatMinor += m.vatMinor;
        cur.cashMinor += m.cashMinor;
        cur.cardMinor += m.cardMinor;
        cur.creditMinor += m.creditMinor;
        cur.purchasesMinor += m.purchasesMinor;
        byCurrency.set(m.currency, cur);
      }

      const salesByCurrency = [...byCurrency.entries()].map(([currency, b]) => ({
        currency,
        ...formatMetricBucket(b),
      }));

      return {
        data: {
          totalStores: tenants.length,
          storesByStatus,
          storesByVertical,
          storesByPlan,
          salesByCurrency,
          meta: buildPlatformMeta(asOf, missingStores, input.include_demo, unavailableVerticals, { resolved }),
        },
        rowCount: salesByCurrency.length || 1,
      };
    },
  },
  {
    name: 'platform_sales_totals',
    title: 'Platform Sales Totals',
    description:
      'Get pre-aggregated sales, VAT, refunds, discounts, payment splits, and purchases grouped by store, vertical, plan, day, or month (never mixing currencies), with previous-period comparison. (إجمالي مبيعات المتاجر، مقارنة بفترة سابقة)',
    inputSchema: z
      .object({
        groupBy: z.enum(['store', 'vertical', 'plan', 'day', 'month']).optional().default('store'),
        vertical: z.enum(VERTICAL_IDS).optional(),
        currency: z.string().min(3).max(5).optional(),
        ...rangeSchema,
        comparePrevious: z.boolean().optional().default(true),
        include_demo: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(MCP_LIMITS.maxPageLimit).optional(),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const resolved = resolveStoreRange(input, { defaultPreset: 'this_month', enforceMaxDays: true });
      const prev = previousPeriodRange(resolved);
      const limit = Math.min(input.limit ?? MCP_LIMITS.defaultPageLimit, MCP_LIMITS.maxPageLimit);

      const [{ tenants: tenantsAll, unavailableVerticals }, { statsMap, asOf }, curMetrics, prevMetrics] = await Promise.all([
        loadAllHubTenants(ctx, input.include_demo),
        loadDirectoryStats(ctx),
        loadDailyMetrics(ctx, resolved.fromDate, resolved.toDate),
        input.comparePrevious ? loadDailyMetrics(ctx, prev.fromDate, prev.toDate) : Promise.resolve([]),
      ]);

      const tenants = input.vertical ? tenantsAll.filter((t) => t.vertical === input.vertical) : tenantsAll;
      const tenantMap = new Map(tenants.map((t) => [t.tenantId, t]));
      const missingStores = computeMissingStores(tenants, statsMap);
      const currencyFilter = input.currency?.toUpperCase();

      const accumulate = (rows: DailyMetricRow[]) => {
        const buckets = new Map<
          string,
          {
            group: string;
            label?: string;
            currency: string;
            orders: number;
            netSalesMinor: number;
            refundsMinor: number;
            discountsMinor: number;
            vatMinor: number;
            cashMinor: number;
            cardMinor: number;
            creditMinor: number;
            purchasesMinor: number;
          }
        >();

        for (const m of rows) {
          const t = tenantMap.get(m.tenantId);
          if (!t) continue;
          if (currencyFilter && m.currency !== currencyFilter) continue;

          let groupVal: string;
          let label: string | undefined;
          if (input.groupBy === 'store') {
            groupVal = t.slug;
            label = t.name;
          } else if (input.groupBy === 'vertical') {
            groupVal = t.vertical;
          } else if (input.groupBy === 'plan') {
            groupVal = t.planId;
          } else if (input.groupBy === 'day') {
            groupVal = m.day;
          } else {
            groupVal = m.day.slice(0, 7);
          }

          const key = `${groupVal}::${m.currency}`;
          const b = buckets.get(key) ?? {
            group: groupVal,
            ...(label ? { label } : {}),
            currency: m.currency,
            orders: 0,
            netSalesMinor: 0,
            refundsMinor: 0,
            discountsMinor: 0,
            vatMinor: 0,
            cashMinor: 0,
            cardMinor: 0,
            creditMinor: 0,
            purchasesMinor: 0,
          };
          b.orders += m.orders;
          b.netSalesMinor += m.netSalesMinor;
          b.refundsMinor += m.refundsMinor;
          b.discountsMinor += m.discountsMinor;
          b.vatMinor += m.vatMinor;
          b.cashMinor += m.cashMinor;
          b.cardMinor += m.cardMinor;
          b.creditMinor += m.creditMinor;
          b.purchasesMinor += m.purchasesMinor;
          buckets.set(key, b);
        }
        return buckets;
      };

      const curBuckets = accumulate(curMetrics);
      const isTimeBucket = input.groupBy === 'day' || input.groupBy === 'month';
      const prevBuckets = accumulate(prevMetrics); // empty unless comparePrevious

      const previousTotalsByCurrency = input.comparePrevious
        ? // From the filtered buckets, so vertical / currency / demo filters apply to both periods alike
          [...[...prevBuckets.values()].reduce((acc, m) => {
            const cur = acc.get(m.currency) ?? { currency: m.currency, netSalesMinor: 0, orders: 0 };
            cur.netSalesMinor += m.netSalesMinor;
            cur.orders += m.orders;
            acc.set(m.currency, cur);
            return acc;
          }, new Map<string, { currency: string; netSalesMinor: number; orders: number }>()).values()].map((c) => ({
            currency: c.currency,
            netSales: fromMinor(c.netSalesMinor),
            orders: c.orders,
          }))
        : undefined;

      const allRows = [...curBuckets.entries()]
        .map(([key, b]) => {
          const prevB = prevBuckets.get(key);
          const prevNet = prevB ? prevB.netSalesMinor : 0;
          const growthPercent =
            input.comparePrevious && !isTimeBucket && prevNet > 0
              ? Math.round(((b.netSalesMinor - prevNet) / prevNet) * 10000) / 100
              : null;
          return {
            group: b.group,
            ...(b.label ? { label: b.label } : {}),
            currency: b.currency,
            ...formatMetricBucket(b),
            ...(input.comparePrevious && !isTimeBucket
              ? {
                  previousNetSales: fromMinor(prevNet),
                  previousOrders: prevB ? prevB.orders : 0,
                  growthPercent,
                }
              : {}),
          };
        })
        .sort((a, b) =>
          isTimeBucket
            ? a.group.localeCompare(b.group)
            : b.netSales - a.netSales,
        );

      const truncated = allRows.length > limit;
      const rows = allRows.slice(0, limit);

      return {
        data: {
          groupBy: input.groupBy,
          rows,
          ...(previousTotalsByCurrency ? { previousTotalsByCurrency } : {}),
          meta: buildPlatformMeta(asOf, missingStores, input.include_demo, unavailableVerticals, { resolved, truncated }),
        },
        rowCount: rows.length,
      };
    },
  },
  {
    name: 'rank_stores',
    title: 'Rank Stores',
    description:
      'Rank stores by net_sales, orders, or growth percentage (ascending or descending) within a period. (ترتيب المتاجر، أعلى المتاجر، أقل المتاجر)',
    inputSchema: z
      .object({
        metric: z.enum(['net_sales', 'orders', 'growth']).optional().default('net_sales'),
        order: z.enum(['desc', 'asc']).optional().default('desc'),
        vertical: z.enum(VERTICAL_IDS).optional(),
        currency: z.string().min(3).max(5).optional(),
        ...rangeSchema,
        include_demo: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(50).optional().default(10),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const resolved = resolveStoreRange(input, { defaultPreset: 'this_month', enforceMaxDays: true });
      const prev = previousPeriodRange(resolved);

      const [{ tenants: tenantsAll, unavailableVerticals }, { statsMap, asOf }, curMetrics, prevMetrics] = await Promise.all([
        loadAllHubTenants(ctx, input.include_demo),
        loadDirectoryStats(ctx),
        loadDailyMetrics(ctx, resolved.fromDate, resolved.toDate),
        input.metric === 'growth' ? loadDailyMetrics(ctx, prev.fromDate, prev.toDate) : Promise.resolve([]),
      ]);

      const tenants = input.vertical ? tenantsAll.filter((t) => t.vertical === input.vertical) : tenantsAll;
      const tenantMap = new Map(tenants.map((t) => [t.tenantId, t]));
      const missingStores = computeMissingStores(tenants, statsMap);
      const currencyFilter = input.currency?.toUpperCase();

      const curByStore = new Map<string, { currency: string; netSalesMinor: number; orders: number }>();
      for (const m of curMetrics) {
        if (!tenantMap.has(m.tenantId)) continue;
        if (currencyFilter && m.currency !== currencyFilter) continue;
        const key = `${m.tenantId}::${m.currency}`;
        const cur = curByStore.get(key) ?? { currency: m.currency, netSalesMinor: 0, orders: 0 };
        cur.netSalesMinor += m.netSalesMinor;
        cur.orders += m.orders;
        curByStore.set(key, cur);
      }

      const prevByStore = new Map<string, number>();
      for (const m of prevMetrics) {
        const key = `${m.tenantId}::${m.currency}`;
        prevByStore.set(key, (prevByStore.get(key) ?? 0) + m.netSalesMinor);
      }

      const distinctCurrencies = new Set([...curByStore.values()].map((v) => v.currency));
      const rankPerCurrency = input.metric === 'net_sales' && !input.currency && distinctCurrencies.size > 1;

      const ranked = [...curByStore.entries()]
        .map(([key, v]) => {
          const tenantId = key.split('::')[0];
          const t = tenantMap.get(tenantId)!;
          const prevSales = prevByStore.get(key) ?? 0;
          const growthPercent =
            prevSales > 0 ? Math.round(((v.netSalesMinor - prevSales) / prevSales) * 10000) / 100 : null;
          return {
            tenantId,
            slug: t.slug,
            name: t.name,
            vertical: t.vertical,
            planId: t.planId,
            currency: v.currency,
            netSales: fromMinor(v.netSalesMinor),
            orders: v.orders,
            growthPercent,
            _sortVal:
              input.metric === 'orders'
                ? v.orders
                : input.metric === 'growth'
                  ? (growthPercent ?? -Infinity)
                  : v.netSalesMinor,
          };
        })
        .sort((a, b) => {
          if (rankPerCurrency && a.currency !== b.currency) {
            return a.currency.localeCompare(b.currency);
          }
          return input.order === 'asc' ? a._sortVal - b._sortVal : b._sortVal - a._sortVal;
        });

      const truncated = ranked.length > input.limit;
      const rankCounters = new Map<string, number>();
      const rows = ranked.slice(0, input.limit).map(({ _sortVal: _, ...rest }, i) => {
        const rank = rankPerCurrency
          ? (rankCounters.get(rest.currency) ?? 0) + 1
          : i + 1;
        if (rankPerCurrency) rankCounters.set(rest.currency, rank);
        return {
          rank,
          ...rest,
        };
      });

      return {
        data: {
          metric: input.metric,
          order: input.order,
          ...(rankPerCurrency ? { rankedByCurrency: true } : {}),
          rows,
          meta: buildPlatformMeta(asOf, missingStores, input.include_demo, unavailableVerticals, { resolved, truncated }),
        },
        rowCount: rows.length,
      };
    },
  },
  {
    name: 'list_stores',
    title: 'List Stores',
    description:
      'List stores on the platform with vertical, plan, status, and usage stats. Owner contacts are redacted unless platform:contacts scope is granted. (قائمة المتاجر، الفئة، الخطة، الحالة)',
    inputSchema: z
      .object({
        vertical: z.enum(VERTICAL_IDS).optional(),
        status: z.enum(['provisioning', 'trial', 'active', 'past_due', 'suspended', 'cancelled', 'failed']).optional(),
        planId: z.string().min(1).max(60).optional(),
        search: z.string().min(1).max(100).optional(),
        include_demo: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(MCP_LIMITS.maxPageLimit).optional(),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const limit = Math.min(input.limit ?? MCP_LIMITS.defaultPageLimit, MCP_LIMITS.maxPageLimit);
      const [{ tenants: tenantsAll, unavailableVerticals }, { statsMap, asOf }] = await Promise.all([
        loadAllHubTenants(ctx, input.include_demo),
        loadDirectoryStats(ctx),
      ]);

      const searchLower = input.search?.trim().toLowerCase();
      const filtered = tenantsAll.filter((t) => {
        if (input.vertical && t.vertical !== input.vertical) return false;
        if (input.status && t.status !== input.status) return false;
        if (input.planId && t.planId !== input.planId) return false;
        if (searchLower && !t.name.toLowerCase().includes(searchLower) && !t.slug.toLowerCase().includes(searchLower)) {
          return false;
        }
        return true;
      });

      const truncated = filtered.length > limit;
      const stores = filtered.slice(0, limit).map((t) => {
        const st = statsMap.get(t.tenantId);
        return {
          tenantId: t.tenantId,
          slug: t.slug,
          name: t.name,
          vertical: t.vertical,
          status: t.status,
          planId: t.planId,
          trialEndsAt: t.trialEndsAt,
          createdAt: t.createdAt,
          ...redactContacts(ctx, t),
          stats: st
            ? {
                users: st.users,
                branches: st.branches,
                items: st.items,
                customers: st.customers,
                lastOrderAt: st.lastOrderAt,
                lastActivityAt: st.lastActivityAt,
              }
            : null,
        };
      });

      return {
        data: {
          stores,
          totalMatching: filtered.length,
          meta: buildPlatformMeta(asOf, computeMissingStores(tenantsAll, statsMap), input.include_demo, unavailableVerticals, { truncated }),
        },
        rowCount: stores.length,
      };
    },
  },
  {
    name: 'get_store',
    title: 'Get Store Details',
    description:
      'Get detailed metadata, enabled modules, health stats, and 30-day aggregated metrics for a single store by tenantId or slug (from hub/directory only, never opens store DB). (تفاصيل متجر محدد)',
    inputSchema: z
      .object({
        tenantId: z.string().regex(UUID_RE).optional(),
        slug: z.string().min(1).max(100).optional(),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      if (!input.tenantId && !input.slug) {
        throw new McpToolUserError('INVALID_INPUT', 'Provide either tenantId or slug.');
      }

      const [{ tenants: tenantsAll, unavailableVerticals }, { statsMap, asOf }] = await Promise.all([
        loadAllHubTenants(ctx, true),
        loadDirectoryStats(ctx),
      ]);

      const store = tenantsAll.find(
        (t) => (input.tenantId && t.tenantId === input.tenantId) || (input.slug && t.slug === input.slug),
      );
      if (!store) {
        if (unavailableVerticals.length) {
          throw new McpToolUserError(
            'HUB_UNAVAILABLE',
            `Store not found, but these verticals could not be read: ${unavailableVerticals.join(', ')}.`,
            'Try again later.',
          );
        }
        throw new McpToolUserError('STORE_NOT_FOUND', 'Store not found.');
      }

      const modRes = await ctx.runHubReadOnly(store.vertical, (q) =>
        q.query<{ module_id: string; enabled: boolean }>(
          'SELECT module_id, enabled FROM tenant_modules WHERE tenant_id = $1 ORDER BY module_id',
          [store.tenantId],
        ),
      );

      const resolved = resolveStoreRange({ preset: 'last_30_days' }, { enforceMaxDays: false });
      const metrics = await loadDailyMetrics(ctx, resolved.fromDate, resolved.toDate);
      const storeMetrics = metrics.filter((m) => m.tenantId === store.tenantId);

      const byCurrency = new Map<string, { orders: number; netSalesMinor: number; refundsMinor: number; discountsMinor: number; vatMinor: number; cashMinor: number; cardMinor: number; creditMinor: number; purchasesMinor: number }>();
      for (const m of storeMetrics) {
        const b = byCurrency.get(m.currency) ?? {
          orders: 0,
          netSalesMinor: 0,
          refundsMinor: 0,
          discountsMinor: 0,
          vatMinor: 0,
          cashMinor: 0,
          cardMinor: 0,
          creditMinor: 0,
          purchasesMinor: 0,
        };
        b.orders += m.orders;
        b.netSalesMinor += m.netSalesMinor;
        b.refundsMinor += m.refundsMinor;
        b.discountsMinor += m.discountsMinor;
        b.vatMinor += m.vatMinor;
        b.cashMinor += m.cashMinor;
        b.cardMinor += m.cardMinor;
        b.creditMinor += m.creditMinor;
        b.purchasesMinor += m.purchasesMinor;
        byCurrency.set(m.currency, b);
      }

      const st = statsMap.get(store.tenantId) ?? null;

      return {
        data: {
          store: {
            tenantId: store.tenantId,
            slug: store.slug,
            name: store.name,
            vertical: store.vertical,
            status: store.status,
            planId: store.planId,
            planNameEn: store.planNameEn,
            planNameAr: store.planNameAr,
            expectedMonthlyPlanValue: fromMinor(store.priceMonthlyMinor),
            trialEndsAt: store.trialEndsAt,
            suspendedReason: store.suspendedReason,
            createdAt: store.createdAt,
            ...redactContacts(ctx, store),
          },
          moduleOverrides: modRes.rows.map((r) => ({ moduleId: r.module_id, enabled: r.enabled })),
          stats: st,
          last30DaysByCurrency: [...byCurrency.entries()].map(([currency, b]) => ({
            currency,
            ...formatMetricBucket(b),
          })),
          meta: buildPlatformMeta(asOf, [], DEMO_SLUGS.has(store.slug), unavailableVerticals, { resolved }),
        },
        rowCount: 1,
      };
    },
  },
  {
    name: 'subscriptions_report',
    title: 'Subscriptions & Trials Report',
    description:
      'Report trials expiring soon, expired trials, past-due, suspended, and cancelled stores, plus expected monthly plan values (list prices, not actual collected revenue). (تقرير الاشتراكات والتجارب المنتهية)',
    inputSchema: z
      .object({
        expiringWithinDays: z.number().int().min(1).max(90).optional().default(7),
        include_demo: z.boolean().optional().default(false),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const [{ tenants, unavailableVerticals }, { statsMap, asOf }] = await Promise.all([
        loadAllHubTenants(ctx, input.include_demo),
        loadDirectoryStats(ctx),
      ]);

      const nowMs = Date.now();
      const horizonMs = nowMs + input.expiringWithinDays * 86_400_000;

      const project = (t: HubTenantRow) => ({
        tenantId: t.tenantId,
        slug: t.slug,
        name: t.name,
        vertical: t.vertical,
        status: t.status,
        planId: t.planId,
        trialEndsAt: t.trialEndsAt,
        suspendedReason: t.suspendedReason,
        ...redactContacts(ctx, t),
      });

      const expiringTrials = tenants
        .filter((t) => {
          if (t.status !== 'trial' || !t.trialEndsAt) return false;
          const endMs = Date.parse(t.trialEndsAt);
          return endMs >= nowMs && endMs <= horizonMs;
        })
        .map(project);

      const expiredTrials = tenants
        .filter((t) => t.status === 'trial' && t.trialEndsAt && Date.parse(t.trialEndsAt) < nowMs)
        .map(project);

      const pastDue = tenants.filter((t) => t.status === 'past_due').map(project);
      const suspended = tenants.filter((t) => t.status === 'suspended').map(project);
      const cancelled = tenants.filter((t) => t.status === 'cancelled').map(project);

      // List-price plan value only (never labeled as collected revenue)
      const planMap = new Map<string, { planId: string; nameEn: string; activeStores: number; expectedMonthlyPlanValueMinor: number }>();
      for (const t of tenants) {
        if (t.status !== 'active' && t.status !== 'past_due') continue;
        const p = planMap.get(t.planId) ?? {
          planId: t.planId,
          nameEn: t.planNameEn,
          activeStores: 0,
          expectedMonthlyPlanValueMinor: 0,
        };
        p.activeStores += 1;
        p.expectedMonthlyPlanValueMinor += t.priceMonthlyMinor;
        planMap.set(t.planId, p);
      }

      const expectedMonthlyPlanValueByPlan = [...planMap.values()].map((p) => ({
        planId: p.planId,
        nameEn: p.nameEn,
        activeStores: p.activeStores,
        expectedMonthlyPlanValue: fromMinor(p.expectedMonthlyPlanValueMinor),
      }));

      return {
        data: {
          expiringWithinDays: input.expiringWithinDays,
          expiringTrials,
          expiredTrials,
          pastDue,
          suspended,
          cancelled,
          expectedMonthlyPlanValueByPlan,
          meta: buildPlatformMeta(asOf, computeMissingStores(tenants, statsMap), input.include_demo, unavailableVerticals),
        },
        rowCount: expiringTrials.length + expiredTrials.length + pastDue.length + suspended.length + cancelled.length,
      };
    },
  },
  {
    name: 'store_activity',
    title: 'Inactive Stores Report',
    description:
      'Find active or trial stores with no orders or no user activity for at least N days. (المتاجر الخاملة، متاجر بلا مبيعات أو نشاط)',
    inputSchema: z
      .object({
        inactiveDays: z.number().int().min(1).max(365).optional().default(7),
        vertical: z.enum(VERTICAL_IDS).optional(),
        include_demo: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(MCP_LIMITS.maxPageLimit).optional(),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const limit = Math.min(input.limit ?? MCP_LIMITS.defaultPageLimit, MCP_LIMITS.maxPageLimit);
      const [{ tenants: tenantsAll, unavailableVerticals }, { statsMap, asOf }] = await Promise.all([
        loadAllHubTenants(ctx, input.include_demo),
        loadDirectoryStats(ctx),
      ]);

      const cutoffMs = Date.now() - input.inactiveDays * 86_400_000;
      const tenants = tenantsAll.filter(
        (t) => (!input.vertical || t.vertical === input.vertical) && (t.status === 'active' || t.status === 'trial'),
      );

      const inactive = tenants
        .filter((t) => {
          const st = statsMap.get(t.tenantId);
          if (!st) return true;
          const lastOrderMs = st.lastOrderAt ? Date.parse(st.lastOrderAt) : 0;
          const lastActMs = st.lastActivityAt ? Date.parse(st.lastActivityAt) : 0;
          const latest = Math.max(lastOrderMs, lastActMs);
          return latest < cutoffMs;
        })
        .map((t) => {
          const st = statsMap.get(t.tenantId);
          return {
            tenantId: t.tenantId,
            slug: t.slug,
            name: t.name,
            vertical: t.vertical,
            status: t.status,
            lastOrderAt: st?.lastOrderAt ?? null,
            lastActivityAt: st?.lastActivityAt ?? null,
            ...redactContacts(ctx, t),
          };
        });

      const truncated = inactive.length > limit;
      const rows = inactive.slice(0, limit);

      return {
        data: {
          inactiveDays: input.inactiveDays,
          stores: rows,
          totalInactive: inactive.length,
          meta: buildPlatformMeta(asOf, computeMissingStores(tenants, statsMap), input.include_demo, unavailableVerticals, { truncated }),
        },
        rowCount: rows.length,
      };
    },
  },
  {
    name: 'platform_health',
    title: 'Platform Health',
    description:
      'Inspect database sizes, schema versions, failed provisioning, and failed metrics aggregation runs across all stores. (صحة المنصة، أحجام القواعد، المتاجر المتعثرة)',
    inputSchema: z
      .object({
        include_demo: z.boolean().optional().default(false),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const [{ tenants, unavailableVerticals }, { statsMap, asOf }] = await Promise.all([
        loadAllHubTenants(ctx, input.include_demo),
        loadDirectoryStats(ctx),
      ]);

      const failedProvisioning = tenants
        .filter((t) => t.dbStatus === 'failed' || t.status === 'failed')
        .map((t) => ({
          tenantId: t.tenantId,
          slug: t.slug,
          name: t.name,
          vertical: t.vertical,
          status: t.status,
          dbStatus: t.dbStatus,
          error: t.dbLastError,
        }));

      const failedMetrics = tenants
        .filter((t) => Boolean(statsMap.get(t.tenantId)?.lastError))
        .map((t) => ({
          tenantId: t.tenantId,
          slug: t.slug,
          name: t.name,
          vertical: t.vertical,
          error: statsMap.get(t.tenantId)!.lastError,
        }));

      const databases = tenants.map((t) => {
        const st = statsMap.get(t.tenantId);
        return {
          tenantId: t.tenantId,
          slug: t.slug,
          vertical: t.vertical,
          dbStatus: t.dbStatus,
          schemaVersion: t.schemaVersion,
          databaseBytes: st?.databaseBytes ?? 0,
          lastSuccessAt: st?.lastSuccessAt ?? null,
        };
      });

      const totalDatabaseBytes = databases.reduce((s, d) => s + d.databaseBytes, 0);

      return {
        data: {
          asOf,
          totalStores: tenants.length,
          totalDatabaseBytes,
          failedProvisioning,
          failedMetrics,
          databases,
          meta: buildPlatformMeta(asOf, computeMissingStores(tenants, statsMap), input.include_demo, unavailableVerticals),
        },
        rowCount: databases.length,
      };
    },
  },
  {
    name: 'platform_audit_log',
    title: 'Platform Audit Log',
    description:
      'Query super-admin platform audit log entries with optional action, adminId, and date range filters. (سجل عمليات مشرفي المنصة)',
    inputSchema: z
      .object({
        action: z.string().min(1).max(100).optional(),
        adminId: z.string().regex(UUID_RE).optional(),
        ...rangeSchema,
        limit: z.number().int().min(1).max(MCP_LIMITS.maxPageLimit).optional(),
      })
      .strict(),
    requiredScopes: ['platform:read'],
    handler: async (ctx, input) => {
      const limit = Math.min(input.limit ?? MCP_LIMITS.defaultPageLimit, MCP_LIMITS.maxPageLimit);
      const resolved =
        input.preset || input.from || input.to
          ? resolveStoreRange(input, { enforceMaxDays: true })
          : undefined;

      const params: unknown[] = [];
      const where: string[] = [];
      if (input.action) {
        params.push(input.action);
        where.push(`a.action = $${params.length}`);
      }
      if (input.adminId) {
        params.push(input.adminId);
        where.push(`a.admin_id = $${params.length}::uuid`);
      }
      if (resolved) {
        params.push(resolved.range.from.toISOString());
        where.push(`a.at >= $${params.length}::timestamptz`);
        params.push(resolved.range.to.toISOString());
        where.push(`a.at <= $${params.length}::timestamptz`);
      }
      params.push(limit + 1);
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

      const res = await ctx.runDirectoryReadOnly((q) =>
        q.query<{
          id: string | number;
          at: string | Date;
          admin_id: string | null;
          admin_name: string | null;
          action: string;
          entity: string | null;
          entity_id: string | null;
          meta: Record<string, unknown>;
        }>(
          `SELECT a.id, a.at, a.admin_id::text, p.name AS admin_name,
                  a.action, a.entity, a.entity_id, a.meta
             FROM platform_audit a
             LEFT JOIN platform_admins p ON p.id = a.admin_id
             ${whereSql}
            ORDER BY a.at DESC, a.id DESC
            LIMIT $${params.length}`,
          params,
        ),
      );

      const truncated = res.rows.length > limit;
      const entries = (truncated ? res.rows.slice(0, limit) : res.rows).map((r) => ({
        id: Number(r.id),
        at: new Date(r.at).toISOString(),
        adminId: r.admin_id,
        adminName: r.admin_name,
        action: r.action,
        entity: r.entity,
        entityId: r.entity_id,
        meta: r.meta,
      }));

      return {
        data: {
          entries,
          meta: buildPlatformMeta(null, [], false, [], { resolved, truncated }),
        },
        rowCount: entries.length,
      };
    },
  },
];

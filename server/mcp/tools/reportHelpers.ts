// Shared helpers for MCP financial and operational report tools.
import * as z from 'zod/v4';
import type { Account } from '../../../services/accounting/chart';
import {
  buildDefaultChart,
  needsChartMigration,
  withSystemAccounts,
} from '../../../services/accounting/chart';
import type { Queryable } from '../../db/driver';
import { MCP_LIMITS } from '../config';
import { McpToolUserError, type McpContext, type McpResultMeta } from '../contracts';
import {
  indexedDateBounds,
  MCP_RANGE_PRESETS,
  type ResolvedStoreRange,
  resolveStoreRange,
} from '../time';

export const rangeInputFields = {
  preset: z
    .enum(MCP_RANGE_PRESETS)
    .optional()
    .describe(
      'Relative date preset in store timezone (today, yesterday, last_7_days, last_30_days, this_month, last_month, this_year).',
    ),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe('Start date (YYYY-MM-DD) in store timezone.'),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe('End date (YYYY-MM-DD) in store timezone.'),
};

export const languageField = z
  .enum(['ar', 'en'])
  .optional()
  .default('ar')
  .describe('Display language for item/category/month names (ar or en).');

export const limitField = (defaultLimit: number = MCP_LIMITS.defaultPageLimit) =>
  z
    .number()
    .int()
    .min(1)
    .max(MCP_LIMITS.maxPageLimit)
    .optional()
    .default(defaultLimit)
    .describe(`Maximum number of rows to return (1-${MCP_LIMITS.maxPageLimit}).`);

export function requireModule(ctx: McpContext, moduleId: string, resourceId?: string): void {
  if (!ctx.modules.has(moduleId)) {
    throw new McpToolUserError(
      'MODULE_DISABLED',
      `Module "${moduleId}" is not enabled for this store.`,
      'This report requires the module to be enabled on the store subscription.',
    );
  }
  if (resourceId && ctx.disabledResources.has(resourceId)) {
    throw new McpToolUserError(
      'RESOURCE_DISABLED',
      `Feature "${resourceId}" is disabled for this store.`,
    );
  }
}

export function resolveRangeFromInput(
  ctx: McpContext,
  input: { preset?: (typeof MCP_RANGE_PRESETS)[number]; from?: string; to?: string },
  defaultPreset: (typeof MCP_RANGE_PRESETS)[number] = 'today',
): ResolvedStoreRange {
  return resolveStoreRange(
    { preset: input.preset, from: input.from, to: input.to },
    { timezone: ctx.store.timezone, defaultPreset },
  );
}

export function buildMeta(
  ctx: McpContext,
  opts: {
    range?: ResolvedStoreRange;
    truncated?: boolean;
    nextCursor?: string | null;
    rowCount?: number;
  } = {},
): McpResultMeta {
  return {
    storeName: ctx.store.name,
    currency: ctx.store.currency,
    timezone: ctx.store.timezone,
    ...(opts.range
      ? {
          period: {
            preset: opts.range.preset,
            from: opts.range.fromDate,
            to: opts.range.toDate,
          },
        }
      : {}),
    truncated: opts.truncated ?? false,
    nextCursor: opts.nextCursor ?? null,
    ...(opts.rowCount !== undefined ? { rowCount: opts.rowCount } : {}),
  };
}

export async function readBridgeCollection<T>(q: Queryable, collection: string): Promise<T[]> {
  const res = await q.query<{ data: T }>(
    'SELECT data FROM bridge_records WHERE collection = $1 ORDER BY seq, id',
    [collection],
  );
  return res.rows.map((r) => r.data);
}

/** The date field each collection is read by; every one has an index (tenant migrations 0023, 0024). */
const COLLECTION_DATE = {
  orders: 'createdAt',
  purchases: 'date',
  treasury: 'date',
  shiftHistory: 'startTime',
  attendance: 'date',
} as const;

/**
 * Records of a period, read through the date index instead of loading the whole collection.
 * The result has a small margin on both sides: the caller applies the exact store-time filter.
 */
export async function readBridgePeriod<T>(
  q: Queryable,
  collection: keyof typeof COLLECTION_DATE,
  period: { fromDate: string; toDate: string },
  opts: { withoutItems?: boolean } = {},
): Promise<T[]> {
  const col = COLLECTION_DATE[collection];
  const bounds = indexedDateBounds(period.fromDate, period.toDate);
  // Collection and field are literals of the map above; the partial index is only used with a literal collection
  const res = await q.query<{ data: T }>(
    `SELECT ${opts.withoutItems ? `data - 'items'` : 'data'} AS data FROM bridge_records
      WHERE collection = '${collection}' AND data->>'${col}' >= $1 AND data->>'${col}' < $2
      ORDER BY seq, id`,
    [bounds.from, bounds.to],
  );
  return res.rows.map((r) => r.data);
}

/** Invoices on account that may still be owed; the only ones an aging report looks at. */
export async function readCreditInvoices<T>(q: Queryable, collection: 'orders' | 'purchases'): Promise<T[]> {
  const res = await q.query<{ data: T }>(
    `SELECT data - 'items' AS data FROM bridge_records
      WHERE collection = $1 AND data->>'paymentMethod' = 'credit' AND data->>'status' IS DISTINCT FROM 'cancelled'
      ORDER BY seq, id`,
    [collection],
  );
  return res.rows.map((r) => r.data);
}

export async function readBridgeKv<T>(q: Queryable, key: string): Promise<T | null> {
  const res = await q.query<{ value: string }>('SELECT value FROM bridge_kv WHERE key = $1', [key]);
  if (!res.rows.length) return null;
  const raw = res.rows[0].value;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function readChartOfAccounts(q: Queryable): Promise<Account[]> {
  const saved = await readBridgeKv<Account[]>(q, 'chart_of_accounts');
  if (needsChartMigration(saved)) return buildDefaultChart();
  return withSystemAccounts(saved!);
}

export function paginateRows<T>(rows: readonly T[], limit: number): { rows: T[]; truncated: boolean; total: number } {
  const sliced = rows.slice(0, limit);
  return {
    rows: sliced,
    truncated: rows.length > limit,
    total: rows.length,
  };
}

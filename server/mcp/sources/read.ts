// Parameterized read-only query, aggregation, record lookup, and store search engine (S6, S7).
import { stripSecrets } from '../../../core/bridge/collections';
import { fromMinor, round2, sumMinor, toMinor } from '../../../services/money';
import { MCP_LIMITS } from '../config';
import { McpToolUserError, type McpContext, type McpResultMeta } from '../contracts';
import {
  indexedDateBounds,
  resolveStoreRange,
  storeDateKey,
  storeMonthKey,
  type McpRangePreset,
  type ResolvedStoreRange,
} from '../time';
import {
  DATA_SOURCE_BY_ID,
  DATA_SOURCES,
  type FieldDef,
  type SourceDef,
} from './catalog';

export type FilterOp = 'eq' | 'neq' | 'in' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'is_null';

export interface QueryFilter {
  field: string;
  op: FilterOp;
  value?: string | number | boolean | null | Array<string | number | boolean>;
}

export interface DateRangeInput {
  preset?: McpRangePreset;
  from?: string;
  to?: string;
}

export interface QuerySort {
  field: string;
  dir: 'asc' | 'desc';
}

export type AggregateOp = 'count' | 'sum' | 'avg' | 'min' | 'max';
export type AggregateGroupBy = 'day' | 'month' | { field: string };

export interface QueryRecordsInput {
  source: string;
  filters?: QueryFilter[];
  dateRange?: DateRangeInput;
  fields?: string[];
  sort?: QuerySort;
  limit?: number;
  cursor?: string;
}

export interface AggregateRecordsInput {
  source: string;
  op: AggregateOp;
  field?: string;
  groupBy?: AggregateGroupBy;
  filters?: QueryFilter[];
  dateRange?: DateRangeInput;
  limit?: number;
}

export interface GetRecordInput {
  source: string;
  id: string;
}

export interface SearchStoreInput {
  query: string;
  types?: Array<'customers' | 'suppliers' | 'items' | 'orders' | 'purchases'>;
  limit?: number;
}

// ---------------- Access & Field Validation ----------------

export function isSourceEnabled(ctx: McpContext, src: SourceDef): boolean {
  if (!ctx.modules.has(src.module) || ctx.disabledResources.has(src.resource)) return false;
  if (src.coveredResources?.some((r) => ctx.disabledResources.has(r))) return false;
  return true;
}

export function hasSourceScope(ctx: McpContext, src: SourceDef): boolean {
  return !src.requiredScope || ctx.scopes.has(src.requiredScope);
}

export function canReadField(ctx: McpContext, field: FieldDef): boolean {
  return !field.sensitiveScope || ctx.scopes.has(field.sensitiveScope);
}

export function requireSource(ctx: McpContext, sourceId: string): SourceDef {
  const src = DATA_SOURCE_BY_ID.get(sourceId);
  if (!src) {
    throw new McpToolUserError(
      'UNKNOWN_SOURCE',
      `Unknown data source "${sourceId}".`,
      'Call list_data_sources to see available sources.',
    );
  }
  if (!isSourceEnabled(ctx, src)) {
    throw new McpToolUserError(
      'SOURCE_DISABLED',
      `Data source "${sourceId}" is disabled for this store.`,
      'Call list_data_sources to see enabled sources.',
    );
  }
  if (!hasSourceScope(ctx, src)) {
    throw new McpToolUserError(
      'INSUFFICIENT_SCOPE',
      `Data source "${sourceId}" requires scope "${src.requiredScope}".`,
      'Reconnect the AI client with the required scope enabled.',
    );
  }
  return src;
}

function getFieldOrThrow(ctx: McpContext, src: SourceDef, fieldName: string): FieldDef {
  const field = src.fields.find((f) => f.name === fieldName);
  if (!field) {
    throw new McpToolUserError(
      'INVALID_FIELD',
      `Unknown field "${fieldName}" on source "${src.id}".`,
      `Call describe_data_source with source="${src.id}" to list valid fields.`,
    );
  }
  if (!canReadField(ctx, field)) {
    throw new McpToolUserError(
      'INSUFFICIENT_SCOPE',
      `Field "${fieldName}" on source "${src.id}" requires scope "${field.sensitiveScope}".`,
      'Reconnect the AI client with the required scope enabled.',
    );
  }
  return field;
}

export function listVisibleSources(ctx: McpContext, domain?: string): SourceDef[] {
  return DATA_SOURCES.filter((src) => {
    if (!isSourceEnabled(ctx, src) || !hasSourceScope(ctx, src)) return false;
    if (domain && src.domain !== domain) return false;
    return true;
  });
}

export function getVisibleFields(ctx: McpContext, src: SourceDef): FieldDef[] {
  return src.fields.filter((f) => canReadField(ctx, f));
}

// ---------------- Cursor & Meta Helpers ----------------

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url');
}

function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as { offset?: unknown };
    if (typeof parsed.offset === 'number' && Number.isInteger(parsed.offset) && parsed.offset >= 0) {
      return parsed.offset;
    }
  } catch {
    // fall through to error
  }
  throw new McpToolUserError('INVALID_CURSOR', 'Invalid pagination cursor.');
}

export function buildMeta(
  ctx: McpContext,
  opts: {
    resolvedRange?: ResolvedStoreRange;
    truncated?: boolean;
    nextCursor?: string | null;
    rowCount?: number;
    note?: string;
  } = {},
): McpResultMeta {
  return {
    storeName: ctx.store.name,
    currency: ctx.store.currency,
    timezone: ctx.store.timezone,
    ...(opts.resolvedRange
      ? {
          period: {
            ...(opts.resolvedRange.preset ? { preset: opts.resolvedRange.preset } : {}),
            from: opts.resolvedRange.fromDate,
            to: opts.resolvedRange.toDate,
          },
        }
      : {}),
    truncated: opts.truncated ?? false,
    nextCursor: opts.nextCursor ?? null,
    ...(opts.rowCount !== undefined ? { rowCount: opts.rowCount } : {}),
    ...(opts.note ? { note: opts.note } : {}),
  };
}

// ---------------- SQL Expression Helpers ----------------

function isJsonbExpr(src: SourceDef, field: FieldDef): boolean {
  return src.storage === 'bridge_records' && field.sqlExpr.startsWith('r.data');
}

function safeNumericSql(src: SourceDef, field: FieldDef): string {
  if (!isJsonbExpr(src, field)) return field.sqlExpr;
  const expr = field.sqlExpr;
  return `(CASE WHEN jsonb_typeof(${expr}) = 'number' THEN ((${expr}) #>> '{}')::numeric WHEN jsonb_typeof(${expr}) = 'string' AND ((${expr}) #>> '{}') ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN ((${expr}) #>> '{}')::numeric ELSE NULL END)`;
}

function safeBooleanSql(src: SourceDef, field: FieldDef): string {
  if (!isJsonbExpr(src, field)) return field.sqlExpr;
  const expr = field.sqlExpr;
  return `(CASE WHEN jsonb_typeof(${expr}) = 'boolean' THEN (${expr})::boolean WHEN jsonb_typeof(${expr}) = 'string' AND ((${expr}) #>> '{}') IN ('true', 'false') THEN ((${expr}) #>> '{}')::boolean ELSE NULL END)`;
}

function safeSelectSql(src: SourceDef, field: FieldDef): string {
  if (field.type === 'number') return safeNumericSql(src, field);
  if (field.type === 'boolean') return safeBooleanSql(src, field);
  return field.sqlExpr;
}

function safeDateStrSql(expr: string): string {
  return `(CASE WHEN (${expr}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT((${expr}), 10) ELSE NULL END)`;
}

/** Real timestamptz columns need no time zone parameter: an unused parameter makes Postgres reject the statement. */
function safeTimestampSql(ctx: McpContext, src: SourceDef, field: FieldDef, state: SqlBuildState): string {
  const expr = field.sqlExpr;
  if (src.storage !== 'bridge_records' && !field.storedAsText) return expr;
  const tzParamIdx = ensureTzParam(state, ctx.store.timezone);
  return `(CASE WHEN (${expr}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN (${expr})::timestamptz WHEN (${expr}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN ((${expr})::timestamp AT TIME ZONE $${tzParamIdx}) ELSE NULL END)`;
}

function escapeLike(val: string): string {
  return val.replace(/[\\%_]/g, '\\$&');
}

function convertFilterValue(field: FieldDef, raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (field.type === 'number') {
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      throw new McpToolUserError('INVALID_FILTER', `Filter value for numeric field "${field.name}" must be a finite number.`);
    }
    return field.isMoneyMinor ? toMinor(n) : n;
  }
  if (field.type === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    throw new McpToolUserError('INVALID_FILTER', `Filter value for boolean field "${field.name}" must be a boolean.`);
  }
  if (field.type === 'datetime' && Number.isNaN(Date.parse(String(raw)))) {
    throw new McpToolUserError('INVALID_FILTER', `Filter value for datetime field "${field.name}" must be an ISO 8601 date/time.`);
  }
  return String(raw);
}

function formatOutputValue(field: FieldDef, raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (field.type === 'number') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    if (field.isMoneyMinor) return fromMinor(n);
    if (field.isMoneyMajor) return round2(n);
    return n;
  }
  if (field.type === 'boolean') return Boolean(raw);
  if (raw instanceof Date) return raw.toISOString();
  return raw;
}

function projectOutputRow(fields: readonly FieldDef[], rawRow: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    out[field.name] = formatOutputValue(field, rawRow[field.name]);
  }
  return stripSecrets(out);
}

// ---------------- SQL Query Builder (table / typed_table / bridge_records) ----------------

interface SqlBuildState {
  params: unknown[];
  where: string[];
  tzIdx?: number;
}

function pushParam(state: SqlBuildState, val: unknown): number {
  state.params.push(val);
  return state.params.length;
}

function ensureTzParam(state: SqlBuildState, tz: string): number {
  if (state.tzIdx !== undefined) return state.tzIdx;
  state.tzIdx = pushParam(state, tz);
  return state.tzIdx;
}

function baseFromClause(src: SourceDef): { from: string; where: string[] } {
  if (src.storage === 'bridge_records') {
    return {
      from: 'bridge_records r',
      where: [`r.collection = '${src.storageKey}'`],
    };
  }
  const where: string[] = [];
  if (src.hasSoftDelete) {
    where.push('t.deleted_at IS NULL');
  }
  if (src.baseWhere) where.push(src.baseWhere);
  return {
    from: `${src.storageKey} t`,
    where,
  };
}

function applyFiltersToSql(
  ctx: McpContext,
  src: SourceDef,
  filters: readonly QueryFilter[] | undefined,
  dateRange: DateRangeInput | undefined,
  state: SqlBuildState,
): ResolvedStoreRange | undefined {
  if (filters && filters.length > MCP_LIMITS.maxFilterClauses) {
    throw new McpToolUserError(
      'INVALID_FILTER',
      `Too many filter clauses (${filters.length}). Maximum is ${MCP_LIMITS.maxFilterClauses}.`,
    );
  }

  for (const flt of filters ?? []) {
    const field = getFieldOrThrow(ctx, src, flt.field);
    if (!field.filterable) {
      throw new McpToolUserError('INVALID_FILTER', `Field "${field.name}" is not filterable.`);
    }
    const expr = safeSelectSql(src, field);

    if (flt.op === 'is_null') {
      const wantNull = flt.value === undefined ? true : Boolean(flt.value);
      state.where.push(wantNull ? `${expr} IS NULL` : `${expr} IS NOT NULL`);
      continue;
    }

    if (flt.op === 'in') {
      if (!Array.isArray(flt.value) || flt.value.length === 0) {
        throw new McpToolUserError('INVALID_FILTER', `Filter "in" on "${field.name}" requires a non-empty array.`);
      }
      const vals = flt.value.map((v) => convertFilterValue(field, v));
      const pIdx = pushParam(state, vals);
      if (field.type === 'number') {
        state.where.push(`${expr} = ANY($${pIdx}::numeric[])`);
      } else if (field.type === 'boolean') {
        state.where.push(`${expr} = ANY($${pIdx}::boolean[])`);
      } else if (field.type === 'datetime') {
        state.where.push(`${safeTimestampSql(ctx, src, field, state)} = ANY($${pIdx}::timestamptz[])`);
      } else {
        state.where.push(`${expr} = ANY($${pIdx}::text[])`);
      }
      continue;
    }

    if (flt.op === 'contains') {
      if (field.type !== 'string') {
        throw new McpToolUserError('INVALID_FILTER', `Filter "contains" is only supported on string fields.`);
      }
      const pattern = `%${escapeLike(String(flt.value ?? ''))}%`;
      const pIdx = pushParam(state, pattern);
      state.where.push(`${expr} ILIKE $${pIdx} ESCAPE '\\'`);
      continue;
    }

    if (flt.value === undefined || flt.value === null || Array.isArray(flt.value)) {
      throw new McpToolUserError('INVALID_FILTER', `Filter "${flt.op}" on "${field.name}" requires a scalar value.`);
    }

    const val = convertFilterValue(field, flt.value);
    const pIdx = pushParam(state, val);
    const sqlOp =
      flt.op === 'eq' ? '=' :
      flt.op === 'neq' ? '!=' :
      flt.op === 'gt' ? '>' :
      flt.op === 'gte' ? '>=' :
      flt.op === 'lt' ? '<' :
      '<=';

    if (field.type === 'datetime') {
      const tsExpr = safeTimestampSql(ctx, src, field, state);
      state.where.push(`${tsExpr} ${sqlOp} $${pIdx}::timestamptz`);
    } else {
      state.where.push(`${expr} ${sqlOp} $${pIdx}`);
    }
  }

  if (dateRange && (dateRange.preset || dateRange.from || dateRange.to)) {
    const resolved = resolveStoreRange(dateRange, {
      timezone: ctx.store.timezone,
      enforceMaxDays: false,
    });
    if (!src.dateField || !src.dateKind) {
      throw new McpToolUserError(
        'INVALID_FILTER',
        `Data source "${src.id}" does not have a date field for dateRange filtering.`,
      );
    }
    const df = src.fields.find((f) => f.name === src.dateField);
    if (!df) return resolved;

    if (src.storage === 'bridge_records') {
      // Lets Postgres use the index on the stored text; the exact condition follows
      const bounds = indexedDateBounds(resolved.fromDate, resolved.toDate);
      const pLow = pushParam(state, bounds.from);
      const pHigh = pushParam(state, bounds.to);
      state.where.push(`${df.sqlExpr} >= $${pLow} AND ${df.sqlExpr} < $${pHigh}`);
    }

    if (src.dateKind === 'date_str') {
      const safeDate = safeDateStrSql(df.sqlExpr);
      const pFrom = pushParam(state, resolved.fromDate);
      const pTo = pushParam(state, resolved.toDate);
      state.where.push(`${safeDate} >= $${pFrom} AND ${safeDate} <= $${pTo}`);
    } else {
      const safeTs = safeTimestampSql(ctx, src, df, state);
      const pFrom = pushParam(state, resolved.range.from.toISOString());
      const pTo = pushParam(state, resolved.range.to.toISOString());
      state.where.push(`${safeTs} >= $${pFrom}::timestamptz AND ${safeTs} <= $${pTo}::timestamptz`);
    }
    return resolved;
  }

  return undefined;
}

// ---------------- Bridge KV / Values In-Memory Engine ----------------

function parseKvRows(rawText: string): Record<string, unknown>[] {
  try {
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
    }
    if (parsed && typeof parsed === 'object') {
      return [parsed as Record<string, unknown>];
    }
    return [];
  } catch {
    // Malformed JSON in bridge_kv must never crash queries
    return [];
  }
}

async function loadKvSourceRows(ctx: McpContext, src: SourceDef): Promise<Record<string, unknown>[]> {
  if (src.storage === 'bridge_values') {
    const res = await ctx.runReadOnly((q) =>
      q.query<{ value: unknown }>('SELECT value FROM bridge_values WHERE key = $1 LIMIT 1', [src.storageKey]),
    );
    const val = res.rows[0]?.value;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return [val as Record<string, unknown>];
    }
    return [];
  }

  const res = await ctx.runReadOnly((q) =>
    src.kvPrefix
      ? q.query<{ key: string; value: string }>(
          'SELECT key, value FROM bridge_kv WHERE key = $1 OR key LIKE $2 ORDER BY key',
          [src.storageKey, `${src.storageKey}_%`],
        )
      : q.query<{ key: string; value: string }>('SELECT key, value FROM bridge_kv WHERE key = $1 LIMIT 1', [
          src.storageKey,
        ]),
  );

  const all: Record<string, unknown>[] = [];
  for (const row of res.rows) {
    for (const parsed of parseKvRows(row.value)) {
      const mapped = src.mapRow ? src.mapRow(parsed, row.key) : parsed;
      if (mapped) all.push(mapped);
    }
  }
  return all;
}

function coerceKvNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && /^-?[0-9]+(\.[0-9]+)?$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function filterKvRows(
  ctx: McpContext,
  src: SourceDef,
  rows: Record<string, unknown>[],
  filters: readonly QueryFilter[] | undefined,
  dateRange: DateRangeInput | undefined,
): { rows: Record<string, unknown>[]; resolvedRange?: ResolvedStoreRange } {
  if (filters && filters.length > MCP_LIMITS.maxFilterClauses) {
    throw new McpToolUserError(
      'INVALID_FILTER',
      `Too many filter clauses (${filters.length}). Maximum is ${MCP_LIMITS.maxFilterClauses}.`,
    );
  }

  const resolvedFilters: Array<{ field: FieldDef; op: FilterOp; val: unknown }> = [];
  for (const flt of filters ?? []) {
    const field = getFieldOrThrow(ctx, src, flt.field);
    if (!field.filterable) {
      throw new McpToolUserError('INVALID_FILTER', `Field "${field.name}" is not filterable.`);
    }
    if (flt.op === 'is_null') {
      resolvedFilters.push({ field, op: 'is_null', val: flt.value === undefined ? true : Boolean(flt.value) });
    } else if (flt.op === 'in') {
      if (!Array.isArray(flt.value) || flt.value.length === 0) {
        throw new McpToolUserError('INVALID_FILTER', `Filter "in" on "${field.name}" requires a non-empty array.`);
      }
      resolvedFilters.push({ field, op: 'in', val: flt.value.map((v) => convertFilterValue(field, v)) });
    } else if (flt.op === 'contains') {
      if (field.type !== 'string') {
        throw new McpToolUserError('INVALID_FILTER', `Filter "contains" is only supported on string fields.`);
      }
      resolvedFilters.push({ field, op: 'contains', val: String(flt.value ?? '').toLowerCase() });
    } else {
      if (flt.value === undefined || flt.value === null || Array.isArray(flt.value)) {
        throw new McpToolUserError('INVALID_FILTER', `Filter "${flt.op}" on "${field.name}" requires a scalar value.`);
      }
      resolvedFilters.push({ field, op: flt.op, val: convertFilterValue(field, flt.value) });
    }
  }

  let resolvedRange: ResolvedStoreRange | undefined;
  if (dateRange && (dateRange.preset || dateRange.from || dateRange.to)) {
    resolvedRange = resolveStoreRange(dateRange, {
      timezone: ctx.store.timezone,
      enforceMaxDays: false,
    });
    if (!src.dateField || !src.dateKind) {
      throw new McpToolUserError(
        'INVALID_FILTER',
        `Data source "${src.id}" does not have a date field for dateRange filtering.`,
      );
    }
  }

  const filtered = rows.filter((row) => {
    for (const f of resolvedFilters) {
      const raw = row[f.field.sqlExpr];
      if (f.op === 'is_null') {
        const isNull = raw === null || raw === undefined || raw === '';
        if (Boolean(f.val) !== isNull) return false;
        continue;
      }
      if (raw === null || raw === undefined) return false;

      if (f.field.type === 'number') {
        const num = coerceKvNumber(raw);
        if (num === null) return false;
        if (f.op === 'in') {
          if (!(f.val as number[]).includes(num)) return false;
        } else {
          const target = f.val as number;
          if (f.op === 'eq' && num !== target) return false;
          if (f.op === 'neq' && num === target) return false;
          if (f.op === 'gt' && !(num > target)) return false;
          if (f.op === 'gte' && !(num >= target)) return false;
          if (f.op === 'lt' && !(num < target)) return false;
          if (f.op === 'lte' && !(num <= target)) return false;
        }
      } else if (f.field.type === 'boolean') {
        const b = Boolean(raw);
        if (f.op === 'in') {
          if (!(f.val as boolean[]).includes(b)) return false;
        } else if (f.op === 'eq' && b !== f.val) {
          return false;
        } else if (f.op === 'neq' && b === f.val) {
          return false;
        }
      } else {
        const str = String(raw);
        if (f.op === 'contains') {
          if (!str.toLowerCase().includes(f.val as string)) return false;
        } else if (f.op === 'in') {
          if (!(f.val as string[]).includes(str)) return false;
        } else {
          const target = String(f.val);
          if (f.op === 'eq' && str !== target) return false;
          if (f.op === 'neq' && str === target) return false;
          if (f.op === 'gt' && !(str > target)) return false;
          if (f.op === 'gte' && !(str >= target)) return false;
          if (f.op === 'lt' && !(str < target)) return false;
          if (f.op === 'lte' && !(str <= target)) return false;
        }
      }
    }

    if (resolvedRange && src.dateField) {
      const rawDate = row[src.dateField];
      if (typeof rawDate !== 'string' || !rawDate) return false;
      try {
        const dk = src.dateKind === 'date_str' ? rawDate.slice(0, 10) : storeDateKey(rawDate, ctx.store.timezone);
        if (dk < resolvedRange.fromDate || dk > resolvedRange.toDate) return false;
      } catch {
        return false;
      }
    }

    return true;
  });

  return { rows: filtered, resolvedRange };
}

// ---------------- Public Query Operations ----------------

export async function executeQueryRecords(
  ctx: McpContext,
  input: QueryRecordsInput,
): Promise<{ rows: Record<string, unknown>[]; meta: McpResultMeta }> {
  const src = requireSource(ctx, input.source);
  const limit = Math.min(input.limit ?? MCP_LIMITS.defaultPageLimit, MCP_LIMITS.maxPageLimit);
  const offset = decodeCursor(input.cursor);

  const selectedFields: FieldDef[] = input.fields?.length
    ? input.fields.map((name) => getFieldOrThrow(ctx, src, name))
    : getVisibleFields(ctx, src);

  const sortFieldName = input.sort?.field ?? src.defaultSortField;
  const sortDir = input.sort?.dir ?? 'desc';
  const sortField = getFieldOrThrow(ctx, src, sortFieldName);
  if (!sortField.sortable) {
    throw new McpToolUserError('INVALID_SORT', `Field "${sortField.name}" is not sortable.`);
  }

  if (src.storage === 'bridge_kv' || src.storage === 'bridge_values') {
    const rawAll = await loadKvSourceRows(ctx, src);
    const { rows: filtered, resolvedRange } = filterKvRows(ctx, src, rawAll, input.filters, input.dateRange);

    const sorted = [...filtered].sort((a, b) => {
      const av = a[sortField.sqlExpr];
      const bv = b[sortField.sqlExpr];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      let cmp = 0;
      if (sortField.type === 'number') {
        cmp = (coerceKvNumber(av) ?? 0) - (coerceKvNumber(bv) ?? 0);
      } else {
        cmp = String(av).localeCompare(String(bv));
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    const page = sorted.slice(offset, offset + limit);
    const truncated = sorted.length > offset + limit;
    const nextCursor = truncated ? encodeCursor(offset + limit) : null;

    const outRows = page.map((r) => {
      const mapped: Record<string, unknown> = {};
      for (const field of selectedFields) {
        mapped[field.name] = r[field.sqlExpr];
      }
      return projectOutputRow(selectedFields, mapped);
    });

    return {
      rows: outRows,
      meta: buildMeta(ctx, { resolvedRange, truncated, nextCursor, rowCount: outRows.length }),
    };
  }

  // SQL-backed sources: table | typed_table | bridge_records
  const base = baseFromClause(src);
  const state: SqlBuildState = { params: [], where: [...base.where] };
  const resolvedRange = applyFiltersToSql(ctx, src, input.filters, input.dateRange, state);

  const selectCols = selectedFields.map((f) => `${safeSelectSql(src, f)} AS "${f.name}"`).join(', ');
  const whereSql = state.where.length ? `WHERE ${state.where.join(' AND ')}` : '';
  const sortExpr = safeSelectSql(src, sortField);
  const dirSql = sortDir === 'asc' ? 'ASC' : 'DESC';

  const limitIdx = pushParam(state, limit + 1);
  const offsetIdx = pushParam(state, offset);

  const sql = `SELECT ${selectCols} FROM ${base.from} ${whereSql} ORDER BY ${sortExpr} ${dirSql} NULLS LAST, ${src.idExpr} ASC LIMIT $${limitIdx} OFFSET $${offsetIdx}`;
  const res = await ctx.runReadOnly((q) => q.query<Record<string, unknown>>(sql, state.params));

  const truncated = res.rows.length > limit;
  const pageRows = truncated ? res.rows.slice(0, limit) : res.rows;
  const nextCursor = truncated ? encodeCursor(offset + limit) : null;
  const outRows = pageRows.map((r) => projectOutputRow(selectedFields, r));

  return {
    rows: outRows,
    meta: buildMeta(ctx, { resolvedRange, truncated, nextCursor, rowCount: outRows.length }),
  };
}

export async function executeAggregateRecords(
  ctx: McpContext,
  input: AggregateRecordsInput,
): Promise<{ rows: Record<string, unknown>[]; meta: McpResultMeta }> {
  const src = requireSource(ctx, input.source);
  const limit = Math.min(input.limit ?? MCP_LIMITS.defaultPageLimit, MCP_LIMITS.maxPageLimit);

  let targetField: FieldDef | undefined;
  if (input.op !== 'count') {
    if (!input.field) {
      throw new McpToolUserError('INVALID_AGGREGATE', `Operation "${input.op}" requires a "field" parameter.`);
    }
    targetField = getFieldOrThrow(ctx, src, input.field);
    if (!targetField.aggregatable) {
      throw new McpToolUserError('INVALID_AGGREGATE', `Field "${targetField.name}" is not aggregatable.`);
    }
  } else if (input.field) {
    targetField = getFieldOrThrow(ctx, src, input.field);
  }

  let groupField: FieldDef | undefined;
  if (input.groupBy && typeof input.groupBy === 'object') {
    groupField = getFieldOrThrow(ctx, src, input.groupBy.field);
    if (groupField.type === 'json') {
      throw new McpToolUserError('INVALID_AGGREGATE', `Cannot groupBy json field "${groupField.name}".`);
    }
  } else if (input.groupBy === 'day' || input.groupBy === 'month') {
    if (!src.dateField || !src.dateKind) {
      throw new McpToolUserError(
        'INVALID_AGGREGATE',
        `Data source "${src.id}" does not support day/month grouping (no dateField).`,
      );
    }
  }

  if (src.storage === 'bridge_kv' || src.storage === 'bridge_values') {
    const rawAll = await loadKvSourceRows(ctx, src);
    const { rows: filtered, resolvedRange } = filterKvRows(ctx, src, rawAll, input.filters, input.dateRange);

    const groups = new Map<string, Record<string, unknown>[]>();
    for (const row of filtered) {
      let key = '__all__';
      if (input.groupBy === 'day' || input.groupBy === 'month') {
        const rawDate = row[src.dateField!];
        if (typeof rawDate !== 'string' || !rawDate) {
          key = '(none)';
        } else {
          try {
            key =
              input.groupBy === 'day'
                ? src.dateKind === 'date_str'
                  ? rawDate.slice(0, 10)
                  : storeDateKey(rawDate, ctx.store.timezone)
                : src.dateKind === 'date_str'
                  ? rawDate.slice(0, 7)
                  : storeMonthKey(rawDate, ctx.store.timezone);
          } catch {
            key = '(invalid)';
          }
        }
      } else if (groupField) {
        const v = row[groupField.sqlExpr];
        key = v === null || v === undefined ? '(null)' : String(v);
      }
      const list = groups.get(key) ?? [];
      list.push(row);
      groups.set(key, list);
    }

    const results: Record<string, unknown>[] = [];
    for (const [key, items] of groups.entries()) {
      let value: number | null = null;
      if (input.op === 'count') {
        value = targetField ? items.filter((r) => r[targetField!.sqlExpr] != null).length : items.length;
      } else {
        const nums = items
          .map((r) => coerceKvNumber(r[targetField!.sqlExpr]))
          .filter((n): n is number => n !== null);
        if (input.op === 'sum') {
          value = targetField!.isMoneyMajor || targetField!.isMoneyMinor
            ? fromMinor(sumMinor(nums))
            : round2(nums.reduce((s, n) => s + n, 0));
        } else if (nums.length > 0) {
          if (input.op === 'avg') {
            value = targetField!.isMoneyMajor || targetField!.isMoneyMinor
              ? fromMinor(Math.round(sumMinor(nums) / nums.length))
              : round2(nums.reduce((s, n) => s + n, 0) / nums.length);
          } else if (input.op === 'min') {
            value = Math.min(...nums);
          } else if (input.op === 'max') {
            value = Math.max(...nums);
          }
        }
      }

      results.push({
        ...(input.groupBy ? { group: key } : {}),
        value,
        count: items.length,
      });
    }

    const truncated = results.length > limit;
    const sliced = results.slice(0, limit);
    return {
      rows: sliced,
      meta: buildMeta(ctx, { resolvedRange, truncated, nextCursor: null, rowCount: sliced.length }),
    };
  }

  // SQL-backed sources
  const base = baseFromClause(src);
  const state: SqlBuildState = { params: [], where: [...base.where] };
  const resolvedRange = applyFiltersToSql(ctx, src, input.filters, input.dateRange, state);

  const asksForStatus =
    input.filters?.some((flt) => flt.field === 'status') ||
    (typeof input.groupBy === 'object' && input.groupBy.field === 'status');
  const leaveOutCancelled = Boolean(src.cancelledOutOfTotals) && !asksForStatus;
  if (leaveOutCancelled) state.where.push(`r.data->>'status' IS DISTINCT FROM 'cancelled'`);

  let groupExpr: string | undefined;
  if (input.groupBy === 'day' || input.groupBy === 'month') {
    const df = src.fields.find((f) => f.name === src.dateField)!;
    if (src.dateKind === 'date_str') {
      const safeD = safeDateStrSql(df.sqlExpr);
      groupExpr = input.groupBy === 'day' ? `LEFT(${safeD}, 10)` : `LEFT(${safeD}, 7)`;
    } else {
      const tzIdx = ensureTzParam(state, ctx.store.timezone);
      const safeTs = safeTimestampSql(ctx, src, df, state);
      const fmt = input.groupBy === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM';
      groupExpr = `to_char((${safeTs}) AT TIME ZONE $${tzIdx}, '${fmt}')`;
    }
  } else if (groupField) {
    groupExpr = safeSelectSql(src, groupField);
  }

  let aggExpr: string;
  const isMoney = Boolean(targetField?.isMoneyMinor || targetField?.isMoneyMajor);
  if (input.op === 'count') {
    aggExpr = targetField ? `COUNT(${safeSelectSql(src, targetField)})` : 'COUNT(*)';
  } else {
    const numExpr = safeNumericSql(src, targetField!);
    const scaledExpr = targetField!.isMoneyMajor ? `ROUND((${numExpr}) * 100)::bigint` : numExpr;
    if (input.op === 'sum') {
      aggExpr = `COALESCE(SUM(${scaledExpr}), 0)`;
    } else if (input.op === 'avg') {
      aggExpr = `AVG(${scaledExpr})`;
    } else if (input.op === 'min') {
      aggExpr = `MIN(${scaledExpr})`;
    } else {
      aggExpr = `MAX(${scaledExpr})`;
    }
  }

  const whereSql = state.where.length ? `WHERE ${state.where.join(' AND ')}` : '';
  const selectParts = [
    ...(groupExpr ? [`${groupExpr} AS "group"`] : []),
    `${aggExpr} AS "value"`,
    'COUNT(*) AS "count"',
  ];
  const groupSql = groupExpr ? `GROUP BY ${groupExpr} ORDER BY "value" DESC NULLS LAST` : '';
  const limitIdx = pushParam(state, limit + 1);
  const sql = `SELECT ${selectParts.join(', ')} FROM ${base.from} ${whereSql} ${groupSql} LIMIT $${limitIdx}`;

  const res = await ctx.runReadOnly((q) =>
    q.query<{ group?: unknown; value: unknown; count: unknown }>(sql, state.params),
  );

  const truncated = res.rows.length > limit;
  const page = truncated ? res.rows.slice(0, limit) : res.rows;
  const outRows = page.map((r) => {
    let val: number | null = r.value === null || r.value === undefined ? null : Number(r.value);
    if (val !== null && Number.isFinite(val)) {
      if (input.op !== 'count' && isMoney) {
        val = fromMinor(Math.round(val));
      } else if (input.op === 'avg') {
        val = round2(val);
      }
    } else {
      val = null;
    }
    return {
      ...(groupExpr ? { group: r.group ?? null } : {}),
      value: val,
      count: Number(r.count ?? 0),
    };
  });

  return {
    rows: outRows,
    meta: buildMeta(ctx, {
      resolvedRange,
      truncated,
      nextCursor: null,
      rowCount: outRows.length,
      ...(leaveOutCancelled
        ? { note: 'Cancelled records are left out. Filter or group by status to include them.' }
        : {}),
    }),
  };
}

export async function executeGetRecord(
  ctx: McpContext,
  input: GetRecordInput,
): Promise<{ record: Record<string, unknown>; meta: McpResultMeta }> {
  const src = requireSource(ctx, input.source);
  const visibleFields = getVisibleFields(ctx, src);

  if (src.storage === 'bridge_kv' || src.storage === 'bridge_values') {
    const rawAll = await loadKvSourceRows(ctx, src);
    const hit =
      src.storage === 'bridge_values'
        ? rawAll[0]
        : rawAll.find((r) => String(r[src.idExpr] ?? '') === input.id);
    if (!hit) {
      throw new McpToolUserError('RECORD_NOT_FOUND', `Record "${input.id}" was not found in "${src.id}".`);
    }
    const mapped: Record<string, unknown> = {};
    for (const field of visibleFields) mapped[field.name] = hit[field.sqlExpr];
    return {
      record: projectOutputRow(visibleFields, mapped),
      meta: buildMeta(ctx, { rowCount: 1 }),
    };
  }

  const base = baseFromClause(src);
  const where = [...base.where, `${src.idExpr} = $1`];
  const selectCols = visibleFields.map((f) => `${safeSelectSql(src, f)} AS "${f.name}"`).join(', ');
  const sql = `SELECT ${selectCols} FROM ${base.from} WHERE ${where.join(' AND ')} LIMIT 1`;

  const res = await ctx.runReadOnly((q) => q.query<Record<string, unknown>>(sql, [input.id]));
  const row = res.rows[0];
  if (!row) {
    throw new McpToolUserError('RECORD_NOT_FOUND', `Record "${input.id}" was not found in "${src.id}".`);
  }

  return {
    record: projectOutputRow(visibleFields, row),
    meta: buildMeta(ctx, { rowCount: 1 }),
  };
}

export async function executeSearchStore(
  ctx: McpContext,
  input: SearchStoreInput,
): Promise<{ results: Record<string, Record<string, unknown>[]>; totalMatches: number; meta: McpResultMeta }> {
  const requestedTypes = input.types ?? ['customers', 'suppliers', 'items', 'orders', 'purchases'];
  const perTypeLimit = Math.min(input.limit ?? 10, 50);
  const pattern = `%${escapeLike(input.query.trim())}%`;
  const hasContacts = ctx.scopes.has('erp:contacts');

  const results: Record<string, Record<string, unknown>[]> = {};
  let totalMatches = 0;

  await ctx.runReadOnly(async (q) => {
    for (const type of requestedTypes) {
      const src = DATA_SOURCE_BY_ID.get(type);
      if (!src || !isSourceEnabled(ctx, src) || !hasSourceScope(ctx, src)) continue;

      if (type === 'customers') {
        const contactCond = hasContacts ? ' OR phone ILIKE $1 ESCAPE \'\\\' OR email ILIKE $1 ESCAPE \'\\\'' : '';
        const phoneCol = hasContacts ? ', phone, email' : '';
        const r = await q.query<Record<string, unknown>>(
          `SELECT coalesce(bridge_id, id::text) AS id, name${phoneCol}, balance
             FROM customers
            WHERE deleted_at IS NULL AND (name ILIKE $1 ESCAPE '\\'${contactCond})
            ORDER BY name ASC LIMIT $2`,
          [pattern, perTypeLimit],
        );
        results.customers = r.rows.map((row) =>
          stripSecrets({
            id: row.id,
            name: row.name,
            ...(hasContacts ? { phone: row.phone ?? null, email: row.email ?? null } : {}),
            balance: fromMinor(Number(row.balance ?? 0)),
          }),
        );
        totalMatches += results.customers.length;
      } else if (type === 'suppliers') {
        const contactCond = hasContacts ? ' OR phone ILIKE $1 ESCAPE \'\\\'' : '';
        const phoneCol = hasContacts ? ', phone' : '';
        const r = await q.query<Record<string, unknown>>(
          `SELECT coalesce(bridge_id, id::text) AS id, name, company_name AS "companyName"${phoneCol}, balance
             FROM suppliers
            WHERE deleted_at IS NULL AND (name ILIKE $1 ESCAPE '\\' OR company_name ILIKE $1 ESCAPE '\\'${contactCond})
            ORDER BY name ASC LIMIT $2`,
          [pattern, perTypeLimit],
        );
        results.suppliers = r.rows.map((row) =>
          stripSecrets({
            id: row.id,
            name: row.name,
            companyName: row.companyName ?? null,
            ...(hasContacts ? { phone: row.phone ?? null } : {}),
            balance: fromMinor(Number(row.balance ?? 0)),
          }),
        );
        totalMatches += results.suppliers.length;
      } else if (type === 'items') {
        const r = await q.query<Record<string, unknown>>(
          `SELECT coalesce(bridge_id, id::text) AS id, name_ar AS "nameAr", name_en AS "nameEn", barcode, plu, price, stock
             FROM items
            WHERE deleted_at IS NULL
              AND (name_ar ILIKE $1 ESCAPE '\\' OR name_en ILIKE $1 ESCAPE '\\' OR barcode ILIKE $1 ESCAPE '\\' OR plu ILIKE $1 ESCAPE '\\')
            ORDER BY name_ar ASC LIMIT $2`,
          [pattern, perTypeLimit],
        );
        results.items = r.rows.map((row) =>
          stripSecrets({
            id: row.id,
            nameAr: row.nameAr,
            nameEn: row.nameEn ?? null,
            barcode: row.barcode ?? null,
            plu: row.plu ?? null,
            price: fromMinor(Number(row.price ?? 0)),
            stock: Number(row.stock ?? 0),
          }),
        );
        totalMatches += results.items.length;
      } else if (type === 'orders') {
        const r = await q.query<Record<string, unknown>>(
          `SELECT id,
                  data->>'invoiceNumber' AS "invoiceNumber",
                  data->>'orderNumber' AS "orderNumber",
                  data->>'status' AS status,
                  data->>'paymentMethod' AS "paymentMethod",
                  data->>'createdAt' AS "createdAt",
                  data->'total' AS total
             FROM bridge_records
            WHERE collection = 'orders'
              AND (id ILIKE $1 ESCAPE '\\' OR data->>'invoiceNumber' ILIKE $1 ESCAPE '\\' OR data->>'orderNumber' ILIKE $1 ESCAPE '\\' OR data->>'salesRepName' ILIKE $1 ESCAPE '\\')
            ORDER BY data->>'createdAt' DESC NULLS LAST LIMIT $2`,
          [pattern, perTypeLimit],
        );
        results.orders = r.rows.map((row) =>
          stripSecrets({
            id: row.id,
            invoiceNumber: row.invoiceNumber ?? null,
            orderNumber: row.orderNumber ?? null,
            status: row.status ?? null,
            paymentMethod: row.paymentMethod ?? null,
            createdAt: row.createdAt ?? null,
            total: row.total != null && Number.isFinite(Number(row.total)) ? round2(Number(row.total)) : null,
          }),
        );
        totalMatches += results.orders.length;
      } else if (type === 'purchases') {
        const r = await q.query<Record<string, unknown>>(
          `SELECT id,
                  data->>'invoiceNumber' AS "invoiceNumber",
                  data->>'supplierName' AS "supplierName",
                  data->>'date' AS date,
                  coalesce(data->>'status', 'active') AS status,
                  data->'totalAmount' AS "totalAmount"
             FROM bridge_records
            WHERE collection = 'purchases'
              AND (id ILIKE $1 ESCAPE '\\' OR data->>'invoiceNumber' ILIKE $1 ESCAPE '\\' OR data->>'supplierName' ILIKE $1 ESCAPE '\\')
            ORDER BY data->>'date' DESC NULLS LAST LIMIT $2`,
          [pattern, perTypeLimit],
        );
        results.purchases = r.rows.map((row) =>
          stripSecrets({
            id: row.id,
            invoiceNumber: row.invoiceNumber ?? null,
            supplierName: row.supplierName ?? null,
            status: row.status ?? null,
            date: row.date ?? null,
            totalAmount: row.totalAmount != null && Number.isFinite(Number(row.totalAmount)) ? round2(Number(row.totalAmount)) : null,
          }),
        );
        totalMatches += results.purchases.length;
      }
    }
  });

  return {
    results,
    totalMatches,
    meta: buildMeta(ctx, { rowCount: totalMatches }),
  };
}

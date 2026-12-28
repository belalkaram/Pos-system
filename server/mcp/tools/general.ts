// General-purpose MCP query tools covering all whitelisted store domains (§6.2).
import * as z from 'zod/v4';
import { MCP_LIMITS } from '../config';
import type { TenantMcpToolDef } from '../contracts';
import { MCP_RANGE_PRESETS } from '../time';
import {
  buildMeta,
  executeAggregateRecords,
  executeGetRecord,
  executeQueryRecords,
  executeSearchStore,
  getVisibleFields,
  listVisibleSources,
  requireSource,
} from '../sources/read';

const dateRangeSchema = z
  .object({
    preset: z.enum(MCP_RANGE_PRESETS).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .strict();

const filterSchema = z
  .object({
    field: z.string().min(1).max(64),
    op: z.enum(['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'contains', 'is_null']),
    value: z
      .union([
        z.string().max(500),
        z.number().finite(),
        z.boolean(),
        z.null(),
        z.array(z.union([z.string().max(200), z.number().finite(), z.boolean()])).max(100),
      ])
      .optional(),
  })
  .strict();

export const GENERAL_MCP_TOOLS: readonly TenantMcpToolDef[] = [
  {
    name: 'get_store_profile',
    title: 'Get Store Profile',
    description:
      'Get the current store profile, vertical, currency, VAT rate, timezone, active branches, enabled modules, and granted scopes. (ملف المتجر، الفروع، العملة، الضريبة، الموديولات المفعّلة)',
    inputSchema: z.object({}).strict(),
    requiredScopes: ['erp:read'],
    handler: async (ctx) => {
      const branchesRes = await ctx.runReadOnly((q) =>
        q.query<{ id: string; code: string; name: string; is_active: boolean }>(
          'SELECT id::text AS id, code, name, is_active FROM branches ORDER BY code ASC',
        ),
      );
      const branches = branchesRes.rows.map((b) => ({
        id: b.id,
        code: b.code,
        name: b.name,
        isActive: b.is_active,
      }));
      return {
        data: {
          store: {
            name: ctx.store.name,
            slug: ctx.store.slug,
            vertical: ctx.store.vertical,
            planId: ctx.store.planId,
            status: ctx.store.status,
            countryCode: ctx.store.countryCode,
            timezone: ctx.store.timezone,
            currency: ctx.store.currency,
            currencyAr: ctx.store.currencyAr,
            vatRate: ctx.store.vatRate,
          },
          branches,
          modules: [...ctx.modules].sort(),
          scopes: [...ctx.scopes].sort(),
          meta: buildMeta(ctx, { rowCount: 1 }),
        },
        rowCount: 1,
      };
    },
  },
  {
    name: 'list_data_sources',
    title: 'List Data Sources',
    description:
      'List all data sources available to this store based on enabled modules and granted scopes, optionally filtered by domain. (قائمة مصادر البيانات المتاحة، الجداول، المبيعات، المشتريات، المخزون، الخزينة، المحاسبة، الموظفون)',
    inputSchema: z
      .object({
        domain: z.string().min(1).max(60).optional(),
      })
      .strict(),
    requiredScopes: ['erp:read'],
    handler: async (ctx, input: { domain?: string }) => {
      const visible = listVisibleSources(ctx, input.domain);
      const sources = visible.map((s) => ({
        id: s.id,
        labelEn: s.labelEn,
        labelAr: s.labelAr,
        descriptionEn: s.descriptionEn,
        descriptionAr: s.descriptionAr,
        domain: s.domain,
        module: s.module,
        dateField: s.dateField ?? null,
        requiredScope: s.requiredScope ?? null,
      }));
      return {
        data: {
          sources,
          meta: buildMeta(ctx, { rowCount: sources.length }),
        },
        rowCount: sources.length,
      };
    },
  },
  {
    name: 'describe_data_source',
    title: 'Describe Data Source',
    description:
      'Inspect the whitelisted fields, types, filterable/sortable/aggregatable flags, and money semantics of a specific data source. (وصف مصدر بيانات، الحقول، الأنواع، التصفية والفرز)',
    inputSchema: z
      .object({
        source: z.string().min(1).max(64),
      })
      .strict(),
    requiredScopes: ['erp:read'],
    handler: async (ctx, input: { source: string }) => {
      const src = requireSource(ctx, input.source);
      const fields = getVisibleFields(ctx, src).map((f) => ({
        name: f.name,
        type: f.type,
        filterable: f.filterable,
        sortable: f.sortable,
        aggregatable: f.aggregatable,
        isMoney: Boolean(f.isMoneyMinor || f.isMoneyMajor),
        ...(f.labelAr ? { labelAr: f.labelAr } : {}),
      }));
      return {
        data: {
          source: {
            id: src.id,
            labelEn: src.labelEn,
            labelAr: src.labelAr,
            descriptionEn: src.descriptionEn,
            domain: src.domain,
            dateField: src.dateField ?? null,
            defaultSortField: src.defaultSortField,
          },
          fields,
          meta: buildMeta(ctx, { rowCount: fields.length }),
        },
        rowCount: fields.length,
      };
    },
  },
  {
    name: 'query_records',
    title: 'Query Records',
    description:
      'Query records from any whitelisted data source with parameterized filters, store-timezone date ranges, field projection, sorting, and cursor pagination. (استعلام السجلات، بحث، تصفية، فواتير، عملاء، موردون، أصناف، حركات)',
    inputSchema: z
      .object({
        source: z.string().min(1).max(64),
        filters: z.array(filterSchema).max(MCP_LIMITS.maxFilterClauses).optional(),
        dateRange: dateRangeSchema.optional(),
        fields: z.array(z.string().min(1).max(64)).min(1).max(50).optional(),
        sort: z
          .object({
            field: z.string().min(1).max(64),
            dir: z.enum(['asc', 'desc']).default('desc'),
          })
          .strict()
          .optional(),
        limit: z.number().int().min(1).max(MCP_LIMITS.maxPageLimit).optional(),
        cursor: z.string().min(1).max(200).optional(),
      })
      .strict(),
    requiredScopes: ['erp:read'],
    handler: async (ctx, input) => {
      const { rows, meta } = await executeQueryRecords(ctx, input);
      return {
        data: {
          source: input.source,
          rows,
          meta,
        },
        rowCount: rows.length,
      };
    },
  },
  {
    name: 'aggregate_records',
    title: 'Aggregate Records',
    description:
      'Compute count, sum, avg, min, or max over a whitelisted data source with optional groupBy (field, day, or month in store timezone) and filters. Cancelled orders and purchases are left out unless you filter or group by status; for sales after returns sum orders.netTotal. (تجميع وإحصائيات، مجموع، متوسط، عدد، حسب اليوم أو الشهر أو الحقل)',
    inputSchema: z
      .object({
        source: z.string().min(1).max(64),
        op: z.enum(['count', 'sum', 'avg', 'min', 'max']),
        field: z.string().min(1).max(64).optional(),
        groupBy: z
          .union([z.enum(['day', 'month']), z.object({ field: z.string().min(1).max(64) }).strict()])
          .optional(),
        filters: z.array(filterSchema).max(MCP_LIMITS.maxFilterClauses).optional(),
        dateRange: dateRangeSchema.optional(),
        limit: z.number().int().min(1).max(MCP_LIMITS.maxPageLimit).optional(),
      })
      .strict(),
    requiredScopes: ['erp:read'],
    handler: async (ctx, input) => {
      const { rows, meta } = await executeAggregateRecords(ctx, input);
      return {
        data: {
          source: input.source,
          op: input.op,
          ...(input.field ? { field: input.field } : {}),
          rows,
          meta,
        },
        rowCount: rows.length,
      };
    },
  },
  {
    name: 'get_record',
    title: 'Get Record',
    description:
      'Fetch a single complete record by ID from a whitelisted data source, respecting scope-based field visibility. (جلب سجل واحد بالمعرف، تفاصيل فاتورة، عميل، مورد، صنف)',
    inputSchema: z
      .object({
        source: z.string().min(1).max(64),
        id: z.string().min(1).max(200),
      })
      .strict(),
    requiredScopes: ['erp:read'],
    handler: async (ctx, input: { source: string; id: string }) => {
      const { record, meta } = await executeGetRecord(ctx, input);
      return {
        data: {
          source: input.source,
          record,
          meta,
        },
        rowCount: 1,
      };
    },
  },
  {
    name: 'search_store',
    title: 'Search Store',
    description:
      'Text search across customers, suppliers, items, sales orders, and purchase invoices by name, phone, barcode, or invoice number. (بحث نصي شامل في المتجر: عملاء، موردون، أصناف، فواتير)',
    inputSchema: z
      .object({
        query: z.string().trim().min(1).max(120),
        types: z.array(z.enum(['customers', 'suppliers', 'items', 'orders', 'purchases'])).min(1).max(5).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      })
      .strict(),
    requiredScopes: ['erp:read'],
    handler: async (ctx, input) => {
      const { results, totalMatches, meta } = await executeSearchStore(ctx, input);
      return {
        data: {
          query: input.query,
          results,
          totalMatches,
          meta,
        },
        rowCount: totalMatches,
      };
    },
  },
];

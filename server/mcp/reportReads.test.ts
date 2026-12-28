// Reports read only their period, through the date indexes, on a store with 20,000 invoices (fix C1).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MODULES } from '../../core/modules/registry';
import { kpiSummary, topProducts } from '../../services/dashboard/aggregates';
import { fromMinor } from '../../services/money';
import type { Order } from '../../types';
import { pgliteDb, type Db, type Queryable } from '../db/driver';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import type { McpContext, TenantMcpScope } from './contracts';
import { readTx } from './readTx';
import { resolveStoreRange } from './time';
import { GENERAL_MCP_TOOLS } from './tools/general';
import { REPORT_MCP_TOOLS } from './tools/reports';

const ORDERS = 20_000;

describe('report reads on a large store (C1)', () => {
  let db: Db;
  let ctx: McpContext;
  const statements: { sql: string; params: unknown[] }[] = [];

  beforeAll(async () => {
    db = pgliteDb('mcp-large', new PGlite());
    await migrate(db, 'tenant', TENANT_MIGRATIONS);
    // Two years of invoices, evenly spread up to now
    await db.query(
      `INSERT INTO bridge_records (collection, id, data)
       SELECT 'orders', 'o-' || g, jsonb_build_object(
         'id', 'o-' || g, 'invoiceNumber', 'INV-' || g, 'type', 'takeaway', 'paymentMethod', CASE WHEN g % 50 = 0 THEN 'credit' ELSE 'cash' END,
         'status', CASE WHEN g % 40 = 0 THEN 'cancelled' ELSE 'completed' END,
         'total', 100 + g % 7, 'tax', 13, 'discount', 0, 'subtotal', 87, 'serviceCharge', 0,
         'items', jsonb_build_array(jsonb_build_object('id', 'm-' || g % 30, 'nameAr', 'صنف ' || g % 30, 'nameEn', 'Item ' || g % 30, 'quantity', 1, 'basePrice', 100, 'totalItemPrice', 100)),
         'createdAt', to_char((now() - g * interval '730 days' / ${ORDERS}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
         FROM generate_series(1, ${ORDERS}) g`,
    );
    for (const [collection, field] of [['shiftHistory', 'startTime'], ['treasury', 'date'], ['attendance', 'date'], ['purchases', 'date']]) {
      await db.query(
        `INSERT INTO bridge_records (collection, id, data)
         SELECT $1, 'x-' || g, jsonb_build_object('id', 'x-' || g, 'items', '[]'::jsonb, 'amount', 1, 'type', 'income', $2::text,
                to_char((now() - g * interval '6 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
           FROM generate_series(1, 3000) g`,
        [collection, field],
      );
    }
    await db.query('ANALYZE bridge_records');
    ctx = {
      realm: 'tenant', grantId: 'g', clientId: 'c', clientName: 'c', tenantId: 't', vertical: 'supermarket',
      userId: 'u', username: 'owner', displayName: 'Owner', isOwner: true,
      scopes: new Set<TenantMcpScope>(['erp:read', 'erp:hr', 'erp:contacts']),
      modules: new Set(MODULES.map((m) => m.id)),
      disabledResources: new Set<string>(),
      store: {
        tenantId: 't', slug: 's', name: 'S', vertical: 'supermarket', planId: 'pro', status: 'active',
        countryCode: 'SA', timezone: 'Asia/Riyadh', currency: 'SAR', currencyAr: 'ر.س', vatRate: 15,
      },
      runReadOnly: (fn) =>
        readTx(db, (q) =>
          fn({
            query: (sql: string, params: unknown[] = []) => {
              statements.push({ sql, params });
              return q.query(sql, params);
            },
          } as Queryable),
        ),
    } as McpContext;
  });
  afterAll(() => db.close());

  const run = async (tool: string, args: object) => {
    const def = [...GENERAL_MCP_TOOLS, ...REPORT_MCP_TOOLS].find((t) => t.name === tool)!;
    statements.length = 0;
    return (await def.handler(ctx, def.inputSchema.parse(args))).data as Record<string, any>;
  };
  const plans = async () => {
    const out: string[] = [];
    for (const s of statements.filter((x) => x.sql.includes('bridge_records'))) {
      const { rows } = await db.query<Record<string, string>>(`EXPLAIN ${s.sql}`, s.params);
      out.push(rows.map((r) => r['QUERY PLAN']).join('\n'));
    }
    return out.join('\n');
  };

  it.each([
    ['sales_summary', { preset: 'last_7_days' }, 'bridge_records_orders_created_idx'],
    ['sales_trend', { preset: 'last_7_days' }, 'bridge_records_orders_created_idx'],
    ['top_products', { preset: 'last_7_days' }, 'bridge_records_orders_created_idx'],
    ['sales_breakdown', { preset: 'today', groupBy: 'cashier' }, 'bridge_records_orders_created_idx'],
    ['shifts_report', { preset: 'last_7_days' }, 'bridge_records_shifts_start_idx'],
    ['treasury_summary', { preset: 'last_7_days' }, 'bridge_records_treasury_date_idx'],
    ['hr_summary', { preset: 'last_7_days' }, 'bridge_records_attendance_date_idx'],
    ['aggregate_records', { source: 'orders', op: 'sum', field: 'netTotal', dateRange: { preset: 'last_7_days' } }, 'bridge_records_orders_created_idx'],
    ['query_records', { source: 'purchases', dateRange: { preset: 'last_7_days' } }, 'bridge_records_purchases_date_idx'],
  ])('%s %j uses %s', async (tool, args, index) => {
    await run(tool, args);
    expect(await plans()).toContain(index);
  });

  it('gives the same numbers as computing from every invoice', async () => {
    const all = (await db.query<{ data: Order }>(`SELECT data FROM bridge_records WHERE collection = 'orders' ORDER BY seq, id`)).rows.map((r) => r.data);
    for (const preset of ['today', 'yesterday', 'last_7_days', 'last_month'] as const) {
      const { range } = resolveStoreRange({ preset }, { timezone: 'Asia/Riyadh' });
      const kpi = kpiSummary(all, range);
      const got = await run('sales_summary', { preset });
      expect([preset, got.totalSales, got.invoices]).toEqual([preset, fromMinor(kpi.salesMinor), kpi.invoices]);
      expect((await run('top_products', { preset, limit: 30 })).rows).toEqual(topProducts(all, range, 'ar', 30));
    }
  });

  it('keeps an invoice whose stored time has another UTC offset', async () => {
    const { fromDate } = resolveStoreRange({ preset: 'yesterday' }, { timezone: 'Asia/Riyadh' });
    const before = await run('sales_summary', { preset: 'yesterday' });
    // Noon in Riyadh, written with the furthest offsets in use
    const noonUtc = Date.parse(`${fromDate}T09:00:00Z`);
    for (const [id, hours, suffix] of [['off-east', 14, '+14:00'], ['off-west', -12, '-12:00']] as const) {
      const local = new Date(noonUtc + hours * 3_600_000).toISOString().slice(0, 19);
      await db.query(`INSERT INTO bridge_records (collection, id, data) VALUES ('orders', $1, $2::jsonb)`, [
        id,
        JSON.stringify({ id, status: 'completed', total: 10, items: [], paymentMethod: 'cash', createdAt: `${local}${suffix}` }),
      ]);
    }
    expect((await run('sales_summary', { preset: 'yesterday' })).invoices).toBe(before.invoices + 2);
  });
});

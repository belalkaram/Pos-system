// Runs every store tool with every value of every enum argument on a migrated tenant database (fix B2):
// a column that does not exist must fail here, not in front of the store owner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import * as z from 'zod/v4';
import { MODULES } from '../../core/modules/registry';
import { pgliteDb, type Db } from '../db/driver';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import type { McpContext, TenantMcpScope, TenantMcpToolDef } from './contracts';
import { readTx } from './readTx';
import { DATA_SOURCES } from './sources/catalog';
import { createBridgeSample } from './sources/storedShapes.samples';
import { GENERAL_MCP_TOOLS } from './tools/general';
import { REPORT_MCP_TOOLS } from './tools/reports';

const TOOLS: readonly TenantMcpToolDef[] = [...GENERAL_MCP_TOOLS, ...REPORT_MCP_TOOLS];

/** Smallest valid arguments of the tools that have required ones. */
const REQUIRED: Record<string, Record<string, unknown>> = {
  describe_data_source: { source: 'orders' },
  query_records: { source: 'orders' },
  aggregate_records: { source: 'orders', op: 'count', field: 'total' },
  get_record: { source: 'orders', id: 'o-1' },
  search_store: { query: 'INV' },
  sales_breakdown: { groupBy: 'cashier' },
  general_ledger: { accountCode: '1110' },
  party_statement: { partyType: 'customer', partyId: 'c-1' },
};
const PARTY_ID: Record<string, string> = { customer: 'c-1', supplier: 's-1' };

function enumCases(def: TenantMcpToolDef): Record<string, unknown>[] {
  const schema = z.toJSONSchema(def.inputSchema, { io: 'input' }) as { properties?: Record<string, any> };
  const base = REQUIRED[def.name] ?? {};
  const cases: Record<string, unknown>[] = [base];
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    for (const value of (prop.enum ?? []) as string[]) {
      cases.push({ ...base, [key]: value, ...(key === 'partyType' ? { partyId: PARTY_ID[value] } : {}) });
    }
    if (prop.type === 'boolean') cases.push({ ...base, [key]: true }, { ...base, [key]: false });
  }
  return cases;
}

describe('every store tool runs on the real tenant schema (B2)', () => {
  let db: Db;
  let ctx: McpContext;
  let branchId: string;

  beforeAll(async () => {
    db = pgliteDb('mcp-all-tools', new PGlite());
    await migrate(db, 'tenant', TENANT_MIGRATIONS);
    const br = await db.query<{ id: string }>(
      `INSERT INTO branches (code, name) VALUES ('MAIN', 'الفرع الرئيسي') RETURNING id::text`,
    );
    branchId = br.rows[0].id;
    await db.query(`INSERT INTO customers (name, bridge_id, balance) VALUES ('عميل', 'c-1', 1000)`);
    await db.query(`INSERT INTO suppliers (name, bridge_id, balance) VALUES ('مورد', 's-1', 1000)`);
    const createdAt = new Date().toISOString();
    const order = (id: string, extra: object) =>
      db.query(`INSERT INTO bridge_records (collection, id, data) VALUES ('orders', $1, $2::jsonb)`, [
        id,
        JSON.stringify({
          id, invoiceNumber: `INV-${id}`, status: 'completed', type: 'takeaway', paymentMethod: 'cash', items: [],
          subtotal: 100, discount: 0, tax: 15, serviceCharge: 0, total: 115, createdAt, ...extra,
        }),
      ]);
    await order('o-1', { branchId });
    await order('o-2', { total: 50 });
    for (const [key, value] of Object.entries(createBridgeSample())) {
      await db.query('INSERT INTO bridge_kv (key, value) VALUES ($1, $2)', [key, JSON.stringify(value)]);
    }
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
      runReadOnly: (fn) => readTx(db, fn),
    } as McpContext;
  });
  afterAll(() => db.close());

  it.each(TOOLS.map((t) => t.name))('%s accepts every enum value', async (name) => {
    const def = TOOLS.find((t) => t.name === name)!;
    for (const args of enumCases(def)) {
      const res = await def.handler(ctx, def.inputSchema.parse(args)).catch((e: unknown) => {
        throw new Error(`${name} ${JSON.stringify(args)}: ${String((e as Error).message)}`);
      });
      expect(res.data).toBeTruthy();
    }
  });

  it.each(DATA_SOURCES.map((s) => s.id))('source %s can be read and aggregated', async (source) => {
    const src = DATA_SOURCES.find((s) => s.id === source)!;
    const run = (tool: string, args: object) => {
      const def = TOOLS.find((t) => t.name === tool)!;
      return def.handler(ctx, def.inputSchema.parse(args));
    };
    await run('query_records', { source });
    for (const field of src.fields.filter((x) => x.sortable)) {
      await run('query_records', { source, sort: { field: field.name, dir: 'asc' }, limit: 1 });
    }
    for (const field of src.fields.filter((x) => x.aggregatable)) {
      await run('aggregate_records', { source, op: 'sum', field: field.name });
    }
    const SAMPLE = { string: 'x', number: 1, boolean: true, date: '2026-01-01', datetime: '2026-01-01T00:00:00Z' } as const;
    for (const field of src.fields.filter((x) => x.filterable && x.type !== 'json')) {
      const value = SAMPLE[field.type as keyof typeof SAMPLE];
      const ops = [
        { op: 'eq', value }, { op: 'in', value: [value] }, { op: 'is_null' },
        ...(field.type === 'boolean' ? [] : [{ op: 'gte', value }]),
        ...(field.type === 'string' ? [{ op: 'contains', value }] : []),
      ];
      for (const f of ops) {
        await run('query_records', { source, filters: [{ field: field.name, ...f }] }).catch((e: unknown) => {
          throw new Error(`${source}.${field.name} ${f.op}: ${String((e as Error).message)}`);
        });
      }
    }
    if (src.dateField) {
      await run('aggregate_records', { source, op: 'count', groupBy: 'day' });
      await run('query_records', { source, dateRange: { preset: 'this_month' } });
    }
  });

  it('leaves cancelled invoices out of totals and agrees with sales_summary after returns (B3)', async () => {
    const createdAt = new Date().toISOString();
    const put = (collection: string, id: string, data: object) =>
      db.query('INSERT INTO bridge_records (collection, id, data) VALUES ($1, $2, $3::jsonb)', [
        collection, id, JSON.stringify({ id, createdAt, date: createdAt.slice(0, 10), items: [], ...data }),
      ]);
    await put('orders', 'b3-cancel', { status: 'cancelled', total: 900, tax: 117, discount: 0, paymentMethod: 'cash', refunded: { total: 900 } });
    await put('orders', 'b3-return', { status: 'completed', total: 80, tax: 10, discount: 5, paymentMethod: 'cash', refunded: { total: 30.55, tax: 4 } });
    await put('purchases', 'b3-p1', { supplierId: 's-1', totalAmount: 200, paymentMethod: 'credit', refunded: 50 });
    await put('purchases', 'b3-p2', { supplierId: 's-1', totalAmount: 700, paymentMethod: 'credit', status: 'cancelled', refunded: 700 });
    const call = async (tool: string, args: object) => {
      const def = TOOLS.find((t) => t.name === tool)!;
      return (await def.handler(ctx, def.inputSchema.parse(args))).data as Record<string, any>;
    };
    try {
      const summary = await call('sales_summary', { preset: 'today' });
      const net = await call('aggregate_records', { source: 'orders', op: 'sum', field: 'netTotal', dateRange: { preset: 'today' } });
      expect(net.rows[0]).toMatchObject({ value: summary.totalSales, count: summary.invoices });
      expect(summary.totalSales).toBe(214.45); // 115 + 50 + (80 - 30.55)
      expect(net.meta.note).toContain('Cancelled');

      const gross = await call('aggregate_records', { source: 'orders', op: 'sum', field: 'total' });
      expect(gross.rows[0].value).toBe(245);
      const byStatus = await call('aggregate_records', { source: 'orders', op: 'sum', field: 'total', groupBy: { field: 'status' } });
      expect(byStatus.rows).toContainEqual({ group: 'cancelled', value: 900, count: 1 });
      expect(byStatus.meta.note).toBeUndefined();
      const onlyCancelled = await call('aggregate_records', {
        source: 'orders', op: 'count', filters: [{ field: 'status', op: 'eq', value: 'cancelled' }],
      });
      expect(onlyCancelled.rows[0].value).toBe(1);

      const purchases = await call('aggregate_records', { source: 'purchases', op: 'sum', field: 'netAmount' });
      expect(purchases.rows[0]).toMatchObject({ value: 150, count: 1 });
      // Balance 500: only the 150 still owed on the live invoice is current, as on the Reports page
      await db.query(`UPDATE suppliers SET balance = 50000 WHERE bridge_id = 's-1'`);
      const aging = await call('payables_aging', {});
      expect(aging.rows[0]).toMatchObject({ current: 150, over90: 350, total: 500 });
    } finally {
      await db.query(`DELETE FROM bridge_records WHERE id LIKE 'b3-%'`);
    }
  });

  it('names the branch in sales_breakdown and keeps sales without a branch apart', async () => {
    const def = TOOLS.find((t) => t.name === 'sales_breakdown')!;
    const { data } = await def.handler(ctx, def.inputSchema.parse({ groupBy: 'branch' }));
    expect((data.rows as Array<{ key: string; label: string; sales: number }>).map((r) => [r.key, r.label, r.sales])).toEqual([
      [branchId, 'الفرع الرئيسي', 115],
      ['default', 'بدون فرع محدد', 50],
    ]);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import * as z from 'zod/v4';
import { pgliteDb, type Db } from '../db/driver';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import { McpToolUserError, type McpContext, type TenantMcpScope } from './contracts';
import { readTx } from './readTx';
import { GENERAL_MCP_TOOLS } from './tools/general';

function toolByName(name: string) {
  const def = GENERAL_MCP_TOOLS.find((t) => t.name === name);
  if (!def) throw new Error(`Tool ${name} not found`);
  return def;
}

function makeCtx(
  db: Db,
  overrides: {
    scopes?: TenantMcpScope[];
    modules?: string[];
    disabledResources?: string[];
  } = {},
): McpContext {
  return {
    realm: 'tenant',
    grantId: '00000000-0000-0000-0000-000000000001',
    clientId: 'test-client',
    clientName: 'Test AI Client',
    tenantId: '00000000-0000-0000-0000-000000000002',
    vertical: 'supermarket',
    userId: '00000000-0000-0000-0000-000000000003',
    username: 'owner',
    displayName: 'Store Owner',
    isOwner: true,
    scopes: new Set<TenantMcpScope>(overrides.scopes ?? ['erp:read', 'erp:hr', 'erp:contacts']),
    modules: new Set(
      overrides.modules ?? [
        'dashboard',
        'basic-data',
        'customers',
        'suppliers',
        'invoices',
        'inventory',
        'manufacturing',
        'sales-team',
        'mobile-sales',
        'pos',
        'treasury',
        'accounting',
        'hr',
        'settings',
        'promotions',
        'expiry',
        'ai-connect',
      ],
    ),
    disabledResources: new Set(overrides.disabledResources ?? []),
    store: {
      tenantId: '00000000-0000-0000-0000-000000000002',
      slug: 'al-noor',
      name: 'Al-Noor Supermarket',
      vertical: 'supermarket',
      planId: 'pro',
      status: 'active',
      countryCode: 'SA',
      timezone: 'Asia/Riyadh',
      currency: 'SAR',
      currencyAr: 'ر.س',
      vatRate: 15,
    },
    runReadOnly: (fn) => readTx(db, fn),
  };
}

describe('MCP General Query Tools (§11-ج)', () => {
  let db: Db;

  beforeAll(async () => {
    db = pgliteDb('mcp-general-test', new PGlite());
    await migrate(db, 'tenant', TENANT_MIGRATIONS);

    // Seed branches
    await db.query(`INSERT INTO branches (code, name) VALUES ('MAIN', 'الفرع الرئيسي')`);

    // Seed users (with sensitive password_hash that must NEVER leak)
    await db.query(
      `INSERT INTO users (username, display_name, email, password_hash, is_owner, is_active)
       VALUES ('owner', 'مالك المتجر', 'owner@alnoor.sa', '$2b$10$SUPER_SECRET_HASH_VALUE', true, true)`,
    );

    // Seed customers (balance in halalas: 12345 = 123.45 SAR)
    await db.query(
      `INSERT INTO customers (name, phone, email, balance, credit_limit, bridge_id)
       VALUES ('شركة الأفق', '0501234567', 'info@horizon.sa', 12345, 50000, 'cust-1')`,
    );

    // Seed items (price in halalas: 1550 = 15.50 SAR)
    await db.query(
      `INSERT INTO items (name_ar, name_en, barcode, price, cost_price, stock, bridge_id)
       VALUES ('قهوة عربية', 'Arabic Coffee', '6281001', 1550, 800, 25, 'item-1')`,
    );

    // Seed orders in bridge_records: two valid + one malformed JSON numeric/date
    await db.query(
      `INSERT INTO bridge_records (collection, id, data) VALUES
       ('orders', 'ord-1', '{"invoiceNumber":"S-000001","orderNumber":"INV-001","status":"completed","type":"takeaway","paymentMethod":"cash","total":10.10,"tax":1.32,"createdAt":"2026-12-28T10:00:00.000Z"}'),
       ('orders', 'ord-2', '{"orderNumber":"INV-002","status":"completed","type":"takeaway","paymentMethod":"card","total":20.20,"tax":2.63,"createdAt":"2026-12-28T22:00:00.000Z"}'),
       ('orders', 'ord-bad', '{"orderNumber":"INV-BAD","status":"completed","type":"takeaway","paymentMethod":"cash","total":"not-a-number","createdAt":"bad-date"}')`,
    );

    // Seed employees in bridge_records (including secret fields that must never appear)
    await db.query(
      `INSERT INTO bridge_records (collection, id, data) VALUES
       ('employees', 'emp-1', '{"nameAr":"أحمد علي","nameEn":"Ahmed Ali","role":"cashier","baseSalary":4500,"status":"active","joinDate":"2025-01-01","phone":"0559998887","pin":"9999","password":"secret"}')`,
    );

    // Seed bridge_kv: valid sales_returns + malformed JSON in checks
    await db.query(
      `INSERT INTO bridge_kv (key, value) VALUES
       ('sales_returns', '[{"id":"ret-1","originalInvoice":"INV-001","date":"2026-12-28","total":15.5,"reason":"Damaged"}]'),
       ('checks', '{not valid json')`,
    );

    // Seed bridge_values: settings (including adminPassword that must never leak)
    await db.query(
      `INSERT INTO bridge_values (key, value) VALUES
       ('settings', '{"restaurantNameAr":"سوبرماركت النور","taxRate":0.15,"currencyEn":"SAR","phone":"0500001111","adminPassword":"topsecret","adminUsername":"root"}')`,
    );
  });

  afterAll(async () => {
    await db.close();
  });

  it('rejects write attempts inside ctx.runReadOnly (S6)', async () => {
    const ctx = makeCtx(db);
    await expect(
      ctx.runReadOnly((q) => q.query(`INSERT INTO branches (code, name) VALUES ('HACK', 'hack')`)),
    ).rejects.toThrow(/read-only/i);
  });

  it('verifies no tool schema accepts tenant or store ID and all schemas are strict (S1/S4)', () => {
    const forbiddenNames = new Set(['tenant', 'tenantid', 'tenant_id', 'store', 'storeid', 'store_id']);
    for (const tool of GENERAL_MCP_TOOLS) {
      const shape = (tool.inputSchema as z.ZodObject<any>).shape;
      for (const key of Object.keys(shape)) {
        expect(forbiddenNames.has(key.toLowerCase())).toBe(false);
      }
      // Verify strictness: passing an extra tenantId key is rejected by zod
      const parsed = tool.inputSchema.safeParse({ tenantId: 'evil-tenant' });
      expect(parsed.success).toBe(false);
    }
  });

  it('rejects SQL injection attempts in source, fields, filters, sort, and groupBy (S7)', async () => {
    const ctx = makeCtx(db);
    const queryTool = toolByName('query_records');
    const aggTool = toolByName('aggregate_records');

    await expect(
      queryTool.handler(ctx, { source: 'orders; DROP TABLE users--' }),
    ).rejects.toThrow(McpToolUserError);

    await expect(
      queryTool.handler(ctx, { source: 'customers', fields: ['name, password_hash'] }),
    ).rejects.toThrow(McpToolUserError);

    await expect(
      queryTool.handler(ctx, {
        source: 'customers',
        filters: [{ field: '1=1 OR name', op: 'eq', value: 'x' }],
      }),
    ).rejects.toThrow(McpToolUserError);

    await expect(
      queryTool.handler(ctx, {
        source: 'customers',
        sort: { field: 'name; DELETE FROM customers', dir: 'asc' },
      }),
    ).rejects.toThrow(McpToolUserError);

    await expect(
      aggTool.handler(ctx, {
        source: 'orders',
        op: 'count',
        groupBy: { field: 'status; SELECT 1' },
      }),
    ).rejects.toThrow(McpToolUserError);
  });

  it('never leaks password, hash, or pin in any tool output', async () => {
    const ctx = makeCtx(db);
    const queryTool = toolByName('query_records');
    const getTool = toolByName('get_record');

    for (const source of ['users', 'employees', 'settings']) {
      const res = await queryTool.handler(ctx, { source });
      const text = JSON.stringify(res.data).toLowerCase();
      expect(text).not.toContain('password');
      expect(text).not.toContain('super_secret_hash');
      expect(text).not.toContain('9999');
      expect(text).not.toContain('topsecret');
    }

    const empRec = await getTool.handler(ctx, { source: 'employees', id: 'emp-1' });
    const empText = JSON.stringify(empRec.data).toLowerCase();
    expect(empText).not.toContain('pin');
    expect(empText).not.toContain('password');
  });

  it('hides HR sources and rejects HR queries/filters without erp:hr scope', async () => {
    const ctx = makeCtx(db, { scopes: ['erp:read', 'erp:contacts'] });
    const listTool = toolByName('list_data_sources');
    const descTool = toolByName('describe_data_source');
    const queryTool = toolByName('query_records');

    const listed = await listTool.handler(ctx, {});
    const ids = (listed.data.sources as Array<{ id: string }>).map((s) => s.id);
    expect(ids).not.toContain('employees');
    expect(ids).not.toContain('attendance');
    expect(ids).not.toContain('loans');
    expect(ids).not.toContain('payroll');

    await expect(descTool.handler(ctx, { source: 'employees' })).rejects.toMatchObject({
      code: 'INSUFFICIENT_SCOPE',
    });
    await expect(queryTool.handler(ctx, { source: 'payroll' })).rejects.toMatchObject({
      code: 'INSUFFICIENT_SCOPE',
    });
  });

  it('strips erp:contacts fields and rejects filtering/sorting by them without erp:contacts scope', async () => {
    const ctx = makeCtx(db, { scopes: ['erp:read'] });
    const descTool = toolByName('describe_data_source');
    const queryTool = toolByName('query_records');
    const searchTool = toolByName('search_store');

    const desc = await descTool.handler(ctx, { source: 'customers' });
    const fieldNames = (desc.data.fields as Array<{ name: string }>).map((f) => f.name);
    expect(fieldNames).toContain('name');
    expect(fieldNames).not.toContain('phone');
    expect(fieldNames).not.toContain('email');

    const queried = await queryTool.handler(ctx, { source: 'customers' });
    const row = (queried.data.rows as Array<Record<string, unknown>>)[0];
    expect(row.name).toBe('شركة الأفق');
    expect(row.balance).toBe(123.45);
    expect(row.phone).toBeUndefined();
    expect(row.email).toBeUndefined();

    const searched = await searchTool.handler(ctx, { query: 'الأفق' });
    const custHits = (searched.data.results as Record<string, Array<Record<string, unknown>>>).customers;
    expect(custHits).toHaveLength(1);
    expect(custHits[0].phone).toBeUndefined();

    await expect(
      queryTool.handler(ctx, {
        source: 'customers',
        filters: [{ field: 'phone', op: 'eq', value: '0501234567' }],
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_SCOPE' });

    await expect(
      queryTool.handler(ctx, {
        source: 'customers',
        sort: { field: 'email', dir: 'asc' },
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });

  it('hides sources from disabled modules or disabled resources and rejects direct queries', async () => {
    const ctx = makeCtx(db, {
      modules: ['dashboard', 'basic-data', 'invoices', 'pos', 'settings'],
      disabledResources: ['sales_returns'],
    });
    const listTool = toolByName('list_data_sources');
    const queryTool = toolByName('query_records');

    const listed = await listTool.handler(ctx, {});
    const ids = (listed.data.sources as Array<{ id: string }>).map((s) => s.id);
    expect(ids).not.toContain('batches');
    expect(ids).not.toContain('sales_returns');
    expect(ids).toContain('orders');

    await expect(queryTool.handler(ctx, { source: 'batches' })).rejects.toMatchObject({
      code: 'SOURCE_DISABLED',
    });
    await expect(queryTool.handler(ctx, { source: 'sales_returns' })).rejects.toMatchObject({
      code: 'SOURCE_DISABLED',
    });
  });

  it('handles malformed JSON numeric/date fields and malformed bridge_kv without crashing, and sums money in halalas', async () => {
    const ctx = makeCtx(db);
    const queryTool = toolByName('query_records');
    const aggTool = toolByName('aggregate_records');

    // Malformed bridge_records row does not crash query or sum; 10.10 + 20.20 = 30.30 exact
    const ordersRes = await queryTool.handler(ctx, { source: 'orders' });
    expect((ordersRes.data.rows as unknown[]).length).toBe(3);

    const sumRes = await aggTool.handler(ctx, { source: 'orders', op: 'sum', field: 'total' });
    const aggRow = (sumRes.data.rows as Array<{ value: number; count: number }>)[0];
    expect(aggRow.value).toBe(30.3);
    expect(aggRow.count).toBe(3);

    // Store timezone (Asia/Riyadh = UTC+3): 2026-12-28T22:00:00Z is 2026-12-29 01:00 Riyadh!
    const dayAgg = await aggTool.handler(ctx, {
      source: 'orders',
      op: 'sum',
      field: 'total',
      groupBy: 'day',
      dateRange: { from: '2026-12-28', to: '2026-12-29' },
    });
    const groups = dayAgg.data.rows as Array<{ group: string; value: number }>;
    expect(groups.find((g) => g.group === '2026-12-28')?.value).toBe(10.1);
    expect(groups.find((g) => g.group === '2026-12-29')?.value).toBe(20.2);

    // Malformed bridge_kv ('checks') returns empty array instead of crashing
    const checksRes = await queryTool.handler(ctx, { source: 'checks' });
    expect(checksRes.data.rows).toEqual([]);

    // Valid bridge_kv ('sales_returns') works
    const retRes = await queryTool.handler(ctx, { source: 'sales_returns' });
    expect((retRes.data.rows as Array<{ originalInvoice: string }>)[0].originalInvoice).toBe('INV-001');
  });

  it('returns store profile and supports get_record and search_store', async () => {
    const ctx = makeCtx(db);
    const profileTool = toolByName('get_store_profile');
    const getTool = toolByName('get_record');
    const searchTool = toolByName('search_store');

    const profile = await profileTool.handler(ctx, {});
    expect((profile.data.branches as Array<{ code: string }>)[0].code).toBe('MAIN');

    const cust = await getTool.handler(ctx, { source: 'customers', id: 'cust-1' });
    expect((cust.data.record as { balance: number }).balance).toBe(123.45);

    const byInvoice = await searchTool.handler(ctx, { query: 'S-000001', types: ['orders'] });
    expect((byInvoice.data.results as Record<string, Array<{ id: string }>>).orders.map((o) => o.id)).toEqual(['ord-1']);

    const search = await searchTool.handler(ctx, { query: '6281001' });
    expect((search.data.results as Record<string, Array<{ nameEn: string }>>).items[0].nameEn).toBe(
      'Arabic Coffee',
    );
  });

  it('guards datetime scalar filters on malformed JSON dates, coveredResources, and audit_log.changes scope', async () => {
    const queryTool = toolByName('query_records');
    const descTool = toolByName('describe_data_source');

    // Malformed JSON date on orders does not crash datetime scalar filter
    const ctx = makeCtx(db, { scopes: ['erp:read'] });
    const filtered = await queryTool.handler(ctx, {
      source: 'orders',
      filters: [{ field: 'createdAt', op: 'gte', value: '2026-12-28T00:00:00Z' }],
    });
    expect((filtered.data.rows as unknown[]).length).toBe(2);

    // audit_log.changes requires erp:hr scope
    const descNoHr = await descTool.handler(ctx, { source: 'audit_log' });
    const noHrFields = (descNoHr.data.fields as Array<{ name: string }>).map((f) => f.name);
    expect(noHrFields).not.toContain('changes');

    const ctxHr = makeCtx(db, { scopes: ['erp:read', 'erp:hr'] });
    const descHr = await descTool.handler(ctxHr, { source: 'audit_log' });
    const hrFields = (descHr.data.fields as Array<{ name: string }>).map((f) => f.name);
    expect(hrFields).toContain('changes');

    // coveredResources disables sources whose covered resource is disabled
    const ctxCoveredDisabled = makeCtx(db, { disabledResources: ['sales_invoices'] });
    await expect(queryTool.handler(ctxCoveredDisabled, { source: 'orders' })).rejects.toMatchObject({
      code: 'SOURCE_DISABLED',
    });
  });
});

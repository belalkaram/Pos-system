import { storeDateKey } from './time';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { toMinor } from '../../services/money';
import { pgliteCluster } from '../db/cluster';
import { Topology } from '../db/topology';
import { bootstrapPlatform } from '../platform/bootstrap';
import { mountMetricsCronRoute, refreshPlatformMetrics } from '../platform/metrics';
import { createTenant } from '../platform/provisioning';
import type { McpContext, PlatformMcpContext, PlatformMcpScope } from './contracts';
import { PLATFORM_MCP_TOOLS } from './platform/tools';
import { readTx } from './readTx';
import { REPORT_MCP_TOOLS } from './tools/reports';

function platformTool(name: string) {
  const def = PLATFORM_MCP_TOOLS.find((t) => t.name === name);
  if (!def) throw new Error(`Platform tool ${name} not found`);
  return def;
}

function tenantReportTool(name: string) {
  const def = REPORT_MCP_TOOLS.find((t) => t.name === name);
  if (!def) throw new Error(`Report tool ${name} not found`);
  return def;
}

function makePlatformCtx(
  topo: Topology,
  scopes: PlatformMcpScope[] = ['platform:read'],
): PlatformMcpContext {
  return {
    realm: 'platform',
    grantId: '00000000-0000-0000-0000-000000000099',
    clientId: 'plat-client',
    clientName: 'Platform AI',
    adminId: '00000000-0000-0000-0000-000000000088',
    adminEmail: 'admin@platform.local',
    adminName: 'Super Admin',
    scopes: new Set(scopes),
    runDirectoryReadOnly: (fn) => readTx(topo.directory(), fn),
    runHubReadOnly: async (vertical, fn) => {
      const hub = await topo.hub(vertical);
      return readTx(hub, fn);
    },
  };
}

describe('Platform Metrics Aggregation & Super Admin MCP Tools (§11-د)', () => {
  let topo: Topology;
  let sarTenantId: string;
  let egpTenantId: string;
  let brokenTenantId: string;
  let demoTenantId: string;

  const today = storeDateKey(new Date(), 'Asia/Riyadh'); // the day the tools call today; UTC is a day behind from 00:00 to 03:00
  const CANARY_CUSTOMER = 'CANARY_CUSTOMER_SECRET_XYZ';
  const CANARY_INVOICE = 'CANARY-INV-99999';
  const CANARY_SALARY = 987654;

  beforeAll(async () => {
    const cluster = await pgliteCluster('main');
    topo = new Topology({ clusters: { main: cluster }, prefix: 'pmtest', maxTenantPools: 3 });
    await bootstrapPlatform(topo);

    // 1. SAR Supermarket store
    const sar = await createTenant(
      topo,
      {
        vertical: 'supermarket',
        slug: 'sar-market',
        name: 'SAR Market',
        planId: 'pro',
        status: 'active',
        owner: {
          username: 'owner',
          displayName: 'SAR Owner',
          password: 'Password123!',
          email: 'sar-owner@example.com',
        },
      },
      'test',
    );
    sarTenantId = sar.tenantId;

    const sarDb = await topo.tenant(sarTenantId, 'supermarket');
    await sarDb.query(
      `INSERT INTO bridge_values (key, value) VALUES ('settings', '{"countryCode":"SA","currencyEn":"SAR","taxRate":0.15}')`,
    );
    // Insert canary customer, canary employee, and 3 orders (including split + refund + cancelled)
    await sarDb.query(
      `INSERT INTO customers (name, phone, balance) VALUES ($1, '0501112222', 50000)`,
      [CANARY_CUSTOMER],
    );
    await sarDb.query(
      `INSERT INTO bridge_records (collection, id, data) VALUES
       ('employees', 'emp-canary', $1::jsonb),
       ('orders', 'ord-1', $2::jsonb),
       ('orders', 'ord-2', $3::jsonb),
       ('orders', 'ord-3', $4::jsonb),
       ('orders', 'ord-cancel', $5::jsonb),
       ('purchases', 'pur-1', $6::jsonb),
       ('purchases', 'pur-returned', $7::jsonb),
       ('purchases', 'pur-cancel', $8::jsonb)`,
      [
        JSON.stringify({ nameAr: 'موظف سري', baseSalary: CANARY_SALARY, status: 'active' }),
        JSON.stringify({
          orderNumber: CANARY_INVOICE,
          status: 'completed',
          paymentMethod: 'cash',
          total: 100.25,
          discount: 5.0,
          tax: 13.08,
          createdAt: `${today}T10:00:00.000Z`,
          items: [],
        }),
        JSON.stringify({
          orderNumber: 'INV-2',
          status: 'completed',
          paymentMethod: 'split',
          splitPayment: { cash: 30.1, card: 20.4 },
          total: 50.5,
          refunded: { total: 10.0, tax: 1.3 },
          discount: 0,
          tax: 6.59,
          createdAt: `${today}T12:00:00.000Z`,
          items: [],
        }),
        JSON.stringify({
          orderNumber: 'INV-3',
          status: 'completed',
          paymentMethod: 'credit',
          total: 75.33,
          discount: 2.5,
          tax: 9.83,
          createdAt: `${today}T15:00:00.000Z`,
          items: [],
        }),
        JSON.stringify({
          orderNumber: 'INV-CANCEL',
          status: 'cancelled',
          paymentMethod: 'cash',
          total: 999.99,
          createdAt: `${today}T16:00:00.000Z`,
          items: [],
        }),
        JSON.stringify({
          invoiceNumber: 'PUR-1',
          date: today,
          totalAmount: 42.75,
        }),
        JSON.stringify({ invoiceNumber: 'PUR-2', date: today, totalAmount: 100, refunded: 30.5 }),
        JSON.stringify({ invoiceNumber: 'PUR-3', date: today, totalAmount: 500, status: 'cancelled', refunded: 500 }),
      ],
    );

    // 2. EGP Restaurant store (different currency: EGP!)
    const egp = await createTenant(
      topo,
      {
        vertical: 'restaurant',
        slug: 'egp-grill',
        name: 'Cairo Grill',
        planId: 'trial',
        status: 'trial',
        owner: {
          username: 'owner',
          displayName: 'EGP Owner',
          password: 'Password123!',
          email: 'egp-owner@example.com',
        },
      },
      'test',
    );
    egpTenantId = egp.tenantId;
    const egpHub = await topo.hub('restaurant');
    await egpHub.query(
      `UPDATE tenants SET phone = '+201001234567', trial_ends_at = now() + interval '3 days' WHERE id = $1`,
      [egpTenantId],
    );
    const egpDb = await topo.tenant(egpTenantId, 'restaurant');
    await egpDb.query(
      `INSERT INTO bridge_values (key, value) VALUES ('settings', '{"countryCode":"EG","currencyEn":"EGP","taxRate":0.14}')`,
    );
    await egpDb.query(
      `INSERT INTO bridge_records (collection, id, data) VALUES
       ('orders', 'egp-ord-1', $1::jsonb)`,
      [
        JSON.stringify({
          orderNumber: 'EGP-1',
          status: 'completed',
          paymentMethod: 'card',
          total: 200.0,
          tax: 24.56,
          createdAt: `${today}T11:00:00.000Z`,
          items: [],
        }),
      ],
    );

    // 3. Demo store (must be excluded unless include_demo: true)
    const demo = await createTenant(
      topo,
      {
        vertical: 'cafe',
        slug: 'demo-cafe',
        name: 'Demo Cafe',
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner', displayName: 'Demo', password: 'Password123!' },
      },
      'test',
    );
    demoTenantId = demo.tenantId;

    // 4. Broken store (corrupt tenant_info so refresh fails for it without stopping others)
    const broken = await createTenant(
      topo,
      {
        vertical: 'cafe',
        slug: 'broken-cafe',
        name: 'Broken Cafe',
        planId: 'pro',
        status: 'active',
        owner: { username: 'owner', displayName: 'Broken', password: 'Password123!' },
      },
      'test',
    );
    brokenTenantId = broken.tenantId;
    const brokenDb = await topo.tenant(brokenTenantId, 'cafe');
    await brokenDb.query('DELETE FROM tenant_info');

    // Audit log entry
    await topo.directory().query(
      `INSERT INTO platform_audit (action, entity, entity_id, meta) VALUES ('tenant.create', 'tenant', $1, '{"slug":"sar-market"}'::jsonb)`,
      [sarTenantId],
    );

    // Run metrics refresh concurrently with live tenant reads under maxTenantPools: 3
    const [refreshRes, liveCheck1, liveCheck2] = await Promise.all([
      refreshPlatformMetrics(topo, { full: true }),
      topo.tenant(sarTenantId, 'supermarket').then((d) => d.query('SELECT count(*)::int AS n FROM customers')),
      topo.tenant(egpTenantId, 'restaurant').then((d) => d.query('SELECT count(*)::int AS n FROM bridge_records')),
    ]);

    expect(refreshRes.skipped).toBe(false);
    expect(refreshRes.succeeded).toBe(3); // sar, egp, demo
    expect(refreshRes.failed).toHaveLength(1);
    expect(refreshRes.failed[0].tenantId).toBe(brokenTenantId);
    expect(Number(liveCheck1.rows[0].n)).toBe(1);
    expect(Number(liveCheck2.rows[0].n)).toBe(1);
  });

  afterAll(async () => {
    await topo.close();
  });

  it('never leaks canary customer, invoice number, or employee salary into summary tables or any of the 9 platform tools', async () => {
    const dirDb = topo.directory();
    const metricsRows = await dirDb.query('SELECT * FROM platform_daily_metrics');
    const statsRows = await dirDb.query('SELECT * FROM platform_store_stats');
    const rawDump = JSON.stringify({ metrics: metricsRows.rows, stats: statsRows.rows });
    expect(rawDump).not.toContain(CANARY_CUSTOMER);
    expect(rawDump).not.toContain(CANARY_INVOICE);
    expect(rawDump).not.toContain(String(CANARY_SALARY));

    const ctx = makePlatformCtx(topo, ['platform:read', 'platform:contacts']);
    const calls = [
      platformTool('platform_overview').handler(ctx, { preset: 'this_month', include_demo: true }),
      platformTool('platform_sales_totals').handler(ctx, { groupBy: 'store', preset: 'this_month', include_demo: true }),
      platformTool('rank_stores').handler(ctx, { metric: 'net_sales', preset: 'this_month', include_demo: true }),
      platformTool('list_stores').handler(ctx, { include_demo: true }),
      platformTool('get_store').handler(ctx, { tenantId: sarTenantId }),
      platformTool('subscriptions_report').handler(ctx, { expiringWithinDays: 7, include_demo: true }),
      platformTool('store_activity').handler(ctx, { inactiveDays: 7, include_demo: true }),
      platformTool('platform_health').handler(ctx, { include_demo: true }),
      platformTool('platform_audit_log').handler(ctx, {}),
    ];

    const outputs = await Promise.all(calls);
    const allText = JSON.stringify(outputs);
    expect(allText).not.toContain(CANARY_CUSTOMER);
    expect(allText).not.toContain(CANARY_INVOICE);
    expect(allText).not.toContain(String(CANARY_SALARY));
  });

  it('matches sales_summary to the exact halala for the same store and period', async () => {
    const platCtx = makePlatformCtx(topo);
    const platRes = await platformTool('platform_sales_totals').handler(platCtx, {
      groupBy: 'store',
      preset: 'today',
      comparePrevious: false,
      include_demo: false,
    });
    const sarRow = (platRes.data.rows as Array<any>).find((r) => r.group === 'sar-market');
    expect(sarRow).toBeDefined();

    const sarDb = await topo.tenant(sarTenantId, 'supermarket');
    const tenantCtx: McpContext = {
      realm: 'tenant',
      grantId: 'g1',
      clientId: 'c1',
      clientName: 'Claude',
      tenantId: sarTenantId,
      vertical: 'supermarket',
      userId: 'u1',
      username: 'owner',
      displayName: 'Owner',
      isOwner: true,
      scopes: new Set(['erp:read']),
      modules: new Set(['pos', 'basic-data', 'invoices']),
      disabledResources: new Set(),
      store: {
        tenantId: sarTenantId,
        slug: 'sar-market',
        name: 'SAR Market',
        vertical: 'supermarket',
        planId: 'pro',
        status: 'active',
        countryCode: 'SA',
        timezone: 'Asia/Riyadh',
        currency: 'SAR',
        currencyAr: 'ر.س',
        vatRate: 15,
      },
      runReadOnly: (fn) => readTx(sarDb, fn),
    };

    const summaryRes = await tenantReportTool('sales_summary').handler(tenantCtx, {
      preset: 'today',
      comparePrevious: false,
    });
    const summary = summaryRes.data as any;

    expect(toMinor(sarRow.netSales)).toBe(toMinor(summary.totalSales));
    expect(sarRow.orders).toBe(summary.invoices);
    expect(toMinor(sarRow.refunds)).toBe(toMinor(summary.refunds));
    expect(toMinor(sarRow.cash)).toBe(toMinor(summary.paymentSplit.cash));
    expect(toMinor(sarRow.card)).toBe(toMinor(summary.paymentSplit.card));
    expect(toMinor(sarRow.credit)).toBe(toMinor(summary.paymentSplit.credit));
    expect(toMinor(sarRow.discounts)).toBe(toMinor(summary.discounts));
    expect(toMinor(sarRow.vat)).toBe(toMinor(summary.vat));
    // After returns, cancelled invoices left out (B6)
    expect(summary.discounts).toBe(7.5);
    expect(summary.vat).toBe(28.2); // 13.08 + (6.59 - 1.30) + 9.83
    expect(sarRow.purchases).toBe(112.25); // 42.75 + (100 - 30.50)
  });

  it('never sums different currencies together, lists broken stores in missingStores, and excludes demo stores by default', async () => {
    const ctx = makePlatformCtx(topo);
    const overview = await platformTool('platform_overview').handler(ctx, {
      preset: 'today',
      include_demo: false,
    });
    const data = overview.data as any;

    // Demo store excluded by default
    expect(data.totalStores).toBe(3); // sar-market, egp-grill, broken-cafe
    expect(data.salesByCurrency.map((s: any) => s.currency).sort()).toEqual(['EGP', 'SAR']);

    const sarSlice = data.salesByCurrency.find((s: any) => s.currency === 'SAR');
    const egpSlice = data.salesByCurrency.find((s: any) => s.currency === 'EGP');
    expect(sarSlice.netSales).toBe(216.08); // 100.25 + (50.50 - 10.00) + 75.33
    expect(egpSlice.netSales).toBe(200);

    // Broken store reported in missingStores with asOf present
    expect(data.meta.asOf).toBeTruthy();
    expect(data.meta.missingStores.some((m: any) => m.tenantId === brokenTenantId)).toBe(true);

    // Demo store included when include_demo: true
    const withDemo = await platformTool('platform_overview').handler(ctx, {
      preset: 'today',
      include_demo: true,
    });
    expect((withDemo.data as any).totalStores).toBe(4);
    expect(demoTenantId).toBeTruthy();
  });

  it('redacts owner contacts without platform:contacts and labels plan prices as expectedMonthlyPlanValue', async () => {
    const withoutContacts = makePlatformCtx(topo, ['platform:read']);
    const withContacts = makePlatformCtx(topo, ['platform:read', 'platform:contacts']);

    const listNo = await platformTool('list_stores').handler(withoutContacts, {});
    const sarNo = (listNo.data.stores as any[]).find((s) => s.slug === 'sar-market');
    expect(sarNo.ownerEmail).toBeUndefined();
    expect(sarNo.phone).toBeUndefined();

    const listYes = await platformTool('list_stores').handler(withContacts, {});
    const sarYes = (listYes.data.stores as any[]).find((s) => s.slug === 'sar-market');
    expect(sarYes.ownerEmail).toBe('sar-owner@example.com');

    const subs = await platformTool('subscriptions_report').handler(withoutContacts, { expiringWithinDays: 7 });
    const subsData = subs.data as any;
    expect(subsData.expiringTrials.some((t: any) => t.slug === 'egp-grill')).toBe(true);
    expect(subsData.expiringTrials[0].ownerEmail).toBeUndefined();
    expect(JSON.stringify(subsData.expectedMonthlyPlanValueByPlan)).not.toContain('revenue');
    expect(subsData.expectedMonthlyPlanValueByPlan[0].expectedMonthlyPlanValue).toBeTypeOf('number');
  });

  it('enforces CRON_SECRET Bearer auth on GET /api/internal/metrics-refresh', async () => {
    const fetchRoute = async (app: express.Express, authHeader?: string) => {
      const server = createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      try {
        const addr = server.address() as { port: number };
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/internal/metrics-refresh`, {
          headers: authHeader ? { Authorization: authHeader } : {},
        });
        const body = await res.json();
        return { status: res.status, body };
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    };

    const appNoSecret = express();
    mountMetricsCronRoute(appNoSecret, { topo, cfg: {} });
    const r503 = await fetchRoute(appNoSecret);
    expect(r503.status).toBe(503);

    const appWithSecret = express();
    mountMetricsCronRoute(appWithSecret, { topo, cfg: { cronSecret: 'super-secret-cron-token-32-chars-min' } });
    const r401Missing = await fetchRoute(appWithSecret);
    expect(r401Missing.status).toBe(401);

    const r401Bad = await fetchRoute(appWithSecret, 'Bearer wrong-token');
    expect(r401Bad.status).toBe(401);

    const r200 = await fetchRoute(appWithSecret, 'Bearer super-secret-cron-token-32-chars-min');
    expect(r200.status).toBe(200);
    expect(r200.body.skipped).toBe(false);
    expect(r200.body.oauthCleanup).toEqual({ authRequests: 0, codes: 0, refreshTokens: 0, clients: 0 });
  });

  it('ranks multi-currency stores per currency when currency filter is omitted and returns previousTotalsByCurrency on day groupBy', async () => {
    const platCtx = makePlatformCtx(topo);
    const ranked = await platformTool('rank_stores').handler(platCtx, {
      metric: 'net_sales',
      preset: 'this_month',
      include_demo: false,
    });
    const rankedData = ranked.data as any;
    expect(rankedData.rankedByCurrency).toBe(true);
    const sarRanks = rankedData.rows.filter((r: any) => r.currency === 'SAR').map((r: any) => r.rank);
    const egpRanks = rankedData.rows.filter((r: any) => r.currency === 'EGP').map((r: any) => r.rank);
    expect(sarRanks[0]).toBe(1);
    expect(egpRanks[0]).toBe(1);

    const daily = await platformTool('platform_sales_totals').handler(platCtx, {
      groupBy: 'day',
      preset: 'today',
      comparePrevious: true,
      include_demo: false,
    });
    const dailyData = daily.data as any;
    expect(Array.isArray(dailyData.previousTotalsByCurrency)).toBe(true);
  });

  it('applies the vertical, currency and demo filters to previousTotalsByCurrency (B4)', async () => {
    const { previous } = await topo.directory().query<{ previous: string }>(
      `SELECT ((now() AT TIME ZONE 'Asia/Riyadh')::date - 1)::text AS previous`,
    ).then((r) => r.rows[0]);
    for (const [id, vertical, currency, net] of [
      [sarTenantId, 'supermarket', 'SAR', 10_000],
      [egpTenantId, 'restaurant', 'EGP', 20_000],
      [demoTenantId, 'cafe', 'SAR', 70_000],
    ] as const) {
      await topo.directory().query(
        `INSERT INTO platform_daily_metrics (tenant_id, vertical, day, currency, orders, net_sales, refunds, discounts, vat, cash, card, credit, purchases, computed_at)
         VALUES ($1, $2, $3::date, $4, 1, $5, 0, 0, 0, 0, 0, 0, 0, now())`,
        [id, vertical, previous, currency, net],
      );
    }
    const totals = async (args: object) =>
      (await platformTool('platform_sales_totals').handler(makePlatformCtx(topo), {
        groupBy: 'day', preset: 'today', comparePrevious: true, include_demo: false, ...args,
      })).data.previousTotalsByCurrency;

    expect(await totals({ vertical: 'restaurant' })).toEqual([{ currency: 'EGP', netSales: 200, orders: 1 }]);
    expect(await totals({ currency: 'SAR' })).toEqual([{ currency: 'SAR', netSales: 100, orders: 1 }]);
    expect(await totals({ currency: 'SAR', include_demo: true })).toEqual([{ currency: 'SAR', netSales: 800, orders: 2 }]);
  });

  it('says which verticals could not be read instead of returning short totals silently (B5)', async () => {
    const ctx = makePlatformCtx(topo);
    const healthy = await platformTool('platform_overview').handler(ctx, { preset: 'today', include_demo: false });
    expect((healthy.data.meta as any).unavailableVerticals).toEqual([]);

    const down: PlatformMcpContext = {
      ...ctx,
      runHubReadOnly: (vertical, fn) =>
        vertical === 'restaurant' ? Promise.reject(new Error('hub down')) : ctx.runHubReadOnly(vertical, fn),
    };
    const partial = await platformTool('platform_overview').handler(down, { preset: 'today', include_demo: false });
    expect((partial.data.meta as any).unavailableVerticals).toEqual(['restaurant']);
    await expect(platformTool('get_store').handler(down, { slug: 'egp-grill' })).rejects.toMatchObject({ code: 'HUB_UNAVAILABLE' });

    const brokenTopo = Object.create(topo, {
      hub: { value: (v: string) => (v === 'restaurant' ? Promise.reject(new Error('hub down')) : topo.hub(v as 'cafe')) },
    }) as Topology;
    const logged: string[] = [];
    const res = await refreshPlatformMetrics(brokenTopo, { log: (_l, msg) => logged.push(msg) });
    expect(res.unavailableVerticals).toEqual(['restaurant']);
    expect(res.succeeded).toBe(2); // sar and demo still refreshed
    expect(logged).toContain('platform metrics hub could not be read');
  });
});

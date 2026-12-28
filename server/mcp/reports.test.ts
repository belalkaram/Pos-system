import { spawnSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { McpServer } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildDefaultChart } from '../../services/accounting/chart';
import type { JournalEntry } from '../../services/accounting/journal';
import { partyBalance, partyStatement } from '../../services/accounting/ledger';
import {
  computeIncomeStatementView,
  computeMonthlyProfits,
} from '../../services/accounting/monthlyProfits';
import {
  balanceSheet,
  cashFlowStatement,
  generalLedger,
  partyAgingReport,
  trialBalance,
  vatReturnReport,
} from '../../services/accounting/reports';
import {
  categoryDistribution,
  kpiSummary,
  orderNetMinor,
  paymentSplit,
  topProducts,
} from '../../services/dashboard/aggregates';
import { computeItemProfitability } from '../../services/inventory/itemProfitability';
import { computeStockShortage } from '../../services/inventoryShortage';
import { toMinor } from '../../services/money';
import type {
  AttendanceRecord,
  Category,
  Customer,
  Employee,
  InventoryItem,
  Loan,
  MenuItem,
  Order,
  Purchase,
  Shift,
  Supplier,
  TreasuryTransaction,
  Warehouse,
} from '../../types';
import { pgliteDb, type Db } from '../db/driver';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import {
  type McpContext,
  registerMcpTools,
  type TenantMcpScope,
  type TenantMcpToolDef,
} from './contracts';
import { readTx } from './readTx';
import { resolveStoreRange, storeLedgerBounds } from './time';
import { REPORT_MCP_TOOLS } from './tools/reports';

const ALL_MODULES = new Set([
  'dashboard',
  'basic-data',
  'customers',
  'suppliers',
  'invoices',
  'inventory',
  'expiry',
  'pos',
  'treasury',
  'accounting',
  'hr',
  'reports',
  'settings',
  'ai-connect',
]);

function makeCtx(
  db: Db,
  overrides: Partial<McpContext> = {},
): McpContext {
  return {
    realm: 'tenant',
    grantId: '00000000-0000-0000-0000-000000000001',
    clientId: 'test-client',
    clientName: 'Test AI',
    tenantId: '00000000-0000-0000-0000-000000000010',
    vertical: 'cafe',
    userId: '00000000-0000-0000-0000-000000000020',
    username: 'owner',
    displayName: 'Store Owner',
    isOwner: true,
    scopes: new Set<TenantMcpScope>(['erp:read', 'erp:hr', 'erp:contacts']),
    modules: ALL_MODULES,
    disabledResources: new Set<string>(),
    store: {
      tenantId: '00000000-0000-0000-0000-000000000010',
      slug: 'demo-cafe',
      name: 'مقهى الاختبار',
      vertical: 'cafe',
      planId: 'pro',
      status: 'active',
      countryCode: 'SA',
      timezone: 'Asia/Riyadh',
      currency: 'SAR',
      currencyAr: 'ر.س',
      vatRate: 15,
    },
    runReadOnly: (fn) => readTx(db, fn),
    ...overrides,
  };
}

function getTool(name: string): TenantMcpToolDef {
  const tool = REPORT_MCP_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool;
}

async function runTool(ctx: McpContext, name: string, rawArgs: Record<string, unknown> = {}) {
  const def = getTool(name);
  const parsed = def.inputSchema.parse(rawArgs);
  return (await def.handler(ctx, parsed)).data as Record<string, any>;
}

describe('MCP Report Tools (M5: 23 tools)', () => {
  let db: Db;
  let ctx: McpContext;

  const categories: Category[] = [
    { id: 'cat-drinks', nameAr: 'مشروبات', nameEn: 'Drinks' },
    { id: 'cat-food', nameAr: 'مخبوزات', nameEn: 'Bakery' },
  ];

  const menuItems: MenuItem[] = [
    {
      id: 'item-latte',
      nameAr: 'لاتيه',
      nameEn: 'Latte',
      basePrice: 18,
      cost: 4,
      categoryId: 'cat-drinks',
      image: '',
      available: true,
      variants: [],
      addons: [],
      recipe: [{ inventoryItemId: 'inv-beans', quantity: 20, unit: 'g' }], // 0.02 * 100 = 2.00
    },
    {
      id: 'item-croissant',
      nameAr: 'كرواسون',
      nameEn: 'Croissant',
      basePrice: 12,
      cost: 3.5,
      categoryId: 'cat-food',
      image: '',
      available: true,
      variants: [],
      addons: [],
    },
  ];

  const inventory: InventoryItem[] = [
    {
      id: 'inv-beans',
      nameAr: 'حبوب قهوة',
      nameEn: 'Coffee Beans',
      unit: 'kg',
      minLevel: 5,
      costPerUnit: 100,
      warehouseQuantities: { wh1: 12 },
    },
    {
      id: 'inv-milk',
      nameAr: 'حليب',
      nameEn: 'Milk',
      unit: 'l',
      minLevel: 10,
      costPerUnit: 6,
      warehouseQuantities: { wh1: 4 }, // low stock
    },
    {
      id: 'inv-cups',
      nameAr: 'أكواب',
      nameEn: 'Cups',
      unit: 'pcs',
      minLevel: 50,
      costPerUnit: 0.25,
      warehouseQuantities: { wh1: 0 }, // out of stock
    },
  ];

  const warehouses: Warehouse[] = [{ id: 'wh1', name: 'المستودع الرئيسي' }];

  const customers: Customer[] = [
    { id: 'cust-1', name: 'شركة النور', phone: '0501111111', email: 'noor@example.com', address: 'الرياض', balance: 115 },
    { id: 'cust-2', name: 'عميل قديم', phone: '0502222222', balance: 50 },
  ];

  const suppliers: Supplier[] = [
    { id: 'sup-1', name: 'مورد البن', phone: '0553333333', address: 'جدة', balance: 230 },
  ];

  // Note: 2026-03-10T22:30:00.000Z is 2026-03-11 01:30:00 in Asia/Riyadh!
  const orders: (Order & { refunded?: { total?: number }; returnedQty?: Record<string, number> })[] = [
    {
      id: 'ord-1',
      orderNumber: 'INV-001',
      items: [
        { ...menuItems[0], quantity: 2, selectedAddons: [], totalItemPrice: 18 },
        { ...menuItems[1], quantity: 1, selectedAddons: [], totalItemPrice: 12 },
      ],
      subtotal: 48,
      discount: 0,
      tax: 7.2,
      serviceCharge: 0,
      total: 55.2,
      paymentMethod: 'cash',
      type: 'takeaway',
      status: 'completed',
      createdAt: '2026-03-10T10:00:00.000Z',
      performedBy: { name: 'أحمد', role: 'cashier' },
    },
    {
      id: 'ord-2',
      orderNumber: 'INV-002',
      customerId: 'cust-1',
      items: [{ ...menuItems[0], quantity: 5, selectedAddons: [], totalItemPrice: 20 }],
      subtotal: 100,
      discount: 0,
      tax: 15,
      serviceCharge: 0,
      total: 115,
      paymentMethod: 'credit',
      type: 'dine-in',
      status: 'completed',
      createdAt: '2026-03-10T22:30:00.000Z', // 2026-03-11 01:30 in Riyadh!
      performedBy: { name: 'سارة', role: 'cashier' },
    },
    {
      id: 'ord-3',
      orderNumber: 'INV-003',
      items: [{ ...menuItems[1], quantity: 2, selectedAddons: [], totalItemPrice: 12 }],
      subtotal: 24,
      discount: 0,
      tax: 3.6,
      serviceCharge: 0,
      total: 27.6,
      refunded: { total: 13.8 },
      returnedQty: { 'item-croissant': 1 },
      paymentMethod: 'split',
      splitPayment: { cash: 10, card: 3.8 },
      type: 'delivery',
      status: 'completed',
      createdAt: '2026-03-09T14:00:00.000Z',
      performedBy: { name: 'أحمد', role: 'cashier' },
    },
  ];

  const purchases: Purchase[] = [
    {
      id: 'pur-1',
      supplierId: 'sup-1',
      supplierName: 'مورد البن',
      warehouseId: 'wh1',
      invoiceNumber: 'PUR-001',
      date: '2026-02-01',
      dueDate: '2026-02-15',
      items: [{ inventoryItemId: 'inv-beans', itemName: 'حبوب قهوة', quantity: 2, cost: 100, total: 200 }],
      totalAmount: 230,
      vat: 30,
      paymentMethod: 'credit',
    },
  ];

  const treasuryTxs: TreasuryTransaction[] = [
    { id: 'tx-1', type: 'income', category: 'sales', amount: 55.2, paymentMethod: 'cash', date: '2026-03-10T10:00:00.000Z', description: 'مبيعات' },
    { id: 'tx-2', type: 'expense', category: 'rent', amount: 20, paymentMethod: 'bank', date: '2026-03-10T12:00:00.000Z', description: 'إيجار' },
  ];

  const shifts: Shift[] = [
    {
      id: 'sh-1',
      userId: 'u1',
      userName: 'أحمد',
      startTime: '2026-03-10T08:00:00.000Z',
      endTime: '2026-03-10T16:00:00.000Z',
      startBalance: 500,
      endBalance: 555.2,
      expectedBalance: 555.2,
      totalSales: 55.2,
      cashSales: 55.2,
      cardSales: 0,
      creditSales: 0,
      cashRefunds: 0,
      cashExpenses: 0,
      variance: 0,
      status: 'closed',
    },
  ];

  const employees: Employee[] = [
    {
      id: 'emp-1',
      nameAr: 'أحمد علي',
      nameEn: 'Ahmed Ali',
      role: 'cashier',
      baseSalary: 4500,
      penaltyDays: 0,
      absenceDays: 0,
      bonuses: 0,
      insurance: 0,
      status: 'active',
      joinDate: '2025-01-01',
      shiftStart: '08:00',
      shiftEnd: '16:00',
      phone: '0500000001',
      password: 'should-never-leak',
    },
  ];

  const attendance: AttendanceRecord[] = [
    { id: 'att-1', employeeId: 'emp-1', date: '2026-03-10', checkIn: '08:00', checkOut: '16:00', hoursWorked: 8, status: 'present' },
  ];

  const loans: Loan[] = [
    { id: 'loan-1', employeeId: 'emp-1', amount: 500, date: '2026-03-10', note: 'سلفة' },
  ];

  const jl = (accountCode: string, debit: number, credit: number) => ({
    accountId: accountCode,
    accountCode,
    accountName: accountCode,
    debit,
    credit,
  });

  const journalEntries: (JournalEntry & { partyType?: 'customer' | 'supplier'; partyId?: string })[] = [
    {
      id: 'je-1',
      entryNumber: 'JE-0001',
      date: '2026-03-01',
      description: 'رأس المال',
      status: 'posted',
      createdAt: '2026-03-01T08:00:00.000Z',
      lines: [jl('1110', 1000, 0), jl('3100', 0, 1000)],
    },
    {
      id: 'je-2',
      entryNumber: 'JE-0002',
      date: '2026-03-10',
      description: 'فاتورة مبيعات نقدية',
      status: 'posted',
      sourceType: 'sale',
      sourceId: 'ord-1',
      createdAt: '2026-03-10T10:00:00.000Z',
      lines: [jl('1110', 55.2, 0), jl('4100', 0, 48), jl('2120', 0, 7.2)],
    },
    {
      id: 'je-3',
      entryNumber: 'JE-0003',
      date: '2026-03-10',
      description: 'مبيعات آجلة عميل النور',
      status: 'posted',
      sourceType: 'sale',
      sourceId: 'ord-2',
      partyType: 'customer',
      partyId: 'cust-1',
      createdAt: '2026-03-10T22:30:00.000Z',
      lines: [jl('1130', 115, 0), jl('4100', 0, 100), jl('2120', 0, 15)],
    },
    {
      id: 'je-4',
      entryNumber: 'JE-0004',
      date: '2026-03-10',
      description: 'تكلفة مبيعات ومصاريف',
      status: 'posted',
      createdAt: '2026-03-10T12:00:00.000Z',
      lines: [jl('5100', 11.5, 0), jl('5400', 20, 0), jl('1140', 0, 11.5), jl('1120', 0, 20)],
    },
    {
      id: 'je-5',
      entryNumber: 'JE-0005',
      date: '2026-02-01',
      description: 'فاتورة شراء آجلة',
      status: 'posted',
      sourceType: 'purchase',
      sourceId: 'pur-1',
      partyType: 'supplier',
      partyId: 'sup-1',
      createdAt: '2026-02-01T10:00:00.000Z',
      lines: [jl('1140', 200, 0), jl('1150', 30, 0), jl('2110', 0, 230)],
    },
  ];

  const accounts = buildDefaultChart();

  beforeAll(async () => {
    db = pgliteDb('mcp-reports-test', new PGlite());
    await migrate(db, 'tenant', TENANT_MIGRATIONS);
    ctx = makeCtx(db);

    // Seed typed tables: categories, items, customers, suppliers
    for (const c of categories) {
      await db.query(
        'INSERT INTO categories (bridge_id, name_ar, name_en) VALUES ($1, $2, $3)',
        [c.id, c.nameAr, c.nameEn],
      );
    }
    const catRows = await db.query<{ id: string; bridge_id: string }>('SELECT id, bridge_id FROM categories');
    const catUuid = new Map(catRows.rows.map((r) => [r.bridge_id, r.id]));

    for (const m of menuItems) {
      await db.query(
        `INSERT INTO items (bridge_id, name_ar, name_en, price, cost_price, category_id, bridge_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          m.id,
          m.nameAr,
          m.nameEn,
          toMinor(m.basePrice),
          toMinor(m.cost),
          catUuid.get(m.categoryId) ?? null,
          JSON.stringify({ recipe: m.recipe ?? [] }),
        ],
      );
    }
    const itemRows = await db.query<{ id: string; bridge_id: string }>('SELECT id, bridge_id FROM items');
    const itemUuid = new Map(itemRows.rows.map((r) => [r.bridge_id, r.id]));

    for (const cu of customers) {
      await db.query(
        `INSERT INTO customers (bridge_id, name, phone, email, balance, bridge_data)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [cu.id, cu.name, cu.phone, cu.email ?? null, toMinor(cu.balance), JSON.stringify({ address: cu.address ?? null })],
      );
    }
    for (const s of suppliers) {
      await db.query(
        `INSERT INTO suppliers (bridge_id, name, phone, balance, bridge_data)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [s.id, s.name, s.phone, toMinor(s.balance), JSON.stringify({ address: s.address ?? null })],
      );
    }

    // Seed bridge_records
    const insertBridge = async (collection: string, rows: Array<{ id: string }>) => {
      for (let i = 0; i < rows.length; i++) {
        await db.query(
          'INSERT INTO bridge_records (collection, id, seq, data) VALUES ($1, $2, $3, $4::jsonb)',
          [collection, rows[i].id, i + 1, JSON.stringify(rows[i])],
        );
      }
    };
    await insertBridge('orders', orders);
    await insertBridge('inventory', inventory);
    await insertBridge('warehouses', warehouses);
    await insertBridge('purchases', purchases);
    await insertBridge('treasury', treasuryTxs);
    await insertBridge('shiftHistory', shifts);
    await insertBridge('employees', employees);
    await insertBridge('attendance', attendance);
    await insertBridge('loans', loans);

    // Seed bridge_kv
    await db.query('INSERT INTO bridge_kv (key, value) VALUES ($1, $2)', [
      'chart_of_accounts',
      JSON.stringify(accounts),
    ]);
    await db.query('INSERT INTO bridge_kv (key, value) VALUES ($1, $2)', [
      'payroll_records',
      JSON.stringify([{ id: 'pr-1', month: '2026-03', totalNet: 4500 }]),
    ]);

    // Seed journal_entries
    for (const je of journalEntries) {
      await db.query(
        `INSERT INTO journal_entries (id, entry_number, entry_date, description, status, source_type, source_id, party_type, party_id, lines, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)`,
        [
          je.id,
          je.entryNumber,
          je.date,
          je.description,
          je.status,
          je.sourceType ?? null,
          je.sourceId ?? null,
          je.partyType ?? null,
          je.partyId ?? null,
          JSON.stringify(je.lines),
          je.createdAt,
        ],
      );
    }

    // Seed batches
    await db.query(
      `INSERT INTO batches (item_id, batch_no, expires_on, received_on, quantity, notes)
       VALUES ($1, 'B-100', '2026-03-20', '2026-03-01', 15, 'قريب الانتهاء')`,
      [itemUuid.get('item-croissant')],
    );

    // Seed audit_log
    await db.query(
      `INSERT INTO audit_log (at, action, resource, record_id, changes, ip)
       VALUES ('2026-03-10T10:05:00.000Z', 'order.create', 'orders', 'ord-1', '{"total":55.2,"password":"secret"}'::jsonb, '127.0.0.1')`,
    );
  });

  afterAll(async () => {
    await db.close();
  });

  it('registers all 23 tools with strict schemas and zero tenant/store input parameters', () => {
    expect(REPORT_MCP_TOOLS).toHaveLength(23);
    const names = new Set(REPORT_MCP_TOOLS.map((t) => t.name));
    expect(names.size).toBe(23);

    const server = new McpServer({ name: 'test-reports', version: '1.0.0' });
    expect(() => registerMcpTools(server, ctx, REPORT_MCP_TOOLS)).not.toThrow();

    for (const def of REPORT_MCP_TOOLS) {
      const shape = (def.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
      for (const key of Object.keys(shape)) {
        expect(key).not.toMatch(/tenant|store|slug|org/i);
      }
      expect(def.inputSchema.safeParse({ tenantId: 't1' }).success).toBe(false);
      expect(def.inputSchema.safeParse({ storeId: 's1' }).success).toBe(false);
    }
  });

  it('matches screen sales services in halalas (sales_summary, sales_trend, top_products, sales_by_category, sales_breakdown, item_profitability)', async () => {
    const resolved = resolveStoreRange({ from: '2026-03-09', to: '2026-03-11' }, { timezone: 'Asia/Riyadh' });

    const summary = await runTool(ctx, 'sales_summary', { from: '2026-03-09', to: '2026-03-11' });
    const expectedKpi = kpiSummary(orders, resolved.range);
    const expectedSplit = paymentSplit(orders, resolved.range);
    expect(toMinor(summary.totalSales)).toBe(expectedKpi.salesMinor);
    expect(summary.invoices).toBe(expectedKpi.invoices);
    expect(toMinor(summary.avgInvoice)).toBe(expectedKpi.avgInvoiceMinor);
    expect(toMinor(summary.refunds)).toBe(expectedKpi.refundsMinor);
    expect(toMinor(summary.paymentSplit.cash)).toBe(expectedSplit.cashMinor);
    expect(toMinor(summary.paymentSplit.card)).toBe(expectedSplit.cardMinor);
    expect(toMinor(summary.paymentSplit.credit)).toBe(expectedSplit.creditMinor);

    const trend = await runTool(ctx, 'sales_trend', { from: '2026-03-09', to: '2026-03-11', granularity: 'day' });
    expect(trend.rows).toHaveLength(3);
    // ord-2 at 2026-03-10T22:30:00Z belongs to 2026-03-11 in Asia/Riyadh!
    expect(toMinor(trend.rows.find((r: any) => r.key === '2026-03-09').sales)).toBe(orderNetMinor(orders[2]));
    expect(toMinor(trend.rows.find((r: any) => r.key === '2026-03-10').sales)).toBe(orderNetMinor(orders[0]));
    expect(toMinor(trend.rows.find((r: any) => r.key === '2026-03-11').sales)).toBe(orderNetMinor(orders[1]));

    const top = await runTool(ctx, 'top_products', { from: '2026-03-09', to: '2026-03-11', language: 'ar' });
    const expectedTop = topProducts(orders, resolved.range, 'ar', 20);
    expect(top.rows).toEqual(expectedTop);

    const byCat = await runTool(ctx, 'sales_by_category', { from: '2026-03-09', to: '2026-03-11', language: 'en' });
    const expectedCat = categoryDistribution(orders, resolved.range, categories, 'en', 20);
    expect(byCat.rows).toEqual(expectedCat);

    const breakdown = await runTool(ctx, 'sales_breakdown', { from: '2026-03-09', to: '2026-03-11', groupBy: 'cashier' });
    expect(toMinor(breakdown.totalSales)).toBe(expectedKpi.salesMinor);

    const itemProf = await runTool(ctx, 'item_profitability', { from: '2026-03-09', to: '2026-03-11', language: 'en' });
    const expectedProf = computeItemProfitability({
      menuItems,
      inventory,
      orders,
      language: 'en',
      range: resolved.range,
    });
    expect(toMinor(itemProf.stats.totalRevenue)).toBe(toMinor(expectedProf.stats.totalRevenue));
    expect(toMinor(itemProf.stats.totalCost)).toBe(toMinor(expectedProf.stats.totalCost));
    expect(toMinor(itemProf.stats.totalProfit)).toBe(toMinor(expectedProf.stats.totalProfit));
    expect(itemProf.rows).toEqual(expectedProf.items);
  });

  it('matches all 10 accounting & aging report tools in halalas', async () => {
    const resolved = resolveStoreRange({ from: '2026-03-01', to: '2026-03-31' }, { timezone: 'Asia/Riyadh' });
    const bounds = storeLedgerBounds(resolved);

    const isRes = await runTool(ctx, 'income_statement', { from: '2026-03-01', to: '2026-03-31' });
    const expIs = computeIncomeStatementView(accounts, journalEntries, bounds);
    expect(toMinor(isRes.salesRevenue)).toBe(toMinor(expIs.salesRevenue));
    expect(toMinor(isRes.costOfSales)).toBe(toMinor(expIs.costOfSales));
    expect(toMinor(isRes.netProfit)).toBe(toMinor(expIs.netProfit));

    const mpRes = await runTool(ctx, 'monthly_profits', { year: 2026, language: 'en' });
    const expMp = computeMonthlyProfits(accounts, journalEntries, 2026, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    expect(toMinor(mpRes.totalRevenue)).toBe(toMinor(expMp.totalRevenue));
    expect(toMinor(mpRes.totalProfit)).toBe(toMinor(expMp.totalProfit));

    const bsRes = await runTool(ctx, 'balance_sheet', { asOf: '2026-03-31' });
    const expBs = balanceSheet(accounts, journalEntries, '2026-03-31');
    expect(toMinor(bsRes.totalAssets)).toBe(toMinor(expBs.totalAssets));
    expect(toMinor(bsRes.totalLiabilities)).toBe(toMinor(expBs.totalLiabilities));
    expect(toMinor(bsRes.totalEquity)).toBe(toMinor(expBs.totalEquity));
    expect(bsRes.isBalanced).toBe(true);

    const tbRes = await runTool(ctx, 'trial_balance', { from: '2026-03-01', to: '2026-03-31' });
    const expTb = trialBalance(accounts, journalEntries, bounds);
    expect(toMinor(tbRes.totalDebit)).toBe(toMinor(expTb.totalDebit));
    expect(toMinor(tbRes.totalCredit)).toBe(toMinor(expTb.totalCredit));
    expect(tbRes.isBalanced).toBe(true);

    const glRes = await runTool(ctx, 'general_ledger', { accountCode: '1110', from: '2026-03-01', to: '2026-03-31' });
    const cashAcc = accounts.find((a) => a.code === '1110')!;
    const expGl = generalLedger(cashAcc, journalEntries, bounds);
    expect(toMinor(glRes.opening)).toBe(toMinor(expGl.opening));
    expect(toMinor(glRes.closing)).toBe(toMinor(expGl.closing));
    expect(glRes.rows).toEqual(expGl.rows);

    const vatRes = await runTool(ctx, 'vat_return', { from: '2026-03-01', to: '2026-03-31' });
    const expVat = vatReturnReport(journalEntries, bounds);
    expect(toMinor(vatRes.outputVat)).toBe(toMinor(expVat.outputVat));
    expect(toMinor(vatRes.netVatPayable)).toBe(toMinor(expVat.netVatPayable));

    const cfRes = await runTool(ctx, 'cash_flow', { from: '2026-03-01', to: '2026-03-31' });
    const expCf = cashFlowStatement(accounts, journalEntries, bounds);
    expect(toMinor(cfRes.operatingCash)).toBe(toMinor(expCf.operatingCash));
    expect(toMinor(cfRes.closingCash)).toBe(toMinor(expCf.closingCash));

    const arRes = await runTool(ctx, 'receivables_aging', { asOf: '2026-03-15' });
    const expAr = partyAgingReport(
      orders.map((o) => ({ id: o.id, partyId: o.customerId, date: o.createdAt, total: o.total, refunded: o.refunded?.total ?? 0, status: o.status, paymentMethod: o.paymentMethod })),
      customers.map((c) => ({ id: c.id, name: c.name, balance: c.balance })),
      '2026-03-15',
    );
    expect(toMinor(arRes.totals.total)).toBe(toMinor(expAr.totals.total));
    expect(arRes.rows).toEqual(expAr.rows);

    const apRes = await runTool(ctx, 'payables_aging', { asOf: '2026-03-15' });
    const expAp = partyAgingReport(
      purchases.map((p) => ({ id: p.id, partyId: p.supplierId, date: p.date, dueDate: p.dueDate, total: p.totalAmount, paymentMethod: p.paymentMethod })),
      suppliers.map((s) => ({ id: s.id, name: s.name, balance: s.balance })),
      '2026-03-15',
    );
    expect(toMinor(apRes.totals.total)).toBe(toMinor(expAp.totals.total));
    expect(apRes.rows).toEqual(expAp.rows);

    const stmtRes = await runTool(ctx, 'party_statement', { partyType: 'customer', partyId: 'cust-1' });
    const expStmt = partyStatement(journalEntries, 'customer', 'cust-1');
    const expBal = partyBalance(journalEntries, 'customer', 'cust-1');
    expect(toMinor(stmtRes.currentBalance)).toBe(toMinor(expBal));
    expect(stmtRes.rows).toHaveLength(expStmt.length);
    expect(stmtRes.party.phone).toBe('0501111111');
  });

  it('matches all 7 operational report tools and enforces scopes & module gating', async () => {
    const invStatus = await runTool(ctx, 'inventory_status', {});
    expect(invStatus.totalItems).toBe(3);
    expect(invStatus.outOfStockCount).toBe(1);
    expect(invStatus.lowStockCount).toBe(1);
    expect(toMinor(invStatus.totalValue)).toBe(toMinor(12 * 100 + 4 * 6));

    const shortages = await runTool(ctx, 'stock_shortages', {});
    const expShort = computeStockShortage(inventory, 'all');
    expect(shortages.outOfStockCount).toBe(expShort.outOfStock.length);
    expect(shortages.lowStockCount).toBe(expShort.lowStock.length);

    const batches = await runTool(ctx, 'expiring_batches', { withinDays: 366 });
    expect(batches.totalBatches).toBe(1);
    expect(batches.rows[0].batchNo).toBe('B-100');

    const treasury = await runTool(ctx, 'treasury_summary', { from: '2026-03-10', to: '2026-03-10' });
    expect(toMinor(treasury.totalIncome)).toBe(toMinor(55.2));
    expect(toMinor(treasury.totalExpense)).toBe(toMinor(20));
    expect(toMinor(treasury.netFlow)).toBe(toMinor(35.2));

    const shiftsRes = await runTool(ctx, 'shifts_report', { from: '2026-03-10', to: '2026-03-10' });
    expect(shiftsRes.shiftCount).toBe(1);
    expect(toMinor(shiftsRes.totals.totalSales)).toBe(toMinor(55.2));

    const hrRes = await runTool(ctx, 'hr_summary', { from: '2026-03-01', to: '2026-03-31' });
    expect(hrRes.headcount.active).toBe(1);
    expect(toMinor(hrRes.monthlyBaseSalaryTotal)).toBe(toMinor(4500));
    expect(toMinor(hrRes.loans.totalAmount)).toBe(toMinor(500));
    expect(toMinor(hrRes.payroll.totalNet)).toBe(toMinor(4500));
    expect(JSON.stringify(hrRes)).not.toContain('should-never-leak');

    const auditRes = await runTool(ctx, 'activity_log', { from: '2026-03-10', to: '2026-03-10' });
    expect(auditRes.rows).toHaveLength(1);
    expect(auditRes.rows[0].action).toBe('order.create');
    expect(auditRes.rows[0].changes.password).toBeUndefined();
    expect(auditRes.rows[0].ip).toBeUndefined();

    // Scope enforcement: without erp:contacts, party_statement omits phone/email/address
    const noContactsCtx = makeCtx(db, { scopes: new Set<TenantMcpScope>(['erp:read']) });
    const stmtNoContact = await runTool(noContactsCtx, 'party_statement', { partyType: 'customer', partyId: 'cust-1' });
    expect(stmtNoContact.party.phone).toBeUndefined();
    expect(stmtNoContact.party.email).toBeUndefined();

    // Module gating: disabled module throws MODULE_DISABLED
    const noPosCtx = makeCtx(db, { modules: new Set(['accounting']) });
    await expect(runTool(noPosCtx, 'sales_summary', {})).rejects.toThrow(/not enabled/);

    // Range > 366 days throws RANGE_TOO_LARGE
    await expect(
      runTool(ctx, 'sales_summary', { from: '2025-01-01', to: '2026-01-05' }),
    ).rejects.toThrow(/366/);
  });

  it('assigns Riyadh midnight boundary identically when process TZ=UTC', () => {
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `import { storeDateKey, storeHour } from './server/mcp/time.ts';
         const ts = '2026-03-10T22:30:00.000Z';
         console.log(JSON.stringify({ date: storeDateKey(ts, 'Asia/Riyadh'), hour: storeHour(ts, 'Asia/Riyadh') }));`,
      ],
      { env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8' },
    );
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout.trim())).toEqual({ date: '2026-03-11', hour: 1 });
  });

  it('enforces disabledResources on stock_balances, pos_reports, monthly_profits, customer_accounts, and supplier_accounts', async () => {
    const cases: Array<{ resource: string; tool: string; args: Record<string, unknown> }> = [
      { resource: 'stock_balances', tool: 'inventory_status', args: {} },
      { resource: 'pos_reports', tool: 'sales_summary', args: {} },
      { resource: 'monthly_profits', tool: 'monthly_profits', args: { year: 2026 } },
      { resource: 'customer_accounts', tool: 'receivables_aging', args: {} },
      { resource: 'supplier_accounts', tool: 'payables_aging', args: {} },
      { resource: 'customer_accounts', tool: 'party_statement', args: { partyType: 'customer', partyId: 'cust-1' } },
      { resource: 'supplier_accounts', tool: 'party_statement', args: { partyType: 'supplier', partyId: 'sup-1' } },
    ];
    for (const c of cases) {
      const restricted = makeCtx(db, { disabledResources: new Set([c.resource]) });
      await expect(runTool(restricted, c.tool, c.args)).rejects.toMatchObject({ code: 'RESOURCE_DISABLED' });
    }
  });
});

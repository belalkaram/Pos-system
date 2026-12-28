// Operational, inventory, treasury, shift, HR, and audit MCP report tools (7 tools from MCP_PLAN §6.3).
import * as z from 'zod/v4';
import { stripSecrets } from '../../../core/bridge/collections';
import {
  classifyStockLevel,
  computeStockShortage,
  effectiveMinStock,
  getItemQuantity,
} from '../../../services/inventoryShortage';
import { fromMinor, round2, toMinor } from '../../../services/money';
import type {
  AttendanceRecord,
  Employee,
  InventoryItem,
  Loan,
  Shift,
  TreasuryTransaction,
  Warehouse,
} from '../../../types';
import type { TenantMcpToolDef } from '../contracts';
import { storeDateKey } from '../time';
import {
  buildMeta,
  limitField,
  paginateRows,
  rangeInputFields,
  readBridgeCollection,
  readBridgeKv,
  readBridgePeriod,
  requireModule,
  resolveRangeFromInput,
} from './reportHelpers';

const SENSITIVE_AUDIT_KEYS = new Set([
  'password',
  'password_hash',
  'passwordhash',
  'pin',
  'pincode',
  'secret',
  'token',
  'client_secret',
]);

function sanitizeChanges(changes: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(changes)) {
    if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  return out;
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export const inventoryStatusTool: TenantMcpToolDef = {
  name: 'inventory_status',
  title: 'Inventory Status & Valuation',
  description:
    'Get current stock quantities, stock value, and low/out-of-stock counts across warehouses. حالة المخزون وقيمته الإجمالية.',
  inputSchema: z
    .object({
      warehouseId: z.string().min(1).max(120).optional().describe('Optional warehouse ID filter (defaults to all warehouses).'),
      lowStockOnly: z.boolean().optional().default(false).describe('Only return items at or below minimum stock level.'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'inventory', 'stock_balances');
    const warehouseFilter = input.warehouseId ?? 'all';

    const { inventory, warehouses } = await ctx.runReadOnly(async (q) => ({
      inventory: await readBridgeCollection<InventoryItem>(q, 'inventory'),
      warehouses: await readBridgeCollection<Warehouse>(q, 'warehouses'),
    }));

    let totalValueMinor = 0;
    let outOfStockCount = 0;
    let lowStockCount = 0;

    const rows = inventory.map((item) => {
      const quantity = getItemQuantity(item, warehouseFilter);
      const minStock = effectiveMinStock(item);
      const status = classifyStockLevel(quantity, minStock);
      if (status === 'out') outOfStockCount += 1;
      else if (status === 'low') lowStockCount += 1;

      const unitCostMinor = toMinor(item.costPerUnit || 0);
      const valueMinor = Math.round(quantity * unitCostMinor);
      totalValueMinor += valueMinor;

      return {
        id: item.id,
        nameAr: item.nameAr,
        nameEn: item.nameEn,
        unit: item.unit,
        quantity,
        minStock,
        status,
        unitCost: fromMinor(unitCostMinor),
        stockValue: fromMinor(valueMinor),
      };
    });

    const filtered = input.lowStockOnly ? rows.filter((r) => r.status !== 'ok') : rows;
    const paged = paginateRows(filtered, input.limit);

    return {
      data: {
        meta: buildMeta(ctx, { truncated: paged.truncated, rowCount: paged.rows.length }),
        warehouseId: warehouseFilter,
        warehouses: warehouses.map((w) => ({ id: w.id, name: w.name })),
        totalItems: inventory.length,
        outOfStockCount,
        lowStockCount,
        totalValue: fromMinor(totalValueMinor),
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const stockShortagesTool: TenantMcpToolDef = {
  name: 'stock_shortages',
  title: 'Stock Shortages',
  description:
    'List items that are out of stock or below minimum stock level. نواقص المخزون والأصناف التي قاربت على النفاد.',
  inputSchema: z
    .object({
      warehouseId: z.string().min(1).max(120).optional().describe('Optional warehouse ID filter (defaults to all).'),
      status: z.enum(['all', 'out', 'low']).optional().default('all').describe('Filter by shortage status.'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'inventory', 'stock_shortage');
    const warehouseFilter = input.warehouseId ?? 'all';
    const inventory = await ctx.runReadOnly((q) => readBridgeCollection<InventoryItem>(q, 'inventory'));

    const summary = computeStockShortage(inventory, warehouseFilter);
    const selected =
      input.status === 'out' ? summary.outOfStock : input.status === 'low' ? summary.lowStock : summary.items;

    const mapped = selected.map((s) => ({
      id: s.item.id,
      nameAr: s.item.nameAr,
      nameEn: s.item.nameEn,
      unit: s.item.unit,
      quantity: s.quantity,
      minStock: s.minStock,
      status: s.status,
      deficit: Math.max(0, round2(s.minStock - s.quantity)),
    }));
    const paged = paginateRows(mapped, input.limit);

    return {
      data: {
        meta: buildMeta(ctx, { truncated: paged.truncated, rowCount: paged.rows.length }),
        totalItems: summary.totalItems,
        outOfStockCount: summary.outOfStock.length,
        lowStockCount: summary.lowStock.length,
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const expiringBatchesTool: TenantMcpToolDef = {
  name: 'expiring_batches',
  title: 'Expiring & Expired Batches',
  description:
    'List product batches expiring within N days (or already expired) from the batches table. الدفعات القريبة من انتهاء الصلاحية أو المنتهية.',
  inputSchema: z
    .object({
      withinDays: z.number().int().min(0).max(366).optional().default(30).describe('Lookahead window in days (0-366, default 30).'),
      includeExpired: z.boolean().optional().default(true).describe('Include already-expired batches (default true).'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'expiry', 'batches');
    const today = storeDateKey(new Date(), ctx.store.timezone);
    const cutoff = addDaysYmd(today, input.withinDays);

    interface BatchRow {
      id: string;
      item_id: string;
      item_bridge_id: string;
      name_ar: string;
      name_en: string | null;
      batch_no: string | null;
      expires_on: string;
      received_on: string | null;
      quantity: string | number;
      notes: string | null;
    }

    const rows = await ctx.runReadOnly(async (q) => {
      const params: unknown[] = [cutoff];
      const minClause = input.includeExpired ? '' : 'AND b.expires_on >= $2';
      if (!input.includeExpired) params.push(today);
      const res = await q.query<BatchRow>(
        `SELECT b.id::text, b.item_id::text, COALESCE(i.bridge_id, i.id::text) AS item_bridge_id,
                i.name_ar, i.name_en, b.batch_no, b.expires_on, b.received_on, b.quantity, b.notes
         FROM batches b
         JOIN items i ON i.id = b.item_id
         WHERE b.deleted_at IS NULL AND b.quantity > 0 AND b.expires_on <= $1 ${minClause}
         ORDER BY b.expires_on ASC, b.id ASC`,
        params,
      );
      return res.rows;
    });

    const mapped = rows.map((r) => ({
      id: r.id,
      itemId: r.item_bridge_id,
      nameAr: r.name_ar,
      nameEn: r.name_en ?? '',
      batchNo: r.batch_no,
      expiresOn: r.expires_on,
      receivedOn: r.received_on,
      quantity: Number(r.quantity),
      expired: r.expires_on < today,
      notes: r.notes,
    }));

    const paged = paginateRows(mapped, input.limit);
    return {
      data: {
        meta: buildMeta(ctx, { truncated: paged.truncated, rowCount: paged.rows.length }),
        asOf: today,
        cutoffDate: cutoff,
        totalBatches: paged.total,
        expiredCount: mapped.filter((b) => b.expired).length,
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const treasurySummaryTool: TenantMcpToolDef = {
  name: 'treasury_summary',
  title: 'Treasury & Cash Summary',
  description:
    'Summarize treasury income, expenses, net flow, and breakdown by category and payment method for a date range. ملخص الخزينة والمقبوضات والمدفوعات.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      paymentMethod: z.enum(['all', 'cash', 'bank']).optional().default('all').describe('Filter by cash or bank.'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'treasury', 'treasury');
    const resolved = resolveRangeFromInput(ctx, input, 'this_month');
    const tz = ctx.store.timezone;

    const allTx = await ctx.runReadOnly((q) => readBridgePeriod<TreasuryTransaction>(q, 'treasury', resolved));
    const filtered = allTx.filter((tx) => {
      const d = storeDateKey(tx.date, tz);
      if (d < resolved.fromDate || d > resolved.toDate) return false;
      const pm = tx.paymentMethod ?? 'cash';
      if (input.paymentMethod !== 'all' && pm !== input.paymentMethod) return false;
      return true;
    });

    let incomeMinor = 0;
    let expenseMinor = 0;
    let cashNetMinor = 0;
    let bankNetMinor = 0;
    const byCategory = new Map<string, { incomeMinor: number; expenseMinor: number }>();

    for (const tx of filtered) {
      const amtMinor = toMinor(tx.amount || 0);
      const pm = tx.paymentMethod ?? 'cash';
      const cat = tx.category || 'other';
      const catAcc = byCategory.get(cat) ?? { incomeMinor: 0, expenseMinor: 0 };

      if (tx.type === 'income') {
        incomeMinor += amtMinor;
        catAcc.incomeMinor += amtMinor;
        if (pm === 'bank') bankNetMinor += amtMinor;
        else cashNetMinor += amtMinor;
      } else {
        expenseMinor += amtMinor;
        catAcc.expenseMinor += amtMinor;
        if (pm === 'bank') bankNetMinor -= amtMinor;
        else cashNetMinor -= amtMinor;
      }
      byCategory.set(cat, catAcc);
    }

    const sortedTx = [...filtered].sort((a, b) => b.date.localeCompare(a.date));
    const paged = paginateRows(
      sortedTx.map((tx) => ({
        id: tx.id,
        date: tx.date,
        type: tx.type,
        category: tx.category,
        paymentMethod: tx.paymentMethod ?? 'cash',
        amount: fromMinor(toMinor(tx.amount || 0)),
        description: tx.description,
      })),
      input.limit,
    );

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated: paged.truncated, rowCount: paged.rows.length }),
        totalIncome: fromMinor(incomeMinor),
        totalExpense: fromMinor(expenseMinor),
        netFlow: fromMinor(incomeMinor - expenseMinor),
        cashNet: fromMinor(cashNetMinor),
        bankNet: fromMinor(bankNetMinor),
        byCategory: [...byCategory.entries()].map(([category, v]) => ({
          category,
          income: fromMinor(v.incomeMinor),
          expense: fromMinor(v.expenseMinor),
          net: fromMinor(v.incomeMinor - v.expenseMinor),
        })),
        transactionCount: paged.total,
        transactions: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const shiftsReportTool: TenantMcpToolDef = {
  name: 'shifts_report',
  title: 'POS Shifts Report',
  description:
    'Summarize POS cashier shifts (sales, cash/card/credit, refunds, expenses, cash variance) for a date range. تقرير الورديات والعجز والزيادة.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      status: z.enum(['all', 'open', 'closed']).optional().default('all').describe('Filter by shift status.'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'pos', 'shifts');
    const resolved = resolveRangeFromInput(ctx, input, 'last_7_days');
    const tz = ctx.store.timezone;

    const shifts = await ctx.runReadOnly((q) => readBridgePeriod<Shift>(q, 'shiftHistory', resolved));
    const filtered = shifts.filter((s) => {
      const d = storeDateKey(s.startTime, tz);
      if (d < resolved.fromDate || d > resolved.toDate) return false;
      if (input.status !== 'all' && s.status !== input.status) return false;
      return true;
    });

    let totalSalesMinor = 0;
    let cashSalesMinor = 0;
    let cardSalesMinor = 0;
    let creditSalesMinor = 0;
    let cashRefundsMinor = 0;
    let cashExpensesMinor = 0;
    let varianceMinor = 0;

    for (const s of filtered) {
      totalSalesMinor += toMinor(s.totalSales || 0);
      cashSalesMinor += toMinor(s.cashSales || 0);
      cardSalesMinor += toMinor(s.cardSales || 0);
      creditSalesMinor += toMinor(s.creditSales || 0);
      cashRefundsMinor += toMinor(s.cashRefunds || 0);
      cashExpensesMinor += toMinor(s.cashExpenses || 0);
      varianceMinor += toMinor(s.variance || 0);
    }

    const sorted = [...filtered].sort((a, b) => b.startTime.localeCompare(a.startTime));
    const paged = paginateRows(
      sorted.map((s) => ({
        id: s.id,
        userName: s.userName,
        status: s.status,
        startTime: s.startTime,
        endTime: s.endTime ?? null,
        startBalance: fromMinor(toMinor(s.startBalance || 0)),
        endBalance: s.endBalance !== undefined ? fromMinor(toMinor(s.endBalance)) : null,
        expectedBalance: s.expectedBalance !== undefined ? fromMinor(toMinor(s.expectedBalance)) : null,
        totalSales: fromMinor(toMinor(s.totalSales || 0)),
        variance: fromMinor(toMinor(s.variance || 0)),
      })),
      input.limit,
    );

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated: paged.truncated, rowCount: paged.rows.length }),
        shiftCount: filtered.length,
        totals: {
          totalSales: fromMinor(totalSalesMinor),
          cashSales: fromMinor(cashSalesMinor),
          cardSales: fromMinor(cardSalesMinor),
          creditSales: fromMinor(creditSalesMinor),
          cashRefunds: fromMinor(cashRefundsMinor),
          cashExpenses: fromMinor(cashExpensesMinor),
          variance: fromMinor(varianceMinor),
        },
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const hrSummaryTool: TenantMcpToolDef = {
  name: 'hr_summary',
  title: 'HR & Payroll Summary',
  description:
    'Summarize employees, active headcount, base salaries, attendance, loans, and payroll records (requires erp:hr scope). ملخص الموارد البشرية والرواتب والحضور والسلف.',
  requiredScopes: ['erp:hr'],
  inputSchema: z
    .object({
      ...rangeInputFields,
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'hr');
    const resolved = resolveRangeFromInput(ctx, input, 'this_month');
    const tz = ctx.store.timezone;

    const { employees, attendance, loans, payroll } = await ctx.runReadOnly(async (q) => ({
      employees: (await readBridgeCollection<Employee>(q, 'employees')).map((e) => stripSecrets(e)),
      attendance: await readBridgePeriod<AttendanceRecord>(q, 'attendance', resolved),
      loans: await readBridgeCollection<Loan>(q, 'loans'),
      payroll: await readBridgeKv<Array<{ totalNet?: number; netSalary?: number; date?: string; month?: string }>>(
        q,
        'payroll_records',
      ),
    }));

    const activeEmployees = employees.filter((e) => e.status === 'active');
    const baseSalaryMinor = activeEmployees.reduce((s, e) => s + toMinor(e.baseSalary || 0), 0);

    const attInRange = attendance.filter((a) => {
      const d = storeDateKey(a.date, tz);
      return d >= resolved.fromDate && d <= resolved.toDate;
    });
    const presentCount = attInRange.filter((a) => a.status === 'present').length;
    const absentCount = attInRange.filter((a) => a.status === 'absent').length;
    const lateCount = attInRange.filter((a) => a.status === 'late').length;
    const totalHours = round2(attInRange.reduce((s, a) => s + (a.hoursWorked || 0), 0));

    const loansInRange = loans.filter((l) => {
      const d = storeDateKey(l.date, tz);
      return d >= resolved.fromDate && d <= resolved.toDate;
    });
    const loansMinor = loansInRange.reduce((s, l) => s + toMinor(l.amount || 0), 0);

    const payrollList = Array.isArray(payroll) ? payroll : [];
    const payrollInRange = payrollList.filter((p) => {
      if (p.date) {
        const d = storeDateKey(p.date, tz);
        return d >= resolved.fromDate && d <= resolved.toDate;
      }
      if (p.month) {
        return p.month >= resolved.fromDate.slice(0, 7) && p.month <= resolved.toDate.slice(0, 7);
      }
      return true;
    });
    const payrollNetMinor = payrollInRange.reduce((s, p) => s + toMinor(p.totalNet ?? p.netSalary ?? 0), 0);

    const pagedEmployees = paginateRows(
      employees.map((e) => ({
        id: e.id,
        nameAr: e.nameAr,
        nameEn: e.nameEn,
        role: e.role,
        status: e.status,
        baseSalary: fromMinor(toMinor(e.baseSalary || 0)),
      })),
      input.limit,
    );

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated: pagedEmployees.truncated, rowCount: pagedEmployees.rows.length }),
        headcount: {
          total: employees.length,
          active: activeEmployees.length,
          inactive: employees.length - activeEmployees.length,
        },
        monthlyBaseSalaryTotal: fromMinor(baseSalaryMinor),
        attendance: {
          records: attInRange.length,
          present: presentCount,
          absent: absentCount,
          late: lateCount,
          totalHours,
        },
        loans: {
          count: loansInRange.length,
          totalAmount: fromMinor(loansMinor),
        },
        payroll: {
          records: payrollInRange.length,
          totalNet: fromMinor(payrollNetMinor),
        },
        employees: pagedEmployees.rows,
      },
      rowCount: pagedEmployees.rows.length,
    };
  },
};

export const activityLogTool: TenantMcpToolDef = {
  name: 'activity_log',
  title: 'Activity & Audit Log',
  description:
    'Read recent store audit log entries (user actions, resources, timestamps) for a date range. سجل النشاط والمراجعة.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      action: z.string().max(100).optional().describe('Optional filter by action name.'),
      resource: z.string().max(100).optional().describe('Optional filter by resource name.'),
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'settings', 'audit_log');
    const resolved = resolveRangeFromInput(ctx, input, 'last_7_days');

    interface AuditRow {
      id: string | number;
      at: string | Date;
      user_id: string | null;
      action: string;
      resource: string | null;
      record_id: string | null;
      changes: Record<string, unknown> | null;
    }

    const rows = await ctx.runReadOnly(async (q) => {
      const clauses = ['at >= $1::timestamptz', 'at <= $2::timestamptz'];
      const params: unknown[] = [resolved.range.from!.toISOString(), resolved.range.to!.toISOString()];
      if (input.action) {
        params.push(input.action);
        clauses.push(`action = $${params.length}`);
      }
      if (input.resource) {
        params.push(input.resource);
        clauses.push(`resource = $${params.length}`);
      }
      params.push(input.limit + 1);
      const res = await q.query<AuditRow>(
        `SELECT id::text, at, user_id::text, action, resource, record_id, changes
         FROM audit_log
         WHERE ${clauses.join(' AND ')}
         ORDER BY at DESC, id DESC
         LIMIT $${params.length}`,
        params,
      );
      return res.rows;
    });

    const truncated = rows.length > input.limit;
    const sliced = rows.slice(0, input.limit).map((r) => ({
      id: String(r.id),
      at: r.at instanceof Date ? r.at.toISOString() : String(r.at),
      userId: r.user_id,
      action: r.action,
      resource: r.resource,
      recordId: r.record_id,
      changes: sanitizeChanges(r.changes),
    }));

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated, rowCount: sliced.length }),
        rows: sliced,
      },
      rowCount: sliced.length,
    };
  },
};

export const OPS_REPORT_TOOLS: readonly TenantMcpToolDef[] = [
  inventoryStatusTool,
  stockShortagesTool,
  expiringBatchesTool,
  treasurySummaryTool,
  shiftsReportTool,
  hrSummaryTool,
  activityLogTool,
];

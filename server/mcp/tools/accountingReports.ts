// Financial & accounting MCP report tools (10 tools from MCP_PLAN §6.3).
import * as z from 'zod/v4';
import { dateOnly, type JournalEntry } from '../../../services/accounting/journal';
import { partyBalance, partyStatement } from '../../../services/accounting/ledger';
import {
  computeIncomeStatementView,
  computeMonthlyProfits,
} from '../../../services/accounting/monthlyProfits';
import {
  type AgingDoc,
  type AgingParty,
  balanceSheet,
  cashFlowStatement,
  generalLedger,
  partyAgingReport,
  trialBalance,
  vatReturnReport,
} from '../../../services/accounting/reports';
import { fromMinor, toMinor } from '../../../services/money';
import type { PurchaseDoc } from '../../../services/business';
import type { Customer, Order, Purchase, Supplier } from '../../../types';
import { readAllJournalEntries } from '../../bridge/journalEntries';
import { readAll } from '../../bridge/typedCollections';
import type { TenantMcpToolDef } from '../contracts';
import { storeDateKey, storeLedgerBounds } from '../time';
import {
  buildMeta,
  languageField,
  limitField,
  paginateRows,
  rangeInputFields,
  readBridgeCollection,
  readChartOfAccounts,
  requireModule,
  resolveRangeFromInput,
} from './reportHelpers';
import { McpToolUserError } from '../contracts';

const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const ymdField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .describe('As-of date (YYYY-MM-DD) in store timezone. Defaults to today.');

export const incomeStatementTool: TenantMcpToolDef = {
  name: 'income_statement',
  title: 'Income Statement (P&L)',
  description:
    'Generate the Profit & Loss / Income Statement from posted journal entries for a date range. قائمة الدخل والأرباح والخسائر.',
  inputSchema: z.object({ ...rangeInputFields }).strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'accounting', 'income_statement');
    const resolved = resolveRangeFromInput(ctx, input, 'this_month');
    const bounds = storeLedgerBounds(resolved);

    const { accounts, entries } = await ctx.runReadOnly(async (q) => ({
      accounts: await readChartOfAccounts(q),
      entries: (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    }));

    const view = computeIncomeStatementView(accounts, entries, bounds);
    return {
      data: {
        meta: buildMeta(ctx, { range: resolved }),
        ...view,
      },
      rowCount: view.revenueLines.length + view.expenseLines.length,
    };
  },
};

export const monthlyProfitsTool: TenantMcpToolDef = {
  name: 'monthly_profits',
  title: 'Monthly Profits',
  description:
    'Get 12-month breakdown of revenue, COGS, operating expenses, and net profit for a calendar year. الأرباح الشهرية على مدار السنة.',
  inputSchema: z
    .object({
      year: z.number().int().min(2000).max(2100).optional().describe('Calendar year (defaults to current year in store timezone).'),
      language: languageField,
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'accounting', 'monthly_profits');
    const year = input.year ?? Number(storeDateKey(new Date(), ctx.store.timezone).slice(0, 4));
    const labels = input.language === 'ar' ? MONTHS_AR : MONTHS_EN;

    const { accounts, entries } = await ctx.runReadOnly(async (q) => ({
      accounts: await readChartOfAccounts(q),
      entries: (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    }));

    const summary = computeMonthlyProfits(accounts, entries, year, labels);
    return {
      data: {
        meta: buildMeta(ctx, { rowCount: summary.monthlyData.length }),
        year,
        ...summary,
      },
      rowCount: summary.monthlyData.length,
    };
  },
};

export const balanceSheetTool: TenantMcpToolDef = {
  name: 'balance_sheet',
  title: 'Balance Sheet',
  description:
    'Generate the Balance Sheet (Assets, Liabilities, Equity, and current earnings) as of a date. الميزانية العمومية (الأصول والخصوم وحقوق الملكية).',
  inputSchema: z.object({ asOf: ymdField }).strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'accounting', 'balance_sheet');
    const asOf = input.asOf ?? storeDateKey(new Date(), ctx.store.timezone);

    const { accounts, entries } = await ctx.runReadOnly(async (q) => ({
      accounts: await readChartOfAccounts(q),
      entries: (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    }));

    const report = balanceSheet(accounts, entries, asOf);
    return {
      data: {
        meta: buildMeta(ctx),
        asOf,
        ...report,
      },
      rowCount: report.assets.length + report.liabilities.length + report.equity.length,
    };
  },
};

export const trialBalanceTool: TenantMcpToolDef = {
  name: 'trial_balance',
  title: 'Trial Balance',
  description:
    'Generate the Trial Balance from posted journal entries (all-time or for a date range). ميزان المراجعة.',
  inputSchema: z.object({ ...rangeInputFields }).strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'accounting', 'trial_balance');
    const hasRange = Boolean(input.preset || input.from || input.to);
    const resolved = hasRange ? resolveRangeFromInput(ctx, input, 'this_month') : undefined;
    const bounds: { from?: string; to?: string } = resolved ? storeLedgerBounds(resolved) : {};

    const { accounts, entries } = await ctx.runReadOnly(async (q) => ({
      accounts: await readChartOfAccounts(q),
      entries: (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    }));

    const report = trialBalance(accounts, entries, bounds);
    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, rowCount: report.rows.length }),
        ...report,
      },
      rowCount: report.rows.length,
    };
  },
};

export const generalLedgerTool: TenantMcpToolDef = {
  name: 'general_ledger',
  title: 'General Ledger',
  description:
    'Get general ledger transactions with opening, running, and closing balances for a specific account code. دفتر الأستاذ العام لحساب محدد.',
  inputSchema: z
    .object({
      accountCode: z.string().min(1).max(40).describe('Account code from the chart of accounts (e.g. 1110, 1130, 4100).'),
      ...rangeInputFields,
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'accounting', 'general_ledger');
    const hasRange = Boolean(input.preset || input.from || input.to);
    const resolved = hasRange ? resolveRangeFromInput(ctx, input, 'this_month') : undefined;
    const bounds: { from?: string; to?: string } = resolved ? storeLedgerBounds(resolved) : {};

    const { accounts, entries } = await ctx.runReadOnly(async (q) => ({
      accounts: await readChartOfAccounts(q),
      entries: (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    }));

    const account = accounts.find((a) => a.code === input.accountCode);
    if (!account) {
      throw new McpToolUserError(
        'ACCOUNT_NOT_FOUND',
        `Account code "${input.accountCode}" was not found in the chart of accounts.`,
        'Check the account code (e.g. 1110 for Cash, 1120 for Bank, 4100 for Sales).',
      );
    }

    const report = generalLedger(account, entries, bounds);
    const paged = paginateRows(report.rows, input.limit);
    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated: paged.truncated, rowCount: paged.rows.length }),
        account: { code: account.code, nameAr: account.nameAr, nameEn: account.nameEn, type: account.type },
        opening: report.opening,
        closing: report.closing,
        totalRows: paged.total,
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const vatReturnTool: TenantMcpToolDef = {
  name: 'vat_return',
  title: 'VAT Return (ZATCA)',
  description:
    'Generate ZATCA-style VAT return summary (output VAT, input VAT, net VAT payable) from posted journal entries. إقرار ضريبة القيمة المضافة.',
  inputSchema: z.object({ ...rangeInputFields }).strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'accounting');
    const resolved = resolveRangeFromInput(ctx, input, 'this_month');
    const bounds = storeLedgerBounds(resolved);

    const entries = await ctx.runReadOnly(
      async (q) => (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    );

    const report = vatReturnReport(entries, bounds);
    return {
      data: {
        meta: buildMeta(ctx, { range: resolved }),
        ...report,
      },
      rowCount: 1,
    };
  },
};

export const cashFlowTool: TenantMcpToolDef = {
  name: 'cash_flow',
  title: 'Cash Flow Statement',
  description:
    'Generate direct Cash Flow statement (operating, investing, financing) over cash & bank accounts. قائمة التدفقات النقدية.',
  inputSchema: z
    .object({
      ...rangeInputFields,
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'accounting');
    const resolved = resolveRangeFromInput(ctx, input, 'this_month');
    const bounds = storeLedgerBounds(resolved);

    const { accounts, entries } = await ctx.runReadOnly(async (q) => ({
      accounts: await readChartOfAccounts(q),
      entries: (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    }));

    const report = cashFlowStatement(accounts, entries, bounds);
    const op = paginateRows(report.operatingLines, input.limit);
    const inv = paginateRows(report.investingLines, input.limit);
    const fin = paginateRows(report.financingLines, input.limit);
    const truncated = op.truncated || inv.truncated || fin.truncated;
    const rowCount = op.rows.length + inv.rows.length + fin.rows.length;

    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated, rowCount }),
        openingCash: report.openingCash,
        closingCash: report.closingCash,
        netCashChange: report.netCashChange,
        operatingCash: report.operatingCash,
        investingCash: report.investingCash,
        financingCash: report.financingCash,
        operatingLines: op.rows,
        investingLines: inv.rows,
        financingLines: fin.rows,
      },
      rowCount,
    };
  },
};

export const receivablesAgingTool: TenantMcpToolDef = {
  name: 'receivables_aging',
  title: 'Accounts Receivable Aging',
  description:
    'Get customer receivables aging buckets (current, 31-60, 61-90, >90 days) using FIFO allocation. أعمار ذمم العملاء (المدينون).',
  inputSchema: z
    .object({
      asOf: ymdField,
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'customers', 'customer_accounts');
    const asOf = input.asOf ?? storeDateKey(new Date(), ctx.store.timezone);

    const { customers, orders } = await ctx.runReadOnly(async (q) => ({
      customers: (await readAll(q, 'customers')).map((r) => r.data as unknown as Customer),
      orders: await readBridgeCollection<Order>(q, 'orders'),
    }));

    const docs: AgingDoc[] = orders.map((o) => ({
      id: o.id,
      partyId: o.customerId,
      date: o.createdAt,
      total: o.total,
      refunded: (o as unknown as { refunded?: { total?: number } }).refunded?.total ?? 0,
      status: o.status,
      paymentMethod: o.paymentMethod,
    }));
    const parties: AgingParty[] = customers.map((c) => ({
      id: c.id,
      name: c.name,
      balance: c.balance ?? 0,
    }));

    const report = partyAgingReport(docs, parties, asOf);
    const paged = paginateRows(report.rows, input.limit);
    return {
      data: {
        meta: buildMeta(ctx, { truncated: paged.truncated, rowCount: paged.rows.length }),
        asOf: report.asOf,
        totals: report.totals,
        totalParties: paged.total,
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const payablesAgingTool: TenantMcpToolDef = {
  name: 'payables_aging',
  title: 'Accounts Payable Aging',
  description:
    'Get supplier payables aging buckets (current, 31-60, 61-90, >90 days) using FIFO allocation. أعمار ذمم الموردين (الدائنون).',
  inputSchema: z
    .object({
      asOf: ymdField,
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(ctx, 'suppliers', 'supplier_accounts');
    const asOf = input.asOf ?? storeDateKey(new Date(), ctx.store.timezone);

    const { suppliers, purchases } = await ctx.runReadOnly(async (q) => ({
      suppliers: (await readAll(q, 'suppliers')).map((r) => r.data as unknown as Supplier),
      purchases: await readBridgeCollection<Purchase>(q, 'purchases'),
    }));

    const docs: AgingDoc[] = purchases.map((p) => ({
      id: p.id,
      partyId: p.supplierId,
      date: p.date,
      dueDate: p.dueDate,
      total: p.totalAmount,
      refunded: (p as PurchaseDoc).refunded ?? 0,
      status: (p as PurchaseDoc).status,
      paymentMethod: p.paymentMethod,
    }));
    const parties: AgingParty[] = suppliers.map((s) => ({
      id: s.id,
      name: s.name,
      balance: s.balance ?? 0,
    }));

    const report = partyAgingReport(docs, parties, asOf);
    const paged = paginateRows(report.rows, input.limit);
    return {
      data: {
        meta: buildMeta(ctx, { truncated: paged.truncated, rowCount: paged.rows.length }),
        asOf: report.asOf,
        totals: report.totals,
        totalParties: paged.total,
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const partyStatementTool: TenantMcpToolDef = {
  name: 'party_statement',
  title: 'Customer / Supplier Statement',
  description:
    'Get account statement (debit, credit, balance) for a specific customer or supplier from posted journal entries. كشف حساب عميل أو مورد.',
  inputSchema: z
    .object({
      partyType: z.enum(['customer', 'supplier']).describe('Party type: customer or supplier.'),
      partyId: z.string().min(1).max(120).describe('Customer or supplier ID.'),
      ...rangeInputFields,
      limit: limitField(50),
    })
    .strict(),
  handler: async (ctx, input) => {
    requireModule(
      ctx,
      input.partyType === 'customer' ? 'customers' : 'suppliers',
      input.partyType === 'customer' ? 'customer_accounts' : 'supplier_accounts',
    );
    const hasRange = Boolean(input.preset || input.from || input.to);
    const resolved = hasRange ? resolveRangeFromInput(ctx, input, 'this_month') : undefined;
    const bounds: { from?: string; to?: string } = resolved ? storeLedgerBounds(resolved) : {};

    const collection = input.partyType === 'customer' ? 'customers' : 'suppliers';
    const { partyRows, entries } = await ctx.runReadOnly(async (q) => ({
      partyRows: await readAll(q, collection, [input.partyId]),
      entries: (await readAllJournalEntries(q)) as unknown as JournalEntry[],
    }));

    if (!partyRows.length) {
      throw new McpToolUserError(
        'PARTY_NOT_FOUND',
        `${input.partyType === 'customer' ? 'Customer' : 'Supplier'} "${input.partyId}" was not found.`,
      );
    }

    const rawParty = partyRows[0].data as Record<string, unknown>;
    const includeContacts = ctx.scopes.has('erp:contacts');
    const partySummary: Record<string, unknown> = {
      id: rawParty.id,
      name: rawParty.name,
      ...(includeContacts
        ? {
            phone: rawParty.phone ?? null,
            email: rawParty.email ?? null,
            address: rawParty.address ?? null,
          }
        : {}),
    };

    const allRows = partyStatement(entries, input.partyType, input.partyId);
    const currentBalance = partyBalance(entries, input.partyType, input.partyId);

    let openingMinor = 0;
    const filtered = allRows.filter((row) => {
      const d = dateOnly(row.date);
      if (bounds.from && d < bounds.from) {
        openingMinor += toMinor(row.debit) - toMinor(row.credit);
        return false;
      }
      if (bounds.to && d > bounds.to) return false;
      return true;
    });

    let runningMinor = openingMinor;
    const withBalance = filtered.map((row) => {
      runningMinor += toMinor(row.debit) - toMinor(row.credit);
      return {
        ...row,
        balance: fromMinor(runningMinor),
      };
    });

    const paged = paginateRows(withBalance, input.limit);
    return {
      data: {
        meta: buildMeta(ctx, { range: resolved, truncated: paged.truncated, rowCount: paged.rows.length }),
        partyType: input.partyType,
        party: partySummary,
        openingBalance: fromMinor(openingMinor),
        closingBalance: fromMinor(runningMinor),
        currentBalance,
        totalRows: paged.total,
        rows: paged.rows,
      },
      rowCount: paged.rows.length,
    };
  },
};

export const ACCOUNTING_REPORT_TOOLS: readonly TenantMcpToolDef[] = [
  incomeStatementTool,
  monthlyProfitsTool,
  balanceSheetTool,
  trialBalanceTool,
  generalLedgerTool,
  vatReturnTool,
  cashFlowTool,
  receivablesAgingTool,
  payablesAgingTool,
  partyStatementTool,
];

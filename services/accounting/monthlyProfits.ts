import { incomeStatement } from './reports';
import { ACC, type Account } from './chart';
import type { JournalEntry } from './journal';
import { fromMinor, toMinor } from '../money';

export interface IncomeStatementViewData {
  revenueLines: ReturnType<typeof incomeStatement>['revenue'];
  salesRevenue: number;
  costOfSales: number;
  grossProfit: number;
  grossMargin: number;
  expenseLines: ReturnType<typeof incomeStatement>['expenses'];
  operatingExpenses: number;
  netProfit: number;
  netMargin: number;
}

export function computeIncomeStatementView(
  accounts: Account[],
  entries: JournalEntry[],
  dateRange: { from: string; to: string },
): IncomeStatementViewData {
  const r = incomeStatement(accounts, entries, dateRange);
  const salesRevenue = r.totalRevenue;
  const costOfSales = fromMinor(
    r.expenses
      .filter((l) => l.code === ACC.COGS)
      .reduce((s, l) => s + toMinor(l.amount), 0),
  );
  const grossProfit = r.grossProfit;
  const operatingExpenses = fromMinor(toMinor(r.totalExpenses) - toMinor(costOfSales));
  const netProfit = r.netIncome;
  return {
    revenueLines: r.revenue,
    salesRevenue,
    costOfSales,
    grossProfit,
    grossMargin: salesRevenue > 0 ? (grossProfit / salesRevenue) * 100 : 0,
    expenseLines: r.expenses.filter((l) => l.code !== ACC.COGS),
    operatingExpenses,
    netProfit,
    netMargin: salesRevenue > 0 ? (netProfit / salesRevenue) * 100 : 0,
  };
}

export interface MonthlyProfitRow {
  month: string;
  revenue: number;
  cogs: number;
  operatingExpenses: number;
  profit: number;
}

export interface MonthlyProfitsSummary {
  monthlyData: MonthlyProfitRow[];
  totalRevenue: number;
  totalCogs: number;
  totalOperatingExpenses: number;
  totalProfit: number;
}

export function computeMonthlyProfits(
  accounts: Account[],
  entries: JournalEntry[],
  selectedYear: number,
  monthLabels: readonly string[],
): MonthlyProfitsSummary {
  const monthlyData: MonthlyProfitRow[] = monthLabels.map((month, index) => {
    const monthStr = String(index + 1).padStart(2, '0');
    const lastDay = new Date(selectedYear, index + 1, 0).getDate();
    const from = `${selectedYear}-${monthStr}-01`;
    const to = `${selectedYear}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
    const stmt = incomeStatement(accounts, entries, { from, to });
    const cogsMinor = stmt.expenses
      .filter((l) => l.code === ACC.COGS)
      .reduce((s, l) => s + toMinor(l.amount), 0);
    const operatingExpensesMinor = toMinor(stmt.totalExpenses) - cogsMinor;
    return {
      month,
      revenue: stmt.totalRevenue,
      cogs: fromMinor(cogsMinor),
      operatingExpenses: fromMinor(operatingExpensesMinor),
      profit: stmt.netIncome,
    };
  });

  return {
    monthlyData,
    totalRevenue: fromMinor(monthlyData.reduce((sum, m) => sum + toMinor(m.revenue), 0)),
    totalCogs: fromMinor(monthlyData.reduce((sum, m) => sum + toMinor(m.cogs), 0)),
    totalOperatingExpenses: fromMinor(
      monthlyData.reduce((sum, m) => sum + toMinor(m.operatingExpenses), 0),
    ),
    totalProfit: fromMinor(monthlyData.reduce((sum, m) => sum + toMinor(m.profit), 0)),
  };
}

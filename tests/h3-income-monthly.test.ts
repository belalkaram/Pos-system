import { describe, it, expect } from 'vitest';
import { computeIncomeStatementView, computeMonthlyProfits } from '../services/accounting/monthlyProfits';
import { incomeStatement } from '../services/accounting/reports';
import { ACC, buildDefaultChart } from '../services/accounting/chart';
import type { JournalEntry } from '../services/accounting/journal';
import { fromMinor, toMinor } from '../services/money';
import { buildHubs, findHubForPath } from '../core/modules/hubs';
import { canAccessPath, type AccessContext } from '../core/modules/navigation';
import { compilePermissions } from '../core/permissions/engine';
import { effectiveModules } from '../core/tenancy/tenancy';

function makeAccessCtx(resources: string[], disabledPages?: string[]): AccessContext {
  return {
    permissions: compilePermissions([
      {
        slug: 'custom',
        nameAr: 'مخصص',
        nameEn: 'Custom',
        grants: resources.map((resource) => ({ resource, action: 'view' as const, scope: 'all' as const })),
      },
    ]),
    modules: effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'enterprise', status: 'active' }),
    disabledPages: disabledPages ? new Set(disabledPages) : undefined,
  };
}

describe('H3-b: Monthly Profits merged into Income Statement', () => {
  it('produces identical figures before and after merge on the same journal entries', () => {
    const accounts = buildDefaultChart();
    const entries: JournalEntry[] = [
      {
        id: 'je-1',
        entryNumber: 'JE-01-000001',
        date: '2026-01-15',
        createdAt: '2026-01-15T10:00:00Z',
        description: 'مبيعات يناير',
        status: 'posted',
        lines: [
          { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 1000, credit: 0 },
          { accountId: ACC.SALES, accountCode: ACC.SALES, accountName: 'Sales Revenue', debit: 0, credit: 1000 },
          { accountId: ACC.COGS, accountCode: ACC.COGS, accountName: 'COGS', debit: 450, credit: 0 },
          { accountId: ACC.INVENTORY, accountCode: ACC.INVENTORY, accountName: 'Inventory', debit: 0, credit: 450 },
        ],
      },
      {
        id: 'je-2',
        entryNumber: 'JE-01-000002',
        date: '2026-01-25',
        createdAt: '2026-01-25T10:00:00Z',
        description: 'إيجار يناير',
        status: 'posted',
        lines: [
          { accountId: ACC.RENT, accountCode: ACC.RENT, accountName: 'Rent Expense', debit: 200, credit: 0 },
          { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 0, credit: 200 },
        ],
      },
      {
        id: 'je-3',
        entryNumber: 'JE-01-000003',
        date: '2026-03-10',
        createdAt: '2026-03-10T10:00:00Z',
        description: 'مبيعات ومرتجع مارس',
        status: 'posted',
        lines: [
          { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 2000, credit: 0 },
          { accountId: ACC.SALES, accountCode: ACC.SALES, accountName: 'Sales Revenue', debit: 0, credit: 2000 },
          { accountId: ACC.SALES_RETURNS, accountCode: ACC.SALES_RETURNS, accountName: 'Sales Returns', debit: 150, credit: 0 },
          { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 0, credit: 150 },
          { accountId: ACC.COGS, accountCode: ACC.COGS, accountName: 'COGS', debit: 550, credit: 0 },
          { accountId: ACC.INVENTORY, accountCode: ACC.INVENTORY, accountName: 'Inventory', debit: 0, credit: 550 },
        ],
      },
    ];

    // Check Income Statement view equivalence for Q1 2026
    const rawStmt = incomeStatement(accounts, entries, { from: '2026-01-01', to: '2026-03-31' });
    const mergedStmt = computeIncomeStatementView(accounts, entries, { from: '2026-01-01', to: '2026-03-31' });
    expect(mergedStmt.salesRevenue).toBe(rawStmt.totalRevenue); // 2850
    expect(mergedStmt.costOfSales).toBe(1000);
    expect(mergedStmt.operatingExpenses).toBe(200);
    expect(mergedStmt.grossProfit).toBe(rawStmt.grossProfit);
    expect(mergedStmt.netProfit).toBe(rawStmt.netIncome); // 1650

    // Check 12-month comparison equivalence against legacy MonthlyProfits logic
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mergedMonthly = computeMonthlyProfits(accounts, entries, 2026, months);
    const legacyRows = months.map((month, idx) => {
      const m = String(idx + 1).padStart(2, '0');
      const lastDay = new Date(2026, idx + 1, 0).getDate();
      const s = incomeStatement(accounts, entries, { from: `2026-${m}-01`, to: `2026-${m}-${String(lastDay).padStart(2, '0')}` });
      const cogsMinor = s.expenses.filter((l) => l.code === ACC.COGS).reduce((acc, l) => acc + toMinor(l.amount), 0);
      return {
        month,
        revenue: s.totalRevenue,
        cogs: fromMinor(cogsMinor),
        operatingExpenses: fromMinor(toMinor(s.totalExpenses) - cogsMinor),
        profit: s.netIncome,
      };
    });

    expect(mergedMonthly.monthlyData).toEqual(legacyRows);
    expect(mergedMonthly.totalRevenue).toBe(2850);
    expect(mergedMonthly.totalCogs).toBe(1000);
    expect(mergedMonthly.totalOperatingExpenses).toBe(200);
    expect(mergedMonthly.totalProfit).toBe(1650);
  });

  it('handles all 4 permission and feature-lock cases independently', () => {
    // 1. Both allowed
    const bothCtx = makeAccessCtx(['income_statement', 'monthly_profits']);
    const bothReports = buildHubs(bothCtx).find((h) => h.id === 'reports')!;
    expect(bothReports.tabs).toHaveLength(1);
    expect(bothReports.tabs[0].coveredPageIds).toEqual(['accounting.income-statement', 'treasury.monthly-profits']);
    expect(bothReports.tabs[0].path).toBe('/accounting/income-statement');
    expect(bothReports.tabs[0].extraPages?.map((p) => p.path)).toEqual(['/treasury/monthly-profits']);
    expect(findHubForPath('/treasury/monthly-profits', [bothReports])?.id).toBe('reports');

    // 2. Only income_statement
    const stmtOnlyCtx = makeAccessCtx(['income_statement']);
    expect(canAccessPath(stmtOnlyCtx, '/accounting/income-statement')).toBe(true);
    expect(canAccessPath(stmtOnlyCtx, '/treasury/monthly-profits')).toBe(false);
    const stmtOnlyHub = buildHubs(stmtOnlyCtx).find((h) => h.id === 'reports')!;
    expect(stmtOnlyHub.tabs[0].coveredPageIds).toEqual(['accounting.income-statement']);

    // 3. Only monthly_profits
    const monthlyOnlyCtx = makeAccessCtx(['monthly_profits']);
    expect(canAccessPath(monthlyOnlyCtx, '/accounting/income-statement')).toBe(false);
    expect(canAccessPath(monthlyOnlyCtx, '/treasury/monthly-profits')).toBe(true);
    const monthlyOnlyHub = buildHubs(monthlyOnlyCtx).find((h) => h.id === 'reports')!;
    expect(monthlyOnlyHub.tabs[0].coveredPageIds).toEqual(['treasury.monthly-profits']);
    expect(monthlyOnlyHub.tabs[0].path).toBe('/treasury/monthly-profits');
    expect(monthlyOnlyHub.tabs[0].labelAr).toBe('الأرباح الشهرية');

    // 4. Locking either keeps the other working
    const lockMonthly = makeAccessCtx(['income_statement', 'monthly_profits'], ['treasury.monthly-profits']);
    expect(canAccessPath(lockMonthly, '/accounting/income-statement')).toBe(true);
    expect(canAccessPath(lockMonthly, '/treasury/monthly-profits')).toBe(false);
    expect(buildHubs(lockMonthly).find((h) => h.id === 'reports')!.tabs[0].coveredPageIds).toEqual(['accounting.income-statement']);

    const lockStmt = makeAccessCtx(['income_statement', 'monthly_profits'], ['accounting.income-statement']);
    expect(canAccessPath(lockStmt, '/accounting/income-statement')).toBe(false);
    expect(canAccessPath(lockStmt, '/treasury/monthly-profits')).toBe(true);
    expect(buildHubs(lockStmt).find((h) => h.id === 'reports')!.tabs[0].coveredPageIds).toEqual(['treasury.monthly-profits']);
  });
});

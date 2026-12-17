// Default Saudi chart of accounts. Shape is compatible with pages/Accounting/ChartOfAccounts.tsx
// (id, code, nameAr, nameEn, type, parentId, level, isActive, balance) plus `postable`.
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface Account {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  type: AccountType;
  parentId: string | null;
  level: number;
  isActive: boolean;
  /** Legacy field: ignored by all reports (balances are computed from journal entries only). */
  balance: number;
  /** Only postable (leaf) accounts accept journal lines. */
  postable?: boolean;
}

export const ACC = {
  CASH: '1110', BANK: '1120', AR: '1130', INVENTORY: '1140', VAT_INPUT: '1150', EMP_ADVANCES: '1160', NOTES_RECEIVABLE: '1135',
  FIXED_ASSETS: '1210', ACCUM_DEPR: '1220',
  AP: '2110', NOTES_PAYABLE: '2115', VAT_OUTPUT: '2120', ACCRUED_SALARIES: '2130',
  CAPITAL: '3100', RETAINED: '3200',
  SALES: '4100', SERVICE_REV: '4200', SALES_RETURNS: '4300', OTHER_INCOME: '4400',
  COGS: '5100', SALARIES: '5200', UTILITIES: '5300', RENT: '5400', MAINTENANCE: '5500', GENERAL_EXP: '5600', DEPRECIATION: '5700',
} as const;

type Row = [code: string, nameAr: string, nameEn: string, type: AccountType, parent: string | null, postable: boolean];

const ROWS: Row[] = [
  ['1000', 'الأصول', 'Assets', 'asset', null, false],
  ['1100', 'الأصول المتداولة', 'Current Assets', 'asset', '1000', false],
  [ACC.CASH, 'الصندوق', 'Cash on Hand', 'asset', '1100', true],
  [ACC.BANK, 'البنوك وشبكة المدفوعات', 'Banks & Card Settlements', 'asset', '1100', true],
  [ACC.AR, 'العملاء (ذمم مدينة)', 'Accounts Receivable', 'asset', '1100', true],
  [ACC.NOTES_RECEIVABLE, 'أوراق القبض (شيكات واردة)', 'Notes Receivable', 'asset', '1100', true],
  [ACC.INVENTORY, 'المخزون', 'Inventory', 'asset', '1100', true],
  [ACC.VAT_INPUT, 'ضريبة القيمة المضافة - مدخلات', 'VAT Input', 'asset', '1100', true],
  [ACC.EMP_ADVANCES, 'سلف الموظفين', 'Employee Advances', 'asset', '1100', true],
  ['1200', 'الأصول الثابتة', 'Fixed Assets', 'asset', '1000', false],
  [ACC.FIXED_ASSETS, 'الأصول الثابتة (بالتكلفة)', 'Fixed Assets at Cost', 'asset', '1200', true],
  [ACC.ACCUM_DEPR, 'مجمع الإهلاك', 'Accumulated Depreciation', 'asset', '1200', true],
  ['2000', 'الخصوم', 'Liabilities', 'liability', null, false],
  ['2100', 'الخصوم المتداولة', 'Current Liabilities', 'liability', '2000', false],
  [ACC.AP, 'الموردون (ذمم دائنة)', 'Accounts Payable', 'liability', '2100', true],
  [ACC.NOTES_PAYABLE, 'أوراق الدفع (شيكات صادرة)', 'Notes Payable', 'liability', '2100', true],
  [ACC.VAT_OUTPUT, 'ضريبة القيمة المضافة - مخرجات', 'VAT Output', 'liability', '2100', true],
  [ACC.ACCRUED_SALARIES, 'رواتب مستحقة', 'Accrued Salaries', 'liability', '2100', true],
  ['3000', 'حقوق الملكية', 'Equity', 'equity', null, false],
  [ACC.CAPITAL, 'رأس المال', 'Capital', 'equity', '3000', true],
  [ACC.RETAINED, 'الأرباح المحتجزة', 'Retained Earnings', 'equity', '3000', true],
  ['4000', 'الإيرادات', 'Revenue', 'revenue', null, false],
  [ACC.SALES, 'إيرادات المبيعات', 'Sales Revenue', 'revenue', '4000', true],
  [ACC.SERVICE_REV, 'إيرادات رسوم الخدمة', 'Service Charge Revenue', 'revenue', '4000', true],
  [ACC.SALES_RETURNS, 'مردودات المبيعات', 'Sales Returns', 'revenue', '4000', true],
  [ACC.OTHER_INCOME, 'إيرادات أخرى', 'Other Income', 'revenue', '4000', true],
  ['5000', 'المصروفات', 'Expenses', 'expense', null, false],
  [ACC.COGS, 'تكلفة المبيعات', 'Cost of Goods Sold', 'expense', '5000', true],
  [ACC.SALARIES, 'الرواتب والأجور', 'Salaries & Wages', 'expense', '5000', true],
  [ACC.UTILITIES, 'مصروفات المرافق', 'Utilities', 'expense', '5000', true],
  [ACC.RENT, 'الإيجار', 'Rent', 'expense', '5000', true],
  [ACC.MAINTENANCE, 'الصيانة', 'Maintenance', 'expense', '5000', true],
  [ACC.GENERAL_EXP, 'مصروفات عمومية', 'General Expenses', 'expense', '5000', true],
  [ACC.DEPRECIATION, 'مصروف الإهلاك', 'Depreciation Expense', 'expense', '5000', true],
];

export const buildDefaultChart = (): Account[] => {
  const level = (code: string): number => {
    const row = ROWS.find(r => r[0] === code)!;
    return row[4] ? level(row[4]) + 1 : 0;
  };
  return ROWS.map(([code, nameAr, nameEn, type, parent, postable]) => ({
    id: code, code, nameAr, nameEn, type, parentId: parent, level: level(code), isActive: true, balance: 0, postable,
  }));
};

export const NORMAL_DEBIT: Record<AccountType, boolean> = {
  asset: true, expense: true, liability: false, equity: false, revenue: false,
};

/** Adds system accounts introduced after a chart was first saved. Returns the same array when nothing is missing. */
export const withSystemAccounts = (saved: Account[]): Account[] => {
  const added: string[] = [ACC.NOTES_RECEIVABLE, ACC.NOTES_PAYABLE];
  const missing = buildDefaultChart().filter(a => added.includes(a.code) && !saved.some(s => s.code === a.code));
  return missing.length ? [...saved, ...missing] : saved;
};

/** Accounts lacking the new `postable` flag (legacy charts) are treated as postable when they have no children. */
export const isPostable = (acc: Account, all: Account[]): boolean =>
  acc.postable ?? !all.some(a => a.parentId === acc.id);

/** The legacy seed chart (acc-001…) used other codes; true when the saved chart is not our Saudi chart. */
export const needsChartMigration = (saved: Account[] | null | undefined): boolean =>
  !saved || saved.length === 0 || !saved.some(a => a.code === ACC.CASH);

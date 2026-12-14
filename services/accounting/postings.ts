// Automatic journal entry builders. They return LineInput[] (validated later by journal.buildLines).
import { fromMinor, toMinor } from '../money';
import { ACC } from './chart';
import { LineInput } from './journal';

export type Settlement = 'cash' | 'card' | 'credit' | 'split';

const settleAccount = (m: Exclude<Settlement, 'split'>) => (m === 'cash' ? ACC.CASH : m === 'card' ? ACC.BANK : ACC.AR);

export interface SplitAmounts { cash: number; card: number }
export interface SaleAmounts { subtotal: number; serviceCharge: number; tax: number; total: number; cogs?: number }

const settlementLines = (
  total: number,
  method: Settlement,
  side: 'debit' | 'credit',
  split?: SplitAmounts,
): LineInput[] => {
  if (method === 'split') {
    if (!split) throw new Error('Split payment requires cash and card breakdown');
    const cashM = toMinor(split.cash);
    const cardM = toMinor(split.card);
    if (cashM < 0 || cardM < 0 || cashM + cardM !== toMinor(total)) {
      throw new Error('Split payment cash + card must equal order total');
    }
    return [
      { accountCode: ACC.CASH, [side]: split.cash },
      { accountCode: ACC.BANK, [side]: split.card },
    ];
  }
  return [{ accountCode: settleAccount(method), [side]: total }];
};

/** Sale: Dr Cash/Bank/AR (or split Cash+Bank) total; Cr Sales, Service revenue, VAT output; Dr COGS / Cr Inventory. */
export const saleLines = (a: SaleAmounts, method: Settlement, split?: SplitAmounts): LineInput[] => [
  ...settlementLines(a.total, method, 'debit', split),
  { accountCode: ACC.SALES, credit: a.subtotal },
  { accountCode: ACC.SERVICE_REV, credit: a.serviceCharge },
  { accountCode: ACC.VAT_OUTPUT, credit: a.tax },
  ...(a.cogs ? [{ accountCode: ACC.COGS, debit: a.cogs }, { accountCode: ACC.INVENTORY, credit: a.cogs }] : []),
];

/** Sales return / cancelled sale: exact reverse using contra account for sales. */
export const saleReturnLines = (a: SaleAmounts, method: Settlement, split?: SplitAmounts): LineInput[] => [
  { accountCode: ACC.SALES_RETURNS, debit: a.subtotal },
  { accountCode: ACC.SERVICE_REV, debit: a.serviceCharge },
  { accountCode: ACC.VAT_OUTPUT, debit: a.tax },
  ...settlementLines(a.total, method, 'credit', split),
  ...(a.cogs ? [{ accountCode: ACC.INVENTORY, debit: a.cogs }, { accountCode: ACC.COGS, credit: a.cogs }] : []),
];

export interface PurchaseAmounts { total: number; vat?: number }

/** Purchase (cash/credit): Dr Inventory (+VAT input); Cr Cash or Accounts Payable. `total` includes VAT. */
export const purchaseLines = (a: PurchaseAmounts, method: 'cash' | 'credit'): LineInput[] => {
  const vat = a.vat ?? 0;
  return [
    { accountCode: ACC.INVENTORY, debit: fromMinor(toMinor(a.total) - toMinor(vat)) },
    { accountCode: ACC.VAT_INPUT, debit: vat },
    { accountCode: method === 'cash' ? ACC.CASH : ACC.AP, credit: a.total },
  ];
};

export const purchaseReturnLines = (a: PurchaseAmounts, method: 'cash' | 'credit'): LineInput[] => {
  const vat = a.vat ?? 0;
  return [
    { accountCode: method === 'cash' ? ACC.CASH : ACC.AP, debit: a.total },
    { accountCode: ACC.INVENTORY, credit: fromMinor(toMinor(a.total) - toMinor(vat)) },
    { accountCode: ACC.VAT_INPUT, credit: vat },
  ];
};

const EXPENSE_ACCOUNT: Record<string, string> = {
  salaries: ACC.SALARIES, rent: ACC.RENT, maintenance: ACC.MAINTENANCE, utilities: ACC.UTILITIES,
  general: ACC.GENERAL_EXP, other: ACC.GENERAL_EXP,
};

/**
 * Manual treasury transaction. Sales/purchase documents post their own entries and never go through here.
 * party: set when the transaction settles a customer receivable / supplier payable.
 */
export const treasuryLines = (
  t: { type: 'income' | 'expense'; category: string; amount: number },
  opts: { cashAccount?: string; party?: 'customer' | 'supplier' } = {},
): LineInput[] => {
  const cash = opts.cashAccount ?? ACC.CASH;
  if (t.type === 'expense') {
    let debit: string = EXPENSE_ACCOUNT[t.category] ?? ACC.GENERAL_EXP;
    if (opts.party === 'supplier') debit = ACC.AP;
    else if (t.category === 'purchases') debit = ACC.INVENTORY;
    return [{ accountCode: debit, debit: t.amount }, { accountCode: cash, credit: t.amount }];
  }
  let credit: string = ACC.OTHER_INCOME;
  if (opts.party === 'customer') credit = ACC.AR;
  else if (t.category === 'sales') credit = ACC.SALES;
  return [{ accountCode: cash, debit: t.amount }, { accountCode: credit, credit: t.amount }];
};

/** Payroll payment: Dr Salaries expense; Cr Cash or Bank (optionally part recovered from employee advances). */
export const salaryLines = (a: { gross: number; advancesRecovered?: number; cashAccount?: string }): LineInput[] => {
  const adv = a.advancesRecovered ?? 0;
  const cashAccount = a.cashAccount ?? ACC.CASH;
  return [
    { accountCode: ACC.SALARIES, debit: a.gross },
    { accountCode: cashAccount, credit: fromMinor(toMinor(a.gross) - toMinor(adv)) },
    { accountCode: ACC.EMP_ADVANCES, credit: adv },
  ];
};

/** Shift cash over/short variance: shortage -> Dr General exp / Cr Cash; surplus -> Dr Cash / Cr Other income. */
export const shiftVarianceLines = (variance: number): LineInput[] => {
  const minor = toMinor(variance);
  if (minor === 0) return [];
  const amt = fromMinor(Math.abs(minor));
  return minor < 0
    ? [{ accountCode: ACC.GENERAL_EXP, debit: amt }, { accountCode: ACC.CASH, credit: amt }]
    : [{ accountCode: ACC.CASH, debit: amt }, { accountCode: ACC.OTHER_INCOME, credit: amt }];
};

export const depreciationLines = (amount: number): LineInput[] => [
  { accountCode: ACC.DEPRECIATION, debit: amount },
  { accountCode: ACC.ACCUM_DEPR, credit: amount },
];

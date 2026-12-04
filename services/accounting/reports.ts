import { fromMinor, toMinor } from '../money';
import { Account, AccountType, NORMAL_DEBIT } from './chart';
import { JournalEntry, dateOnly } from './journal';

// ALL reports are computed from POSTED journal entries only. Account.balance is ignored.
export interface Range { from?: string; to?: string }

const inRange = (e: JournalEntry, r: Range) =>
  e.status === 'posted' && (!r.from || dateOnly(e.date) >= r.from) && (!r.to || dateOnly(e.date) <= r.to);

const movement = (entries: JournalEntry[], range: Range): Map<string, { d: number; c: number }> => {
  const m = new Map<string, { d: number; c: number }>();
  for (const e of entries) {
    if (!inRange(e, range)) continue;
    for (const l of e.lines) {
      const cur = m.get(l.accountCode) ?? { d: 0, c: 0 };
      cur.d += toMinor(l.debit);
      cur.c += toMinor(l.credit);
      m.set(l.accountCode, cur);
    }
  }
  return m;
};

export interface TrialRow { code: string; nameAr: string; nameEn: string; type: AccountType; debit: number; credit: number }
export interface TrialBalance { rows: TrialRow[]; totalDebit: number; totalCredit: number; isBalanced: boolean }

export const trialBalance = (accounts: Account[], entries: JournalEntry[], range: Range = {}): TrialBalance => {
  const m = movement(entries, range);
  let td = 0, tc = 0;
  const rows: TrialRow[] = [];
  for (const a of accounts) {
    const mv = m.get(a.code);
    if (!mv) continue;
    const net = mv.d - mv.c;
    if (net === 0) continue; // accounts with zero net balance are omitted
    const debit = net > 0 ? net : 0;
    const credit = net < 0 ? -net : 0;
    td += debit; tc += credit;
    rows.push({ code: a.code, nameAr: a.nameAr, nameEn: a.nameEn, type: a.type, debit: fromMinor(debit), credit: fromMinor(credit) });
  }
  // Manual entries may use codes missing from the chart: still count them so imbalance is never hidden.
  for (const [code, mv] of m) {
    if (accounts.some(a => a.code === code)) continue;
    const net = mv.d - mv.c;
    if (net === 0) continue;
    const debit = net > 0 ? net : 0, credit = net < 0 ? -net : 0;
    td += debit; tc += credit;
    rows.push({ code, nameAr: 'حساب غير معرّف', nameEn: 'Unknown account', type: 'asset', debit: fromMinor(debit), credit: fromMinor(credit) });
  }
  return { rows, totalDebit: fromMinor(td), totalCredit: fromMinor(tc), isBalanced: td === tc };
};

export interface LedgerRow { date: string; entryNumber: string; description: string; debit: number; credit: number; balance: number }

/** General ledger for one account with running balance (debit-positive for debit-normal accounts, credit-positive otherwise). */
export const generalLedger = (account: Account, entries: JournalEntry[], range: Range = {}): { opening: number; rows: LedgerRow[]; closing: number } => {
  const debitNormal = NORMAL_DEBIT[account.type];
  const sign = (d: number, c: number) => (debitNormal ? d - c : c - d);
  let opening = 0;
  const lines: { e: JournalEntry; d: number; c: number }[] = [];
  const sorted = [...entries].filter(e => e.status === 'posted').sort((a, b) => dateOnly(a.date).localeCompare(dateOnly(b.date)) || a.entryNumber.localeCompare(b.entryNumber));
  for (const e of sorted) {
    for (const l of e.lines) {
      if (l.accountCode !== account.code) continue;
      const d = toMinor(l.debit), c = toMinor(l.credit);
      if (range.from && dateOnly(e.date) < range.from) opening += sign(d, c);
      else if (!range.to || dateOnly(e.date) <= range.to) lines.push({ e, d, c });
    }
  }
  let run = opening;
  const rows = lines.map(({ e, d, c }) => {
    run += sign(d, c);
    return { date: e.date, entryNumber: e.entryNumber, description: e.description, debit: fromMinor(d), credit: fromMinor(c), balance: fromMinor(run) };
  });
  return { opening: fromMinor(opening), rows, closing: fromMinor(run) };
};

const natural = (type: AccountType, d: number, c: number) => (NORMAL_DEBIT[type] ? d - c : c - d);

export interface StatementLine { code: string; nameAr: string; nameEn: string; amount: number }

/** Income statement. Closing entries are excluded so closed periods still show their results. */
export const incomeStatement = (accounts: Account[], entries: JournalEntry[], range: Range = {}) => {
  const m = movement(entries.filter(e => !e.isClosing), range);
  const pick = (type: AccountType) => accounts.filter(a => a.type === type).flatMap(a => {
    const mv = m.get(a.code);
    if (!mv) return [];
    const amount = natural(type, mv.d, mv.c);
    return amount === 0 ? [] : [{ code: a.code, nameAr: a.nameAr, nameEn: a.nameEn, amount: fromMinor(amount) } as StatementLine];
  });
  const revenue = pick('revenue');
  const expenses = pick('expense');
  const totalRevenue = revenue.reduce((s, l) => s + toMinor(l.amount), 0);
  const totalExpenses = expenses.reduce((s, l) => s + toMinor(l.amount), 0);
  const cogs = expenses.filter(l => l.code === '5100').reduce((s, l) => s + toMinor(l.amount), 0);
  return {
    revenue, expenses,
    totalRevenue: fromMinor(totalRevenue), totalExpenses: fromMinor(totalExpenses),
    grossProfit: fromMinor(totalRevenue - cogs),
    netIncome: fromMinor(totalRevenue - totalExpenses),
  };
};

/** Balance sheet as of a date. Includes current-period earnings so Assets == Liabilities + Equity always holds. */
export const balanceSheet = (accounts: Account[], entries: JournalEntry[], asOf?: string) => {
  const m = movement(entries, { to: asOf });
  const pick = (type: AccountType) => accounts.filter(a => a.type === type).flatMap(a => {
    const mv = m.get(a.code);
    if (!mv) return [];
    const amount = natural(type, mv.d, mv.c);
    return amount === 0 ? [] : [{ code: a.code, nameAr: a.nameAr, nameEn: a.nameEn, amount: fromMinor(amount) } as StatementLine];
  });
  const assets = pick('asset'), liabilities = pick('liability'), equity = pick('equity');
  const sum = (ls: StatementLine[]) => ls.reduce((s, l) => s + toMinor(l.amount), 0);
  const revenue = sum(pick('revenue')), expense = sum(pick('expense'));
  const currentEarnings = revenue - expense; // unclosed P&L
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity) + currentEarnings;
  return {
    assets, liabilities, equity,
    currentEarnings: fromMinor(currentEarnings),
    totalAssets: fromMinor(totalAssets), totalLiabilities: fromMinor(totalLiabilities), totalEquity: fromMinor(totalEquity),
    isBalanced: totalAssets === totalLiabilities + totalEquity,
  };
};

/** Customer/supplier control-account balance derived from entries (AR/AP). */
export const accountBalance = (accounts: Account[], entries: JournalEntry[], code: string, range: Range = {}): number => {
  const a = accounts.find(x => x.code === code);
  if (!a) return 0;
  const mv = movement(entries, range).get(code);
  return mv ? fromMinor(natural(a.type, mv.d, mv.c)) : 0;
};

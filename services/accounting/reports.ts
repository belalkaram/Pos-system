import { fromMinor, round2, toMinor } from '../money';
import { ACC, Account, AccountType, NORMAL_DEBIT } from './chart';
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

export interface VatReturnReport {
  standardSalesNet: number;
  salesReturnsNet: number;
  netTaxableSales: number;
  outputVat: number;
  purchasesVatInput: number;
  estimatedPurchasesNet: number;
  netVatPayable: number;
}

/** ZATCA-style VAT Return summary derived from posted non-closing journal entries. */
export const vatReturnReport = (entries: JournalEntry[], range: Range = {}): VatReturnReport => {
  const active = entries.filter(e => !e.isClosing && inRange(e, range));
  const m = movement(active, range);
  const netCredit = (code: string) => { const mv = m.get(code); return mv ? mv.c - mv.d : 0; };
  const netDebit = (code: string) => { const mv = m.get(code); return mv ? mv.d - mv.c : 0; };

  const standardSalesNetM = netCredit(ACC.SALES) + netCredit(ACC.SERVICE_REV);
  const salesReturnsNetM = netDebit(ACC.SALES_RETURNS);
  const netTaxableSalesM = standardSalesNetM - salesReturnsNetM;
  const outputVatM = netCredit(ACC.VAT_OUTPUT);
  const purchasesVatInputM = netDebit(ACC.VAT_INPUT);

  let hasPurchaseBreakdown = false;
  let purchaseInvNetM = 0;
  for (const e of active) {
    if (e.sourceType !== 'purchase' && e.sourceType !== 'purchase_return') continue;
    for (const l of e.lines) {
      if (l.accountCode === ACC.INVENTORY) {
        hasPurchaseBreakdown = true;
        purchaseInvNetM += toMinor(l.debit) - toMinor(l.credit);
      }
    }
  }
  const purchasesVatInput = fromMinor(purchasesVatInputM);
  const estimatedPurchasesNet = hasPurchaseBreakdown
    ? fromMinor(purchaseInvNetM)
    : round2(purchasesVatInput / 0.15);

  return {
    standardSalesNet: fromMinor(standardSalesNetM),
    salesReturnsNet: fromMinor(salesReturnsNetM),
    netTaxableSales: fromMinor(netTaxableSalesM),
    outputVat: fromMinor(outputVatM),
    purchasesVatInput,
    estimatedPurchasesNet,
    netVatPayable: fromMinor(outputVatM - purchasesVatInputM),
  };
};

export interface CashFlowLine {
  date: string;
  entryNumber: string;
  description: string;
  amount: number;
}

export interface CashFlowStatement {
  openingCash: number;
  closingCash: number;
  netCashChange: number;
  operatingCash: number;
  investingCash: number;
  financingCash: number;
  operatingLines: CashFlowLine[];
  investingLines: CashFlowLine[];
  financingLines: CashFlowLine[];
}

const isCashCode = (code: string) => code === ACC.CASH || code === ACC.BANK;

/** Direct cash flow statement over cash & bank accounts (1110 + 1120). */
export const cashFlowStatement = (_accounts: Account[], entries: JournalEntry[], range: Range = {}): CashFlowStatement => {
  const posted = entries.filter(e => e.status === 'posted');
  const cashDeltaOf = (e: JournalEntry) =>
    e.lines.reduce((s, l) => (isCashCode(l.accountCode) ? s + toMinor(l.debit) - toMinor(l.credit) : s), 0);

  let openingM = 0;
  let closingM = 0;
  let investingM = 0;
  let financingM = 0;
  const operatingLines: CashFlowLine[] = [];
  const investingLines: CashFlowLine[] = [];
  const financingLines: CashFlowLine[] = [];

  for (const e of posted) {
    const d = dateOnly(e.date);
    const delta = cashDeltaOf(e);
    if (range.from && d < range.from) openingM += delta;
    if (!range.to || d <= range.to) closingM += delta;

    if (!inRange(e, range) || delta === 0) continue;
    const line: CashFlowLine = { date: e.date, entryNumber: e.entryNumber, description: e.description, amount: fromMinor(delta) };
    const touchesInvesting = e.lines.some(l => l.accountCode === ACC.FIXED_ASSETS);
    const touchesFinancing = e.lines.some(l => l.accountCode === ACC.CAPITAL || l.accountCode === ACC.RETAINED);
    if (touchesInvesting) {
      investingM += delta;
      investingLines.push(line);
    } else if (touchesFinancing) {
      financingM += delta;
      financingLines.push(line);
    } else {
      operatingLines.push(line);
    }
  }

  const netCashChangeM = closingM - openingM;
  const operatingM = netCashChangeM - investingM - financingM;

  return {
    openingCash: fromMinor(openingM),
    closingCash: fromMinor(closingM),
    netCashChange: fromMinor(netCashChangeM),
    operatingCash: fromMinor(operatingM),
    investingCash: fromMinor(investingM),
    financingCash: fromMinor(financingM),
    operatingLines,
    investingLines,
    financingLines,
  };
};

export interface AgingDoc {
  id: string;
  partyId?: string;
  date: string;
  dueDate?: string;
  total: number;
  refunded?: number;
  status?: string;
  paymentMethod: string;
}

export interface AgingParty {
  id: string;
  name: string;
  balance: number;
}

export interface PartyAgingRow {
  partyId: string;
  partyName: string;
  current: number;
  days31_60: number;
  days61_90: number;
  over90: number;
  total: number;
}

export interface PartyAgingReport {
  asOf: string;
  rows: PartyAgingRow[];
  totals: { current: number; days31_60: number; days61_90: number; over90: number; total: number };
}

const parseUtcDay = (isoDate: string): number => {
  const [y, m, d] = dateOnly(isoDate).split('-').map(Number);
  return Date.UTC(y || 1970, (m || 1) - 1, d || 1);
};

/** AR/AP Aging report using FIFO allocation against each party's live positive balance. */
export const partyAgingReport = (
  docs: AgingDoc[],
  parties: AgingParty[],
  asOf: string,
): PartyAgingReport => {
  const asOfMs = parseUtcDay(asOf);
  const rows: PartyAgingRow[] = [];
  let totCurrent = 0, tot31_60 = 0, tot61_90 = 0, totOver90 = 0, totAll = 0;

  for (const p of parties) {
    let remaining = toMinor(p.balance);
    if (remaining <= 0) continue;

    const creditDocs = docs
      .filter(d => d.partyId === p.id && d.paymentMethod === 'credit' && d.status !== 'cancelled' && toMinor(d.total) - toMinor(d.refunded ?? 0) > 0)
      .sort((a, b) => dateOnly(b.dueDate || b.date).localeCompare(dateOnly(a.dueDate || a.date)) || dateOnly(b.date).localeCompare(dateOnly(a.date)));

    let bCurrent = 0, b31_60 = 0, b61_90 = 0, bOver90 = 0;
    for (const d of creditDocs) {
      if (remaining <= 0) break;
      const net = toMinor(d.total) - toMinor(d.refunded ?? 0);
      const alloc = Math.min(net, remaining);
      remaining -= alloc;
      const days = Math.floor((asOfMs - parseUtcDay(d.dueDate || d.date)) / 86_400_000);
      if (days <= 30) bCurrent += alloc;
      else if (days <= 60) b31_60 += alloc;
      else if (days <= 90) b61_90 += alloc;
      else bOver90 += alloc;
    }
    if (remaining > 0) bOver90 += remaining;

    const totalM = bCurrent + b31_60 + b61_90 + bOver90;
    totCurrent += bCurrent;
    tot31_60 += b31_60;
    tot61_90 += b61_90;
    totOver90 += bOver90;
    totAll += totalM;

    rows.push({
      partyId: p.id,
      partyName: p.name,
      current: fromMinor(bCurrent),
      days31_60: fromMinor(b31_60),
      days61_90: fromMinor(b61_90),
      over90: fromMinor(bOver90),
      total: fromMinor(totalM),
    });
  }

  return {
    asOf: dateOnly(asOf),
    rows,
    totals: {
      current: fromMinor(totCurrent),
      days31_60: fromMinor(tot31_60),
      days61_90: fromMinor(tot61_90),
      over90: fromMinor(totOver90),
      total: fromMinor(totAll),
    },
  };
};

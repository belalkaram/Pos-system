import { describe, it, expect } from 'vitest';
import { buildDefaultChart, ACC } from './chart';
import { buildLines, JournalError } from './journal';
import { postEntry, reverseEntry, LedgerState } from './ledger';
import { balanceSheet, cashFlowStatement, generalLedger, incomeStatement, partyAgingReport, trialBalance, vatReturnReport } from './reports';
import { buildClosingEntry } from './periods';
import { depreciationLines, salaryLines, saleLines, saleReturnLines, shiftVarianceLines } from './postings';
import * as biz from '../business';
import { cancelPurchase, cancelSale, processPurchase, processSale, processTransfer, recordTreasury, returnPurchaseItems, returnSaleItems } from '../business';
import { makeOrder, makeState, opts } from '../testFixtures';

const fresh = (): LedgerState => ({ accounts: buildDefaultChart(), entries: [], lock: { closedThrough: null } });

describe('double entry enforcement', () => {
  const accounts = buildDefaultChart();
  it('rejects unbalanced, one-sided, header-account and unknown-account entries', () => {
    expect(() => buildLines([{ accountCode: ACC.CASH, debit: 10 }, { accountCode: ACC.SALES, credit: 9.99 }], accounts)).toThrow(JournalError);
    expect(() => buildLines([{ accountCode: ACC.CASH, debit: 10 }], accounts)).toThrow(/at least 2/);
    expect(() => buildLines([{ accountCode: '1000', debit: 10 }, { accountCode: ACC.SALES, credit: 10 }], accounts)).toThrow(/not postable/);
    expect(() => buildLines([{ accountCode: '9999', debit: 10 }, { accountCode: ACC.SALES, credit: 10 }], accounts)).toThrow(/Unknown/);
    expect(() => buildLines([{ accountCode: ACC.CASH, debit: 10, credit: 10 }, { accountCode: ACC.SALES, credit: 10 }], accounts)).toThrow();
    expect(() => buildLines([{ accountCode: ACC.CASH, debit: -10 }, { accountCode: ACC.SALES, credit: -10 }], accounts)).toThrow(/Negative/);
  });
  it('accepts 0.1+0.2 style float sums via halala math', () => {
    expect(buildLines([{ accountCode: ACC.CASH, debit: 0.1 }, { accountCode: ACC.CASH, debit: 0.2 }, { accountCode: ACC.SALES, credit: 0.3 }], accounts)).toHaveLength(3);
  });
  it('entry shape is compatible with JournalEntries page', () => {
    const r = postEntry(fresh(), {}, { date: '2026-01-01', description: 'd', lines: [{ accountCode: ACC.CASH, debit: 5 }, { accountCode: ACC.SALES, credit: 5 }] });
    expect(r.entry).toMatchObject({ entryNumber: 'JE-000001', status: 'posted', description: 'd' });
    expect(r.entry.lines[0]).toMatchObject({ accountCode: '1110', accountName: 'الصندوق', debit: 5, credit: 0 });
  });
  it('prevents duplicate posting of the same source', () => {
    const p = { date: '2026-01-01', description: 'd', sourceType: 'sale', sourceId: '1', lines: [{ accountCode: ACC.CASH, debit: 5 }, { accountCode: ACC.SALES, credit: 5 }] };
    const r = postEntry(fresh(), {}, p);
    expect(() => postEntry(r.ledger, r.counters, p)).toThrow(/Duplicate/);
  });
  it('reversal nets to zero and cannot be repeated', () => {
    const r = postEntry(fresh(), {}, { date: '2026-01-01', description: 'd', lines: [{ accountCode: ACC.CASH, debit: 5 }, { accountCode: ACC.SALES, credit: 5 }] });
    const v = reverseEntry(r.ledger, r.counters, r.entry.id, '2026-01-02', 'rev');
    expect(trialBalance(v.ledger.accounts, v.ledger.entries).rows.every(x => x.debit === 0 && x.credit === 0)).toBe(true);
    expect(() => reverseEntry(v.ledger, v.counters, r.entry.id, '2026-01-03', 'again')).toThrow(/already reversed/);
  });
});

describe('reports come only from journal entries', () => {
  it('ignores legacy Account.balance', () => {
    const accounts = buildDefaultChart().map(a => ({ ...a, balance: 999999 }));
    const tb = trialBalance(accounts, []);
    expect(tb.rows).toHaveLength(0);
    expect(tb.isBalanced).toBe(true);
  });
  it('ledger running balance, income statement and balance sheet', () => {
    let l = fresh(); let c = {};
    const add = (date: string, lines: any[]) => { const r = postEntry(l, c, { date, description: date, lines }); l = r.ledger; c = r.counters; };
    add('2026-01-05', [{ accountCode: ACC.CASH, debit: 1000 }, { accountCode: ACC.CAPITAL, credit: 1000 }]);
    add('2026-01-10', [{ accountCode: ACC.CASH, debit: 115 }, { accountCode: ACC.SALES, credit: 100 }, { accountCode: ACC.VAT_OUTPUT, credit: 15 }]);
    add('2026-02-01', [{ accountCode: ACC.RENT, debit: 40 }, { accountCode: ACC.CASH, credit: 40 }]);
    const cash = l.accounts.find(a => a.code === ACC.CASH)!;
    const gl = generalLedger(cash, l.entries);
    expect(gl.rows.map(r => r.balance)).toEqual([1000, 1115, 1075]);
    expect(generalLedger(cash, l.entries, { from: '2026-02-01' })).toMatchObject({ opening: 1115, closing: 1075 });
    const is = incomeStatement(l.accounts, l.entries);
    expect(is).toMatchObject({ totalRevenue: 100, totalExpenses: 40, netIncome: 60 });
    expect(incomeStatement(l.accounts, l.entries, { to: '2026-01-31' }).netIncome).toBe(100);
    const bs = balanceSheet(l.accounts, l.entries);
    expect(bs).toMatchObject({ totalAssets: 1075, totalLiabilities: 15, currentEarnings: 60, isBalanced: true });
  });
  it('salary and depreciation postings balance', () => {
    const accounts = buildDefaultChart();
    expect(buildLines(salaryLines({ gross: 3000, advancesRecovered: 200 }), accounts)).toHaveLength(3);
    expect(buildLines(depreciationLines(50.5), accounts)).toHaveLength(2);
    expect(buildLines(saleLines({ subtotal: 100, serviceCharge: 12, tax: 16.8, total: 128.8, cogs: 30 }, 'credit'), accounts)).toHaveLength(6);
  });
});

describe('period closing', () => {
  it('blocks posting into closed periods; closing entry zeroes P&L into retained earnings; statements stay correct', () => {
    let l = fresh(); let c = {};
    const add = (date: string, lines: any[]) => { const r = postEntry(l, c, { date, description: date, lines }); l = r.ledger; c = r.counters; };
    add('2026-01-10', [{ accountCode: ACC.CASH, debit: 500 }, { accountCode: ACC.SALES, credit: 500 }]);
    add('2026-01-20', [{ accountCode: ACC.RENT, debit: 200 }, { accountCode: ACC.CASH, credit: 200 }]);
    const closing = buildClosingEntry(l.accounts, l.entries, '2026-01-31', { id: 'cl1', entryNumber: 'JE-CLOSE-1' })!;
    expect(closing.lines.reduce((s, x) => s + x.debit - x.credit, 0)).toBe(0);
    l = { ...l, entries: [...l.entries, closing], lock: { closedThrough: '2026-01-31' } };
    expect(() => postEntry(l, c, { date: '2026-01-31', description: 'late', lines: [{ accountCode: ACC.CASH, debit: 1 }, { accountCode: ACC.SALES, credit: 1 }] })).toThrow(/closed/);
    add('2026-02-02', [{ accountCode: ACC.CASH, debit: 10 }, { accountCode: ACC.SALES, credit: 10 }]);
    const tb = trialBalance(l.accounts, l.entries);
    expect(tb.isBalanced).toBe(true);
    expect(tb.rows.find(r => r.code === ACC.RETAINED)).toMatchObject({ credit: 300 });
    expect(tb.rows.find(r => r.code === ACC.RENT)).toBeUndefined();
    expect(incomeStatement(l.accounts, l.entries, { to: '2026-01-31' }).netIncome).toBe(300);
    expect(balanceSheet(l.accounts, l.entries)).toMatchObject({ isBalanced: true, totalAssets: 310, currentEarnings: 10 });
    expect(buildClosingEntry(l.accounts, l.entries.slice(0, 0), '2026-01-31', { id: 'x', entryNumber: 'x' })).toBeNull();
  });
});

// ---- Property-style test: random scenarios keep the trial balance balanced ----
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe('property: random business scenarios keep books balanced', () => {
  for (let seed = 1; seed <= 40; seed++) {
    it(`seed ${seed}`, () => {
      const rand = rng(seed);
      const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
      let s = makeState();
      s = { ...s, inventory: s.inventory.map(i => ({ ...i, warehouseQuantities: { w1: 1000, w2: 0 } })) };
      let orderNo = 0, purNo = 0;
      for (let step = 0; step < 60; step++) {
        const o = opts({ now: `2026-03-${String(1 + (step % 28)).padStart(2, '0')}T10:00:00.000Z`, allowNegativeStock: rand() < 0.5 });
        const act = Math.floor(rand() * 8);
        let r: biz.Result | null = null;
        if (act <= 2) {
          const lines: [string, number][] = [[pick(['m1', 'm2', 'm3']), 1 + Math.floor(rand() * 4)]];
          if (rand() < 0.5) lines.push([pick(['m1', 'm2', 'm3']), 1 + Math.floor(rand() * 3)]);
          const uniq = [...new Map(lines.map(l => [l[0], l])).values()];
          const method = pick(['cash', 'card', 'credit'] as const);
          const ord = makeOrder(String(++orderNo), uniq, method, { customerId: 'c1', serviceCharge: 0 });
          r = processSale(s, ord, o);
        } else if (act === 3 && s.orders.length) {
          const ord = pick(s.orders);
          r = rand() < 0.5 ? cancelSale(s, ord.id, 'r', o) : returnSaleItems(s, ord.id, [{ id: ord.items[0].id, quantity: 1 }], 'r', o);
        } else if (act === 4) {
          const q = 1 + Math.floor(rand() * 10);
          const cost = Math.round(rand() * 5000) / 100 + 1;
          const total = Math.round(q * cost * 100) / 100;
          r = processPurchase(s, { id: `p${++purNo}`, supplierId: 's1', warehouseId: 'w1', invoiceNumber: 'x', date: '2026-03-01', paymentMethod: pick(['cash', 'credit'] as const), items: [{ inventoryItemId: 'i-meat', itemName: 'm', quantity: q, cost, total }], totalAmount: total, vat: Math.round(total * 13) / 100 }, o);
        } else if (act === 5 && s.purchases.length) {
          const p = pick(s.purchases);
          r = rand() < 0.5 ? cancelPurchase(s, p.id, 'r', o) : returnPurchaseItems(s, p.id, [{ inventoryItemId: 'i-meat', quantity: 1 }], 'r', o);
        } else if (act === 6) {
          r = recordTreasury(s, { id: `t${step}`, type: pick(['income', 'expense'] as const), category: pick(['rent', 'salaries', 'utilities', 'general', 'debt_payment', 'other', 'maintenance'] as const), amount: Math.round(rand() * 100000) / 100 + 0.01, date: o.now, description: 't' }, o);
        } else if (act === 7) {
          r = processTransfer(s, 'i-meat', 'w1', 'w2', 1 + Math.floor(rand() * 5), undefined, o);
        }
        if (r && r.ok) s = r.state;
        const tb = trialBalance(s.ledger.accounts, s.ledger.entries);
        expect(tb.isBalanced).toBe(true);
        expect(tb.totalDebit).toBe(tb.totalCredit);
      }
      expect(balanceSheet(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
      s.ledger.entries.forEach(e => expect(e.lines.reduce((a, l) => a + Math.round(l.debit * 100) - Math.round(l.credit * 100), 0)).toBe(0));
      expect(s.orders.length + s.purchases.length).toBeGreaterThan(0);
    });
  }
});

describe('Wave 1 accounting postings & reports', () => {
  it('supports split saleLines/saleReturnLines, bank salaryLines, and shiftVarianceLines', () => {
    const accounts = buildDefaultChart();
    const sLines = buildLines(saleLines({ subtotal: 100, serviceCharge: 0, tax: 15, total: 115 }, 'split', { cash: 50, card: 65 }), accounts);
    expect(sLines.find(l => l.accountCode === ACC.CASH)?.debit).toBe(50);
    expect(sLines.find(l => l.accountCode === ACC.BANK)?.debit).toBe(65);
    const rLines = buildLines(saleReturnLines({ subtotal: 100, serviceCharge: 0, tax: 15, total: 115 }, 'split', { cash: 50, card: 65 }), accounts);
    expect(rLines.find(l => l.accountCode === ACC.CASH)?.credit).toBe(50);
    expect(rLines.find(l => l.accountCode === ACC.BANK)?.credit).toBe(65);
    expect(() => saleLines({ subtotal: 100, serviceCharge: 0, tax: 15, total: 115 }, 'split', { cash: 50, card: 60 })).toThrow();

    const bankPay = buildLines(salaryLines({ gross: 4000, advancesRecovered: 500, cashAccount: ACC.BANK }), accounts);
    expect(bankPay.find(l => l.accountCode === ACC.BANK)?.credit).toBe(3500);

    const shortLines = buildLines(shiftVarianceLines(-25.5), accounts);
    expect(shortLines).toEqual([
      expect.objectContaining({ accountCode: ACC.GENERAL_EXP, debit: 25.5 }),
      expect.objectContaining({ accountCode: ACC.CASH, credit: 25.5 }),
    ]);
    const surpLines = buildLines(shiftVarianceLines(12.25), accounts);
    expect(surpLines).toEqual([
      expect.objectContaining({ accountCode: ACC.CASH, debit: 12.25 }),
      expect.objectContaining({ accountCode: ACC.OTHER_INCOME, credit: 12.25 }),
    ]);
  });

  it('vatReturnReport computes sales, returns, output VAT, input VAT, purchases net, and falls back when entries lack purchase breakdown', () => {
    const unwrap = (r: biz.Result) => {
      if (!r.ok) throw new Error((r as { message?: string }).message);
      return r.state;
    };
    let s = unwrap(processSale(makeState(), makeOrder('o1', [['m1', 2]], 'cash'), opts({ now: '2026-03-05T10:00:00.000Z' })));
    // Purchase 230 incl 30 VAT -> net 200
    s = unwrap(processPurchase(s, {
      id: 'p1', supplierId: 's1', warehouseId: 'w1', invoiceNumber: 'P1', date: '2026-03-06', paymentMethod: 'credit',
      items: [{ inventoryItemId: 'i-meat', itemName: 'Meat', quantity: 5, cost: 46, total: 230 }], totalAmount: 230, vat: 30,
    }, opts({ now: '2026-03-06T10:00:00.000Z' })));
    s = unwrap(returnSaleItems(s, 'o1', [{ id: 'm1', quantity: 1 }], 'r', opts({ now: '2026-03-07T10:00:00.000Z' })));

    const vat = vatReturnReport(s.ledger.entries, { from: '2026-03-01', to: '2026-03-31' });
    expect(vat.standardSalesNet).toBe(40);
    expect(vat.salesReturnsNet).toBe(20);
    expect(vat.netTaxableSales).toBe(20);
    expect(vat.outputVat).toBe(3);
    expect(vat.purchasesVatInput).toBe(30);
    expect(vat.estimatedPurchasesNet).toBe(200);
    expect(vat.netVatPayable).toBe(-27);

    // Fallback when entries lack purchase/purchase_return breakdown
    let l = fresh(); let c = {};
    const m1 = postEntry(l, c, { date: '2026-03-01', description: 'manual vat', lines: [{ accountCode: ACC.VAT_INPUT, debit: 15 }, { accountCode: ACC.CASH, credit: 15 }] });
    l = m1.ledger; c = m1.counters;
    const fallbackVat = vatReturnReport(l.entries);
    expect(fallbackVat.purchasesVatInput).toBe(15);
    expect(fallbackVat.estimatedPurchasesNet).toBe(100);
  });

  it('cashFlowStatement reconciles opening + operating + investing + financing = closing', () => {
    let l = fresh(); let c = {};
    const add = (date: string, lines: any[], desc = date) => {
      const r = postEntry(l, c, { date, description: desc, lines });
      l = r.ledger; c = r.counters;
    };
    add('2026-02-20', [{ accountCode: ACC.CASH, debit: 500 }, { accountCode: ACC.CAPITAL, credit: 500 }], 'prior capital');
    add('2026-03-02', [{ accountCode: ACC.BANK, debit: 1000 }, { accountCode: ACC.CAPITAL, credit: 1000 }], 'march capital');
    add('2026-03-05', [{ accountCode: ACC.FIXED_ASSETS, debit: 400 }, { accountCode: ACC.BANK, credit: 400 }], 'equipment');
    add('2026-03-10', [{ accountCode: ACC.CASH, debit: 230 }, { accountCode: ACC.SALES, credit: 200 }, { accountCode: ACC.VAT_OUTPUT, credit: 30 }], 'sale');
    add('2026-03-11', [{ accountCode: ACC.RENT, debit: 80 }, { accountCode: ACC.CASH, credit: 80 }], 'rent');
    // Internal transfer between cash and bank should not change net cash
    add('2026-03-12', [{ accountCode: ACC.BANK, debit: 100 }, { accountCode: ACC.CASH, credit: 100 }], 'deposit');

    const cf = cashFlowStatement(l.accounts, l.entries, { from: '2026-03-01', to: '2026-03-31' });
    expect(cf.openingCash).toBe(500);
    expect(cf.financingCash).toBe(1000);
    expect(cf.investingCash).toBe(-400);
    expect(cf.operatingCash).toBe(150); // 230 - 80
    expect(cf.netCashChange).toBe(750);
    expect(cf.closingCash).toBe(1250);
    expect(cf.operatingCash + cf.investingCash + cf.financingCash).toBe(cf.netCashChange);
  });

  it('partyAgingReport buckets credit balances by dueDate||date using FIFO allocation', () => {
    const docs = [
      { id: 'd1', partyId: 'c1', date: '2026-01-01', total: 100, paymentMethod: 'credit', status: 'completed' }, // 120d -> over90
      { id: 'd2', partyId: 'c1', date: '2026-02-15', total: 200, paymentMethod: 'credit', status: 'completed' }, // 75d -> days61_90
      { id: 'd3', partyId: 'c1', date: '2026-04-10', dueDate: '2026-04-20', total: 150, paymentMethod: 'credit', status: 'completed' }, // 11d -> current
      { id: 'd4', partyId: 'c1', date: '2026-01-01', total: 500, paymentMethod: 'credit', status: 'cancelled' }, // ignored
      { id: 'd5', partyId: 'c1', date: '2026-01-01', total: 300, paymentMethod: 'cash', status: 'completed' }, // ignored
      { id: 'd6', partyId: 'c2', date: '2026-03-15', total: 80, refunded: 20, paymentMethod: 'credit', status: 'completed' }, // 47d -> days31_60
    ];
    const parties = [
      { id: 'c1', name: 'Alpha', balance: 200 }, // 250 paid via FIFO -> d1(100) paid, d2(150 paid, 50 left), d3(150 left)
      { id: 'c2', name: 'Beta', balance: 60 },
      { id: 'c3', name: 'Settled', balance: 0 },
    ];
    const rep = partyAgingReport(docs, parties, '2026-05-01');
    expect(rep.rows).toHaveLength(2);
    expect(rep.rows[0]).toEqual({ partyId: 'c1', partyName: 'Alpha', current: 150, days31_60: 0, days61_90: 50, over90: 0, total: 200 });
    expect(rep.rows[1]).toEqual({ partyId: 'c2', partyName: 'Beta', current: 0, days31_60: 60, days61_90: 0, over90: 0, total: 60 });
    expect(rep.totals).toEqual({ current: 150, days31_60: 60, days61_90: 50, over90: 0, total: 260 });
  });
});

import { describe, it, expect } from 'vitest';
import { processBankOpening, revertBankOpening, processSale, cancelSale, BusinessState, Result } from './business';
import { makeState, makeOrder, opts } from './testFixtures';
import { accountBalance, trialBalance } from './accounting/reports';
import { buildDefaultChart, withSystemAccounts } from './accounting/chart';
import { pickCostCenter } from './accounting/costCenters';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const bal = (s: BusinessState, c: string) => accountBalance(s.ledger.accounts, s.ledger.entries, c);
const bank = { id: 'b1', name: 'الراجحي', amount: 5000 };

describe('bank opening balance', () => {
  it('posts Dr Bank / Cr Capital once and reverses on delete', () => {
    let s = ok(processBankOpening(makeState(), bank, opts()));
    s = ok(processBankOpening(s, bank, opts()));
    expect(bal(s, '1120')).toBe(5000);
    expect(bal(s, '3100')).toBe(5000);
    s = ok(revertBankOpening(s, 'b1', opts()));
    expect(bal(s, '1120')).toBe(0);
    s = ok(processBankOpening(s, bank, opts()));
    expect(bal(s, '1120')).toBe(5000);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('an overdraft flips the sides', () => {
    const s = ok(processBankOpening(makeState(), { ...bank, amount: -200 }, opts()));
    expect(bal(s, '1120')).toBe(-200);
  });
});

describe('cost centers on automatic entries', () => {
  const costCenters = [
    { id: 'main', isActive: true, isDefault: true },
    { id: 'branch', isActive: true, warehouseId: 'w1' },
  ];
  const tagged = (s: BusinessState) => s.ledger.entries.at(-1)!.lines.filter(l => l.costCenterId).map(l => l.accountCode);

  it('prefers the warehouse center, falls back to the default, ignores inactive ones', () => {
    expect(pickCostCenter(costCenters, 'w1')).toBe('branch');
    expect(pickCostCenter(costCenters, 'w2')).toBe('main');
    expect(pickCostCenter([{ id: 'x', isActive: false, isDefault: true }], 'w1')).toBeUndefined();
  });

  it('tags only revenue and expense lines of a sale, and the cancellation keeps the tag', () => {
    let s = ok(processSale(makeState(), makeOrder('o1', [['m1', 1]], 'cash'), opts({ costCenters })));
    expect(tagged(s).sort()).toEqual(['4100', '5100']);
    expect(s.ledger.entries.at(-1)!.lines.find(l => l.costCenterId)!.costCenterId).toBe('branch');
    s = ok(cancelSale(s, 'o1', 'x', opts({ costCenters })));
    expect(tagged(s).sort()).toEqual(['4300', '5100']);
  });
});

describe('system accounts', () => {
  it('are added to a chart saved before they existed', () => {
    const old = buildDefaultChart().filter(a => a.code !== '1135' && a.code !== '2115');
    expect(withSystemAccounts(old).map(a => a.code)).toEqual(expect.arrayContaining(['1135', '2115']));
    const full = buildDefaultChart();
    expect(withSystemAccounts(full)).toBe(full);
  });
});

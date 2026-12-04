import { describe, it, expect } from 'vitest';
import { processOpeningParty, recordTreasury, removeTreasury, reconcileParties, BusinessState, Result } from './business';
import { makeState, opts } from './testFixtures';
import { accountBalance, trialBalance } from './accounting/reports';
import { TreasuryTransaction } from '../types';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const bal = (s: BusinessState, code: string) => accountBalance(s.ledger.accounts, s.ledger.entries, code);
const base = (): BusinessState => ({ ...makeState(), customers: [], suppliers: [] });
const tx = (over: Partial<TreasuryTransaction>): TreasuryTransaction => ({
  id: 'T1', type: 'income', category: 'debt_payment', amount: 200, date: new Date().toISOString(), description: 'settle', ...over,
} as TreasuryTransaction);

describe('opening party balances', () => {
  it('customer opening balance: Dr AR / Cr Capital, ledger equals cached balance', () => {
    const s = ok(processOpeningParty(base(), 'customer', { id: 'c1', name: 'A', phone: '', balance: 500 } as any, opts()));
    expect(bal(s, '1130')).toBe(500);
    expect(bal(s, '3100')).toBe(500);
    expect(reconcileParties(s).customers).toEqual([]);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('supplier opening balance: Dr Capital / Cr AP', () => {
    const s = ok(processOpeningParty(base(), 'supplier', { id: 's1', name: 'S', phone: '', balance: 300 } as any, opts()));
    expect(bal(s, '2110')).toBe(300);
    expect(reconcileParties(s).suppliers).toEqual([]);
  });

  it('zero balance posts nothing; duplicate rejected', () => {
    const p = { id: 'c1', name: 'A', phone: '', balance: 0 } as any;
    const s = ok(processOpeningParty(base(), 'customer', p, opts()));
    expect(s.ledger.entries).toHaveLength(0);
    expect(processOpeningParty(s, 'customer', p, opts()).ok).toBe(false);
  });

  it('customer receipt lowers the cached balance AND the ledger; removing it restores both', () => {
    let s = ok(processOpeningParty(base(), 'customer', { id: 'c1', name: 'A', phone: '', balance: 500 } as any, opts()));
    s = ok(recordTreasury(s, tx({ referenceId: 'c1' }), opts()));
    expect(s.customers[0].balance).toBe(300);
    expect(bal(s, '1130')).toBe(300);
    expect(reconcileParties(s).customers).toEqual([]);
    s = ok(removeTreasury(s, 'T1', opts()));
    expect(s.customers[0].balance).toBe(500);
    expect(bal(s, '1130')).toBe(500);
  });

  it('supplier payment lowers cached balance and AP', () => {
    let s = ok(processOpeningParty(base(), 'supplier', { id: 's1', name: 'S', phone: '', balance: 300 } as any, opts()));
    s = ok(recordTreasury(s, tx({ id: 'T2', type: 'expense', amount: 100, referenceId: 's1' }), opts()));
    expect(s.suppliers[0].balance).toBe(200);
    expect(bal(s, '2110')).toBe(200);
    expect(reconcileParties(s).suppliers).toEqual([]);
  });
});

import { partyStatement } from './accounting/ledger';
describe('party statement from the journal', () => {
  it('lists opening balance and settlements with correct sides', () => {
    let s = ok(processOpeningParty(base(), 'customer', { id: 'c1', name: 'A', phone: '', balance: 500 } as any, opts()));
    s = ok(recordTreasury(s, tx({ referenceId: 'c1', amount: 120 }), opts()));
    const rows = partyStatement(s.ledger.entries, 'customer', 'c1');
    expect(rows.map(r => [r.debit, r.credit])).toEqual([[500, 0], [0, 120]]);
  });
  it('supplier: purchase side is debit column, payment is credit', () => {
    let s = ok(processOpeningParty(base(), 'supplier', { id: 's1', name: 'S', phone: '', balance: 300 } as any, opts()));
    s = ok(recordTreasury(s, tx({ id: 'T3', type: 'expense', amount: 50, referenceId: 's1' }), opts()));
    const rows = partyStatement(s.ledger.entries, 'supplier', 's1');
    expect(rows.map(r => [r.debit, r.credit])).toEqual([[300, 0], [0, 50]]);
  });
});

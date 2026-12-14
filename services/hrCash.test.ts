import { describe, it, expect } from 'vitest';
import { processHrCash, revertHrCash, BusinessState, Result } from './business';
import { makeState, opts } from './testFixtures';
import { accountBalance, trialBalance } from './accounting/reports';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const bal = (s: BusinessState, c: string) => accountBalance(s.ledger.accounts, s.ledger.entries, c);

describe('HR cash', () => {
  it('salary posts Dr Salaries / Cr Cash and a treasury expense', () => {
    const s = ok(processHrCash(makeState(), { kind: 'salary', id: 'e1-2026-12', employeeName: 'A', gross: 6000 }, opts()));
    expect(bal(s, '5200')).toBe(6000);
    expect(bal(s, '1110')).toBe(-6000);
    expect(s.treasury[0]).toMatchObject({ type: 'expense', category: 'salaries', amount: 6000 });
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('salary with advance recovery pays only the net in cash', () => {
    let s = ok(processHrCash(makeState(), { kind: 'loan_issue', id: 'L1', employeeName: 'A', amount: 1000 }, opts()));
    s = ok(processHrCash(s, { kind: 'salary', id: 'p1', employeeName: 'A', gross: 6000, advancesRecovered: 500 }, opts()));
    expect(bal(s, '1160')).toBe(500);          // 1000 advance - 500 recovered
    expect(s.treasury[0].amount).toBe(5500);   // net cash
    expect(bal(s, '1110')).toBe(-6500);        // 1000 loan + 5500 net
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('paying the same salary id twice is rejected (no double posting)', () => {
    const s = ok(processHrCash(makeState(), { kind: 'salary', id: 'p1', employeeName: 'A', gross: 100 }, opts()));
    expect(processHrCash(s, { kind: 'salary', id: 'p1', employeeName: 'A', gross: 100 }, opts()).ok).toBe(false);
  });

  it('loan repayment brings cash back and clears the advance', () => {
    let s = ok(processHrCash(makeState(), { kind: 'loan_issue', id: 'L1', employeeName: 'A', amount: 300 }, opts()));
    s = ok(processHrCash(s, { kind: 'loan_repay', id: 'L1-1', employeeName: 'A', amount: 300 }, opts()));
    expect(bal(s, '1160')).toBe(0);
    expect(bal(s, '1110')).toBe(0);
  });

  it('revertHrCash reverses loan issue/repay journal and removes LOAN-<id> treasury row', () => {
    let s = ok(processHrCash(makeState(), { kind: 'loan_issue', id: 'L9', employeeName: 'A', amount: 400 }, opts()));
    s = ok(processHrCash(s, { kind: 'loan_repay', id: 'L9-R', employeeName: 'A', amount: 150 }, opts()));
    s = ok(revertHrCash(s, 'loan_repay', 'L9-R', opts()));
    expect(s.treasury.some(t => t.id === 'LOAN-L9-R')).toBe(false);
    expect(bal(s, '1160')).toBe(400);
    s = ok(revertHrCash(s, 'loan_issue', 'L9', opts()));
    expect(s.treasury.some(t => t.id === 'LOAN-L9')).toBe(false);
    expect(bal(s, '1160')).toBe(0);
    expect(bal(s, '1110')).toBe(0);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });
});

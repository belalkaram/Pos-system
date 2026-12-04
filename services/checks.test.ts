import { describe, it, expect } from 'vitest';
import { processCheckStatus, processOpeningParty, BusinessState, Result } from './business';
import { makeState, opts } from './testFixtures';
import { accountBalance, trialBalance } from './accounting/reports';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const bal = (s: BusinessState, c: string) => accountBalance(s.ledger.accounts, s.ledger.entries, c);
const chk = { id: 'c1', number: '1001', type: 'received' as const, amount: 500, party: 'Ali' };

describe('checks', () => {
  it('pending has no accounting effect', () => {
    const s = ok(processCheckStatus(makeState(), chk, 'pending', opts()));
    expect(s.ledger.entries.length).toBe(0);
  });

  it('collected received check without a matching party goes Dr Bank / Cr other income', () => {
    const s = ok(processCheckStatus(makeState(), chk, 'collected', opts()));
    expect(bal(s, '1120')).toBe(500);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('collecting twice posts once; bounced after collected reverses it', () => {
    let s = ok(processCheckStatus(makeState(), chk, 'collected', opts()));
    s = ok(processCheckStatus(s, chk, 'collected', opts()));
    expect(bal(s, '1120')).toBe(500);
    s = ok(processCheckStatus(s, chk, 'bounced', opts()));
    expect(bal(s, '1120')).toBe(0);
    s = ok(processCheckStatus(s, chk, 'collected', opts())); // re-collect after bounce
    expect(bal(s, '1120')).toBe(500);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('received check from a known customer settles their balance; bounce restores it', () => {
    let s = ok(processOpeningParty(makeState(), 'customer', { id: 'cu1', name: 'Ali', balance: 800 }, opts()));
    s = ok(processCheckStatus(s, chk, 'collected', opts()));
    expect(s.customers.find(c => c.id === 'cu1')!.balance).toBe(300);
    s = ok(processCheckStatus(s, chk, 'bounced', opts()));
    expect(s.customers.find(c => c.id === 'cu1')!.balance).toBe(800);
  });

  it('issued check to a supplier reduces what we owe', () => {
    let s = ok(processOpeningParty(makeState(), 'supplier', { id: 's9', name: 'Sup', balance: 1000 }, opts()));
    s = ok(processCheckStatus(s, { ...chk, id: 'c2', type: 'issued', party: 'Sup' }, 'collected', opts()));
    expect(s.suppliers.find(x => x.id === 's9')!.balance).toBe(500);
    expect(bal(s, '1120')).toBe(-500);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });
});

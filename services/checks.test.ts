import { describe, it, expect } from 'vitest';
import { processCheckStatus, processOpeningParty, processSupplierDiscount, revertSupplierDiscount, BusinessState, Result } from './business';
import { makeState, opts } from './testFixtures';
import { accountBalance, trialBalance } from './accounting/reports';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const bal = (s: BusinessState, c: string) => accountBalance(s.ledger.accounts, s.ledger.entries, c);
const chk = { id: 'c1', number: '1001', type: 'received' as const, amount: 500, party: 'Ali' };

describe('checks', () => {
  it('a pending received check moves the debt to notes receivable once', () => {
    let s = ok(processOpeningParty(makeState(), 'customer', { id: 'cu1', name: 'Ali', balance: 800 }, opts()));
    s = ok(processCheckStatus(s, chk, 'pending', opts()));
    s = ok(processCheckStatus(s, chk, 'pending', opts()));
    expect(bal(s, '1135')).toBe(500);
    expect(bal(s, '1130')).toBe(300);
    expect(bal(s, '1120')).toBe(0);
    expect(s.customers.find(c => c.id === 'cu1')!.balance).toBe(300);
    s = ok(processCheckStatus(s, chk, 'collected', opts()));
    expect(bal(s, '1135')).toBe(0);
    expect(bal(s, '1120')).toBe(500);
    expect(s.customers.find(c => c.id === 'cu1')!.balance).toBe(300);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('a pending issued check sits in notes payable; bouncing it restores the supplier', () => {
    let s = ok(processOpeningParty(makeState(), 'supplier', { id: 's9', name: 'Sup', balance: 1000 }, opts()));
    const issued = { ...chk, id: 'c4', type: 'issued' as const, party: 'Sup' };
    s = ok(processCheckStatus(s, issued, 'pending', opts()));
    expect(bal(s, '2115')).toBe(500);
    expect(bal(s, '2110')).toBe(500);
    s = ok(processCheckStatus(s, issued, 'bounced', opts()));
    expect(bal(s, '2115')).toBe(0);
    expect(bal(s, '2110')).toBe(1000);
    expect(s.suppliers.find(x => x.id === 's9')!.balance).toBe(1000);
  });

  it('reversing a check collected the old way (no pending entry) restores the balance', () => {
    let s = ok(processOpeningParty(makeState(), 'customer', { id: 'cu1', name: 'Ali', balance: 800 }, opts()));
    s = { ...s, customers: s.customers.map(c => c.id === 'cu1' ? { ...c, balance: 300 } : c) };
    s.ledger.entries.push({
      id: 'old', entryNumber: 'JE-old', date: '2026-02-01', description: 'old', status: 'posted', createdAt: '', sourceType: 'check', sourceId: 'c1',
      partyType: 'customer', partyId: 'cu1',
      lines: [
        { accountId: '1120', accountCode: '1120', accountName: '', debit: 500, credit: 0 },
        { accountId: '1130', accountCode: '1130', accountName: '', debit: 0, credit: 500 },
      ],
    } as any);
    s = ok(processCheckStatus(s, chk, 'bounced', opts()));
    expect(s.customers.find(c => c.id === 'cu1')!.balance).toBe(800);
    expect(bal(s, '1120')).toBe(0);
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

  it('resolves customer/supplier by partyId before name fallback', () => {
    let s = ok(processOpeningParty(makeState(), 'customer', { id: 'cu2', name: 'شركة النور', balance: 600 }, opts()));
    s = ok(processCheckStatus(s, { id: 'c3', number: '1003', type: 'received', amount: 200, party: 'اسم مختلف', partyId: 'cu2' }, 'collected', opts()));
    expect(s.customers.find(c => c.id === 'cu2')!.balance).toBe(400);
    expect(bal(s, '1130')).toBe(400);
  });
});

describe('supplier earned discount', () => {
  it('lowers the payable, posts Dr AP / Cr other income, and can be reversed', () => {
    let s = ok(processOpeningParty(makeState(), 'supplier', { id: 's9', name: 'Sup', balance: 1000 }, opts()));
    s = ok(processSupplierDiscount(s, { id: 'SD-1', supplierId: 's9', amount: 200, reason: 'كمية' }, opts()));
    expect(s.suppliers.find(x => x.id === 's9')!.balance).toBe(800);
    expect(bal(s, '4400')).toBe(200);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
    s = ok(revertSupplierDiscount(s, 'SD-1', 200, 's9', opts()));
    expect(s.suppliers.find(x => x.id === 's9')!.balance).toBe(1000);
    expect(bal(s, '4400')).toBe(0);
  });
  it('rejects a discount larger than what is owed, a duplicate id and unknown suppliers', () => {
    let s = ok(processOpeningParty(makeState(), 'supplier', { id: 's9', name: 'Sup', balance: 100 }, opts()));
    expect(processSupplierDiscount(s, { id: 'SD-2', supplierId: 's9', amount: 500, reason: '' }, opts()).ok).toBe(false);
    expect(processSupplierDiscount(s, { id: 'SD-2', supplierId: 'nope', amount: 5, reason: '' }, opts()).ok).toBe(false);
    s = ok(processSupplierDiscount(s, { id: 'SD-3', supplierId: 's9', amount: 50, reason: '' }, opts()));
    expect(processSupplierDiscount(s, { id: 'SD-3', supplierId: 's9', amount: 10, reason: '' }, opts()).ok).toBe(false);
  });
});

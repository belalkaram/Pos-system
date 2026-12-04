import { toMinor, fromMinor } from '../money';
import { Account, ACC } from './chart';
import { JournalEntry, JournalError, dateOnly } from './journal';

/** Accounting period lock: no entry dated on/before `closedThrough` (YYYY-MM-DD) may be posted. */
export interface PeriodLock { closedThrough: string | null }

export const isDateClosed = (lock: PeriodLock, date: string): boolean =>
  !!lock.closedThrough && dateOnly(date) <= lock.closedThrough;

export const assertDateOpen = (lock: PeriodLock, date: string) => {
  if (isDateClosed(lock, date)) throw new JournalError(`Period closed through ${lock.closedThrough}: cannot post on ${dateOnly(date)}`);
};

/**
 * Period closing: builds the closing entry that zeroes all revenue/expense balances up to `through`
 * into Retained Earnings. Returns null if there is nothing to close. Does not mutate anything.
 */
export const buildClosingEntry = (
  accounts: Account[], entries: JournalEntry[], through: string, ids: { id: string; entryNumber: string },
): JournalEntry | null => {
  const net = new Map<string, number>(); // minor, debit-positive
  for (const e of entries) {
    if (e.status !== 'posted' || dateOnly(e.date) > through) continue;
    for (const l of e.lines) net.set(l.accountCode, (net.get(l.accountCode) ?? 0) + toMinor(l.debit) - toMinor(l.credit));
  }
  const lines: JournalEntry['lines'] = [];
  let retained = 0; // credit-positive to retained earnings
  for (const acc of accounts) {
    if (acc.type !== 'revenue' && acc.type !== 'expense') continue;
    const bal = net.get(acc.code) ?? 0;
    if (bal === 0) continue;
    // reverse the balance
    lines.push({
      accountId: acc.id, accountCode: acc.code, accountName: acc.nameAr,
      debit: bal < 0 ? fromMinor(-bal) : 0, credit: bal > 0 ? fromMinor(bal) : 0,
    });
    retained += bal; // expenses (debit bal) reduce retained earnings
  }
  if (!lines.length) return null;
  const re = accounts.find(a => a.code === ACC.RETAINED)!;
  lines.push({
    accountId: re.id, accountCode: re.code, accountName: re.nameAr,
    debit: retained > 0 ? fromMinor(retained) : 0, credit: retained < 0 ? fromMinor(-retained) : 0,
  });
  return {
    id: ids.id, entryNumber: ids.entryNumber, date: through, description: `قيد إقفال الفترة حتى ${through}`,
    lines, status: 'posted', createdAt: new Date().toISOString(), sourceType: 'closing', isClosing: true,
  };
};

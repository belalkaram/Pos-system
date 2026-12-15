import { toMinor, fromMinor } from '../money';
import { Account, isPostable } from './chart';

// Shape compatible with pages/Accounting/JournalEntries.tsx (+ accountId for GeneralLedger, + metadata).
export interface JournalLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  costCenterId?: string;
}

export interface JournalEntry {
  id: string;
  entryNumber: string;
  date: string; // YYYY-MM-DD or ISO
  description: string;
  lines: JournalLine[];
  status: 'draft' | 'posted';
  createdAt: string;
  sourceType?: string;
  sourceId?: string;
  reversalOf?: string;
  isClosing?: boolean;
  needsReview?: boolean;
  reviewReason?: string;
}

export class JournalError extends Error {}

export interface LineInput { accountCode: string; debit?: number; credit?: number; costCenterId?: string }

export const dateOnly = (d: string): string => d.slice(0, 10);

export const totals = (lines: { debit: number; credit: number }[]) => ({
  debit: lines.reduce((s, l) => s + toMinor(l.debit), 0),
  credit: lines.reduce((s, l) => s + toMinor(l.credit), 0),
});

export const isBalanced = (lines: { debit: number; credit: number }[]): boolean => {
  const t = totals(lines);
  return t.debit === t.credit && t.debit > 0;
};

/** Build resolved lines. Throws JournalError unless debit == credit and all accounts are valid postable accounts. */
export const buildLines = (inputs: LineInput[], accounts: Account[]): JournalLine[] => {
  const lines: JournalLine[] = [];
  for (const i of inputs) {
    const debit = fromMinor(toMinor(i.debit ?? 0));
    const credit = fromMinor(toMinor(i.credit ?? 0));
    if (debit < 0 || credit < 0) throw new JournalError('Negative amounts are not allowed');
    if (debit > 0 && credit > 0) throw new JournalError('A line cannot have both debit and credit');
    if (debit === 0 && credit === 0) continue; // drop empty lines (e.g. zero VAT)
    const acc = accounts.find(a => a.code === i.accountCode);
    if (!acc) throw new JournalError(`Unknown account ${i.accountCode}`);
    if (!acc.isActive) throw new JournalError(`Account ${i.accountCode} is inactive`);
    if (!isPostable(acc, accounts)) throw new JournalError(`Account ${i.accountCode} is not postable`);
    lines.push({
      accountId: acc.id,
      accountCode: acc.code,
      accountName: acc.nameAr,
      debit,
      credit,
      ...(i.costCenterId ? { costCenterId: i.costCenterId } : {}),
    });
  }
  if (lines.length < 2) throw new JournalError('A journal entry needs at least 2 lines');
  if (!isBalanced(lines)) throw new JournalError('Unbalanced entry: debit must equal credit');
  return lines;
};

/** Reversal entry (swap debit/credit) — the only way to "undo" a posted entry. */
export const reverseLines = (lines: JournalLine[]): JournalLine[] =>
  lines.map(l => ({ ...l, debit: l.credit, credit: l.debit }));

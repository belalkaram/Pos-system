import { allocateNumber, Counters, newJournalEntryId } from '../numbering';
import { Account } from './chart';
import { buildLines, JournalEntry, JournalError, LineInput, reverseLines } from './journal';
import { assertDateOpen, PeriodLock } from './periods';

export interface LedgerState {
  accounts: Account[];
  entries: JournalEntry[];
  lock: PeriodLock;
}

export interface PostParams {
  date: string;
  description: string;
  lines: LineInput[];
  sourceType?: string;
  sourceId?: string;
  partyType?: 'customer' | 'supplier';
  partyId?: string;
  now?: string;
  deviceCode?: string;
}

export type PartyEntry = JournalEntry & { partyType?: 'customer' | 'supplier'; partyId?: string };

/** Validates (double-entry, accounts, open period, idempotency) and appends a posted entry. Pure. */
export const postEntry = (
  ledger: LedgerState, counters: Counters, p: PostParams,
): { ledger: LedgerState; counters: Counters; entry: JournalEntry } => {
  if (p.sourceType && p.sourceId && ledger.entries.some(e => e.sourceType === p.sourceType && e.sourceId === p.sourceId)) {
    throw new JournalError(`Duplicate posting for ${p.sourceType}:${p.sourceId}`);
  }
  assertDateOpen(ledger.lock, p.date);
  const lines = buildLines(p.lines, ledger.accounts);
  const alloc = allocateNumber(counters, 'journal', p.deviceCode);
  const entry: PartyEntry = {
    id: newJournalEntryId(), entryNumber: alloc.number, date: p.date, description: p.description, lines,
    status: 'posted', createdAt: p.now ?? new Date().toISOString(), sourceType: p.sourceType, sourceId: p.sourceId,
    partyType: p.partyType, partyId: p.partyId,
  };
  return { ledger: { ...ledger, entries: [...ledger.entries, entry] }, counters: alloc.counters, entry };
};

/** Reverse a posted entry (new entry with swapped sides, dated `date`). */
export const reverseEntry = (
  ledger: LedgerState, counters: Counters, entryId: string, date: string, description: string, now?: string, deviceCode?: string,
): { ledger: LedgerState; counters: Counters; entry: JournalEntry } => {
  const orig = ledger.entries.find(e => e.id === entryId);
  if (!orig) throw new JournalError(`Entry ${entryId} not found`);
  if (ledger.entries.some(e => e.reversalOf === entryId)) throw new JournalError(`Entry ${entryId} already reversed`);
  assertDateOpen(ledger.lock, date);
  const alloc = allocateNumber(counters, 'journal', deviceCode);
  const entry: PartyEntry = {
    ...(orig as PartyEntry), id: newJournalEntryId(), entryNumber: alloc.number, date, description,
    lines: reverseLines(orig.lines), createdAt: now ?? new Date().toISOString(),
    sourceType: `${orig.sourceType ?? 'entry'}_reversal`, sourceId: orig.id, reversalOf: orig.id,
  };
  return { ledger: { ...ledger, entries: [...ledger.entries, entry] }, counters: alloc.counters, entry };
};

/** AR/AP sub-ledger: balance of one customer/supplier derived purely from journal entries. */
export const partyBalance = (entries: JournalEntry[], partyType: 'customer' | 'supplier', partyId: string): number => {
  const code = partyType === 'customer' ? '1130' : '2110';
  let net = 0; // minor, debit-positive
  for (const e of entries as PartyEntry[]) {
    if (e.status !== 'posted' || e.partyType !== partyType || e.partyId !== partyId) continue;
    for (const l of e.lines) if (l.accountCode === code) net += Math.round(l.debit * 100) - Math.round(l.credit * 100);
  }
  return (partyType === 'customer' ? net : -net) / 100;
};

export interface PartyStatementRow {
  id: string;
  date: string;
  description: string;
  sourceType?: string;
  sourceId?: string;
  /** amount that increases what the party owes us (customer) / what we owe them (supplier) */
  debit: number;
  /** amount that settles it (receipts, payments, returns) */
  credit: number;
}

/** Statement rows for one customer/supplier derived ONLY from posted journal entries (single source of truth). */
export const partyStatement = (entries: JournalEntry[], partyType: 'customer' | 'supplier', partyId: string): PartyStatementRow[] => {
  const code = partyType === 'customer' ? '1130' : '2110';
  const rows: PartyStatementRow[] = [];
  for (const e of entries as PartyEntry[]) {
    if (e.status !== 'posted' || e.partyType !== partyType || e.partyId !== partyId) continue;
    let d = 0, c = 0;
    for (const l of e.lines) if (l.accountCode === code) { d += Math.round(l.debit * 100); c += Math.round(l.credit * 100); }
    const inc = (partyType === 'customer' ? d - c : c - d) / 100; // net increase of the balance
    if (inc === 0) continue;
    rows.push({
      id: e.id, date: e.date, description: e.description, sourceType: e.sourceType, sourceId: e.sourceId,
      debit: inc > 0 ? inc : 0, credit: inc < 0 ? -inc : 0,
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
};

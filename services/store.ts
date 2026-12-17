// Thin persistence for accounting data. Keys are the ones the Accounting pages already use; the data layer
// session persists these localStorage keys into SQLite (kv store). All access is wrapped: storage may be unavailable.
import { Account, buildDefaultChart, needsChartMigration, withSystemAccounts } from './accounting/chart';
import { JournalEntry } from './accounting/journal';
import { LedgerState } from './accounting/ledger';
import { PeriodLock } from './accounting/periods';
import { CancelledDoc } from './business';
import { Counters } from './numbering';
import { getActiveDeviceTenant, loadDeviceCounters, mergeCountersMax, saveDeviceCounters } from './device';

export const KEYS = {
  accounts: 'chart_of_accounts',
  entries: 'journal_entries',
  counters: 'invoice_counters',
  cancelled: 'deleted_invoices',
  lock: 'accounting_lock',
  legacyAccounts: 'chart_of_accounts_legacy',
  legacyEntries: 'journal_entries_legacy',
} as const;

const read = <T,>(key: string, fallback: T): T => {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
};
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } };

/** Loads the ledger. First run (or a legacy/mock chart) installs the Saudi chart and archives the old data. */
export const loadLedger = (): LedgerState => {
  let accounts = read<Account[] | null>(KEYS.accounts, null);
  let entries = read<JournalEntry[]>(KEYS.entries, []);
  if (needsChartMigration(accounts)) {
    if (accounts?.length) write(KEYS.legacyAccounts, accounts);
    const known = new Set(buildDefaultChart().map(a => a.code));
    if (entries.some(e => e.lines?.some(l => !known.has(l.accountCode)))) {
      write(KEYS.legacyEntries, entries);
      entries = [];
      write(KEYS.entries, entries);
    }
    accounts = buildDefaultChart();
    write(KEYS.accounts, accounts);
  }
  const complete = withSystemAccounts(accounts!);
  if (complete !== accounts) { accounts = complete; write(KEYS.accounts, accounts); }
  return { accounts: accounts!, entries, lock: read<PeriodLock>(KEYS.lock, { closedThrough: null }) };
};

let ledgerVersion = 0;
const listeners = new Set<() => void>();
let windowHooked = false;

export const getLedgerVersion = (): number => ledgerVersion;

export const notifyLedgerChanged = (): void => {
  ledgerVersion += 1;
  for (const cb of listeners) cb();
};

export const subscribeLedger = (cb: () => void): (() => void) => {
  listeners.add(cb);
  if (!windowHooked && typeof window !== 'undefined') {
    windowHooked = true;
    window.addEventListener('ledger-updated', notifyLedgerChanged);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && windowHooked && typeof window !== 'undefined') {
      windowHooked = false;
      window.removeEventListener('ledger-updated', notifyLedgerChanged);
    }
  };
};

export const saveLedger = (l: LedgerState) => {
  write(KEYS.entries, l.entries);
  write(KEYS.lock, l.lock);
  notifyLedgerChanged();
};
export const loadCounters = (): Counters =>
  mergeCountersMax(read<Counters>(KEYS.counters, {}), loadDeviceCounters(getActiveDeviceTenant()));
export const saveCounters = (c: Counters) => {
  const merged = mergeCountersMax(loadCounters(), c);
  write(KEYS.counters, merged);
  saveDeviceCounters(merged, getActiveDeviceTenant());
};
export const loadCancelled = (): CancelledDoc[] => read<CancelledDoc[]>(KEYS.cancelled, []);
export const saveCancelled = (c: CancelledDoc[]) => write(KEYS.cancelled, c);

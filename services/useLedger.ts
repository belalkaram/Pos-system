import { useMemo, useSyncExternalStore } from 'react';
import { getLedgerVersion, loadLedger, subscribeLedger } from './store';
import type { LedgerState } from './accounting/ledger';

/** Current ledger (chart + journal entries). Re-reads storage whenever ledger changes. */
export const useLedger = (): LedgerState => {
  const version = useSyncExternalStore(subscribeLedger, getLedgerVersion, getLedgerVersion);
  return useMemo(() => loadLedger(), [version]);
};

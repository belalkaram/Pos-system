import { useMemo } from 'react';
import { useData } from '../context/DataContext';
import { loadLedger } from './store';
import type { LedgerState } from './accounting/ledger';

/** Current ledger (chart + journal entries). Re-reads storage whenever business data changes (each posting follows a data change). */
export const useLedger = (): LedgerState => {
  const { orders, purchases, treasury } = useData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => loadLedger(), [orders, purchases, treasury]);
};

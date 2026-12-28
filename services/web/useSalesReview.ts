// Printed invoices the server refused (R6): the list a manager works through on the sales page.
import { useCallback, useEffect, useState } from 'react';
import type { SaleOrder } from '../business';
import { DUPLICATE_PRINTED_ORDERS_KEY } from '../device';
import { api } from './apiClient';
import { isWebRuntime } from './runtime';

export interface SalesReviewItem {
  id: string; orderId: string; invoiceNumber: string; total: number; code: string; reason: string; order: SaleOrder;
  status: 'open' | 'reviewed'; note: string | null; userName: string | null; createdAt: string;
}

/** Refused invoices an older version kept on this device only. */
const readLocal = (): any[] => {
  try { const v = JSON.parse(localStorage.getItem(DUPLICATE_PRINTED_ORDERS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};
const localItems = (): SalesReviewItem[] => readLocal().map((o) => ({
  id: `local:${o.id}`, orderId: o.id, invoiceNumber: o.invoiceNumber ?? '', total: Number(o.total) || 0, code: 'DUPLICATE_NUMBER',
  reason: o._rejectedReason ?? '', order: o, status: 'open', note: null, userName: null, createdAt: o._rejectedAt ?? o.createdAt,
}));

export function useSalesReview() {
  const [items, setItems] = useState<SalesReviewItem[]>([]);
  const refresh = useCallback(async () => {
    if (!isWebRuntime()) return; // the desktop app writes its own database: nothing is refused later
    try {
      const { data } = await api<{ data: SalesReviewItem[] }>('GET', '/api/bridge/sales-review');
      setItems([...data.filter((x) => x.status === 'open'), ...localItems()]);
    } catch { /* no permission or offline: the list stays as it was */ }
  }, []);
  useEffect(() => {
    void refresh();
    const again = () => { void refresh(); };
    window.addEventListener('bridge-rejected', again);
    return () => window.removeEventListener('bridge-rejected', again);
  }, [refresh]);

  /** Arabic error message, or null when it was saved. */
  const resolve = async (id: string, note: string): Promise<string | null> => {
    if (id.startsWith('local:')) {
      localStorage.setItem(DUPLICATE_PRINTED_ORDERS_KEY, JSON.stringify(readLocal().filter((o) => `local:${o.id}` !== id)));
      await refresh();
      return null;
    }
    try { await api('POST', `/api/bridge/sales-review/${id}`, { note }); } catch (e) { return e instanceof Error ? e.message : String(e); }
    await refresh();
    return null;
  };
  return { items, resolve };
}

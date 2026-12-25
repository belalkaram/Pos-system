import { useCallback, useEffect, useState } from 'react';
import { isWebRuntime } from '../../../services/web/runtime';
import { api } from '../../../services/web/apiClient';

const REFRESH_MS = 5 * 60_000;

/**
 * Items whose remaining batch stock is all expired (web). Re-read periodically and after `refreshKey` changes
 * (a sale can use up the last valid batch of an item).
 */
export function useExpiredItems(refreshKey: unknown): (itemId: string) => boolean {
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!isWebRuntime()) return;
    let stopped = false;
    const load = () => api<{ data: string[] }>('GET', '/api/pos/expired-items')
      .then((r) => { if (!stopped && Array.isArray(r?.data)) setIds(new Set(r.data)); })
      .catch(() => { /* offline: keep the last answer */ });
    void load();
    // and again once the sale that triggered this refresh has reached the server
    const soon = setTimeout(load, 4000);
    const every = setInterval(load, REFRESH_MS);
    return () => { stopped = true; clearTimeout(soon); clearInterval(every); };
  }, [refreshKey]);
  return useCallback((itemId: string) => ids.has(itemId) || ids.has(`FG-${itemId}`), [ids]);
}

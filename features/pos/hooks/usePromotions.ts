import { useEffect, useMemo, useState } from 'react';
import type { CartItem } from '../../../types';
import { applyPromotions, localToday, type Promotion, type PromoResult } from '../../../services/pos/promotions';
import { isWebRuntime } from '../../../services/web/runtime';
import { api } from '../../../services/web/apiClient';

const REFRESH_MS = 5 * 60_000;

/** Active promotions from the server (web), refreshed every few minutes; none on the desktop build yet. */
export function useActivePromotions(): Promotion[] {
  const [promos, setPromos] = useState<Promotion[]>([]);
  useEffect(() => {
    if (!isWebRuntime()) return;
    let stopped = false;
    const load = () => api<{ data: Promotion[] }>('GET', '/api/pos/promotions')
      .then((r) => { if (!stopped) setPromos(r.data); })
      .catch(() => { /* no promotions is a safe fallback: the sale goes through at full price */ });
    void load();
    const t = setInterval(load, REFRESH_MS);
    return () => { stopped = true; clearInterval(t); };
  }, []);
  return promos;
}

/** Promotion discount for the priced cart (each line gets its best single promotion). */
export function useCartPromotions(cart: CartItem[], promos: Promotion[]): PromoResult {
  return useMemo(() => applyPromotions(
    cart.map((i) => ({ itemId: i.id, categoryId: i.categoryId, unitPrice: i.totalItemPrice, quantity: i.quantity })),
    promos, localToday(),
  ), [cart, promos]);
}

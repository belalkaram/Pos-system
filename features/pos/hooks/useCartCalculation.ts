import { useMemo } from 'react';
import { CartItem, AppSettings } from '../../../types';
import { calculateTotals, lineTotal } from '../../../services/totals';

/** Thin React wrapper around the pure, tested services/totals.ts (integer-halala math). */
export const useCartCalculation = (cart: CartItem[], settings: AppSettings, orderType: string, discount = 0) => {
  return useMemo(() => {
    // Menu prices are VAT-inclusive (KSA retail); service charge applies to dine-in only and is itself taxable.
    const itemsGross = cart.reduce((sum, item) => sum + lineTotal(item.totalItemPrice, item.quantity), 0);
    const t = calculateTotals({
      itemsGross,
      discount,
      serviceRate: settings.serviceRate,
      applyService: orderType === 'dine-in',
      taxRate: settings.taxRate,
      pricesIncludeTax: true,
    });
    return {
      subtotal: t.subtotal,          // items value excluding VAT (after discount)
      discount: t.discount,
      serviceCharge: t.serviceCharge,
      tax: t.tax,
      total: t.total,                // subtotal + serviceCharge + tax (exact in halalas)
      itemCount: cart.reduce((sum, i) => sum + i.quantity, 0),
    };
  }, [cart, settings.serviceRate, settings.taxRate, orderType, discount]);
};

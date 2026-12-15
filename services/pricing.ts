import type { CartItem } from '../types';
import { round2 } from './money';

export interface CustomerPrice { customerId: string; itemId: string; customPrice: number }
export interface PriceList { id: string; discountPercent: number; items: { itemId: string; customPrice: number }[]; isActive: boolean }
export interface CustomerDiscount {
  customerId: string; discountType: 'percentage' | 'fixed'; discountValue: number;
  minPurchase?: number; maxDiscount?: number; isActive: boolean;
}
export interface PricingFeatureFlags {
  priceLists?: boolean;
  customerPricing?: boolean;
  customerDiscounts?: boolean;
}
export interface PricingContext {
  customerId?: string;
  priceListId?: string;
  customerPrices: CustomerPrice[];
  priceLists: PriceList[];
  customerDiscounts: CustomerDiscount[];
  features?: PricingFeatureFlags;
}

/**
 * Base price for an item under the pricing context.
 * Precedence: customer special price > price-list item price > price-list percent discount > menu base price.
 */
export const effectiveBasePrice = (itemId: string, basePrice: number, ctx: PricingContext): number => {
  const allowCustomerPricing = ctx.features?.customerPricing !== false;
  const allowPriceLists = ctx.features?.priceLists !== false;
  const special = allowCustomerPricing && ctx.customerId
    ? ctx.customerPrices.find(p => p.customerId === ctx.customerId && p.itemId === itemId)
    : undefined;
  if (special && special.customPrice >= 0) return special.customPrice;
  const list = allowPriceLists && ctx.priceListId
    ? ctx.priceLists.find(l => l.id === ctx.priceListId && l.isActive)
    : undefined;
  if (list) {
    const li = list.items.find(i => i.itemId === itemId);
    if (li && li.customPrice >= 0) return li.customPrice;
    if (list.discountPercent > 0) return round2(basePrice * (1 - list.discountPercent / 100));
  }
  return basePrice;
};

/** Re-prices cart lines (variant/add-on surcharges stay on top of the effective base price). */
export const repriceCart = (cart: CartItem[], ctx: PricingContext): CartItem[] =>
  cart.map(i => {
    const surcharge = i.totalItemPrice - i.basePrice;
    const price = round2(effectiveBasePrice(i.id, i.basePrice, ctx) + surcharge);
    return price === i.totalItemPrice ? i : { ...i, totalItemPrice: price };
  });

/** Customer allowed-discount for a basket (gross value incl. VAT). Returns 0 when no active rule applies. */
export const customerDiscountAmount = (
  itemsGross: number,
  customerId: string | undefined,
  discounts: CustomerDiscount[],
  enabled = true,
): number => {
  if (!enabled || !customerId || itemsGross <= 0) return 0;
  let best = 0;
  for (const d of discounts) {
    if (!d.isActive || d.customerId !== customerId) continue;
    if (d.minPurchase && itemsGross < d.minPurchase) continue;
    let amt = d.discountType === 'percentage' ? itemsGross * (d.discountValue / 100) : d.discountValue;
    if (d.maxDiscount && d.maxDiscount > 0) amt = Math.min(amt, d.maxDiscount);
    best = Math.max(best, amt);
  }
  return round2(Math.min(best, itemsGross));
};

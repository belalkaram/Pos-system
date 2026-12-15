import { describe, it, expect } from 'vitest';
import { effectiveBasePrice, repriceCart, customerDiscountAmount, PricingContext } from './pricing';

const ctx = (over: Partial<PricingContext> = {}): PricingContext => ({
  customerPrices: [{ customerId: 'c1', itemId: 'm1', customPrice: 8 }],
  priceLists: [{ id: 'pl1', discountPercent: 10, isActive: true, items: [{ itemId: 'm2', customPrice: 7 }] }],
  customerDiscounts: [],
  ...over,
});

describe('pricing', () => {
  it('customer special price wins over price list', () => {
    expect(effectiveBasePrice('m1', 10, ctx({ customerId: 'c1', priceListId: 'pl1' }))).toBe(8);
  });
  it('price-list item price, then price-list percent, then base', () => {
    expect(effectiveBasePrice('m2', 10, ctx({ priceListId: 'pl1' }))).toBe(7);
    expect(effectiveBasePrice('m3', 10, ctx({ priceListId: 'pl1' }))).toBe(9);
    expect(effectiveBasePrice('m3', 10, ctx())).toBe(10);
  });
  it('inactive price list is ignored', () => {
    expect(effectiveBasePrice('m3', 10, ctx({ priceListId: 'pl1', priceLists: [{ id: 'pl1', discountPercent: 50, isActive: false, items: [] }] }))).toBe(10);
  });
  it('repriceCart keeps variant/addon surcharges', () => {
    const cart: any[] = [{ id: 'm1', basePrice: 10, totalItemPrice: 12, quantity: 1 }];
    expect(repriceCart(cart, ctx({ customerId: 'c1' }))[0].totalItemPrice).toBe(10);
  });
  it('customer discount: percentage with cap and min purchase; fixed; inactive', () => {
    const d = (o: any) => ({ customerId: 'c1', discountType: 'percentage', discountValue: 10, isActive: true, ...o });
    expect(customerDiscountAmount(100, 'c1', [d({})])).toBe(10);
    expect(customerDiscountAmount(100, 'c1', [d({ maxDiscount: 5 })])).toBe(5);
    expect(customerDiscountAmount(100, 'c1', [d({ minPurchase: 200 })])).toBe(0);
    expect(customerDiscountAmount(100, 'c1', [d({ discountType: 'fixed', discountValue: 15 })])).toBe(15);
    expect(customerDiscountAmount(100, 'c1', [d({ isActive: false })])).toBe(0);
    expect(customerDiscountAmount(100, 'c2', [d({})])).toBe(0);
  });
  it('ignores price lists, customer pricing, and customer discounts when disabled in features', () => {
    expect(effectiveBasePrice('m1', 10, ctx({ customerId: 'c1', priceListId: 'pl1', features: { customerPricing: false, priceLists: true } }))).toBe(9);
    expect(effectiveBasePrice('m1', 10, ctx({ customerId: 'c1', priceListId: 'pl1', features: { customerPricing: false, priceLists: false } }))).toBe(10);
    expect(effectiveBasePrice('m2', 10, ctx({ priceListId: 'pl1', features: { priceLists: false } }))).toBe(10);
    const d = { customerId: 'c1', discountType: 'percentage' as const, discountValue: 10, isActive: true };
    expect(customerDiscountAmount(100, 'c1', [d], false)).toBe(0);
  });
});

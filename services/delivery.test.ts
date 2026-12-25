import { describe, expect, it } from 'vitest';
import { canMoveDelivery, cashDue, deliveryFeeLine, isServiceLine } from './delivery';
import { checkOrder } from './orderCheck';
import { calculateTotals } from './totals';
import { recipeRequirements } from './inventory';

describe('delivery rules', () => {
  it('statuses move forward only and need a driver; returned is never chosen by hand', () => {
    expect(canMoveDelivery('pending', 'assigned', true)).toBe(true);
    expect(canMoveDelivery('pending', 'assigned', false)).toBe(false);
    expect(canMoveDelivery('assigned', 'out', true)).toBe(true);
    expect(canMoveDelivery('assigned', 'pending', false)).toBe(true);
    expect(canMoveDelivery('out', 'delivered', true)).toBe(true);
    expect(canMoveDelivery('pending', 'delivered', true)).toBe(false);
    expect(canMoveDelivery('delivered', 'out', true)).toBe(false);
    expect(canMoveDelivery('out', 'returned', true)).toBe(false);
  });

  it('cash to hand in: the cash part, less refunds, nothing for card or cancelled invoices', () => {
    expect(cashDue({ paymentMethod: 'cash', total: 57.5 })).toBe(57.5);
    expect(cashDue({ paymentMethod: 'cash', total: 57.5, refunded: { total: 10.2 } })).toBe(47.3);
    expect(cashDue({ paymentMethod: 'split', total: 57.5, splitPayment: { cash: 20 } })).toBe(20);
    expect(cashDue({ paymentMethod: 'card', total: 57.5 })).toBe(0);
    expect(cashDue({ paymentMethod: 'cash', total: 57.5, status: 'cancelled' })).toBe(0);
  });

  it('the fee line is VAT inclusive, passes the invoice check and uses no stock', () => {
    const fee = deliveryFeeLine(15);
    expect(isServiceLine(fee)).toBe(true);
    const t = calculateTotals({ itemsGross: 100 + 15, taxRate: 0.15 });
    expect(t).toMatchObject({ total: 115, subtotal: 100, tax: 15 });
    const order = { items: [{ quantity: 1, totalItemPrice: 100 }, fee], subtotal: 100, tax: 15, total: 115, serviceCharge: 0, discount: 0, paymentMethod: 'cash', type: 'delivery' };
    expect(checkOrder(order, { taxRate: 0.15, serviceRate: 0.1 })).toEqual({ ok: true });
    expect(recipeRequirements([{ id: fee.id, quantity: 1 }], [], [])).toEqual([]);
  });
});

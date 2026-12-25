import { describe, expect, it } from 'vitest';
import { checkOrder, financialFingerprint } from './orderCheck';
import { calculateTotals, lineTotal } from './totals';

const rates = { taxRate: 0.15, serviceRate: 0 };
const line = (price: number, quantity: number) => ({ id: 'x', nameAr: 'صنف', totalItemPrice: price, quantity });

function honest(items: { totalItemPrice: number; quantity: number }[], extra: Record<string, unknown> = {}, r = rates) {
  const gross = items.reduce((s, l) => s + lineTotal(l.totalItemPrice, l.quantity), 0);
  const discount = Number(extra.discount ?? 0);
  const t = calculateTotals({ itemsGross: gross, discount, serviceRate: r.serviceRate, applyService: extra.type === 'dine-in', taxRate: r.taxRate, pricesIncludeTax: true });
  return { id: '1', items, subtotal: t.subtotal, discount: t.discount, serviceCharge: t.serviceCharge, tax: t.tax, total: t.total, paymentMethod: 'cash', type: 'takeaway', status: 'pending', ...extra };
}

describe('server check of a sales invoice', () => {
  it('accepts what the POS computes, including weighed lines, discounts and dine-in service', () => {
    expect(checkOrder(honest([line(7.95, 0.84), line(12.5, 3)]), rates)).toEqual({ ok: true });
    expect(checkOrder(honest([line(100, 1)], { discount: 10 }), rates)).toEqual({ ok: true });
    const r = { taxRate: 0.15, serviceRate: 0.12 };
    expect(checkOrder(honest([line(35, 2)], { type: 'dine-in' }, r), r)).toEqual({ ok: true });
  });

  it('rejects a total lowered in the browser', () => {
    const o = { ...honest([line(50, 2)]), total: 1 };
    expect(checkOrder(o, rates)).toMatchObject({ ok: false, code: 'ORDER_TOTALS_MISMATCH' });
  });

  it('rejects VAT computed with another rate than the store setting', () => {
    const at5 = honest([line(115, 1)], {}, { taxRate: 0.05, serviceRate: 0 });
    expect(checkOrder(at5, rates)).toMatchObject({ ok: false, code: 'ORDER_TOTALS_MISMATCH' });
  });

  it('rejects a dine-in invoice that skipped the store service charge', () => {
    const r = { taxRate: 0.15, serviceRate: 0.1 };
    const noService = honest([line(40, 1)], { type: 'dine-in' }, rates);
    expect(checkOrder(noService, r)).toMatchObject({ ok: false, code: 'ORDER_TOTALS_MISMATCH' });
  });

  it('rejects a modifier choice with a negative price or a negative stock quantity', () => {
    const choice = (c: Record<string, unknown>) => honest([{ ...line(10, 1), selectedAddons: [{ id: 'o', nameAr: 'لوز', price: 0, groupId: 'g', ...c }] } as never]);
    expect(checkOrder(choice({ price: -2 }), rates)).toMatchObject({ code: 'ORDER_LINE_INVALID' });
    expect(checkOrder(choice({ stock: { itemId: 'i', qty: -5 } }), rates)).toMatchObject({ code: 'ORDER_LINE_INVALID' });
    expect(checkOrder(choice({ price: 0 }), rates)).toEqual({ ok: true });
  });

  it('rejects bad lines, discounts above the items, unknown payment and credit without a customer', () => {
    expect(checkOrder(honest([line(10, -1)]), rates)).toMatchObject({ code: 'ORDER_LINE_INVALID' });
    expect(checkOrder(honest([line(-5, 1)]), rates)).toMatchObject({ code: 'ORDER_LINE_INVALID' });
    expect(checkOrder({ ...honest([line(10, 1)]), items: [] }, rates)).toMatchObject({ code: 'ORDER_EMPTY' });
    expect(checkOrder({ ...honest([line(10, 1)]), discount: 50 }, rates)).toMatchObject({ code: 'ORDER_DISCOUNT_INVALID' });
    expect(checkOrder(honest([line(10, 1)], { paymentMethod: 'gift' }), rates)).toMatchObject({ code: 'ORDER_PAYMENT_INVALID' });
    expect(checkOrder(honest([line(10, 1)], { paymentMethod: 'credit' }), rates)).toMatchObject({ code: 'ORDER_CREDIT_NO_CUSTOMER' });
    expect(checkOrder(honest([line(10, 1)], { paymentMethod: 'credit', customerId: 'c1' }), rates)).toEqual({ ok: true });
  });

  it('a cancelled invoice carries no money and a status change keeps the fingerprint', () => {
    expect(checkOrder({ status: 'cancelled', items: [], total: 999 }, rates)).toEqual({ ok: true });
    const o = honest([line(10, 1)]);
    expect(financialFingerprint({ ...o, status: 'completed', completedAt: 'now' })).toBe(financialFingerprint(o));
    expect(financialFingerprint({ ...o, total: 0 })).not.toBe(financialFingerprint(o));
    // key order does not matter (the database returns jsonb keys in its own order)
    const reordered = { ...o, items: o.items.map((l) => ({ quantity: l.quantity, totalItemPrice: l.totalItemPrice, nameAr: (l as any).nameAr, id: (l as any).id })) };
    expect(financialFingerprint(reordered)).toBe(financialFingerprint(o));
  });

  it('rejects credit, split payment, and dine-in table orders when capability is disabled', () => {
    const onlyCash = new Set<string>([]);
    expect(checkOrder(honest([line(10, 1)], { paymentMethod: 'credit', customerId: 'c1' }), rates, onlyCash)).toMatchObject({ ok: false, code: 'FEATURE_DISABLED' });
    expect(checkOrder(honest([line(10, 1)], { paymentMethod: 'split' }), rates, onlyCash)).toMatchObject({ ok: false, code: 'FEATURE_DISABLED' });
    expect(checkOrder(honest([line(10, 1)], { type: 'dine-in', tableId: 't1' }), rates, onlyCash)).toMatchObject({ ok: false, code: 'FEATURE_DISABLED' });
    const allCaps = new Set(['pos.credit_sale', 'pos.split_payment', 'pos.table_select']);
    expect(checkOrder(honest([line(10, 1)], { paymentMethod: 'credit', customerId: 'c1' }), rates, allCaps)).toEqual({ ok: true });
  });
});

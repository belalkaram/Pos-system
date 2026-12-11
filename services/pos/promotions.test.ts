import { describe, expect, it } from 'vitest';
import { applyPromotions, isLive, lineSaving, localToday, type Promotion } from './promotions';

const today = '2026-12-10';
const P = (o: Partial<Promotion>): Promotion => ({ id: o.id ?? 'p', name: o.name ?? 'عرض', kind: 'percent', isActive: true, ...o });

describe('promotions engine', () => {
  it('percent off an item, a category, or the whole cart', () => {
    expect(lineSaving(P({ kind: 'percent', value: 10, itemId: 'milk' }), { itemId: 'milk', unitPrice: 6.5, quantity: 3 })).toBe(195);
    expect(lineSaving(P({ kind: 'percent', value: 10, itemId: 'milk' }), { itemId: 'tea', unitPrice: 6.5, quantity: 3 })).toBe(0);
    expect(lineSaving(P({ kind: 'percent', value: 25, categoryId: 'dairy' }), { itemId: 'x', categoryId: 'dairy', unitPrice: 4, quantity: 1 })).toBe(100);
    expect(lineSaving(P({ kind: 'percent', value: 5 }), { itemId: 'any', unitPrice: 10, quantity: 1 })).toBe(50);
  });

  it('amount off per unit, also per kg for weighed items, never above the line', () => {
    expect(lineSaving(P({ kind: 'amount', value: 1 }), { itemId: 'a', unitPrice: 7.95, quantity: 0.84 })).toBe(84);
    expect(lineSaving(P({ kind: 'amount', value: 50 }), { itemId: 'a', unitPrice: 3, quantity: 2 })).toBe(600);
  });

  it('buy 2 get 1: one free unit per 3, whole units only', () => {
    const b = P({ kind: 'buy_get', buyQty: 2, getQty: 1, itemId: 'cola' });
    expect(lineSaving(b, { itemId: 'cola', unitPrice: 3, quantity: 2 })).toBe(0);
    expect(lineSaving(b, { itemId: 'cola', unitPrice: 3, quantity: 3 })).toBe(300);
    expect(lineSaving(b, { itemId: 'cola', unitPrice: 3, quantity: 7 })).toBe(600);
    expect(lineSaving(b, { itemId: 'cola', unitPrice: 3, quantity: 1.5 })).toBe(0);
  });

  it('malformed promotions give nothing', () => {
    expect(lineSaving(P({ kind: 'percent', value: 0 }), { itemId: 'a', unitPrice: 5, quantity: 1 })).toBe(0);
    expect(lineSaving(P({ kind: 'percent', value: 150 }), { itemId: 'a', unitPrice: 5, quantity: 1 })).toBe(0);
    expect(lineSaving(P({ kind: 'buy_get', buyQty: 0, getQty: 1 }), { itemId: 'a', unitPrice: 5, quantity: 9 })).toBe(0);
  });

  it('dates and the active switch decide whether a promotion is live', () => {
    expect(isLive(P({ startsOn: '2026-12-10', endsOn: '2026-12-10' }), today)).toBe(true);
    expect(isLive(P({ startsOn: '2026-12-11' }), today)).toBe(false);
    expect(isLive(P({ endsOn: '2026-12-09' }), today)).toBe(false);
    expect(isLive(P({ isActive: false }), today)).toBe(false);
  });

  it('each line gets only its best promotion; totals per promotion are reported', () => {
    const promos = [
      P({ id: 'all5', name: 'خصم 5%', kind: 'percent', value: 5 }),
      P({ id: 'milk20', name: 'الحليب 20%', kind: 'percent', value: 20, itemId: 'milk' }),
      P({ id: 'old', name: 'منتهي', kind: 'percent', value: 90, endsOn: '2026-01-01' }),
    ];
    const r = applyPromotions([
      { itemId: 'milk', unitPrice: 10, quantity: 2 }, // 20% = 4.00 beats 5% = 1.00
      { itemId: 'bread', unitPrice: 4, quantity: 1 }, // 5% = 0.20
    ], promos, today);
    expect(r.discount).toBe(4.2);
    expect(r.applied).toEqual([
      { promotionId: 'milk20', name: 'الحليب 20%', amount: 4 },
      { promotionId: 'all5', name: 'خصم 5%', amount: 0.2 },
    ]);
    expect(applyPromotions([], promos, today)).toEqual({ discount: 0, applied: [] });
  });

  it('localToday uses the local calendar', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

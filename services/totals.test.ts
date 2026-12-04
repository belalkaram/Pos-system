import { describe, it, expect } from 'vitest';
import { calculateTotals } from './totals';
import { toMinor, fromMinor, round2, mulBp } from './money';

describe('money', () => {
  it('rounds half away from zero without float noise', () => {
    expect(toMinor(1.005)).toBe(101);
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMinor(-1.005)).toBe(-101);
    expect(round2(2.675)).toBe(2.68);
    expect(fromMinor(1999)).toBe(19.99);
    expect(mulBp(10000, 1500)).toBe(1500);
    expect(mulBp(333, 1500)).toBe(50); // 49.95 -> 50
  });
});

describe('calculateTotals', () => {
  it('extracts 15% VAT from an inclusive price', () => {
    const t = calculateTotals({ itemsGross: 115, taxRate: 0.15 });
    expect(t).toMatchObject({ subtotal: 100, tax: 15, total: 115, serviceCharge: 0 });
  });
  it('customer pays exactly the menu price when no service charge', () => {
    for (const g of [0.01, 1, 9.99, 33.33, 100.01, 999.99]) {
      const t = calculateTotals({ itemsGross: g, taxRate: 0.15 });
      expect(t.total).toBe(g);
      expect(toMinor(t.subtotal) + toMinor(t.tax)).toBe(toMinor(g));
    }
  });
  it('service charge is taxable; components sum exactly to total', () => {
    const t = calculateTotals({ itemsGross: 115, taxRate: 0.15, serviceRate: 0.12, applyService: true });
    expect(t.subtotal).toBe(100);
    expect(t.serviceCharge).toBe(12);
    expect(t.tax).toBe(16.8);
    expect(t.total).toBe(128.8);
  });
  it('invariant subtotal+service+tax=total for many inputs', () => {
    for (let i = 1; i < 500; i++) {
      const g = i * 1.37;
      const t = calculateTotals({ itemsGross: g, taxRate: 0.15, serviceRate: 0.1, applyService: i % 2 === 0, discount: i % 3 === 0 ? 1.11 : 0 });
      expect(toMinor(t.subtotal) + toMinor(t.serviceCharge) + toMinor(t.tax)).toBe(toMinor(t.total));
    }
  });
  it('discount is capped and reduces tax base', () => {
    expect(calculateTotals({ itemsGross: 50, discount: 80, taxRate: 0.15 })).toMatchObject({ discount: 50, total: 0, tax: 0 });
    const t = calculateTotals({ itemsGross: 230, discount: 115, taxRate: 0.15 });
    expect(t).toMatchObject({ subtotal: 100, tax: 15, total: 115 });
    expect(calculateTotals({ itemsGross: 200, discountPercent: 10, taxRate: 0.15 }).total).toBe(180);
  });
  it('exclusive prices add VAT on top', () => {
    expect(calculateTotals({ itemsGross: 100, taxRate: 0.15, pricesIncludeTax: false })).toMatchObject({ subtotal: 100, tax: 15, total: 115 });
  });
});

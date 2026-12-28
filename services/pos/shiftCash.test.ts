import { describe, expect, it } from 'vitest';
import { shiftBreakdown } from './shiftCash';

const shift = { id: 'SH-1', startBalance: 200 };
const order = (o: Record<string, unknown>) => ({ shiftId: 'SH-1', status: 'completed', ...o }) as any;
const tx = (t: Record<string, unknown>) => ({ type: 'income', paymentMethod: 'cash', shiftId: 'SH-1', ...t }) as any;

describe('expected drawer of an open shift', () => {
  it('counts the cash part of split payments and only this shift movements', () => {
    const r = shiftBreakdown(shift, [
      order({ id: 'a', paymentMethod: 'cash', total: 23 }),
      order({ id: 'b', paymentMethod: 'split', total: 18, splitPayment: { cash: 10, card: 8 } }),
      order({ id: 'c', paymentMethod: 'card', total: 38.64 }),
      order({ id: 'other', shiftId: 'SH-2', paymentMethod: 'cash', total: 99 }),
    ], [
      tx({ id: 'TX-S-a', amount: 23 }),
      tx({ id: 'TX-1', amount: 20 }),
      tx({ id: 'TX-2', type: 'expense', amount: 5 }),
      tx({ id: 'TX-3', amount: 500, shiftId: undefined }),
      tx({ id: 'VAR-SH-0', amount: 3 }),
    ]);
    expect(r).toEqual({ cashSales: 33, cardSales: 46.64, creditSales: 0, cashRefunds: 0, cashReceipts: 20, cashExpenses: 5, expectedBalance: 248 });
  });

  it('takes refunds and voids back out of the drawer', () => {
    const r = shiftBreakdown(shift, [
      order({ id: 'a', paymentMethod: 'cash', total: 11.5, status: 'cancelled' }),
      order({ id: 'b', paymentMethod: 'split', total: 18, splitPayment: { cash: 10, card: 8 }, refunded: { total: 9 } }),
    ], [tx({ id: 'TX-R-b-R0-C', type: 'expense', amount: 5 })]);
    expect([r.cashRefunds, r.cardSales, r.expectedBalance]).toEqual([16.5, 4, 205]);
  });
});

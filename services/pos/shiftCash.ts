// What the drawer of an open shift should hold: the same rules DataContext.closeShift applies when closing it,
// so the figure shown before counting is the figure the variance is computed from.
import type { Shift, TreasuryTransaction } from '../../types';
import type { SaleOrder } from '../business';
import { fromMinor, toMinor } from '../money';

export interface ShiftBreakdown {
  cashSales: number; cardSales: number; creditSales: number;
  cashRefunds: number; cashReceipts: number; cashExpenses: number; expectedBalance: number;
}

export function shiftBreakdown(shift: Pick<Shift, 'id' | 'startBalance'>, orders: SaleOrder[], treasury: TreasuryTransaction[]): ShiftBreakdown {
  const refundedOf = (o: SaleOrder) => toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0));
  const net = (o: SaleOrder) => Math.max(0, toMinor(o.total) - refundedOf(o));
  let cash = 0, cashBack = 0, card = 0, credit = 0;
  for (const o of orders) {
    if (o.shiftId !== shift.id) continue;
    if (o.paymentMethod === 'cash') { cash += toMinor(o.total); cashBack += refundedOf(o); }
    else if (o.paymentMethod === 'card') card += net(o);
    else if (o.paymentMethod === 'credit') credit += net(o);
    else if (o.paymentMethod === 'split' && o.splitPayment) {
      cash += toMinor(o.splitPayment.cash);
      const refunded = refundedOf(o);
      let back = 0;
      if (refunded > 0) {
        const paidOut = treasury
          .filter((t) => t.referenceId === o.id && t.id.startsWith('TX-R-') && t.id.endsWith('-C'))
          .reduce((s, t) => s + toMinor(t.amount), 0);
        back = paidOut > 0
          ? Math.min(refunded, paidOut)
          : (toMinor(o.total) > 0 ? Math.min(refunded, Math.round((refunded * toMinor(o.splitPayment.cash)) / toMinor(o.total))) : 0);
      }
      cashBack += back;
      card += Math.max(0, toMinor(o.splitPayment.card) - (refunded - back));
    }
  }
  // other cash movements of this shift (sales, refunds and the closing variance are counted above / separately)
  const other = treasury.filter((t) => t.shiftId === shift.id && t.paymentMethod !== 'bank'
    && !t.id.startsWith('TX-S-') && !t.id.startsWith('TX-R-') && !t.id.startsWith('VAR-'));
  const sum = (type: 'income' | 'expense') => other.filter((t) => t.type === type).reduce((s, t) => s + toMinor(t.amount), 0);
  const receipts = sum('income');
  const expenses = sum('expense');
  return {
    cashSales: fromMinor(cash), cardSales: fromMinor(card), creditSales: fromMinor(credit), cashRefunds: fromMinor(cashBack),
    cashReceipts: fromMinor(receipts), cashExpenses: fromMinor(expenses),
    expectedBalance: fromMinor(toMinor(shift.startBalance) + cash - cashBack + receipts - expenses),
  };
}

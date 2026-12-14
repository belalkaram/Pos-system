import { describe, it, expect } from 'vitest';
import { agentMonthSales, commissionFor, commissionRows, commissionId } from './salesTeam';

const o = (name: string, total: number, createdAt = '2026-12-03T10:00:00Z', extra = {}) => ({ status: 'completed', total, createdAt, performedBy: { name }, ...extra });

describe('sales team', () => {
  const orders = [o('Ali', 1000), o('ali ', 500), o('Ali', 300, '2026-11-30T10:00:00Z'), o('Ali', 700, '2026-12-01T00:00:00Z', { status: 'cancelled' }), o('Sam', 200), o('Ali', 400, '2026-12-02T00:00:00Z', { refunded: { total: 100 } })];

  it('sums an agent\'s month net of cancelled orders and refunds, name match is case-insensitive', () => {
    expect(agentMonthSales(orders, 'Ali', '2026-12')).toBe(1800); // 1000 + 500 + (400-100)
  });

  it('commission is a percentage rounded to 2 decimals and never negative', () => {
    expect(commissionFor(1800, 5)).toBe(90);
    expect(commissionFor(33.33, 3)).toBe(1);
    expect(commissionFor(-50, 5)).toBe(0);
  });

  it('rows are pending until a payment record exists, and the paid amount is frozen', () => {
    const agents = [{ id: 'a1', name: 'Ali', commissionRate: 5 }, { id: 'a2', name: 'Sam', commissionRate: 10, isActive: false }];
    let rows = commissionRows(agents, orders, '2026-12', []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ salesAmount: 1800, commissionAmount: 90, status: 'pending' });
    rows = commissionRows(agents, orders, '2026-12', [{ id: commissionId('a1', '2026-12'), paidDate: '2026-12-04', amount: 90 }]);
    expect(rows[0].status).toBe('paid');
  });

  it('uses ex-VAT subtotal and prioritizes salesRepId/salesRepName over performedBy', () => {
    const agents = [{ id: 'a1', name: 'Ali', commissionRate: 10 }, { id: 'a2', name: 'Sam', commissionRate: 10 }];
    const exVatOrders = [
      { status: 'completed', total: 1150, subtotal: 1000, createdAt: '2026-12-03T10:00:00Z', salesRepId: 'a2', performedBy: { name: 'Ali' } },
      { status: 'completed', total: 575, subtotal: 500, createdAt: '2026-12-04T10:00:00Z', salesRepName: 'Ali', performedBy: { name: 'Sam' }, refunded: { total: 115, subtotal: 100 } },
      { status: 'cancelled', total: 500, subtotal: 434.78, createdAt: '2026-12-05T10:00:00Z', salesRepId: 'a1' },
    ];
    const rows = commissionRows(agents, exVatOrders, '2026-12', []);
    expect(rows.find(r => r.agentId === 'a1')!.salesAmount).toBe(400);
    expect(rows.find(r => r.agentId === 'a2')!.salesAmount).toBe(1000);
  });
});

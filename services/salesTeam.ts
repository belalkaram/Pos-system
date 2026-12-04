import { round2 } from './money';

export interface AgentLite { id: string; name: string; commissionRate: number; isActive?: boolean }
export interface OrderLite {
  status: string; total: number; createdAt: string; performedBy?: { name: string };
  refunded?: { total: number };
}

const norm = (s: string) => s.trim().toLowerCase();

/** Net sales of an agent in a month ('YYYY-MM'): orders they performed, minus cancelled orders and refunds. */
export const agentMonthSales = (orders: OrderLite[], agentName: string, month: string): number =>
  round2(orders
    .filter(o => o.status !== 'cancelled' && o.performedBy && norm(o.performedBy.name) === norm(agentName) && o.createdAt.slice(0, 7) === month)
    .reduce((s, o) => s + o.total - (o.refunded?.total ?? 0), 0));

export const commissionFor = (sales: number, ratePercent: number): number => round2(Math.max(0, sales) * ratePercent / 100);

export interface CommissionRow {
  id: string; agentId: string; agentName: string; month: string;
  salesAmount: number; commissionRate: number; commissionAmount: number; status: 'pending' | 'paid'; paidDate?: string;
}
export interface PaidCommission { id: string; paidDate: string; amount?: number }

/** One row per active agent for the month; 'paid' when a payment record exists (id = COM-<agentId>-<month>). */
export const commissionRows = (agents: AgentLite[], orders: OrderLite[], month: string, paid: PaidCommission[]): CommissionRow[] =>
  agents.filter(a => a.isActive !== false).map(a => {
    const salesAmount = agentMonthSales(orders, a.name, month);
    const id = commissionId(a.id, month);
    const p = paid.find(x => x.id === id);
    return {
      id, agentId: a.id, agentName: a.name, month, salesAmount, commissionRate: a.commissionRate,
      commissionAmount: p?.amount ?? commissionFor(salesAmount, a.commissionRate), status: p ? 'paid' : 'pending', paidDate: p?.paidDate,
    };
  });

export const commissionId = (agentId: string, month: string) => `COM-${agentId}-${month}`;

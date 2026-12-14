import { round2 } from './money';

export interface AgentLite { id: string; name: string; commissionRate: number; isActive?: boolean }
export interface OrderLite {
  status: string;
  total: number;
  subtotal?: number;
  createdAt: string;
  salesRepId?: string;
  salesRepName?: string;
  performedBy?: { name: string };
  refunded?: { total: number; subtotal?: number };
}

const norm = (s: string) => s.trim().toLowerCase();

const matchesAgent = (o: OrderLite, agentName: string, agentId?: string): boolean => {
  if (o.salesRepId) {
    if (agentId) return o.salesRepId === agentId;
    if (o.salesRepName) return norm(o.salesRepName) === norm(agentName);
    return false;
  }
  if (o.salesRepName) return norm(o.salesRepName) === norm(agentName);
  return !!o.performedBy && norm(o.performedBy.name) === norm(agentName);
};

/** Net ex-VAT sales of an agent in a month ('YYYY-MM'): matched orders minus cancelled orders and refunds. */
export const agentMonthSales = (orders: OrderLite[], agentName: string, month: string, agentId?: string): number =>
  round2(orders
    .filter(o => o.status !== 'cancelled' && matchesAgent(o, agentName, agentId) && o.createdAt.slice(0, 7) === month)
    .reduce((s, o) => {
      const gross = o.subtotal ?? o.total;
      const ret = o.refunded?.subtotal ?? (o.subtotal === undefined ? (o.refunded?.total ?? 0) : 0);
      return s + gross - ret;
    }, 0));

export const commissionFor = (sales: number, ratePercent: number): number => round2(Math.max(0, sales) * ratePercent / 100);

export interface CommissionRow {
  id: string; agentId: string; agentName: string; month: string;
  salesAmount: number; commissionRate: number; commissionAmount: number; status: 'pending' | 'paid'; paidDate?: string;
}
export interface PaidCommission { id: string; paidDate: string; amount?: number }

/** One row per active agent for the month; 'paid' when a payment record exists (id = COM-<agentId>-<month>). */
export const commissionRows = (agents: AgentLite[], orders: OrderLite[], month: string, paid: PaidCommission[]): CommissionRow[] =>
  agents.filter(a => a.isActive !== false).map(a => {
    const salesAmount = agentMonthSales(orders, a.name, month, a.id);
    const id = commissionId(a.id, month);
    const p = paid.find(x => x.id === id);
    return {
      id, agentId: a.id, agentName: a.name, month, salesAmount, commissionRate: a.commissionRate,
      commissionAmount: p?.amount ?? commissionFor(salesAmount, a.commissionRate), status: p ? 'paid' : 'pending', paidDate: p?.paidDate,
    };
  });

export const commissionId = (agentId: string, month: string) => `COM-${agentId}-${month}`;

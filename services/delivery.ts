// Delivery (module `delivery`): pure rules shared by the POS, the delivery screens and the server.
import type { CartItem } from '../types';
import { lineTotal } from './totals';

/** The delivery fee is an ordinary VAT-inclusive invoice line with this fixed id; it is not a product. */
export const DELIVERY_ITEM_ID = 'SRV-DELIVERY';
export const isServiceLine = (l: { id: string }) => l.id === DELIVERY_ITEM_ID;

export const deliveryFeeLine = (fee: number): CartItem => ({
  id: DELIVERY_ITEM_ID, nameAr: 'رسوم التوصيل', nameEn: 'Delivery fee', basePrice: fee, cost: 0, categoryId: '', image: '', available: true,
  variants: [], addons: [], selectedAddons: [], quantity: 1, totalItemPrice: fee,
});

/** What travels inside the order (`order.delivery`), so an offline sale keeps it. */
export interface OrderDelivery { name: string; phone: string; address: string; note?: string; zoneId?: string }

export type DeliveryStatus = 'pending' | 'assigned' | 'out' | 'delivered' | 'returned';

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, { ar: string; en: string }> = {
  pending: { ar: 'جديد', en: 'New' },
  assigned: { ar: 'مع سائق', en: 'Assigned' },
  out: { ar: 'في الطريق', en: 'Out' },
  delivered: { ar: 'تم التسليم', en: 'Delivered' },
  returned: { ar: 'مرتجع', en: 'Returned' },
};

// `returned` is never chosen by hand: it follows the cancellation of the invoice.
const NEXT: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  pending: ['assigned'], assigned: ['out', 'pending', 'assigned'], out: ['delivered'], delivered: [], returned: [],
};
export const canMoveDelivery = (from: DeliveryStatus, to: DeliveryStatus, hasDriver: boolean) =>
  (NEXT[from]?.includes(to) ?? false) && (to === 'pending' || hasDriver);

export const isOpenDelivery = (s: DeliveryStatus) => s === 'pending' || s === 'assigned' || s === 'out';

/** Cash the driver has to hand in for this invoice: its cash part minus what was refunded. */
export function cashDue(order: {
  paymentMethod?: unknown; total?: unknown; status?: unknown; splitPayment?: { cash?: unknown } | null; refunded?: { total?: unknown } | null;
}): number {
  if (order.status === 'cancelled') return 0;
  const cash = order.paymentMethod === 'cash' ? Number(order.total) : order.paymentMethod === 'split' ? Number(order.splitPayment?.cash) : 0;
  if (!Number.isFinite(cash) || cash <= 0) return 0;
  return Math.max(0, lineTotal(cash - Number(order.refunded?.total ?? 0), 1));
}

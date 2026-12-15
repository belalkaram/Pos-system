import type { AppSettings, CartItem, MenuItem, Order } from '../types';
import { calculateTotals, lineTotal } from './totals';
import { effectiveBasePrice, PricingContext } from './pricing';

/** A mobile-sales vehicle is a warehouse: its stock lives in warehouseQuantities[vehicleWarehouseId(vehicleId)]. */
export const VEHICLE_WH_PREFIX = 'VEH-';
export const vehicleWarehouseId = (vehicleId: string): string => `${VEHICLE_WH_PREFIX}${vehicleId}`;
export const isVehicleWarehouse = (id: string): boolean => id.startsWith(VEHICLE_WH_PREFIX);

export interface VehicleOpLine { itemId: string; qty: number }

/**
 * Builds the sale document for a delivered mobile-sales operation.
 * Prices follow the customer's special prices / price list; totals use the same VAT-inclusive rules as the POS.
 */
export const buildVehicleOrder = (a: {
  id: string; orderNumber?: string; lines: VehicleOpLine[]; menuItems: MenuItem[]; settings: Pick<AppSettings, 'taxRate' | 'serviceRate'>;
  customerId?: string; method: 'cash' | 'credit'; pricing?: PricingContext; now: string; by?: { name: string; role: string };
}): { ok: true; order: Order } | { ok: false; message: string } => {
  if (a.lines.length === 0) return { ok: false, message: 'لا توجد أصناف' };
  if (a.method === 'credit' && !a.customerId) return { ok: false, message: 'البيع الآجل يتطلب عميلاً' };
  const items: CartItem[] = [];
  for (const l of a.lines) {
    const m = a.menuItems.find(x => x.id === l.itemId);
    if (!m) return { ok: false, message: `الصنف غير موجود: ${l.itemId}` };
    if (!(l.qty > 0)) return { ok: false, message: 'الكمية يجب أن تكون أكبر من صفر' };
    const price = a.pricing ? effectiveBasePrice(m.id, m.basePrice, a.pricing) : m.basePrice;
    items.push({ ...m, quantity: l.qty, selectedAddons: [], totalItemPrice: price });
  }
  const gross = items.reduce((s, i) => s + lineTotal(i.totalItemPrice, i.quantity), 0);
  const t = calculateTotals({ itemsGross: gross, discount: 0, serviceRate: a.settings.serviceRate, applyService: false, taxRate: a.settings.taxRate, pricesIncludeTax: true });
  return {
    ok: true,
    order: {
      id: a.id, ...(a.orderNumber ? { orderNumber: a.orderNumber } : {}), items, subtotal: t.subtotal, discount: 0, serviceCharge: t.serviceCharge, tax: t.tax, total: t.total,
      paymentMethod: a.method, amountReceived: a.method === 'cash' ? t.total : 0, changeAmount: 0,
      customerId: a.customerId, type: 'delivery', status: 'completed', createdAt: a.now, performedBy: a.by,
    },
  };
};

export interface VehicleDay { salesTotal: number; cashSales: number; creditSales: number; count: number }

/** Totals of delivered operations for one vehicle on one day (used by the settlement screen). */
export const vehicleDayTotals = (ops: { vehicleId: string; date: string; status: string; total: number; paymentMethod?: string }[], vehicleId: string, date: string): VehicleDay => {
  const mine = ops.filter(o => o.vehicleId === vehicleId && o.date === date && o.status === 'delivered');
  const sum = (xs: typeof mine) => Math.round(xs.reduce((s, o) => s + o.total, 0) * 100) / 100;
  return {
    salesTotal: sum(mine), cashSales: sum(mine.filter(o => o.paymentMethod !== 'credit')), creditSales: sum(mine.filter(o => o.paymentMethod === 'credit')), count: mine.length,
  };
};

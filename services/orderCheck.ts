// Server-side check of a sales invoice sent by a POS screen: the totals must be what services/totals.ts gives for
// these lines with the STORE's VAT and service rates (not the ones the browser claims). Pure, so the same rules
// can be unit-tested and reused by any writer (bridge today, a typed invoices API later).
import { calculateTotals, lineTotal } from './totals';
import { toMinor } from './money';

export interface OrderRates { taxRate: number; serviceRate: number }
export type OrderCheck = { ok: true } | { ok: false; code: string; reason: string };

const MAX_LINES = 500;
const MAX_QTY = 100_000;
const MAX_PRICE = 10_000_000;
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const fail = (code: string, reason: string): OrderCheck => ({ ok: false, code, reason });

/** JSON with object keys sorted: stored jsonb does not keep the key order the screen sent. */
const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
};

/** Fields that decide the money of an invoice; a status-only update (kitchen, delivery) does not change them. */
export const financialFingerprint = (o: Record<string, unknown>) => canonical([
  o.items, o.subtotal, o.discount, o.tax, o.serviceCharge, o.total, o.paymentMethod, o.type,
]);

export interface OrderCapabilityContext {
  isExisting?: boolean;
  prevOrder?: Record<string, unknown>;
  openTableIds?: ReadonlySet<string>;
}

export function checkOrder(
  order: Record<string, unknown>,
  rates: OrderRates,
  capabilities?: ReadonlySet<string>,
  ctx?: OrderCapabilityContext,
): OrderCheck {
  if (order.status === 'cancelled') return { ok: true }; // a voided invoice carries no money
  const items = order.items;
  if (!Array.isArray(items) || items.length === 0) return fail('ORDER_EMPTY', 'فاتورة بدون أصناف');
  if (items.length > MAX_LINES) return fail('ORDER_TOO_LARGE', 'عدد أصناف الفاتورة أكبر من المسموح');

  let gross = 0;
  for (const [i, line] of items.entries()) {
    const l = (line ?? {}) as Record<string, unknown>;
    const qty = num(l.quantity);
    const price = num(l.totalItemPrice);
    if (!Number.isFinite(qty) || qty <= 0 || qty > MAX_QTY) return fail('ORDER_LINE_INVALID', `الكمية غير صالحة في السطر ${i + 1}`);
    if (!Number.isFinite(price) || price < 0 || price > MAX_PRICE) return fail('ORDER_LINE_INVALID', `السعر غير صالح في السطر ${i + 1}`);
    // modifier choices never lower a price or give stock back
    const choices = Array.isArray(l.selectedAddons) ? l.selectedAddons as Record<string, any>[] : [];
    if (choices.some((a) => a?.groupId && (!(num(a.price) >= 0) || (a.stock && !(num(a.stock.qty) >= 0))))) {
      return fail('ORDER_LINE_INVALID', `إضافة بسعر أو كمية غير صالحة في السطر ${i + 1}`);
    }
    gross += lineTotal(price, qty);
  }

  const discount = num(order.discount ?? 0);
  if (!Number.isFinite(discount) || discount < 0) return fail('ORDER_DISCOUNT_INVALID', 'الخصم غير صالح');
  if (toMinor(discount) > toMinor(gross)) return fail('ORDER_DISCOUNT_INVALID', 'الخصم أكبر من قيمة الأصناف');

  const method = order.paymentMethod;
  if (method !== 'cash' && method !== 'card' && method !== 'credit' && method !== 'split') {
    return fail('ORDER_PAYMENT_INVALID', 'طريقة دفع غير معروفة');
  }
  if (capabilities) {
    const prevMethod = ctx?.prevOrder?.paymentMethod;
    const isExistingCredit = !!ctx?.isExisting && prevMethod === 'credit';
    if (method === 'credit' && !isExistingCredit && !capabilities.has('pos.credit_sale')) {
      return fail('FEATURE_DISABLED', 'البيع الآجل غير مفعّل لمتجرك');
    }
    const isSplit = method === 'split' || (Array.isArray(order.splitPayments) && order.splitPayments.length > 0);
    const wasSplit = prevMethod === 'split' || (Array.isArray(ctx?.prevOrder?.splitPayments) && (ctx!.prevOrder!.splitPayments as unknown[]).length > 0);
    if (isSplit && !(ctx?.isExisting && wasSplit) && !capabilities.has('pos.split_payment')) {
      return fail('FEATURE_DISABLED', 'الدفع المقسّم غير مفعّل لمتجرك');
    }
    const hasOpenTab = !!order.tableId && !!ctx?.openTableIds?.has(String(order.tableId));
    if ((order.type === 'dine-in' || !!order.tableId) && !ctx?.isExisting && !hasOpenTab && !capabilities.has('pos.table_select')) {
      return fail('FEATURE_DISABLED', 'اختيار الطاولة غير مفعّل لمتجرك');
    }
  }
  if (method === 'credit' && !order.customerId) return fail('ORDER_CREDIT_NO_CUSTOMER', 'البيع الآجل يحتاج عميلاً');

  const t = calculateTotals({
    itemsGross: gross, discount, serviceRate: rates.serviceRate, applyService: order.type === 'dine-in',
    taxRate: rates.taxRate, pricesIncludeTax: true,
  });
  for (const k of ['subtotal', 'serviceCharge', 'tax', 'total'] as const) {
    const sent = num(order[k] ?? 0);
    if (!Number.isFinite(sent) || Math.abs(toMinor(sent) - toMinor(t[k])) > 1) {
      return fail('ORDER_TOTALS_MISMATCH', `إجماليات الفاتورة لا تطابق الأصناف والضريبة (${k}: المرسل ${sent} والصحيح ${t[k]})`);
    }
  }
  return { ok: true };
}

// Business orchestration: sale / purchase / returns / cancellation / transfer / treasury.
// Pure functions: (state, input) -> { ok, state } | { ok:false, error }. Money in integer halalas internally.
import type {
  Customer, InventoryItem, MenuItem, Order, Purchase, StockMovement, Supplier, TreasuryTransaction,
} from '../types';
import { fromMinor, mulBp, round2, toMinor } from './money';
import { allocateNumber, Counters, DocType } from './numbering';
import * as stock from './inventory';
import { LedgerState, partyBalance, postEntry, reverseEntry } from './accounting/ledger';
import { saleLines, saleReturnLines, purchaseLines, purchaseReturnLines, treasuryLines, SaleAmounts } from './accounting/postings';
import { ACC } from './accounting/chart';
import { JournalEntry } from './accounting/journal';

export interface Refunded { subtotal: number; serviceCharge: number; tax: number; total: number; cogs: number }

export type SaleOrder = Order & {
  invoiceNumber?: string;
  warehouseId?: string;
  cogs?: number;
  cancelReason?: string;
  cancelledAt?: string;
  returnedQty?: Record<string, number>; // menu item id -> returned quantity
  refunded?: Refunded;
};

export type PurchaseDoc = Purchase & {
  docNumber?: string;
  status?: 'active' | 'cancelled';
  cancelReason?: string;
  cancelledAt?: string;
  vat?: number;
  returnedQty?: Record<string, number>;
  refunded?: number;
};

export interface CancelledDoc {
  id: string; type: 'sale' | 'purchase'; number: string; date: string; total: number;
  deletedAt: string; deletedBy: string; reason: string;
}

export interface BusinessState {
  inventory: InventoryItem[];
  stockMovements: StockMovement[];
  treasury: TreasuryTransaction[];
  customers: Customer[];
  suppliers: Supplier[];
  orders: SaleOrder[];
  purchases: PurchaseDoc[];
  counters: Counters;
  ledger: LedgerState;
  cancelled: CancelledDoc[];
}

export interface BusinessOptions {
  menuItems: MenuItem[];
  /** Preferred sales warehouse (settings.salesWarehouseId or the first one). */
  warehouseId: string;
  /** All warehouses, used to find one that can fulfil the whole recipe when the preferred one cannot. */
  warehouseIds?: string[];
  allowNegativeStock: boolean;
  now: string; // ISO
  by?: { name: string; role: string };
}

export type Result = { ok: true; state: BusinessState } | { ok: false; error: string; message: string };
const fail = (error: string, message: string): Result => ({ ok: false, error, message });

const dayOf = (iso: string) => iso.slice(0, 10);
const unitCost = (inv: InventoryItem[], lines: stock.StockLine[]) =>
  lines.reduce((s, l) => s + toMinor(l.quantity * (inv.find(i => i.id === l.itemId)?.costPerUnit ?? 0)), 0);

const post = (st: BusinessState, p: Parameters<typeof postEntry>[2]): BusinessState => {
  const r = postEntry(st.ledger, st.counters, p);
  return { ...st, ledger: r.ledger, counters: r.counters };
};
const alloc = (st: BusinessState, t: DocType) => {
  const r = allocateNumber(st.counters, t);
  return { number: r.number, state: { ...st, counters: r.counters } };
};

const addBalance = <T extends { id: string; balance: number }>(list: T[], id: string | undefined, delta: number): T[] =>
  id ? list.map(x => (x.id === id ? { ...x, balance: round2(x.balance + delta) } : x)) : list;

const guard = (fn: () => Result): Result => {
  try { return fn(); } catch (e) { return fail('journal', (e as Error).message); }
};

// ---------------------------------------------------------------- SALE
export const processSale = (st0: BusinessState, order: Order, o: BusinessOptions): Result => guard(() => {
  if (st0.orders.some(x => x.id === order.id)) return fail('duplicate', `Order ${order.id} already exists`);
  if (order.paymentMethod === 'credit' && !order.customerId) return fail('customer_required', 'Credit sale requires a customer');
  if (order.paymentMethod === 'credit' && !st0.customers.some(c => c.id === order.customerId)) return fail('customer_not_found', 'Customer not found');

  const lines = stock.recipeRequirements(order.items.map(i => ({ id: i.id, quantity: i.quantity })), o.menuItems.length ? o.menuItems : order.items);
  // One warehouse per sale: the preferred one if it can serve every ingredient, else the first that can.
  const candidates = [o.warehouseId, ...(o.warehouseIds ?? [])];
  const saleWh = candidates.find(w => stock.findShortages(st0.inventory, lines, w).length === 0) ?? o.warehouseId;
  const ded = stock.deductForSale(st0.inventory, lines, saleWh, { allowNegative: o.allowNegativeStock, refId: order.id, date: o.now });
  if (!ded.ok) return fail('insufficient_stock', `Insufficient stock for: ${ded.shortages.map(s => s.itemId).join(', ')}`);

  let st = alloc(st0, 'sale');
  const invoiceNumber = st.number;
  const cogs = fromMinor(unitCost(st0.inventory, lines));
  const saved: SaleOrder = { ...order, invoiceNumber, warehouseId: saleWh, cogs };
  let s: BusinessState = {
    ...st.state,
    orders: [saved, ...st.state.orders],
    inventory: ded.inventory,
    stockMovements: [...ded.movements, ...st.state.stockMovements],
    customers: order.paymentMethod === 'credit' ? addBalance(st.state.customers, order.customerId, order.total) : st.state.customers,
    treasury: order.paymentMethod === 'credit' ? st.state.treasury : [{
      id: `TX-S-${order.id}`, type: 'income', category: 'sales', amount: order.total, date: o.now,
      description: `${invoiceNumber} (${order.paymentMethod})`, referenceId: order.id, performedBy: order.performedBy ?? o.by,
    }, ...st.state.treasury],
  };
  s = post(s, {
    date: dayOf(o.now), description: `مبيعات ${invoiceNumber}`, sourceType: 'sale', sourceId: order.id, now: o.now,
    partyType: order.paymentMethod === 'credit' ? 'customer' : undefined, partyId: order.paymentMethod === 'credit' ? order.customerId : undefined,
    lines: saleLines({ subtotal: order.subtotal, serviceCharge: order.serviceCharge, tax: order.tax, total: order.total, cogs }, order.paymentMethod),
  });
  return { ok: true, state: s };
});

/** Cancel a whole sale (full reversal). Never deletes: marks cancelled with a reason and logs it. */
export const cancelSale = (st0: BusinessState, orderId: string, reason: string, o: BusinessOptions): Result => guard(() => {
  const order = st0.orders.find(x => x.id === orderId);
  if (!order) return fail('not_found', 'Order not found');
  if (order.status === 'cancelled') return fail('already_cancelled', 'Order already cancelled');
  if (!reason.trim()) return fail('reason_required', 'Cancellation reason is required');
  const rem = remainingForSale(order);
  const r = reverseSaleParts(st0, order, rem, undefined, `إلغاء ${order.invoiceNumber ?? order.id}`, `C`, o);
  if (!r.ok) return r;
  const st = r.state;
  const orders = st.orders.map(x => (x.id === orderId ? { ...x, status: 'cancelled' as const, cancelReason: reason, cancelledAt: o.now, refunded: addRefund(x.refunded, rem), returnedQty: fullQty(x) } : x));
  const cancelled: CancelledDoc = {
    id: `cd-${order.id}`, type: 'sale', number: order.invoiceNumber ?? order.id, date: order.createdAt, total: order.total,
    deletedAt: o.now, deletedBy: o.by?.name ?? '', reason,
  };
  return { ok: true, state: { ...st, orders, cancelled: [cancelled, ...st.cancelled] } };
});

const EMPTY: Refunded = { subtotal: 0, serviceCharge: 0, tax: 0, total: 0, cogs: 0 };
const addRefund = (a: Refunded | undefined, b: Refunded): Refunded => {
  const x = a ?? EMPTY;
  return {
    subtotal: fromMinor(toMinor(x.subtotal) + toMinor(b.subtotal)), serviceCharge: fromMinor(toMinor(x.serviceCharge) + toMinor(b.serviceCharge)),
    tax: fromMinor(toMinor(x.tax) + toMinor(b.tax)), total: fromMinor(toMinor(x.total) + toMinor(b.total)), cogs: fromMinor(toMinor(x.cogs) + toMinor(b.cogs)),
  };
};
const remainingForSale = (o: SaleOrder): Refunded => {
  const r = o.refunded ?? EMPTY;
  const sub = (a: number, b: number) => fromMinor(toMinor(a) - toMinor(b));
  return { subtotal: sub(o.subtotal, r.subtotal), serviceCharge: sub(o.serviceCharge, r.serviceCharge), tax: sub(o.tax, r.tax), total: sub(o.total, r.total), cogs: sub(o.cogs ?? 0, r.cogs) };
};
const fullQty = (o: SaleOrder): Record<string, number> => {
  const m: Record<string, number> = {};
  for (const i of o.items) m[i.id] = (m[i.id] ?? 0) + i.quantity;
  return m;
};

/** Shared by cancel and partial return: restores stock for `items`, treasury, customer balance and journal. */
const reverseSaleParts = (
  st0: BusinessState, order: SaleOrder, amounts: Refunded, items: { id: string; quantity: number }[] | undefined,
  desc: string, tag: string, o: BusinessOptions,
): Result => {
  const pooled = new Map<string, number>();
  for (const i of order.items) pooled.set(i.id, (pooled.get(i.id) ?? 0) + i.quantity);
  const sold = items ?? [...pooled].map(([id, q]) => ({ id, quantity: q - (order.returnedQty?.[id] ?? 0) })).filter(i => i.quantity > 0);
  const lines = stock.recipeRequirements(sold, order.items);
  const wh = order.warehouseId ?? o.warehouseId;
  const res = stock.restoreForSaleReturn(st0.inventory, lines, wh, { refId: `${order.id}-${tag}${st0.counters.sale_return ?? 0}`, date: o.now });
  const n = allocateNumber(st0.counters, 'sale_return');
  const refundId = `${order.id}-${tag}${n.seq}`;
  let s: BusinessState = {
    ...st0, counters: n.counters,
    inventory: res.inventory,
    stockMovements: [...res.movements, ...st0.stockMovements],
    customers: order.paymentMethod === 'credit' ? addBalance(st0.customers, order.customerId, -amounts.total) : st0.customers,
    treasury: order.paymentMethod === 'credit' ? st0.treasury : [{
      id: `TX-R-${refundId}`, type: 'expense', category: 'sales', amount: amounts.total, date: o.now,
      description: `${desc} (${n.number})`, referenceId: order.id, performedBy: o.by,
    }, ...st0.treasury],
  };
  s = post(s, {
    date: dayOf(o.now), description: `${desc} (${n.number})`, sourceType: 'sale_return', sourceId: refundId, now: o.now,
    partyType: order.paymentMethod === 'credit' ? 'customer' : undefined, partyId: order.paymentMethod === 'credit' ? order.customerId : undefined,
    lines: saleReturnLines(amounts as SaleAmounts, order.paymentMethod),
  });
  return { ok: true, state: s };
};

/** Partial sales return of whole units. Final return takes the exact remaining amounts (no rounding residue). */
export const returnSaleItems = (
  st0: BusinessState, orderId: string, items: { id: string; quantity: number }[], reason: string, o: BusinessOptions,
): Result => guard(() => {
  const order = st0.orders.find(x => x.id === orderId);
  if (!order) return fail('not_found', 'Order not found');
  if (order.status === 'cancelled') return fail('already_cancelled', 'Order cancelled');
  if (!reason.trim()) return fail('reason_required', 'Return reason is required');
  const prior = order.returnedQty ?? {};
  // Lines of the same menu item (different variants/add-ons) are pooled and valued at their average unit price.
  const byId = new Map<string, { qty: number; gross: number }>();
  for (const it of order.items) {
    const g = byId.get(it.id) ?? { qty: 0, gross: 0 };
    g.qty += it.quantity; g.gross += toMinor(it.totalItemPrice) * it.quantity;
    byId.set(it.id, g);
  }
  let retGross = 0, totGross = 0, finalReturn = true;
  for (const [id, g] of byId) {
    const want = items.find(x => x.id === id)?.quantity ?? 0;
    const left = g.qty - (prior[id] ?? 0);
    if (want < 0 || want > left || !Number.isFinite(want)) return fail('invalid_quantity', `Invalid return quantity for ${id}`);
    retGross += (g.gross * want) / g.qty;
    totGross += g.gross;
    if (want < left) finalReturn = false;
  }
  for (const w of items) if (w.quantity > 0 && !byId.has(w.id)) return fail('invalid_quantity', `Unknown item ${w.id}`);
  retGross = Math.round(retGross);
  if (retGross === 0) return fail('nothing_to_return', 'No items to return');
  const rem = remainingForSale(order);
  let amounts: Refunded;
  if (finalReturn) amounts = rem;
  else {
    const bp = Math.floor((retGross * 10000) / totGross); // fraction of the original
    const sub = Math.min(mulBp(toMinor(order.subtotal), bp), toMinor(rem.subtotal));
    const svc = Math.min(mulBp(toMinor(order.serviceCharge), bp), toMinor(rem.serviceCharge));
    const tax = Math.min(mulBp(toMinor(order.tax), bp), toMinor(rem.tax));
    const cogs = Math.min(mulBp(toMinor(order.cogs ?? 0), bp), toMinor(rem.cogs));
    amounts = { subtotal: fromMinor(sub), serviceCharge: fromMinor(svc), tax: fromMinor(tax), total: fromMinor(sub + svc + tax), cogs: fromMinor(cogs) };
  }
  const r = reverseSaleParts(st0, order, amounts, items.filter(i => i.quantity > 0), `مرتجع مبيعات ${order.invoiceNumber ?? order.id}: ${reason}`, 'R', o);
  if (!r.ok) return r;
  const returnedQty = { ...prior };
  for (const i of items) if (i.quantity > 0) returnedQty[i.id] = (returnedQty[i.id] ?? 0) + i.quantity;
  const orders = r.state.orders.map(x => (x.id === orderId ? { ...x, returnedQty, refunded: addRefund(x.refunded, amounts) } : x));
  return { ok: true, state: { ...r.state, orders } };
});

// ---------------------------------------------------------------- PURCHASE
export const processPurchase = (st0: BusinessState, p: Purchase & { vat?: number }, o: BusinessOptions): Result => guard(() => {
  if (st0.purchases.some(x => x.id === p.id)) return fail('duplicate', 'Purchase already exists');
  if (p.paymentMethod === 'credit' && !st0.suppliers.some(s => s.id === p.supplierId)) return fail('supplier_required', 'Credit purchase requires a supplier');
  const total = p.items.reduce((s, i) => s + toMinor(i.total), 0);
  if (total !== toMinor(p.totalAmount)) return fail('total_mismatch', 'Purchase total does not equal the sum of its items');
  const lines = p.items.map(i => ({ itemId: i.inventoryItemId, quantity: i.quantity }));
  const rec = stock.receivePurchase(st0.inventory, lines, p.warehouseId, { refId: p.id, date: o.now });
  const a = alloc(st0, 'purchase');
  const doc: PurchaseDoc = { ...p, docNumber: a.number, status: 'active' };
  let s: BusinessState = {
    ...a.state, purchases: [doc, ...a.state.purchases], inventory: rec.inventory,
    stockMovements: [...rec.movements, ...a.state.stockMovements],
    suppliers: p.paymentMethod === 'credit' ? addBalance(a.state.suppliers, p.supplierId, p.totalAmount) : a.state.suppliers,
    treasury: p.paymentMethod === 'cash' ? [{
      id: `TX-P-${p.id}`, type: 'expense', category: 'purchases', amount: p.totalAmount, date: o.now,
      description: `Purchase Inv #${p.invoiceNumber}`, referenceId: p.id, performedBy: p.performedBy ?? o.by,
    }, ...a.state.treasury] : a.state.treasury,
  };
  s = post(s, {
    date: dayOf(o.now), description: `مشتريات ${a.number}`, sourceType: 'purchase', sourceId: p.id, now: o.now,
    partyType: p.paymentMethod === 'credit' ? 'supplier' : undefined, partyId: p.paymentMethod === 'credit' ? p.supplierId : undefined,
    lines: purchaseLines({ total: p.totalAmount, vat: p.vat }, p.paymentMethod),
  });
  return { ok: true, state: s };
});

/** "Delete" a purchase = cancel with reason: stock out, supplier balance/treasury reversed, journal reversed. */
export const cancelPurchase = (st0: BusinessState, id: string, reason: string, o: BusinessOptions): Result => guard(() => {
  const p = st0.purchases.find(x => x.id === id);
  if (!p) return fail('not_found', 'Purchase not found');
  if (p.status === 'cancelled') return fail('already_cancelled', 'Purchase already cancelled');
  if (!reason.trim()) return fail('reason_required', 'Cancellation reason is required');
  const items = p.items.map(i => ({ itemId: i.inventoryItemId, quantity: i.quantity - (p.returnedQty?.[i.inventoryItemId] ?? 0) })).filter(i => i.quantity > 0);
  const remaining = fromMinor(toMinor(p.totalAmount) - toMinor(p.refunded ?? 0));
  const r = reversePurchaseParts(st0, p, items, remaining, `إلغاء ${p.docNumber ?? p.id}`, o);
  if (!r.ok) return r;
  const purchases = r.state.purchases.map(x => (x.id === id ? { ...x, status: 'cancelled' as const, cancelReason: reason, cancelledAt: o.now, refunded: p.totalAmount } : x));
  const cancelled: CancelledDoc = {
    id: `cd-${p.id}`, type: 'purchase', number: p.docNumber ?? p.invoiceNumber, date: p.date, total: p.totalAmount,
    deletedAt: o.now, deletedBy: o.by?.name ?? '', reason,
  };
  return { ok: true, state: { ...r.state, purchases, cancelled: [cancelled, ...r.state.cancelled] } };
});

const reversePurchaseParts = (
  st0: BusinessState, p: PurchaseDoc, items: stock.StockLine[], amount: number, desc: string, o: BusinessOptions,
): Result => {
  const n = allocateNumber(st0.counters, 'purchase_return');
  const refundId = `${p.id}-${n.seq}`;
  const res = stock.returnPurchase(st0.inventory, items, p.warehouseId, { allowNegative: o.allowNegativeStock, refId: refundId, date: o.now });
  if (!res.ok) return fail('insufficient_stock', `Cannot reverse: stock already consumed for ${res.shortages.map(x => x.itemId).join(', ')}`);
  // VAT share: proportional for partial, exact for the remainder
  const vatLeft = toMinor(p.vat ?? 0);
  const remainingTotal = toMinor(p.totalAmount) - toMinor(p.refunded ?? 0);
  const vatShare = remainingTotal === 0 ? 0 : Math.min(vatLeft, Math.round((vatLeft * toMinor(amount)) / remainingTotal));
  let s: BusinessState = {
    ...st0, counters: n.counters, inventory: res.inventory, stockMovements: [...res.movements, ...st0.stockMovements],
    suppliers: p.paymentMethod === 'credit' ? addBalance(st0.suppliers, p.supplierId, -amount) : st0.suppliers,
    treasury: p.paymentMethod === 'cash' ? [{
      id: `TX-PR-${refundId}`, type: 'income', category: 'purchases', amount, date: o.now,
      description: `${desc} (${n.number})`, referenceId: p.id, performedBy: o.by,
    }, ...st0.treasury] : st0.treasury,
  };
  s = post(s, {
    date: dayOf(o.now), description: `${desc} (${n.number})`, sourceType: 'purchase_return', sourceId: refundId, now: o.now,
    partyType: p.paymentMethod === 'credit' ? 'supplier' : undefined, partyId: p.paymentMethod === 'credit' ? p.supplierId : undefined,
    lines: purchaseReturnLines({ total: amount, vat: fromMinor(vatShare) }, p.paymentMethod),
  });
  return { ok: true, state: s };
};

/** Partial purchase return at the purchase cost. */
export const returnPurchaseItems = (
  st0: BusinessState, id: string, items: { inventoryItemId: string; quantity: number }[], reason: string, o: BusinessOptions,
): Result => guard(() => {
  const p = st0.purchases.find(x => x.id === id);
  if (!p) return fail('not_found', 'Purchase not found');
  if (p.status === 'cancelled') return fail('already_cancelled', 'Purchase cancelled');
  if (!reason.trim()) return fail('reason_required', 'Return reason is required');
  const prior = p.returnedQty ?? {};
  let amount = 0;
  for (const w of items) {
    if (w.quantity <= 0) continue;
    const line = p.items.find(i => i.inventoryItemId === w.inventoryItemId);
    if (!line || w.quantity > line.quantity - (prior[w.inventoryItemId] ?? 0)) return fail('invalid_quantity', `Invalid return quantity for ${w.inventoryItemId}`);
    amount += Math.round((toMinor(line.total) * w.quantity) / line.quantity);
  }
  if (amount === 0) return fail('nothing_to_return', 'No items to return');
  const lines = items.filter(i => i.quantity > 0).map(i => ({ itemId: i.inventoryItemId, quantity: i.quantity }));
  const r = reversePurchaseParts(st0, p, lines, fromMinor(amount), `مرتجع مشتريات ${p.docNumber ?? p.id}: ${reason}`, o);
  if (!r.ok) return r;
  const returnedQty = { ...prior };
  for (const i of items) if (i.quantity > 0) returnedQty[i.inventoryItemId] = (returnedQty[i.inventoryItemId] ?? 0) + i.quantity;
  const purchases = r.state.purchases.map(x => (x.id === id ? { ...x, returnedQty, refunded: fromMinor(toMinor(x.refunded ?? 0) + amount) } : x));
  return { ok: true, state: { ...r.state, purchases } };
});

// ---------------------------------------------------------------- TRANSFER
export const processTransfer = (
  st0: BusinessState, itemId: string, from: string, to: string, quantity: number, notes: string | undefined, o: BusinessOptions,
): Result => {
  const t = stock.transfer(st0.inventory, itemId, from, to, quantity, { allowNegative: o.allowNegativeStock, refId: `TR-${o.now}`, date: o.now, notes });
  if (!t.ok) return fail(t.shortages.length ? 'insufficient_stock' : 'invalid_transfer', 'Transfer rejected');
  return { ok: true, state: { ...st0, inventory: t.inventory, stockMovements: [...t.movements, ...st0.stockMovements] } };
};

// ---------------------------------------------------------------- TREASURY
/**
 * Records a manual treasury transaction and its automatic journal entry.
 * A transaction whose referenceId is a supplier (expense) / customer (income) is a debt settlement and moves AP/AR.
 * Sale/purchase documents write their own treasury rows and journal entries and must NOT come through here.
 */
export const recordTreasury = (st0: BusinessState, tx: TreasuryTransaction, o: BusinessOptions): Result => guard(() => {
  const party: 'customer' | 'supplier' | undefined =
    tx.type === 'expense' && st0.suppliers.some(x => x.id === tx.referenceId) ? 'supplier'
      : tx.type === 'income' && st0.customers.some(x => x.id === tx.referenceId) ? 'customer' : undefined;
  let s: BusinessState = { ...st0, treasury: [tx, ...st0.treasury] };
  // a settlement lowers what the party owes / what we owe (cached balance, kept equal to the ledger by reconcileParties)
  if (party === 'customer') s = { ...s, customers: addBalance(s.customers, tx.referenceId, -tx.amount) };
  if (party === 'supplier') s = { ...s, suppliers: addBalance(s.suppliers, tx.referenceId, -tx.amount) };
  s = post(s, {
    date: dayOf(tx.date || o.now), description: tx.description, sourceType: 'treasury', sourceId: tx.id, now: o.now,
    partyType: party, partyId: party ? tx.referenceId : undefined, lines: treasuryLines(tx, { party }),
  });
  return { ok: true, state: s };
});

/** Remove a manual treasury row: the row goes away, its journal entry is reversed (never deleted). */
export const removeTreasury = (st0: BusinessState, txId: string, o: BusinessOptions): Result => guard(() => {
  const entry = st0.ledger.entries.find(e => e.sourceType === 'treasury' && e.sourceId === txId);
  const removed = st0.treasury.find(t => t.id === txId);
  let s: BusinessState = { ...st0, treasury: st0.treasury.filter(t => t.id !== txId) };
  const pe = entry as (typeof entry & { partyType?: string; partyId?: string }) | undefined;
  if (removed && pe?.partyType === 'customer') s = { ...s, customers: addBalance(s.customers, pe.partyId, removed.amount) };
  if (removed && pe?.partyType === 'supplier') s = { ...s, suppliers: addBalance(s.suppliers, pe.partyId, removed.amount) };
  if (entry && !st0.ledger.entries.some(e => e.reversalOf === entry.id)) {
    const r = reverseEntry(s.ledger, s.counters, entry.id, dayOf(o.now), `عكس: ${entry.description}`, o.now);
    s = { ...s, ledger: r.ledger, counters: r.counters };
  }
  return { ok: true, state: s };
});

/** Trial-balance-independent check: customer/supplier cached balances vs balances derived from the journal. */
export const reconcileParties = (st: BusinessState): { customers: string[]; suppliers: string[] } => ({
  customers: st.customers.filter(c => round2(partyBalance(st.ledger.entries, 'customer', c.id)) !== round2(c.balance)).map(c => c.id),
  suppliers: st.suppliers.filter(s => round2(partyBalance(st.ledger.entries, 'supplier', s.id)) !== round2(s.balance)).map(s => s.id),
});

// ---------------------------------------------------------------- OPENING STOCK
/**
 * Adds a new inventory item. When it carries opening quantities, the stock value (qty x cost) is posted
 * Dr Inventory / Cr Capital (opening balance) and an 'adjustment' stock movement is written per warehouse,
 * so the balance sheet never shows negative inventory once the stock starts to be consumed.
 */
export const processOpeningStock = (st0: BusinessState, item: InventoryItem, o: BusinessOptions): Result => guard(() => {
  if (st0.inventory.some(x => x.id === item.id)) return fail('duplicate', `Inventory item ${item.id} already exists`);
  const entries = Object.entries(item.warehouseQuantities || {}).filter(([, q]) => q > 0);
  const value = entries.reduce((s, [, q]) => s + toMinor(q * (item.costPerUnit || 0)), 0);
  let s: BusinessState = {
    ...st0,
    inventory: [...st0.inventory, item],
    stockMovements: [
      ...entries.map(([warehouseId, quantity]): StockMovement => ({
        id: `OPEN-${item.id}-${warehouseId}`, itemId: item.id, warehouseId, type: 'adjustment', quantity, date: o.now, notes: 'رصيد افتتاحي',
      })),
      ...st0.stockMovements,
    ],
  };
  if (value > 0) {
    s = post(s, {
      date: dayOf(o.now), description: `رصيد افتتاحي للمخزون - ${item.nameAr}`, sourceType: 'opening_stock', sourceId: item.id, now: o.now,
      lines: [{ accountCode: ACC.INVENTORY, debit: fromMinor(value) }, { accountCode: ACC.CAPITAL, credit: fromMinor(value) }],
    });
  }
  return { ok: true, state: s };
});

// ---------------------------------------------------------------- OPENING PARTY BALANCE
/**
 * Adds a customer/supplier. A non-zero opening balance is posted so AR/AP in the ledger equals the party balance:
 * customer owes us: Dr AR / Cr Capital; supplier we owe: Dr Capital / Cr AP (negative balances flip the sides).
 */
export const processOpeningParty = (
  st0: BusinessState, kind: 'customer' | 'supplier', party: { id: string; name: string; balance: number }, o: BusinessOptions,
): Result => guard(() => {
  const list = kind === 'customer' ? st0.customers : st0.suppliers;
  if (list.some(x => x.id === party.id)) return fail('duplicate', `Party ${party.id} already exists`);
  let s: BusinessState = kind === 'customer'
    ? { ...st0, customers: [...st0.customers, party as any] }
    : { ...st0, suppliers: [...st0.suppliers, party as any] };
  const bal = round2(party.balance || 0);
  if (bal !== 0) {
    const abs = Math.abs(bal);
    const partyAcc = kind === 'customer' ? ACC.AR : ACC.AP;
    const partyDebit = kind === 'customer' ? bal > 0 : bal < 0;
    s = post(s, {
      date: dayOf(o.now), description: `رصيد افتتاحي - ${party.name}`, sourceType: 'opening_party', sourceId: party.id, now: o.now,
      partyType: kind, partyId: party.id,
      lines: partyDebit
        ? [{ accountCode: partyAcc, debit: abs }, { accountCode: ACC.CAPITAL, credit: abs }]
        : [{ accountCode: ACC.CAPITAL, debit: abs }, { accountCode: partyAcc, credit: abs }],
    });
  }
  return { ok: true, state: s };
});

// ---------------------------------------------------------------- HR CASH (payroll / employee advances)
export type HrCashInput =
  | { kind: 'salary'; id: string; employeeName: string; gross: number; advancesRecovered?: number; date?: string }
  | { kind: 'loan_issue'; id: string; employeeName: string; amount: number; date?: string }
  | { kind: 'loan_repay'; id: string; employeeName: string; amount: number; date?: string };

/**
 * Cash movements of the HR module, written to the treasury AND the journal (idempotent per id):
 * salary: Dr Salaries(gross) / Cr Cash(gross - recovered) / Cr Employee advances(recovered)
 * loan_issue: Dr Employee advances / Cr Cash;  loan_repay: Dr Cash / Cr Employee advances.
 */
export const processHrCash = (st0: BusinessState, i: HrCashInput, o: BusinessOptions): Result => guard(() => {
  const date = i.date || o.now;
  if (i.kind === 'salary') {
    const rec = round2(i.advancesRecovered ?? 0);
    const cash = fromMinor(toMinor(i.gross) - toMinor(rec));
    if (i.gross <= 0 || cash < 0) return fail('invalid_amount', 'Invalid salary amount');
    let s: BusinessState = st0;
    if (cash > 0) {
      s = { ...s, treasury: [{ id: `SAL-${i.id}`, type: 'expense', category: 'salaries', amount: cash, date, description: `راتب ${i.employeeName}`, performedBy: o.by }, ...s.treasury] };
    }
    s = post(s, {
      date: dayOf(date), description: `راتب ${i.employeeName}`, sourceType: 'payroll', sourceId: i.id, now: o.now,
      lines: [
        { accountCode: ACC.SALARIES, debit: i.gross },
        ...(cash > 0 ? [{ accountCode: ACC.CASH, credit: cash }] : []),
        ...(rec > 0 ? [{ accountCode: ACC.EMP_ADVANCES, credit: rec }] : []),
      ],
    });
    return { ok: true, state: s };
  }
  if (i.amount <= 0) return fail('invalid_amount', 'Invalid amount');
  const issue = i.kind === 'loan_issue';
  let s: BusinessState = {
    ...st0,
    treasury: [{
      id: `LOAN-${i.id}`, type: issue ? 'expense' : 'income', category: 'other', amount: i.amount, date,
      description: issue ? `سلفة للموظف ${i.employeeName}` : `سداد سلفة من ${i.employeeName}`, performedBy: o.by,
    }, ...st0.treasury],
  };
  s = post(s, {
    date: dayOf(date), description: issue ? `سلفة موظف - ${i.employeeName}` : `سداد سلفة - ${i.employeeName}`,
    sourceType: issue ? 'loan_issue' : 'loan_repay', sourceId: i.id, now: o.now,
    lines: issue
      ? [{ accountCode: ACC.EMP_ADVANCES, debit: i.amount }, { accountCode: ACC.CASH, credit: i.amount }]
      : [{ accountCode: ACC.CASH, debit: i.amount }, { accountCode: ACC.EMP_ADVANCES, credit: i.amount }],
  });
  return { ok: true, state: s };
});

// ---------------------------------------------------------------- FIXED ASSETS
/** Purchase of a fixed asset paid in cash: Dr Fixed assets / Cr Cash (+ treasury row). Idempotent per asset id. */
export const processAssetPurchase = (
  st0: BusinessState, a: { id: string; name: string; value: number; date?: string }, o: BusinessOptions,
): Result => guard(() => {
  if (a.value <= 0) return fail('invalid_amount', 'Invalid asset value');
  const date = a.date || o.now;
  let s: BusinessState = {
    ...st0,
    treasury: [{ id: `ASSET-${a.id}`, type: 'expense', category: 'other', amount: a.value, date, description: `شراء أصل ثابت: ${a.name}`, performedBy: o.by }, ...st0.treasury],
  };
  s = post(s, {
    date: dayOf(date), description: `شراء أصل ثابت - ${a.name}`, sourceType: 'asset_purchase', sourceId: a.id, now: o.now,
    lines: [{ accountCode: ACC.FIXED_ASSETS, debit: a.value }, { accountCode: ACC.CASH, credit: a.value }],
  });
  return { ok: true, state: s };
});

/** Monthly depreciation: Dr Depreciation expense / Cr Accumulated depreciation. Idempotent per asset+period. */
export const processDepreciation = (
  st0: BusinessState, d: { assetId: string; name: string; amount: number; period: string }, o: BusinessOptions,
): Result => guard(() => {
  if (d.amount <= 0) return fail('invalid_amount', 'Nothing to depreciate');
  const s = post(st0, {
    date: dayOf(o.now), description: `إهلاك ${d.period} - ${d.name}`, sourceType: 'depreciation', sourceId: `${d.assetId}-${d.period}`, now: o.now,
    lines: [{ accountCode: ACC.DEPRECIATION, debit: d.amount }, { accountCode: ACC.ACCUM_DEPR, credit: d.amount }],
  });
  return { ok: true, state: s };
});

// ---------------------------------------------------------------- MANUFACTURING
export interface ProductionInput {
  orderId: string;
  outputItemId: string;      // menu/product id the recipe produces
  outputName: string;
  recipeYield: number;       // units produced by ONE run of the recipe
  ingredients: { itemId: string; quantity: number }[]; // per run
  quantity: number;          // units ordered
}

/**
 * Completes a manufacturing order: consumes raw materials from the sales warehouse and adds the finished product
 * as an inventory item `FG-<outputItemId>` at weighted-average cost. Both sides are inventory, so the ledger is
 * unchanged (raw -> finished goods). Fails on shortage unless negative stock is allowed. Idempotent per order id.
 */
export const processProduction = (st0: BusinessState, p: ProductionInput, o: BusinessOptions): Result => guard(() => {
  if (p.quantity <= 0 || p.recipeYield <= 0) return fail('invalid_amount', 'Invalid quantity');
  if (st0.stockMovements.some(m => m.id.startsWith(`PROD-${p.orderId}-`))) return fail('duplicate', 'Order already completed');
  const wh = o.warehouseId;
  const scale = p.quantity / p.recipeYield;
  const lines = p.ingredients.filter(i => i.itemId && i.quantity > 0).map(i => ({ itemId: i.itemId, quantity: Math.round(i.quantity * scale * 1000) / 1000 }));
  if (!lines.length) return fail('no_ingredients', 'Recipe has no ingredients');
  const shortages = stock.findShortages(st0.inventory, lines, wh);
  if (shortages.length && !o.allowNegativeStock) return fail('insufficient_stock', 'Not enough raw material');
  const cost = lines.reduce((sum, l) => sum + toMinor(l.quantity * (st0.inventory.find(i => i.id === l.itemId)?.costPerUnit ?? 0)), 0);
  const unitCostOut = fromMinor(Math.round(cost / p.quantity));
  const fgId = `FG-${p.outputItemId}`;
  let inv = stock.applyDeltas(st0.inventory, lines.map(l => ({ itemId: l.itemId, warehouseId: wh, delta: -l.quantity })));
  const existing = inv.find(i => i.id === fgId);
  if (existing) {
    const onHand = Object.values(existing.warehouseQuantities).reduce((a, b) => a + b, 0);
    const newCost = onHand + p.quantity > 0 ? (onHand * existing.costPerUnit + p.quantity * unitCostOut) / (onHand + p.quantity) : unitCostOut;
    inv = stock.applyDeltas(inv.map(i => (i.id === fgId ? { ...i, costPerUnit: round2(newCost) } : i)), [{ itemId: fgId, warehouseId: wh, delta: p.quantity }]);
  } else {
    inv = [...inv, { id: fgId, nameAr: p.outputName, nameEn: p.outputName, unit: 'وحدة', minLevel: 0, costPerUnit: unitCostOut, warehouseQuantities: { [wh]: p.quantity } } as InventoryItem];
  }
  const date = o.now;
  const moves: StockMovement[] = [
    ...lines.map((l): StockMovement => ({ id: `PROD-${p.orderId}-${l.itemId}-${wh}-out`, itemId: l.itemId, warehouseId: wh, type: 'production', quantity: -l.quantity, date, notes: `استهلاك تصنيع ${p.orderId}` })),
    { id: `PROD-${p.orderId}-${fgId}-${wh}-in`, itemId: fgId, warehouseId: wh, type: 'production', quantity: p.quantity, date, notes: `إنتاج ${p.outputName} (${p.orderId})` },
  ];
  return { ok: true, state: { ...st0, inventory: inv, stockMovements: [...moves, ...st0.stockMovements] } };
});

// ---------------------------------------------------------------- STOCK ADJUSTMENT (count / add / issue vouchers)
export interface StockAdjustmentInput { id: string; itemId: string; delta: number; reason: string; warehouseId?: string }

/**
 * Changes on-hand quantity by a signed delta (stock count difference, add voucher, issue voucher) at the item's cost.
 * gain: Dr Inventory / Cr Other income; loss: Dr General expense / Cr Inventory. Idempotent per id.
 */
export const processStockAdjustment = (st0: BusinessState, a: StockAdjustmentInput, o: BusinessOptions): Result => guard(() => {
  const wh = a.warehouseId || o.warehouseId;
  const item = st0.inventory.find(i => i.id === a.itemId);
  if (!item) return fail('unknown_item', 'Inventory item not found');
  if (!a.delta) return fail('invalid_amount', 'Zero adjustment');
  if (a.delta < 0 && !o.allowNegativeStock && stock.getQty(item, wh) + 1e-9 < -a.delta) return fail('insufficient_stock', 'Not enough stock');
  const value = toMinor(Math.abs(a.delta) * item.costPerUnit);
  let s: BusinessState = {
    ...st0,
    inventory: stock.applyDeltas(st0.inventory, [{ itemId: a.itemId, warehouseId: wh, delta: a.delta }]),
    stockMovements: [{ id: `ADJ-${a.id}-${a.itemId}-${wh}`, itemId: a.itemId, warehouseId: wh, type: 'adjustment', quantity: a.delta, date: o.now, notes: a.reason }, ...st0.stockMovements],
  };
  if (value > 0) {
    const v = fromMinor(value);
    s = post(s, {
      date: dayOf(o.now), description: `${a.reason} - ${item.nameAr}`, sourceType: 'stock_adjustment', sourceId: `${a.id}-${a.itemId}`, now: o.now,
      lines: a.delta > 0
        ? [{ accountCode: ACC.INVENTORY, debit: v }, { accountCode: ACC.OTHER_INCOME, credit: v }]
        : [{ accountCode: ACC.GENERAL_EXP, debit: v }, { accountCode: ACC.INVENTORY, credit: v }],
    });
  }
  return { ok: true, state: s };
});

// ---------------------------------------------------------------- CASH <-> BANK TRANSFER
/** Moves money between cash on hand (1110) and bank (1120). Journal only: both sides are assets. Idempotent per id. */
export const processCashTransfer = (
  st0: BusinessState, t: { id: string; from: 'cash' | 'bank'; to: 'cash' | 'bank'; amount: number; notes?: string; date?: string }, o: BusinessOptions,
): Result => guard(() => {
  if (t.amount <= 0 || t.from === t.to) return fail('invalid_transfer', 'Invalid transfer');
  const code = (k: 'cash' | 'bank') => (k === 'cash' ? ACC.CASH : ACC.BANK);
  const s = post(st0, {
    date: dayOf(t.date || o.now), description: t.notes ? `تحويل داخلي - ${t.notes}` : 'تحويل داخلي بين الصندوق والبنك',
    sourceType: 'cash_transfer', sourceId: t.id, now: o.now,
    lines: [{ accountCode: code(t.to), debit: t.amount }, { accountCode: code(t.from), credit: t.amount }],
  });
  return { ok: true, state: s };
});

// ---------------------------------------------------------------- CHECKS
export interface CheckDoc { id: string; number: string; type: 'received' | 'issued'; amount: number; party: string; date?: string }

/**
 * Check lifecycle. A pending check has no accounting effect; 'collected' posts to the bank
 * (received: Dr Bank / Cr AR or other income; issued: Dr AP or expense / Cr Bank, party balance adjusted when the
 * party name matches a customer/supplier). Leaving 'collected' (bounced / back to pending) reverses the entry.
 */
export const processCheckStatus = (
  st0: BusinessState, c: CheckDoc, status: 'pending' | 'collected' | 'bounced', o: BusinessOptions,
): Result => guard(() => {
  if (c.amount <= 0) return fail('invalid_amount', 'Invalid check amount');
  const mine = st0.ledger.entries.filter(e => e.sourceType === 'check' && (e.sourceId === c.id || e.sourceId.startsWith(c.id + '#')));
  const live = mine.find(e => !e.reversalOf && !st0.ledger.entries.some(r => r.reversalOf === e.id));
  const partyOf = () => {
    const name = c.party.trim().toLowerCase();
    if (!name) return undefined;
    return c.type === 'received'
      ? st0.customers.find(x => x.name.trim().toLowerCase() === name)
      : st0.suppliers.find(x => x.name.trim().toLowerCase() === name);
  };
  if (status === 'collected') {
    if (live) return { ok: true, state: st0 };
    const p = partyOf();
    const received = c.type === 'received';
    const lines = received
      ? [{ accountCode: ACC.BANK, debit: c.amount }, { accountCode: p ? ACC.AR : ACC.OTHER_INCOME, credit: c.amount }]
      : [{ accountCode: p ? ACC.AP : ACC.GENERAL_EXP, debit: c.amount }, { accountCode: ACC.BANK, credit: c.amount }];
    let s = post(st0, {
      date: dayOf(c.date || o.now), description: `${received ? 'تحصيل شيك' : 'صرف شيك'} رقم ${c.number}${c.party ? ' - ' + c.party : ''}`,
      sourceType: 'check', sourceId: mine.length === 0 ? c.id : `${c.id}#${mine.length}`, now: o.now,
      partyType: p ? (received ? 'customer' : 'supplier') : undefined, partyId: p?.id, lines,
    });
    if (p) s = received ? { ...s, customers: addBalance(s.customers, p.id, -c.amount) } : { ...s, suppliers: addBalance(s.suppliers, p.id, -c.amount) };
    return { ok: true, state: s };
  }
  if (!live) return { ok: true, state: st0 };
  const r = reverseEntry(st0.ledger, st0.counters, live.id, dayOf(o.now), `عكس: ${live.description}`, o.now);
  let s: BusinessState = { ...st0, ledger: r.ledger, counters: r.counters };
  const pe = live as typeof live & { partyType?: string; partyId?: string };
  if (pe.partyType === 'customer') s = { ...s, customers: addBalance(s.customers, pe.partyId, c.amount) };
  if (pe.partyType === 'supplier') s = { ...s, suppliers: addBalance(s.suppliers, pe.partyId, c.amount) };
  return { ok: true, state: s };
});

// ---------------------------------------------------------------- SUPPLIER EARNED DISCOUNT
export interface SupplierDiscountInput { id: string; supplierId: string; amount: number; reason: string; date?: string }

/** Discount earned from a supplier lowers what we owe: Dr Accounts payable / Cr Other income; cached balance follows. */
export const processSupplierDiscount = (st0: BusinessState, d: SupplierDiscountInput, o: BusinessOptions): Result => guard(() => {
  const sup = st0.suppliers.find(x => x.id === d.supplierId);
  if (!sup) return fail('supplier_not_found', 'Supplier not found');
  if (!(d.amount > 0)) return fail('invalid_amount', 'Invalid discount amount');
  if (toMinor(d.amount) > toMinor(Math.max(0, sup.balance))) return fail('exceeds_balance', 'Discount exceeds what is owed to the supplier');
  let s = post(st0, {
    date: dayOf(d.date || o.now), description: `خصم مكتسب من ${sup.name}${d.reason ? ' - ' + d.reason : ''}`,
    sourceType: 'supplier_discount', sourceId: d.id, now: o.now, partyType: 'supplier', partyId: sup.id,
    lines: [{ accountCode: ACC.AP, debit: d.amount }, { accountCode: ACC.OTHER_INCOME, credit: d.amount }],
  });
  s = { ...s, suppliers: addBalance(s.suppliers, sup.id, -d.amount) };
  return { ok: true, state: s };
});

/** Deleting a discount reverses its journal entry (never erases it) and restores the supplier balance. */
export const revertSupplierDiscount = (st0: BusinessState, id: string, amount: number, supplierId: string, o: BusinessOptions): Result => guard(() => {
  const e = st0.ledger.entries.find(x => x.sourceType === 'supplier_discount' && x.sourceId === id);
  if (!e || st0.ledger.entries.some(x => x.reversalOf === e.id)) return { ok: true, state: st0 };
  const r = reverseEntry(st0.ledger, st0.counters, e.id, dayOf(o.now), `عكس: ${e.description}`, o.now);
  return { ok: true, state: { ...st0, ledger: r.ledger, counters: r.counters, suppliers: addBalance(st0.suppliers, supplierId, amount) } };
});

export type { JournalEntry };
export { ACC, reverseEntry };

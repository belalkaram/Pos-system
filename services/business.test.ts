import { describe, it, expect } from 'vitest';
import { cancelPurchase, cancelSale, processPurchase, processSale, processTransfer, reconcileParties, recordTreasury, removeTreasury, returnPurchaseItems, returnSaleItems, BusinessState, Result } from './business';
import { makeOrder, makeState, opts } from './testFixtures';
import { trialBalance, accountBalance, balanceSheet } from './accounting/reports';
import { partyBalance } from './accounting/ledger';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const qty = (s: BusinessState, id: string, wh = 'w1') => s.inventory.find(i => i.id === id)!.warehouseQuantities[wh];
const bal = (s: BusinessState, code: string) => accountBalance(s.ledger.accounts, s.ledger.entries, code);

describe('sale', () => {
  it('cash sale deducts recipe stock, writes movements, treasury, balanced journal, invoice number', () => {
    const s = ok(processSale(makeState(), makeOrder('1', [['m1', 2], ['m2', 1], ['m3', 3]], 'cash'), opts()));
    expect(qty(s, 'i-meat')).toBe(9.6);
    expect(qty(s, 'i-bun')).toBe(98);
    expect(qty(s, 'i-coffee')).toBe(4.98);
    expect(s.stockMovements).toHaveLength(3);
    expect(s.orders[0].invoiceNumber).toBe('INV-000001');
    const total = 2 * 23 + 11.5 + 6;
    expect(s.treasury[0]).toMatchObject({ type: 'income', category: 'sales', amount: total });
    expect(bal(s, '1110')).toBe(total);
    expect(bal(s, '2120')).toBeCloseTo(total - total / 1.15, 2);
    expect(bal(s, '5100')).toBe(2 * (0.2 * 40 + 0.5) + 0.02 * 120); // 17+2.4
    expect(bal(s, '1140')).toBe(-(17 + 2.4));
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });
  it('invoice numbers are sequential and gap-free even when a sale is rejected', () => {
    let s = ok(processSale(makeState(), makeOrder('1', [['m3', 1]], 'cash'), opts()));
    const bad = processSale(s, makeOrder('2', [['m1', 1000]], 'cash'), opts());
    expect(bad.ok).toBe(false);
    s = ok(processSale(s, makeOrder('3', [['m3', 1]], 'card'), opts()));
    expect(s.orders.map(o => o.invoiceNumber)).toEqual(['INV-000002', 'INV-000001']);
  });
  it('rejects oversell with no state change unless allowNegative', () => {
    const st = makeState();
    const r = processSale(st, makeOrder('1', [['m1', 100]], 'cash'), opts());
    expect(r).toMatchObject({ ok: false, error: 'insufficient_stock' });
    const s = ok(processSale(st, makeOrder('1', [['m1', 100]], 'cash'), opts({ allowNegativeStock: true })));
    expect(qty(s, 'i-meat')).toBe(-10);
  });
  it('falls back to another warehouse that can serve the whole recipe; reversal restores the same warehouse', () => {
    const st = makeState();
    st.inventory = st.inventory.map(i => ({ ...i, warehouseQuantities: { w1: 0, w2: i.warehouseQuantities.w1 } }));
    let s = ok(processSale(st, makeOrder('1', [['m1', 2]], 'cash'), opts({ warehouseIds: ['w1', 'w2'] })));
    expect(s.orders[0].warehouseId).toBe('w2');
    expect(qty(s, 'i-meat', 'w2')).toBe(9.6);
    expect(qty(s, 'i-meat', 'w1')).toBe(0);
    s = ok(cancelSale(s, '1', 'r', opts()));
    expect(qty(s, 'i-meat', 'w2')).toBe(10);
  });
  it('credit sale raises customer balance, no treasury, AR from journal matches', () => {
    const s = ok(processSale(makeState(), makeOrder('1', [['m1', 1]], 'credit', { customerId: 'c1' }), opts()));
    expect(s.customers[0].balance).toBe(23);
    expect(s.treasury).toHaveLength(0);
    expect(partyBalance(s.ledger.entries, 'customer', 'c1')).toBe(23);
    expect(bal(s, '1130')).toBe(23);
    expect(reconcileParties(s)).toEqual({ customers: [], suppliers: [] });
  });
  it('credit sale needs a valid customer', () => {
    expect(processSale(makeState(), makeOrder('1', [['m3', 1]], 'credit'), opts())).toMatchObject({ ok: false, error: 'customer_required' });
    expect(processSale(makeState(), makeOrder('1', [['m3', 1]], 'credit', { customerId: 'zz' }), opts())).toMatchObject({ ok: false });
  });
  it('card sale goes to bank account', () => {
    const s = ok(processSale(makeState(), makeOrder('1', [['m3', 1]], 'card'), opts()));
    expect(bal(s, '1120')).toBe(2);
    expect(bal(s, '1110')).toBe(0);
  });
  it('rejects duplicate order id', () => {
    const s = ok(processSale(makeState(), makeOrder('1', [['m3', 1]], 'cash'), opts()));
    expect(processSale(s, makeOrder('1', [['m3', 1]], 'cash'), opts())).toMatchObject({ ok: false, error: 'duplicate' });
  });
});

describe('sale cancellation & returns', () => {
  it('cancel restores stock, treasury, balances; keeps record with reason and logs it', () => {
    const start = makeState();
    let s = ok(processSale(start, makeOrder('1', [['m1', 2]], 'cash'), opts()));
    s = ok(cancelSale(s, '1', 'خطأ إدخال', opts()));
    expect(qty(s, 'i-meat')).toBe(10);
    expect(qty(s, 'i-bun')).toBe(100);
    expect(s.orders[0]).toMatchObject({ status: 'cancelled', cancelReason: 'خطأ إدخال' });
    expect(s.orders).toHaveLength(1);
    expect(s.cancelled[0]).toMatchObject({ type: 'sale', number: 'INV-000001', reason: 'خطأ إدخال' });
    const cash = s.treasury.reduce((a, t) => a + (t.type === 'income' ? t.amount : -t.amount), 0);
    expect(cash).toBe(0);
    expect(bal(s, '1110')).toBe(0);
    expect(bal(s, '2120')).toBe(0);
    expect(bal(s, '1140')).toBe(0);
    expect(bal(s, '5100')).toBe(0);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });
  it('cannot cancel twice or without a reason', () => {
    let s = ok(processSale(makeState(), makeOrder('1', [['m3', 1]], 'cash'), opts()));
    expect(cancelSale(s, '1', '  ', opts())).toMatchObject({ ok: false, error: 'reason_required' });
    s = ok(cancelSale(s, '1', 'x', opts()));
    expect(cancelSale(s, '1', 'x', opts())).toMatchObject({ ok: false, error: 'already_cancelled' });
  });
  it('cancelled credit sale lowers customer balance back to zero', () => {
    let s = ok(processSale(makeState(), makeOrder('1', [['m1', 1]], 'credit', { customerId: 'c1' }), opts()));
    s = ok(cancelSale(s, '1', 'r', opts()));
    expect(s.customers[0].balance).toBe(0);
    expect(partyBalance(s.ledger.entries, 'customer', 'c1')).toBe(0);
  });
  it('partial returns then final return refund exactly the order total', () => {
    let s = ok(processSale(makeState(), makeOrder('1', [['m1', 3], ['m3', 1]], 'cash'), opts()));
    const total = 3 * 23 + 2;
    s = ok(returnSaleItems(s, '1', [{ id: 'm1', quantity: 1 }], 'عيب', opts()));
    expect(qty(s, 'i-meat')).toBeCloseTo(10 - 0.6 + 0.2, 6);
    expect(s.treasury[0]).toMatchObject({ type: 'expense', amount: 23 });
    s = ok(returnSaleItems(s, '1', [{ id: 'm1', quantity: 2 }, { id: 'm3', quantity: 1 }], 'باقي', opts()));
    const refunded = s.treasury.filter(t => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
    expect(Math.round(refunded * 100)).toBe(total * 100);
    expect(qty(s, 'i-meat')).toBe(10);
    expect(s.orders[0].refunded?.total).toBe(total);
    expect(bal(s, '1110')).toBe(0);
    expect(bal(s, '2120')).toBe(0);
    expect(bal(s, '5100')).toBe(0);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
    expect(returnSaleItems(s, '1', [{ id: 'm1', quantity: 1 }], 'x', opts())).toMatchObject({ ok: false, error: 'invalid_quantity' });
  });
  it('same menu item on two cart lines (variants) is pooled for returns', () => {
    const a = makeOrder('1', [['m1', 1]], 'cash');
    const big = { ...a.items[0], quantity: 1, totalItemPrice: 33 }; // large variant
    const ord = { ...a, items: [a.items[0], big], total: 56, subtotal: 48.7, tax: 7.3 };
    let s = ok(processSale(makeState(), ord, opts()));
    s = ok(returnSaleItems(s, '1', [{ id: 'm1', quantity: 1 }], 'r', opts()));
    expect(s.treasury[0].amount).toBeCloseTo(28, 2); // average unit 28
    s = ok(returnSaleItems(s, '1', [{ id: 'm1', quantity: 1 }], 'r', opts()));
    expect(s.orders[0].refunded?.total).toBe(56);
    expect(returnSaleItems(s, '1', [{ id: 'm1', quantity: 1 }], 'r', opts())).toMatchObject({ error: 'invalid_quantity' });
    expect(qty(s, 'i-meat')).toBe(10);
  });
  it('credit-sale return reduces customer balance', () => {
    let s = ok(processSale(makeState(), makeOrder('1', [['m1', 2]], 'credit', { customerId: 'c1' }), opts()));
    s = ok(returnSaleItems(s, '1', [{ id: 'm1', quantity: 1 }], 'r', opts()));
    expect(s.customers[0].balance).toBe(23);
    expect(reconcileParties(s).customers).toEqual([]);
  });
});

const purchase = (id: string, method: 'cash' | 'credit', extra = {}) => ({
  id, supplierId: 's1', supplierName: 'مورد', warehouseId: 'w1', invoiceNumber: 'SUP-1', date: '2026-03-01', paymentMethod: method,
  items: [{ inventoryItemId: 'i-meat', itemName: 'لحم', quantity: 5, cost: 40, total: 200 }, { inventoryItemId: 'i-bun', itemName: 'خبز', quantity: 100, cost: 0.5, total: 50 }],
  totalAmount: 250, ...extra,
});

describe('purchase', () => {
  it('cash purchase adds stock + movements, treasury expense, journal', () => {
    const s = ok(processPurchase(makeState(), purchase('p1', 'cash'), opts()));
    expect(qty(s, 'i-meat')).toBe(15);
    expect(qty(s, 'i-bun')).toBe(200);
    expect(s.treasury[0]).toMatchObject({ type: 'expense', category: 'purchases', amount: 250 });
    expect(bal(s, '1140')).toBe(250);
    expect(bal(s, '1110')).toBe(-250);
    expect(s.purchases[0].docNumber).toBe('PUR-000001');
  });
  it('credit purchase raises supplier balance and AP, no treasury; VAT input split', () => {
    const s = ok(processPurchase(makeState(), purchase('p1', 'credit', { vat: 32.61 }), opts()));
    expect(s.suppliers[0].balance).toBe(250);
    expect(s.treasury).toHaveLength(0);
    expect(bal(s, '2110')).toBe(250);
    expect(bal(s, '1150')).toBe(32.61);
    expect(bal(s, '1140')).toBe(217.39);
    expect(reconcileParties(s)).toEqual({ customers: [], suppliers: [] });
  });
  it('rejects total mismatch and credit purchase without supplier', () => {
    expect(processPurchase(makeState(), purchase('p1', 'cash', { totalAmount: 999 }), opts())).toMatchObject({ error: 'total_mismatch' });
    expect(processPurchase(makeState(), purchase('p1', 'credit', { supplierId: undefined }), opts())).toMatchObject({ error: 'supplier_required' });
  });
  it('cancel purchase reverses stock, supplier balance, treasury, journal; blocked if stock was consumed', () => {
    let s = ok(processPurchase(makeState(), purchase('p1', 'credit'), opts()));
    s = ok(cancelPurchase(s, 'p1', 'خطأ', opts()));
    expect(qty(s, 'i-meat')).toBe(10);
    expect(s.suppliers[0].balance).toBe(0);
    expect(s.purchases[0]).toMatchObject({ status: 'cancelled', cancelReason: 'خطأ' });
    expect(s.cancelled[0]).toMatchObject({ type: 'purchase' });
    expect(bal(s, '1140')).toBe(0);
    expect(bal(s, '2110')).toBe(0);

    let t = ok(processPurchase(makeState(), purchase('p2', 'cash'), opts()));
    t = ok(processSale(t, makeOrder('1', [['m1', 70]], 'cash'), opts())); // consume 14kg
    expect(cancelPurchase(t, 'p2', 'x', opts())).toMatchObject({ ok: false, error: 'insufficient_stock' });
  });
  it('partial purchase return reduces stock and supplier balance; cash purchase refunds treasury', () => {
    let s = ok(processPurchase(makeState(), purchase('p1', 'credit'), opts()));
    s = ok(returnPurchaseItems(s, 'p1', [{ inventoryItemId: 'i-meat', quantity: 2 }], 'تالف', opts()));
    expect(qty(s, 'i-meat')).toBe(13);
    expect(s.suppliers[0].balance).toBe(170);
    expect(partyBalance(s.ledger.entries, 'supplier', 's1')).toBe(170);
    let c = ok(processPurchase(makeState(), purchase('p3', 'cash'), opts()));
    c = ok(returnPurchaseItems(c, 'p3', [{ inventoryItemId: 'i-bun', quantity: 100 }], 'x', opts()));
    expect(c.treasury[0]).toMatchObject({ type: 'income', amount: 50 });
    expect(returnPurchaseItems(c, 'p3', [{ inventoryItemId: 'i-bun', quantity: 1 }], 'x', opts())).toMatchObject({ error: 'invalid_quantity' });
    expect(trialBalance(c.ledger.accounts, c.ledger.entries).isBalanced).toBe(true);
  });
});

describe('transfer & treasury', () => {
  it('transfer moves stock and logs two movements; no journal impact', () => {
    const s = ok(processTransfer(makeState(), 'i-meat', 'w1', 'w2', 3, 'n', opts()));
    expect([qty(s, 'i-meat'), qty(s, 'i-meat', 'w2')]).toEqual([7, 3]);
    expect(s.stockMovements.map(m => m.type)).toEqual(['transfer_out', 'transfer_in']);
    expect(processTransfer(makeState(), 'i-meat', 'w1', 'w2', 30, undefined, opts())).toMatchObject({ ok: false, error: 'insufficient_stock' });
  });
  it('manual expense posts Dr expense / Cr cash; debt settlements move AR/AP; removal reverses', () => {
    let s = ok(recordTreasury(makeState(), { id: 't1', type: 'expense', category: 'rent', amount: 1000, date: '2026-03-02T09:00:00Z', description: 'rent' }, opts()));
    expect(bal(s, '5400')).toBe(1000);
    expect(bal(s, '1110')).toBe(-1000);
    let c = ok(processSale(s, makeOrder('1', [['m3', 5]], 'credit', { customerId: 'c1' }), opts()));
    c = ok(recordTreasury(c, { id: 't2', type: 'income', category: 'debt_payment', amount: 4, date: '2026-03-02', description: 'x', referenceId: 'c1' }, opts()));
    expect(bal(c, '1130')).toBe(6);
    expect(partyBalance(c.ledger.entries, 'customer', 'c1')).toBe(6);
    let p = ok(processPurchase(s, purchase('p9', 'credit'), opts()));
    p = ok(recordTreasury(p, { id: 't3', type: 'expense', category: 'debt_payment', amount: 50, date: '2026-03-02', description: 'x', referenceId: 's1' }, opts()));
    expect(partyBalance(p.ledger.entries, 'supplier', 's1')).toBe(200);
    const removed = ok(removeTreasury(p, 't3', opts()));
    expect(removed.treasury.find(t => t.id === 't3')).toBeUndefined();
    expect(partyBalance(removed.ledger.entries, 'supplier', 's1')).toBe(250);
    expect(trialBalance(removed.ledger.accounts, removed.ledger.entries).isBalanced).toBe(true);
  });
});

describe('reports computed from journal only', () => {
  it('balance sheet balances after mixed activity', () => {
    let s = ok(processPurchase(makeState(), purchase('p1', 'credit'), opts()));
    s = ok(processSale(s, makeOrder('1', [['m1', 4]], 'cash'), opts()));
    s = ok(recordTreasury(s, { id: 't', type: 'expense', category: 'salaries', amount: 300, date: '2026-03-03', description: 's' }, opts()));
    const bs = balanceSheet(s.ledger.accounts, s.ledger.entries);
    expect(bs.isBalanced).toBe(true);
  });
});

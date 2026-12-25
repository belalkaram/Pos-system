// V1: the whole supermarket day through the real API: purchase -> expiry batch -> scan / scale / promotion sales ->
// cash, card, split and credit -> return, cancellation, receipt, payment, count, transfer, shift, VAT, trial balance.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { createBrowser, type Browser } from './browser.testkit';
import {
  cancelSale, processOpeningParty, processPurchase, processSale, processShiftVariance, processStockAdjustment,
  processTransfer, recordTreasury, returnSaleItems, type SaleOrder,
} from '../../services/business';
import { calculateTotals, lineTotal } from '../../services/totals';
import { applyPromotions, localToday, type Promotion } from '../../services/pos/promotions';
import { ean13CheckDigit, resolveScan } from '../../services/pos/barcode';
import { trialBalance, vatReturnReport } from '../../services/accounting/reports';
import { ACC } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import { newOrderId } from '../../services/numbering';
import type { CartItem, MenuItem, Order } from '../../types';

const PW = 'Owner-Pass-2026';
const CASHIER_PW = 'Cashier-Pass-2026';
const SLUG = 'cycle-market';

const day = (offset: number) => localToday(new Date(Date.now() + offset * 86_400_000));
const ean = (first12: string) => first12 + ean13CheckDigit(first12);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

describe('supermarket full cycle', () => {
  let h: Harness;
  let owner: Client;
  let cashierClient: Client;
  let admin: Browser;
  let till: Browser;
  let w1 = '';
  let w2 = '';
  const ids = { milk: '', cheese: '', juice: '', supplier: 'sup-1', customer: 'cus-1' };
  let batchId = '';
  let branchId = '';

  const login = async (username: string, password: string) => {
    const c = h.client();
    const r = await c.request('POST', '/api/auth/login', { tenant: SLUG, username, password });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return c;
  };

  beforeAll(async () => {
    h = await startHarness();
    const root = h.client();
    expect((await root.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);
    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket', slug: SLUG, name: 'سوبرماركت الدورة', planId: 'enterprise', status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    owner = await login('owner', PW);
    branchId = (await owner.request('GET', '/api/admin/branches')).body.data[0].id;
    const u = await owner.request('POST', '/api/admin/users', {
      username: 'till1', displayName: 'كاشير ١', password: CASHIER_PW, roles: ['cashier'], branchIds: [branchId], mustChangePassword: false,
    });
    expect(u.status, JSON.stringify(u.body)).toBe(201);
    cashierClient = await login('till1', CASHIER_PW);

    const item = async (body: Record<string, unknown>) => {
      const r = await owner.request('POST', '/api/data/items', body);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.data.id as string;
    };
    ids.milk = await item({ nameAr: 'حليب', nameEn: 'Milk', price: 11.5, barcode: ean('628100000001') });
    ids.cheese = await item({ nameAr: 'جبن', nameEn: 'Cheese', price: 46, plu: '00012', isWeighted: true });
    ids.juice = await item({ nameAr: 'عصير', nameEn: 'Juice', price: 5, barcode: ean('628100000002') });

    admin = createBrowser(owner, '01');
    await admin.load();
    w1 = admin.warehouses[0]?.id ?? 'wh-1';
    w2 = 'wh-2';
    const whs = [{ id: w1, nameAr: 'الرئيسي', nameEn: 'Main' }, { id: w2, nameAr: 'الاحتياطي', nameEn: 'Back' }]
      .filter((w) => !admin.warehouses.some((x) => x.id === w.id));
    await admin.send({ collections: { warehouses: { upsert: whs.map((w, i) => ({ id: w.id, seq: i + 1, data: w })) } } });
    await admin.load();
    w1 = admin.warehouses[0].id;
    w2 = admin.warehouses.find((w) => w.id !== w1)!.id;
  }, 180_000);

  afterAll(async () => { await h?.close(); }, 120_000);

  const stock = (b: Browser, itemId: string, wh?: string) => {
    const q = b.state.inventory.find((i) => i.id === itemId)?.warehouseQuantities ?? {};
    return round3(wh ? (q[wh] ?? 0) : Object.values(q).reduce((s, n) => s + n, 0));
  };
  const balanceOf = (entries: { lines: { accountCode: string; debit: number; credit: number }[] }[], code: string) =>
    fromMinor(entries.flatMap((e) => e.lines).filter((l) => l.accountCode === code).reduce((s, l) => s + toMinor(l.debit) - toMinor(l.credit), 0));

  /** What the POS screen builds for a cart: scan, promotions, VAT-inclusive totals. */
  function makeOrder(b: Browser, lines: { code?: string; id?: string; quantity?: number }[], method: Order['paymentMethod'], extra: Partial<Order> = {}, promos: Promotion[] = []): Order {
    const cart: CartItem[] = lines.map((l) => {
      let item: MenuItem;
      let quantity = l.quantity ?? 1;
      if (l.code) {
        const r = resolveScan(l.code, b.menuItems as MenuItem[]);
        if (r.ok === false) throw new Error((r as { message: string }).message);
        const hit = r as { item: MenuItem; quantity: number; source: string };
        item = hit.item;
        if (hit.source === 'scale') quantity = hit.quantity;
      } else item = b.menuItems.find((m) => m.id === l.id)!;
      return { ...item, quantity, selectedAddons: [], totalItemPrice: item.basePrice } as unknown as CartItem;
    });
    const promo = applyPromotions(cart.map((i) => ({ itemId: i.id, categoryId: i.categoryId, unitPrice: i.totalItemPrice, quantity: i.quantity })), promos, localToday());
    const gross = cart.reduce((s, i) => s + lineTotal(i.totalItemPrice, i.quantity), 0);
    const t = calculateTotals({ itemsGross: gross, discount: promo.discount, taxRate: 0.15, applyService: false, pricesIncludeTax: true });
    return {
      id: newOrderId(), items: cart, subtotal: t.subtotal, discount: t.discount, serviceCharge: t.serviceCharge, tax: t.tax, total: t.total,
      paymentMethod: method, type: 'takeaway', status: 'completed', createdAt: new Date().toISOString(), ...extra,
    } as Order;
  }
  const sell = async (b: Browser, order: Order) => {
    await b.commit(processSale(b.state, order, b.options()));
    return b.state.orders.find((o) => o.id === order.id) as SaleOrder;
  };

  it('runs the whole day with exact money, stock and journals', async () => {
    const milkCode = ean('628100000001');
    const juiceCode = ean('628100000002');
    const cheeseLabel = ean('210001200840'); // PLU 00012, 0.840 kg

    // ---- suppliers, customer, stock records
    await admin.commit(processOpeningParty(admin.state, 'supplier', { id: ids.supplier, name: 'المورد', balance: 0 }, admin.options()));
    await admin.commit(processOpeningParty(admin.state, 'customer', { id: ids.customer, name: 'عميل آجل', balance: 0, creditLimit: 100, phone: '0500000000' } as any, admin.options()));
    for (const [id, unit] of [[ids.milk, 'piece'], [ids.cheese, 'kg'], [ids.juice, 'piece']] as const) {
      const inv = { id, nameAr: id, nameEn: id, unit, minLevel: 0, costPerUnit: 0, warehouseQuantities: {} };
      await admin.send({ collections: { inventory: { upsert: [{ id, seq: 1, data: inv }] } } });
      admin.state = { ...admin.state, inventory: [...admin.state.inventory, inv as any] };
    }

    // ---- purchases: credit with VAT, then cash at a new price (weighted average)
    const buy = (id: string, method: 'cash' | 'credit', lines: [string, number, number][]) => {
      const items = lines.map(([inventoryItemId, quantity, cost]) => ({ inventoryItemId, itemName: inventoryItemId, quantity, cost, total: lineTotal(cost, quantity) }));
      const totalAmount = fromMinor(items.reduce((s, i) => s + toMinor(i.total), 0));
      const vat = fromMinor(toMinor(totalAmount) - Math.round((toMinor(totalAmount) * 100) / 115));
      return { id, supplierId: ids.supplier, supplierName: 'المورد', warehouseId: w1, invoiceNumber: id, date: new Date().toISOString(), items, totalAmount, vat, paymentMethod: method } as any;
    };
    await admin.commit(processPurchase(admin.state, buy('pur-1', 'credit', [[ids.milk, 100, 6.9], [ids.cheese, 10, 23], [ids.juice, 50, 2.3]]), admin.options()));
    await admin.commit(processPurchase(admin.state, buy('pur-2', 'cash', [[ids.milk, 100, 9.2]]), admin.options()));
    const cost = (id: string) => admin.state.inventory.find((i) => i.id === id)!.costPerUnit;
    expect([cost(ids.milk), cost(ids.cheese), cost(ids.juice)]).toEqual([7, 20, 2]);
    expect(admin.state.suppliers[0].balance).toBe(1035);

    // ---- expiry batch (as the expiry page creates it) and a promotion
    const batch = await owner.request('POST', '/api/data/batches', { itemId: ids.milk, batchNo: 'M-1', expiresOn: day(60), quantity: 200 });
    expect(batch.status, JSON.stringify(batch.body)).toBe(201);
    batchId = batch.body.data.id;
    const promoRes = await owner.request('POST', '/api/data/promotions', { name: 'خصم العصير', kind: 'percent', value: 10, itemId: ids.juice, isActive: true });
    expect(promoRes.status, JSON.stringify(promoRes.body)).toBe(201);

    // ---- the owner sells 2 milk
    const s0 = await sell(admin, makeOrder(admin, [{ code: milkCode, quantity: 2 }], 'cash'));
    expect([s0.subtotal, s0.tax, s0.total, s0.cogs]).toEqual([20, 3, 23, 14]);

    // ---- the cashier's browser: own shift, own permissions
    till = createBrowser(cashierClient, '02');
    await till.load();
    const promos = (await cashierClient.request('GET', '/api/pos/promotions')).body.data as Promotion[];
    expect(promos).toHaveLength(1);
    const shift = { id: 'SH-1', userId: 'till1', userName: 'till1', startTime: new Date().toISOString(), startBalance: 200, totalSales: 0, status: 'open' };
    expect((await till.send({ values: { activeShift: shift } })).rejected).toEqual([]);

    const s1 = await sell(till, makeOrder(till, [{ code: milkCode, quantity: 2 }], 'cash', { shiftId: shift.id }));
    expect([s1.subtotal, s1.tax, s1.total, s1.cogs]).toEqual([20, 3, 23, 14]);
    const s2 = await sell(till, makeOrder(till, [{ code: cheeseLabel }], 'card', { shiftId: shift.id }));
    expect(s2.items[0].quantity).toBe(0.84);
    expect([s2.subtotal, s2.tax, s2.total, s2.cogs]).toEqual([33.6, 5.04, 38.64, 16.8]);
    const s3 = await sell(till, makeOrder(till, [{ code: juiceCode, quantity: 4 }], 'split', { shiftId: shift.id, splitPayment: { cash: 10, card: 8 } }, promos));
    expect([s3.discount, s3.subtotal, s3.tax, s3.total, s3.cogs]).toEqual([2, 15.65, 2.35, 18, 8]);
    const s4 = await sell(till, makeOrder(till, [{ id: ids.milk, quantity: 5 }], 'credit', { shiftId: shift.id, customerId: ids.customer }));
    expect([s4.subtotal, s4.tax, s4.total, s4.cogs]).toEqual([50, 7.5, 57.5, 35]);
    expect(till.state.customers[0].balance).toBe(57.5);
    const over = processSale(till.state, makeOrder(till, [{ id: ids.milk, quantity: 5 }], 'credit', { customerId: ids.customer }), till.options());
    expect(over).toMatchObject({ ok: false, error: 'credit_limit_exceeded' });
    const s5 = await sell(till, makeOrder(till, [{ id: ids.milk }], 'cash', { shiftId: shift.id }));
    expect([s5.subtotal, s5.tax, s5.total]).toEqual([10, 1.5, 11.5]);

    // ---- the owner returns 2 of the credit sale and voids the last sale, takes a receipt and pays the supplier
    await admin.load();
    await admin.commit(returnSaleItems(admin.state, s4.id, [{ id: ids.milk, quantity: 2 }], 'تالف', admin.options()));
    const returned = admin.state.orders.find((o) => o.id === s4.id) as SaleOrder;
    expect(returned.refunded).toMatchObject({ subtotal: 20, tax: 3, total: 23, cogs: 14 });
    await admin.commit(cancelSale(admin.state, s5.id, 'خطأ', admin.options()));
    await admin.commit(recordTreasury(admin.state, {
      id: 'TX-receipt-1', type: 'income', category: 'general', amount: 20, paymentMethod: 'cash', date: new Date().toISOString(), description: 'تحصيل', referenceId: ids.customer,
    }, admin.options()));
    await admin.commit(recordTreasury(admin.state, {
      id: 'TX-payment-1', type: 'expense', category: 'general', amount: 500, paymentMethod: 'bank', date: new Date().toISOString(), description: 'سداد مورد', referenceId: ids.supplier,
    }, admin.options()));
    expect(admin.state.customers[0].balance).toBe(14.5);
    expect(admin.state.suppliers[0].balance).toBe(535);

    // ---- stock count (2 milk missing) and a transfer
    expect(stock(admin, ids.milk)).toBe(193);
    await admin.commit(processStockAdjustment(admin.state, { id: 'count-1', itemId: ids.milk, warehouseId: w1, delta: -2, reason: 'جرد' }, admin.options()));
    await admin.commit(processTransfer(admin.state, ids.cheese, w1, w2, 2, 'تحويل', admin.options()));

    // ---- cashier closes the shift 3.00 short (POS.tsx: start + cash sales - cash refunds + other cash rows)
    await till.load();
    const expected = 200 + 23 + 10; // own cash sale + split cash; the voided 11.50 went in and out again
    await till.commit(processShiftVariance(till.state, { id: shift.id, userName: 'till1', variance: 230 - expected }, till.options()), { activeShift: null });
    expect((await till.send({ collections: { shiftHistory: { upsert: [{ id: shift.id, seq: 1, data: { ...shift, status: 'closed', endBalance: 230, expectedBalance: expected, variance: -3 } }] } } })).rejected).toEqual([]);

    // ================= what the server holds
    await admin.load();
    const st = admin.state;
    // stock = opening + in - out - count, per warehouse
    expect(stock(admin, ids.milk)).toBe(200 - 2 - 2 - 5 + 2 - 1 + 1 - 2);
    expect(stock(admin, ids.cheese, w1)).toBe(7.16);
    expect(stock(admin, ids.cheese, w2)).toBe(2);
    expect(stock(admin, ids.juice)).toBe(46);
    for (const [id, inQty] of [[ids.milk, 200], [ids.cheese, 10], [ids.juice, 50]] as const) {
      const net = st.stockMovements.filter((m) => m.itemId === id).reduce((s, m) => {
        // every other movement (purchase, transfer in, adjustment) carries its own sign
        return m.type === 'sale' || m.type === 'transfer_out' ? s - m.quantity : s + m.quantity;
      }, 0);
      expect(round3(net), `movements of ${id}`).toBe(stock(admin, id));
      expect(inQty).toBeGreaterThan(stock(admin, id));
    }
    expect(st.customers[0].balance).toBe(14.5);
    expect(st.suppliers[0].balance).toBe(535);

    const entries = st.ledger.entries;
    for (const e of entries) {
      expect(e.lines.reduce((s, l) => s + toMinor(l.debit) - toMinor(l.credit), 0), e.description).toBe(0);
    }
    expect(trialBalance(st.ledger.accounts, entries).isBalanced).toBe(true);
    expect(balanceOf(entries, ACC.CASH)).toBe(23 + 23 + 10 + 11.5 - 11.5 + 20 - 920 - 3);
    expect(balanceOf(entries, ACC.BANK)).toBe(-453.36);
    expect(balanceOf(entries, ACC.AR)).toBe(14.5);
    expect(balanceOf(entries, ACC.AP)).toBe(-535);
    expect(balanceOf(entries, ACC.COGS)).toBe(73.8);
    expect(balanceOf(entries, ACC.INVENTORY)).toBe(1612.2);
    // stock on hand at average cost equals the inventory account
    const value = st.inventory.reduce((s, i) => s + toMinor(stock(admin, i.id) * i.costPerUnit), 0);
    expect(fromMinor(value)).toBe(1612.2);

    // VAT return equals the invoices net of returns and voids
    const vat = vatReturnReport(entries);
    const invoices = st.orders as SaleOrder[];
    const net = (k: 'tax' | 'subtotal') => fromMinor(invoices.reduce((s, o) => s + toMinor(o[k]) - toMinor(o.refunded?.[k] ?? 0), 0));
    expect(invoices).toHaveLength(6);
    expect(vat.outputVat).toBe(net('tax'));
    expect(vat.outputVat).toBe(17.89);
    expect(vat.netTaxableSales).toBe(net('subtotal'));
    expect(vat.netTaxableSales).toBe(119.25);
    expect(vat.purchasesVatInput).toBe(255);
    expect(vat.netVatPayable).toBe(-237.11);
    // the items screen shows the stock the business moves (all warehouses)
    const listed = (await owner.request('GET', '/api/data/items')).body.data as { id: string; stock: number }[];
    expect(listed.find((i) => i.id === ids.cheese)?.stock).toBe(9.16);
    expect((await owner.request('GET', `/api/data/items/${ids.milk}`)).body.data.stock).toBe(191);

    // the expiry batch followed the sales: 2 + 2 + 5 + 1 sold, 2 returned, 1 voided
    expect(Number((await owner.request('GET', `/api/data/batches/${batchId}`)).body.data.quantity)).toBe(200 - 10 + 2 + 1);
  }, 120_000);
});

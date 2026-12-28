// Prices and discounts of new invoices: what a role without the pricing permissions may and may not sell for.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '../testing/harness';
import type { Db } from '../db/driver';
import { DELIVERY_ITEM_ID } from '../../services/delivery';
import { calculateTotals, lineTotal } from '../../services/totals';
import { startKit, upsert, type Kit } from './testKit';

type Item = Record<string, any>;
const HOUR = 3600 * 1000;

describe('security: sale prices and discounts', () => {
  let k: Kit;
  let cashier: Client;
  let manager: Client;
  let db: Db;
  let pizzaUuid = '';
  let n = 0;

  const pizza = { id: 'pizza', nameAr: 'بيتزا', basePrice: 40, categoryId: 'food', variants: [{ id: 'big', nameAr: 'كبير', price: 10 }], addons: [{ id: 'cheese', nameAr: 'جبن', price: 5 }] };
  const juice = { id: 'juice', nameAr: 'عصير', basePrice: 10, categoryId: 'drinks', variants: [], addons: [] };
  const line = (id: string, price: number, quantity = 1, extra: Item = {}) => ({ id, nameAr: id, totalItemPrice: price, quantity, ...extra });
  const order = (items: Item[], discount = 0, extra: Item = {}) => {
    const gross = items.reduce((s, l) => s + lineTotal(l.totalItemPrice, l.quantity), 0);
    const t = calculateTotals({ itemsGross: gross, discount, taxRate: 0.15, pricesIncludeTax: true });
    n += 1;
    return { id: `s${n}`, invoiceNumber: `INV-T-${n}`, items, discount, subtotal: t.subtotal, serviceCharge: 0, tax: t.tax, total: t.total,
      paymentMethod: 'cash', type: 'takeaway', status: 'pending', createdAt: new Date().toISOString(), ...extra } as Item;
  };
  const send = async (c: Client, o: Item, collections: Record<string, unknown> = {}) => {
    const r = await c.request('POST', '/api/bridge/sync', { collections: { ...collections, orders: upsert([o]) } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.rejected.filter((x: any) => x.collection === 'orders').map((x: any) => x.code) as string[];
  };
  const setItem = async (item: Item) => {
    const r = await k.owner.request('POST', '/api/bridge/sync', { collections: { menuItems: upsert([item]) } });
    expect(r.body.rejected).toEqual([]);
  };
  const setKv = async (key: string, value: unknown) => expect((await k.owner.request('PUT', `/api/bridge/kv/${key}`, { value: JSON.stringify(value) })).status).toBe(200);
  const PRICE = ['PRICE_NOT_ALLOWED'];
  const DISCOUNT = ['DISCOUNT_NOT_ALLOWED'];

  beforeAll(async () => {
    k = await startKit();
    const r = await k.owner.request('POST', '/api/bridge/sync', { collections: {
      categories: upsert([{ id: 'food', nameAr: 'أكل' }, { id: 'drinks', nameAr: 'مشروبات' }]),
      menuItems: upsert([pizza, juice]), customers: upsert([{ id: 'vip', name: 'عميل مميز' }, { id: 'plain', name: 'عميل عادي' }]),
    } });
    expect(r.body.rejected).toEqual([]);
    cashier = await k.staff('cashier', 'till1');
    manager = await k.staff('branch_manager', 'boss1');
    const hub = await k.h.topo.hub('restaurant');
    const loc = (await hub.query<{ server_key: string; db_name: string }>('SELECT db_name, server_key FROM tenant_databases WHERE tenant_id = $1', [k.tenantId])).rows[0];
    db = k.h.topo.cluster(loc.server_key).connect(loc.db_name, { max: 1 });
    pizzaUuid = (await db.query<{ id: string }>("SELECT id FROM items WHERE bridge_id = 'pizza'")).rows[0].id;
  }, 240_000);
  afterAll(async () => { await db?.close(); await k?.close(); }, 120_000);

  it('the catalogue price passes, less does not, more does', async () => {
    expect(await send(cashier, order([line('pizza', 40), line('juice', 10, 3)]))).toEqual([]);
    expect(await send(cashier, order([line('pizza', 40), line('juice', 9.9, 3)]))).toEqual(PRICE);
    expect(await send(cashier, order([line('juice', 12)]))).toEqual([]);
    expect(await send(cashier, order([line('made-up', 1)]))).toEqual(PRICE);
    expect(await send(cashier, order([{ nameAr: 'بلا رقم', totalItemPrice: 1, quantity: 1 }]))).toEqual(PRICE);
  });

  it('sizes and add-ons are part of the lowest price', async () => {
    const big = { selectedVariant: { id: 'big', nameAr: 'كبير', price: 0 }, selectedAddons: [{ id: 'cheese', nameAr: 'جبن', price: 0 }] };
    expect(await send(cashier, order([line('pizza', 55, 1, big)]))).toEqual([]);
    expect(await send(cashier, order([line('pizza', 40, 1, big)]))).toEqual(PRICE); // the prices claimed on the line do not count
    expect(await send(cashier, order([line('pizza', 55, 1, { selectedVariant: { id: 'huge', price: 0 } })]))).toEqual(PRICE);
  });

  it('a manager with the permissions may sell lower and give a discount', async () => {
    expect(await send(manager, order([line('pizza', 20)], 5))).toEqual([]);
  });

  it('the refused invoice waits for review and leaves no cash or stock behind', async () => {
    const o = order([line('pizza', 1)]);
    expect(await send(cashier, o, { treasury: upsert([{ id: `TX-S-${o.id}`, type: 'income', category: 'sales', amount: 1, date: '2026-12-02', referenceId: o.id }]) })).toEqual(PRICE);
    const state = (await k.owner.request('GET', '/api/bridge/state')).body.collections;
    expect((state.orders ?? []).some((x: any) => x.id === o.id)).toBe(false);
    expect((state.treasury ?? []).some((x: any) => x.data.referenceId === o.id)).toBe(false);
    const review = (await db.query<{ code: string; reason: string }>('SELECT code, reason FROM sales_review WHERE order_id = $1', [o.id])).rows[0];
    expect(review.code).toBe('PRICE_NOT_ALLOWED');
    expect(review.reason).toContain('40');
  });

  it('price lists and customer prices count, for the right customer only', async () => {
    expect(await send(cashier, order([line('juice', 8)]))).toEqual(PRICE);
    await setKv('price_lists', [{ id: 'l1', name: 'جملة', isActive: true, discountPercent: 20, items: [{ itemId: 'pizza', customPrice: 35 }] }]);
    expect(await send(cashier, order([line('juice', 8), line('pizza', 35)]))).toEqual([]);
    expect(await send(cashier, order([line('juice', 7.5)]))).toEqual(PRICE);
    expect(await send(cashier, order([line('pizza', 32)]))).toEqual(PRICE); // its own list price replaces the percentage
    await setKv('customer_prices', [{ customerId: 'vip', itemId: 'juice', customPrice: 6 }]);
    expect(await send(cashier, order([line('juice', 6)], 0, { customerId: 'vip' }))).toEqual([]);
    expect(await send(cashier, order([line('juice', 6)], 0, { customerId: 'plain' }))).toEqual(PRICE);
    expect(await send(cashier, order([line('juice', 6)]))).toEqual(PRICE);
  });

  it('an old price stays valid for a till that was offline, then expires', async () => {
    await setKv('price_lists', []);
    await db.query('DELETE FROM price_versions');
    await setItem({ ...pizza, basePrice: 60 });
    expect(await send(cashier, order([line('pizza', 40)]))).toEqual([]);
    expect(await send(cashier, order([line('pizza', 30)]))).toEqual(PRICE);
    await db.query("UPDATE price_versions SET valid_until = now() - interval '80 hours'");
    expect(await send(cashier, order([line('pizza', 40)]))).toEqual(PRICE);
    // issued while the old price was in force, sent now
    expect(await send(cashier, order([line('pizza', 40)], 0, { createdAt: new Date(Date.now() - 90 * HOUR).toISOString() }))).toEqual([]);
    // an invented old date does not reach back further than a week
    await db.query("UPDATE price_versions SET valid_until = now() - interval '11 days'");
    expect(await send(cashier, order([line('pizza', 40)], 0, { createdAt: '2020-01-01T10:00:00Z' }))).toEqual(PRICE);
    await setItem(pizza);
    await db.query('DELETE FROM price_versions');
  });

  it('an item deleted meanwhile can still be sold at its price', async () => {
    await setItem({ id: 'gone', nameAr: 'قديم', basePrice: 9 });
    await k.owner.request('POST', '/api/bridge/sync', { collections: { menuItems: { delete: ['gone'] } } });
    expect(await send(cashier, order([line('gone', 9)]))).toEqual([]);
    expect(await send(cashier, order([line('gone', 1)]))).toEqual(PRICE);
  });

  it('a discount must come from a promotion or from the customer', async () => {
    expect(await send(cashier, order([line('pizza', 40)], 10))).toEqual(DISCOUNT);
    const made = await k.owner.request('POST', '/api/data/promotions', { name: 'ربع السعر', kind: 'percent', value: 25, itemId: pizzaUuid, isActive: true });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(await send(cashier, order([line('pizza', 40), line('juice', 10)], 10))).toEqual([]);
    expect(await send(cashier, order([line('pizza', 40), line('juice', 10)], 12.5))).toEqual(DISCOUNT);
    expect(await send(cashier, order([line('juice', 10)], 2.5))).toEqual(DISCOUNT);

    await setKv('customer_discounts', [{ customerId: 'vip', discountType: 'percentage', discountValue: 10, minPurchase: 20, maxDiscount: 6, isActive: true }]);
    expect(await send(cashier, order([line('juice', 10, 4)], 4, { customerId: 'vip' }))).toEqual([]);
    expect(await send(cashier, order([line('juice', 10, 4)], 4, { customerId: 'plain' }))).toEqual(DISCOUNT);
    expect(await send(cashier, order([line('juice', 10, 10)], 10, { customerId: 'vip' }))).toEqual(DISCOUNT); // capped at 6
    expect(await send(cashier, order([line('juice', 10)], 1, { customerId: 'vip' }))).toEqual(DISCOUNT); // below the minimum
    expect(await send(cashier, order([line('pizza', 40)], 14, { customerId: 'vip' }))).toEqual([]); // both together

    // ended: still fine for a till that has not heard yet, not after the grace period
    const p = made.body.data;
    expect((await k.owner.request('PATCH', `/api/data/promotions/${p.id}`, { isActive: false, version: p.version })).status).toBe(200);
    expect(await send(cashier, order([line('pizza', 40)], 10))).toEqual([]);
    await db.query("UPDATE price_versions SET valid_until = now() - interval '80 hours' WHERE kind = 'promotion'");
    expect(await send(cashier, order([line('pizza', 40)], 10))).toEqual(DISCOUNT);
  });

  it('a split table bill shares the discount of the whole bill, not more', async () => {
    const made = await k.owner.request('POST', '/api/data/promotions', { name: 'نصف البيتزا', kind: 'percent', value: 50, itemId: pizzaUuid, isActive: true });
    expect(made.status).toBe(201);
    const table = (...rest: Item[]) => ({ tables: upsert([{ id: 't1', name: 'ط1', status: 'occupied', tab: { openedAt: 'x', batches: [{ id: 'b1', sentAt: 'x', status: 'served', lines: rest }] } }]) });
    const dine = { type: 'dine-in', tableId: 't1' };
    // bill: pizza 40 + four juices 40, promotion 20 => paying two juices (20 of 80) carries a quarter of it
    const rest = table(line('pizza', 40), line('juice', 10, 2));
    expect(await send(cashier, order([line('juice', 10, 2)], 5, dine), rest)).toEqual([]);
    expect(await send(cashier, order([line('juice', 10, 2)], 8, dine), rest)).toEqual(DISCOUNT);
    expect(await send(cashier, order([line('juice', 10, 2)], 5, dine))).toEqual(DISCOUNT); // no open bill behind it
  });

  it('the delivery line is a fee: only on deliveries, not below the zone', async () => {
    const zone = (await k.owner.request('POST', '/api/data/delivery_zones', { name: 'النخيل', fee: 15 })).body.data;
    expect(zone?.id).toBeTruthy();
    const fee = (price: number) => line(DELIVERY_ITEM_ID, price);
    const to = { type: 'delivery', delivery: { name: 'نورة', phone: '05', address: 'حي', zoneId: zone.id } };
    expect(await send(cashier, order([line('juice', 10), fee(15)], 0, to))).toEqual([]);
    expect(await send(cashier, order([line('juice', 10), fee(1)], 0, to))).toEqual(PRICE);
    expect(await send(cashier, order([line('juice', 10)], 0, to))).toEqual(PRICE);
    expect(await send(cashier, order([fee(1)]))).toEqual(PRICE);
  });
});

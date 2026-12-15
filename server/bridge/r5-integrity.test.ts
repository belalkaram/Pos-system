import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { formatOrderDisplayNumber, newOrderId, orderDisplayLabel } from '../../services/numbering';

const PW = 'Owner-Pass-2026';

describe('R5-1: UUID order ids, short display numbers, and immutable invoiceNumber', () => {
  let h: Harness;
  let root: Client;
  let owner: Client;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    expect((await root.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);

    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket',
      slug: 'r5-market',
      name: 'سوبرماركت ر٥',
      planId: 'enterprise',
      status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW },
    });
    expect(created.status).toBe(201);

    owner = h.client();
    await owner.request('POST', '/api/auth/login', { tenant: 'r5-market', username: 'owner', password: PW });
    await owner.request('POST', '/api/me/password', { oldPassword: PW, newPassword: `${PW}-new` });
    await owner.request('POST', '/api/auth/login', { tenant: 'r5-market', username: 'owner', password: `${PW}-new` });
  });

  afterAll(async () => {
    await h.close();
  });

  it('generates UUID order ids and device-scoped short display numbers without breaking legacy ids', () => {
    const id1 = newOrderId();
    const id2 = newOrderId();
    expect(id1).toMatch(/^ord-[0-9a-f-]{36}$/);
    expect(id2).toMatch(/^ord-[0-9a-f-]{36}$/);
    expect(id1).not.toBe(id2);

    expect(formatOrderDisplayNumber(7, '04')).toBe('04-0007');
    expect(formatOrderDisplayNumber(7)).toBe('7');
    expect(orderDisplayLabel({ id: id1, orderNumber: '04-0007' })).toBe('#04-0007');
    expect(orderDisplayLabel({ id: '42' })).toBe('#42');
  });

  it('rejects IMMUTABLE_NUMBER when an existing order is synced with a different invoiceNumber, while allowing status updates with the same number', async () => {
    const ordId = newOrderId();
    const baseOrder = {
      id: ordId,
      orderNumber: '01-0001',
      invoiceNumber: 'INV-01-000001',
      items: [{ id: 'm1', nameAr: 'شاي', nameEn: 'Tea', basePrice: 10, quantity: 1, totalItemPrice: 10, selectedAddons: [] }],
      subtotal: 8.7,
      discount: 0,
      tax: 1.3,
      serviceCharge: 0,
      total: 10,
      paymentMethod: 'cash',
      type: 'takeaway',
      status: 'preparing',
      createdAt: '2026-12-15T10:00:00Z',
    };

    const first = await owner.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: [{ id: ordId, seq: 1, data: baseOrder }] } },
    });
    expect(first.status).toBe(200);
    expect(first.body.rejected ?? []).toEqual([]);

    // Attempt to overwrite existing order with a different invoiceNumber -> rejected
    const tampered = await owner.request('POST', '/api/bridge/sync', {
      collections: {
        orders: { upsert: [{ id: ordId, seq: 2, data: { ...baseOrder, invoiceNumber: 'INV-01-000099' } }] },
      },
    });
    expect(tampered.status).toBe(200);
    expect(tampered.body.rejected).toHaveLength(1);
    expect(tampered.body.rejected[0].code).toBe('IMMUTABLE_NUMBER');

    // Kitchen status update keeping the exact same invoiceNumber -> accepted
    const statusUpdate = await owner.request('POST', '/api/bridge/sync', {
      collections: {
        orders: { upsert: [{ id: ordId, seq: 3, data: { ...baseOrder, status: 'completed' } }] },
      },
    });
    expect(statusUpdate.status).toBe(200);
    expect(statusUpdate.body.rejected ?? []).toEqual([]);

    const state = await owner.request('GET', '/api/bridge/state');
    const saved = state.body.collections.orders.find((r: any) => r.id === ordId);
    expect(saved?.data?.invoiceNumber).toBe('INV-01-000001');
    expect(saved?.data?.status).toBe('completed');
  });

  it('R5-5: advisory lock serializes concurrent syncs with the same invoiceNumber so exactly one wins and one gets DUPLICATE_NUMBER', async () => {
    const idA = newOrderId();
    const idB = newOrderId();
    const makeOrder = (id: string, orderNumber: string) => ({
      id,
      orderNumber,
      invoiceNumber: 'INV-99-000001',
      issuedAt: '2026-12-15T12:00:00Z',
      items: [{ id: 'm1', nameAr: 'شاي', nameEn: 'Tea', basePrice: 10, quantity: 1, totalItemPrice: 10, selectedAddons: [] }],
      subtotal: 8.7,
      discount: 0,
      tax: 1.3,
      serviceCharge: 0,
      total: 10,
      paymentMethod: 'cash',
      type: 'takeaway',
      status: 'completed',
      createdAt: '2026-12-15T12:00:00Z',
    });

    const [resA, resB] = await Promise.all([
      owner.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: idA, seq: 1, data: makeOrder(idA, '99-0001') }] } } }),
      owner.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: idB, seq: 1, data: makeOrder(idB, '99-0002') }] } } }),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const rejected = [...(resA.body.rejected ?? []), ...(resB.body.rejected ?? [])];
    expect(rejected).toHaveLength(1);
    expect(rejected[0].code).toBe('DUPLICATE_NUMBER');
  });
});

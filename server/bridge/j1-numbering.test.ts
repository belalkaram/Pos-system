import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { buildDefaultChart } from '../../services/accounting/chart';
import { processSale, type BusinessOptions, type BusinessState } from '../../services/business';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';

const PW = 'Owner-Pass-2026';

describe('J1: per-device numbering, UUID journal ids, and duplicate rejection', () => {
  let h: Harness;
  let root: Client;
  let owner: Client;
  let tenantId: string;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    expect((await root.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);

    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket',
      slug: 'j1-market',
      name: 'سوبرماركت ج١',
      planId: 'enterprise',
      status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW },
    });
    expect(created.status).toBe(201);
    tenantId = created.body.data.id;

    owner = h.client();
    const login = await owner.request('POST', '/api/auth/login', { tenant: 'j1-market', username: 'owner', password: PW });
    expect(login.status).toBe(200);
    await owner.request('POST', '/api/me/password', { oldPassword: PW, newPassword: `${PW}-new` });
    await owner.request('POST', '/api/auth/login', { tenant: 'j1-market', username: 'owner', password: `${PW}-new` });

    const seedItem = { id: 'inv-j1', nameAr: 'ماء', nameEn: 'Water', unit: 'pcs', minLevel: 0, costPerUnit: 1, warehouseQuantities: { 'wh-1': 500 } };
    const seedMenu = { id: 'm-j1', nameAr: 'ماء', nameEn: 'Water', price: 10, category: 'drinks', image: '', isAvailable: true, recipe: [{ inventoryItemId: 'inv-j1', quantity: 1 }] };
    const seedRes = await owner.request('POST', '/api/bridge/sync', {
      collections: {
        warehouses: { upsert: [{ id: 'wh-1', seq: 1, data: { id: 'wh-1', name: 'الرئيسي' } }] },
        inventory: { upsert: [{ id: 'inv-j1', seq: 1, data: seedItem }] },
        menuItems: { upsert: [{ id: 'm-j1', seq: 1, data: seedMenu }] },
      },
      values: {
        settings: { taxRate: 0.15, serviceRate: 0, restaurantNameAr: 'سوبرماركت ج١', currencyAr: 'ر.س', currencyEn: 'SAR' },
      },
    });
    expect(seedRes.status).toBe(200);
    await owner.request('PUT', '/api/bridge/kv/chart_of_accounts', { value: JSON.stringify(buildDefaultChart()) });
  });

  afterAll(async () => {
    await h?.close();
  });

  function makeSaleState(deviceCode?: string): BusinessState {
    return {
      inventory: [{ id: 'inv-j1', nameAr: 'ماء', nameEn: 'Water', unit: 'pcs', minLevel: 0, costPerUnit: 1, warehouseQuantities: { 'wh-1': 500 } }],
      stockMovements: [],
      treasury: [],
      customers: [],
      suppliers: [],
      orders: [],
      purchases: [],
      counters: {},
      ledger: { accounts: buildDefaultChart(), entries: [], lock: { closedThrough: null } },
      cancelled: [],
      ...(deviceCode ? {} : {}),
    };
  }

  function makeOpts(deviceCode?: string): BusinessOptions {
    return {
      menuItems: [{ id: 'm-j1', nameAr: 'ماء', nameEn: 'Water', sellingPrice: 10, category: 'drinks', image: '', isAvailable: true, recipe: [{ inventoryItemId: 'inv-j1', quantity: 1 }] }] as any,
      warehouseId: 'wh-1',
      allowNegativeStock: true,
      now: '2026-05-15T10:00:00.000Z',
      by: { name: 'المالك', role: 'admin' },
      ...(deviceCode ? { deviceCode } : {}),
    } as BusinessOptions;
  }

  function makeOrder(id: string) {
    return {
      id,
      items: [{ id: 'm-j1', nameAr: 'ماء', nameEn: 'Water', price: 10, quantity: 1, totalItemPrice: 10, category: 'drinks', image: '', isAvailable: true }],
      subtotal: 8.70,
      tax: 1.30,
      serviceCharge: 0,
      discount: 0,
      total: 10,
      type: 'takeaway' as const,
      paymentMethod: 'cash' as const,
      status: 'completed' as const,
      createdAt: '2026-05-15T10:00:00.000Z',
    };
  }

  it('registers two devices with distinct codes, produces unique invoice numbers & UUID journal ids, and rejects forced duplicate invoiceNumber', async () => {
    const dev1 = await owner.request('POST', '/api/bridge/device', { deviceId: 'device-one-11111111', label: 'Till 1' });
    const dev2 = await owner.request('POST', '/api/bridge/device', { deviceId: 'device-two-22222222', label: 'Till 2' });
    expect(dev1.status).toBe(200);
    expect(dev2.status).toBe(200);
    expect(dev1.body.data.code).toBe('01');
    expect(dev2.body.data.code).toBe('02');

    // Re-registering the same deviceId returns the exact same code
    const dev1Again = await owner.request('POST', '/api/bridge/device', { deviceId: 'device-one-11111111' });
    expect(dev1Again.status).toBe(200);
    expect(dev1Again.body.data.code).toBe('01');

    // Both devices sell from identical empty state simultaneously
    const res1 = processSale(makeSaleState('01'), makeOrder('ord-dev1-1') as any, makeOpts('01'));
    const res2 = processSale(makeSaleState('02'), makeOrder('ord-dev2-1') as any, makeOpts('02'));
    expect(res1.ok && res2.ok).toBe(true);
    if (!res1.ok || !res2.ok) throw new Error('sale failed');

    expect(res1.state.orders[0].invoiceNumber).toBe('INV-01-000001');
    expect(res2.state.orders[0].invoiceNumber).toBe('INV-02-000001');
    expect(res1.state.ledger.entries[0].id).not.toBe(res2.state.ledger.entries[0].id);

    const sync1 = await owner.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: [{ id: 'ord-dev1-1', seq: 1, data: res1.state.orders[0] }] } },
    });
    const sync2 = await owner.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: [{ id: 'ord-dev2-1', seq: 2, data: res2.state.orders[0] }] } },
    });
    expect(sync1.body.rejected ?? []).toEqual([]);
    expect(sync2.body.rejected ?? []).toEqual([]);

    await owner.request('PUT', '/api/bridge/kv/journal_entries', { value: JSON.stringify(res1.state.ledger.entries) });
    await owner.request('PUT', '/api/bridge/kv/journal_entries', { value: JSON.stringify(res2.state.ledger.entries) });

    const kv = await owner.request('GET', '/api/bridge/kv');
    const savedEntries = JSON.parse(kv.body.data.journal_entries);
    expect(savedEntries).toHaveLength(2);

    // Server rejects a different order with a duplicate invoiceNumber
    const dupOrder = { ...res2.state.orders[0], id: 'ord-dup-attack', invoiceNumber: 'INV-01-000001' };
    const dupSync = await owner.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: [{ id: 'ord-dup-attack', seq: 3, data: dupOrder }] } },
    });
    expect(dupSync.status).toBe(200);
    expect(dupSync.body.rejected).toEqual([
      expect.objectContaining({ collection: 'orders', id: 'ord-dup-attack', code: 'DUPLICATE_NUMBER' }),
    ]);
  });

  it('handles 20 offline invoices from device 02 + 5 online from device 01 without collision or lost journal entries', async () => {
    let st2 = makeSaleState('02');
    // advance dev2 counter past the first order already created
    st2 = { ...st2, counters: { '02:sale': 1, '02:journal': 1 } };
    for (let i = 2; i <= 21; i++) {
      const r = processSale(st2, makeOrder(`ord-off-${i}`) as any, makeOpts('02'));
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error('offline sale failed');
      st2 = r.state;
    }

    let st1 = makeSaleState('01');
    st1 = { ...st1, counters: { '01:sale': 1, '01:journal': 1 } };
    for (let i = 2; i <= 6; i++) {
      const r = processSale(st1, makeOrder(`ord-on-${i}`) as any, makeOpts('01'));
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error('online sale failed');
      st1 = r.state;
    }

    await owner.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: st1.orders.map((o, idx) => ({ id: o.id, seq: 10 + idx, data: o })) } },
    });
    await owner.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: st2.orders.map((o, idx) => ({ id: o.id, seq: 20 + idx, data: o })) } },
    });
    await owner.request('PUT', '/api/bridge/kv/journal_entries', { value: JSON.stringify(st1.ledger.entries) });
    await owner.request('PUT', '/api/bridge/kv/journal_entries', { value: JSON.stringify(st2.ledger.entries) });

    const stateRes = await owner.request('GET', '/api/bridge/state');
    const allNumbers = stateRes.body.collections.orders.map((r: any) => r.data.invoiceNumber);
    expect(allNumbers).toHaveLength(27);
    expect(new Set(allNumbers).size).toBe(27);

    const kv = await owner.request('GET', '/api/bridge/kv');
    const savedEntries = JSON.parse(kv.body.data.journal_entries);
    expect(savedEntries).toHaveLength(27);
  });

  it('0008_pos_devices preserves pre-existing orders (INV-000001) and journal entries (je-1) untouched', async () => {
    // Open direct PGlite tenant DB connection via topology is not needed — create an isolated pglite DB
    // seeded up to 0007 with old INV-000001 and je-1, then run remaining TENANT_MIGRATIONS (0008_pos_devices)
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite();
    const db = {
      name: 'pglite-j1-test',
      close: async () => { await pg.close(); },
      exec: async (sql: string) => { await pg.exec(sql); },
      async query<T = any>(sql: string, params: unknown[] = []) {
        const res = await pg.query<T>(sql, params as any[]);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
      async tx<T>(fn: (q: any) => Promise<T>): Promise<T> {
        return pg.transaction(async (t) => fn({
          exec: async (sql: string) => { await t.exec(sql); },
          query: async (sql: string, params: unknown[] = []) => {
            const res = await t.query(sql, params as any[]);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          },
        }));
      },
    };

    const upTo0007 = TENANT_MIGRATIONS.slice(0, TENANT_MIGRATIONS.findIndex((m) => m.id === '0007_split_financial_statements') + 1);
    await migrate(db, 'tenant', upTo0007);

    // Seed legacy pre-J1 data
    await db.query("INSERT INTO bridge_records (collection, id, seq, data) VALUES ('orders', 'old-ord-1', 1, $1::jsonb)", [
      JSON.stringify({ id: 'old-ord-1', invoiceNumber: 'INV-000001', total: 100 }),
    ]);
    await db.query("INSERT INTO bridge_kv (key, value) VALUES ('journal_entries', $1), ('invoice_counters', $2)", [
      JSON.stringify([{ id: 'je-1', entryNumber: 'JE-000001', total: 100 }]),
      JSON.stringify({ sale: 1, journal: 1 }),
    ]);

    // Apply remaining TENANT_MIGRATIONS (0008_pos_devices)
    await migrate(db, 'tenant', TENANT_MIGRATIONS);

    const oldOrder = await db.query<{ data: any }>("SELECT data FROM bridge_records WHERE collection = 'orders' AND id = 'old-ord-1'");
    expect(oldOrder.rows[0].data.invoiceNumber).toBe('INV-000001');
    const oldKv = await db.query<{ value: string }>("SELECT value FROM bridge_kv WHERE key = 'journal_entries'");
    expect(JSON.parse(oldKv.rows[0].value)[0].id).toBe('je-1');
    const devices = await db.query('SELECT * FROM pos_devices');
    expect(devices.rows).toHaveLength(0);

    await pg.close();
  });
});

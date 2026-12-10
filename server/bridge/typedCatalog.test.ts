// Categories, items (menuItems) and suppliers: one table each for the legacy screens and /api/data (migration 0005).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pgliteDb } from '../db/driver';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import { readAll } from './typedCollections';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';

const PW = 'Owner-Pass-2026';
const H = (clientId: string) => ({ 'x-client-id': clientId });

describe('migration 0005 moves categories, items and suppliers into typed tables', () => {
  it('keeps ids and references, converts money, keeps a duplicate barcode legacy-only and rebuilds the same records', async () => {
    const db = pgliteDb('t', new PGlite());
    await migrate(db, 'tenant', TENANT_MIGRATIONS.filter((m) => m.id < '0005'));
    await db.query(`INSERT INTO bridge_records (collection, id, seq, data) VALUES
      ('categories', 'cat-1', 1, '{"id":"cat-1","nameAr":"مشروبات","nameEn":"Drinks","icon":"cup"}'),
      ('menuItems', 'i-1', 1, '{"id":"i-1","nameAr":"قهوة","nameEn":"Coffee","basePrice":12.5,"cost":4.25,"categoryId":"cat-1","image":"","available":true,"variants":[],"addons":[],"barcode":"6281000000017"}'),
      ('menuItems', 'i-2', 2, '{"id":"i-2","nameAr":"قهوة كبيرة","basePrice":"x","cost":-3,"categoryId":"gone","barcode":"6281000000017","isWeighted":true,"plu":"00042"}'),
      ('suppliers', 's-1', 1, '{"id":"s-1","name":"مورد الألبان","phone":"0551","companyName":"شركة الألبان","balance":-75.5,"terms":"30d"}'),
      ('orders', 'O-1', 1, '{"id":"O-1"}')`);
    await migrate(db, 'tenant', TENANT_MIGRATIONS);

    const items = (await db.query<any>('SELECT name_ar, price, cost_price, barcode, plu, is_weighted, category_id IS NOT NULL AS has_cat FROM items ORDER BY bridge_seq')).rows;
    expect(items.map((r) => ({ ...r, price: Number(r.price), cost_price: Number(r.cost_price) }))).toEqual([
      { name_ar: 'قهوة', price: 1250, cost_price: 425, barcode: '6281000000017', plu: null, is_weighted: false, has_cat: true },
      { name_ar: 'قهوة كبيرة', price: 0, cost_price: 0, barcode: null, plu: '00042', is_weighted: true, has_cat: false },
    ]);
    const sup = (await db.query<any>('SELECT name, company_name, balance, bridge_data FROM suppliers')).rows[0];
    expect({ ...sup, balance: Number(sup.balance) }).toEqual({ name: 'مورد الألبان', company_name: 'شركة الألبان', balance: -7550, bridge_data: { terms: '30d' } });
    expect((await db.query<any>("SELECT collection FROM bridge_records")).rows).toEqual([{ collection: 'orders' }]);

    // the legacy screens get back what they stored (references as legacy ids, duplicate barcode still there)
    const legacy = await readAll(db, 'menuItems');
    expect(legacy[0].data).toMatchObject({ id: 'i-1', nameAr: 'قهوة', nameEn: 'Coffee', basePrice: 12.5, cost: 4.25, categoryId: 'cat-1', barcode: '6281000000017', isWeighted: false });
    expect(legacy[1].data).toMatchObject({ id: 'i-2', categoryId: 'gone', barcode: '6281000000017', plu: '00042', isWeighted: true, variants: [], addons: [] });
    expect((await readAll(db, 'categories'))[0].data).toEqual({ id: 'cat-1', nameAr: 'مشروبات', nameEn: 'Drinks', icon: 'cup' });
    expect((await readAll(db, 'suppliers'))[0].data).toMatchObject({ id: 's-1', balance: -75.5, terms: '30d', phone: '0551' });
    await db.close();
  });
});

const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `k${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`catalog and suppliers shared by the bridge and /api/data on ${backend.name}`, () => {
    let h: Harness;
    let owner: Client;
    let tablet: Client;
    let other: Client;

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      const root = h.client();
      await root.request('POST', '/api/platform/auth/login', ADMIN);
      for (const slug of ['cat-a', 'cat-b']) {
        const r = await root.request('POST', '/api/platform/tenants', {
          vertical: 'supermarket', slug, name: slug, planId: 'pro', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
        });
        expect(r.status).toBe(201);
      }
      owner = h.client(); tablet = h.client(); other = h.client();
      await owner.request('POST', '/api/auth/login', { tenant: 'cat-a', username: 'owner', password: PW });
      await tablet.request('POST', '/api/auth/login', { tenant: 'cat-a', username: 'owner', password: PW });
      await other.request('POST', '/api/auth/login', { tenant: 'cat-b', username: 'owner', password: PW });
    }, 120_000);
    afterAll(async () => { await h?.close(); }, 120_000);

    it('an item and its new category saved together (item listed first) are linked in the typed tables', async () => {
      const s = await owner.request('POST', '/api/bridge/sync', {
        collections: {
          menuItems: { upsert: [{ id: 'ITEM-1', seq: 1, data: { id: 'ITEM-1', nameAr: 'حليب', nameEn: 'Milk', basePrice: 6.5, cost: 4, categoryId: 'CAT-1', barcode: '6281007000014', image: '', available: true, variants: [], addons: [] } }] },
          categories: { upsert: [{ id: 'CAT-1', seq: 1, data: { id: 'CAT-1', nameAr: 'ألبان', nameEn: 'Dairy' } }] },
        },
      }, H('owner-tab-0001'));
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      const cat = (await owner.request('GET', '/api/data/categories?q=ألبان')).body.data[0];
      const item = (await owner.request('GET', '/api/data/items?q=حليب')).body.data[0];
      expect(item).toMatchObject({ nameAr: 'حليب', price: 6.5, costPrice: 4, barcode: '6281007000014', categoryId: cat.id });
      const state = (await tablet.request('GET', '/api/bridge/state')).body;
      expect(state.collections.menuItems[0].data).toMatchObject({ id: 'ITEM-1', categoryId: 'CAT-1', basePrice: 6.5, cost: 4 });
    });

    it('a price change through /api/data reaches the POS screens of other devices', async () => {
      const rev = (await tablet.request('GET', '/api/bridge/state')).body.rev;
      const item = (await owner.request('GET', '/api/data/items?q=حليب')).body.data[0];
      const upd = await owner.request('PATCH', `/api/data/items/${item.id}`, { price: 7.25, version: item.version });
      expect(upd.status, JSON.stringify(upd.body)).toBe(200);
      const ch = (await tablet.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('tablet-dev-01'))).body;
      const seen = ch.collections.menuItems.upsert.find((u: any) => u.id === 'ITEM-1');
      expect(seen.data).toMatchObject({ basePrice: 7.25, categoryId: 'CAT-1', variants: [], addons: [] });
    });

    it('a duplicate barcode from an old screen is kept on the record instead of failing the whole sync', async () => {
      const s = await owner.request('POST', '/api/bridge/sync', {
        collections: { menuItems: { upsert: [{ id: 'ITEM-2', seq: 2, data: { id: 'ITEM-2', nameAr: 'حليب 2', basePrice: 7, cost: 5, barcode: '6281007000014' } }] } },
      }, H('owner-tab-0001'));
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      const st = (await tablet.request('GET', '/api/bridge/state')).body.collections.menuItems;
      expect(st.find((r: any) => r.id === 'ITEM-2').data.barcode).toBe('6281007000014');
      expect((await owner.request('GET', '/api/data/items?q=6281007000014')).body.total).toBe(1);
    });

    it('suppliers: legacy save → typed API (balance protected) → legacy delete', async () => {
      await owner.request('POST', '/api/bridge/sync', {
        collections: { suppliers: { upsert: [{ id: 'SUP-1', seq: 1, data: { id: 'SUP-1', name: 'مزارع الوادي', phone: '0551234567', companyName: 'الوادي', balance: 300 } }] } },
      }, H('owner-tab-0001'));
      const sup = (await owner.request('GET', '/api/data/suppliers?q=الوادي')).body.data[0];
      expect(sup).toMatchObject({ name: 'مزارع الوادي', companyName: 'الوادي', balance: 300 });
      const bad = await owner.request('PATCH', `/api/data/suppliers/${sup.id}`, { balance: 0, version: sup.version });
      expect(bad.status).toBeGreaterThanOrEqual(400);
      await owner.request('POST', '/api/bridge/sync', { collections: { suppliers: { delete: ['SUP-1'] } } }, H('owner-tab-0001'));
      expect((await owner.request('GET', '/api/data/suppliers?q=الوادي')).body.total).toBe(0);
    });

    it('another store sees none of it', async () => {
      for (const r of ['items', 'categories', 'suppliers']) expect((await other.request('GET', `/api/data/${r}`)).body.total).toBe(0);
      const st = (await other.request('GET', '/api/bridge/state')).body.collections;
      expect(st.menuItems).toBeUndefined();
      expect(st.categories).toBeUndefined();
    });
  });
}

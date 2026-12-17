// Fills the local demo stores (npm run dev:local) through the same API the screens use.
// Idempotent: records that already exist (by name / barcode / fixed bridge id) are not created twice.
//   node --import tsx scripts/seed-demo-data.ts
// Env: API_URL (default http://127.0.0.1:8080), WEB_ORIGIN (default http://localhost:3000),
//      DEMO_OWNER_PASSWORD (from .data/dev.env, read by npm run dev:local).
import { DEMO_DATASETS, DEMO_OWNER_USERNAME, DEMO_STORES, type DemoDataset, type DemoStore } from '../server/demo/demoData';

const API = (process.env.API_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');
const ORIGIN = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const PASSWORD = process.env.DEMO_OWNER_PASSWORD ?? '';

if (!PASSWORD) {
  console.error('DEMO_OWNER_PASSWORD is not set (run through npm run dev:local, which writes .data/dev.env)');
  process.exit(1);
}

type Json = Record<string, any>;

async function call(method: string, path: string, token: string | null, body?: unknown): Promise<{ status: number; body: Json }> {
  const res = await fetch(API + path, {
    method,
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: Json = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { raw: text }; }
  return { status: res.status, body: parsed };
}

function ensureOk(r: { status: number; body: Json }, what: string) {
  if (r.status >= 300) throw new Error(`${what} failed (${r.status}): ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}

async function login(store: DemoStore): Promise<string> {
  const r = await call('POST', '/api/auth/login', null, { tenant: store.slug, username: DEMO_OWNER_USERNAME, password: PASSWORD, client: 'desktop' });
  ensureOk(r, `login ${store.slug}`);
  if (r.body.mustChangePassword) throw new Error(`${store.slug}: owner must change password (run npm run dev:local again to clear the demo flag)`);
  if (!r.body.token) throw new Error(`${store.slug}: no token returned`);
  return r.body.token as string;
}

/** Existing records of a resource, keyed by a field (nameAr, name, barcode). */
async function existing(token: string, resource: string, key: string): Promise<Map<string, string>> {
  const r = ensureOk(await call('GET', `/api/data/${resource}?limit=500`, token), `list ${resource}`);
  const rows: Json[] = Array.isArray(r.data) ? r.data : Array.isArray(r.items) ? r.items : [];
  const map = new Map<string, string>();
  for (const row of rows) if (row[key] != null) map.set(String(row[key]), String(row.id));
  return map;
}

async function seedEntities(token: string, ds: DemoDataset): Promise<string[]> {
  const log: string[] = [];

  // categories: the bridge writes restaurant/cafe categories into the same `categories` table (seedBridge), so
  // they are created there only; creating them here too would show every category twice.
  const catIds = new Map<string, string>();
  if (!ds.menuItems.length) {
    const knownCats = await existing(token, 'categories', 'nameAr');
    for (const c of ds.categories) {
      let id = knownCats.get(c.nameAr);
      if (!id) {
        const r = ensureOk(await call('POST', '/api/data/categories', token, { nameAr: c.nameAr, nameEn: c.nameEn, sortOrder: c.sortOrder }), `category ${c.nameAr}`);
        id = String(r.data.id);
        log.push(`category +${c.nameAr}`);
      }
      catIds.set(c.key, id);
    }
  }

  const knownCustomers = await existing(token, 'customers', 'name');
  let newCustomers = 0;
  for (const c of ds.customers) {
    if (knownCustomers.has(c.name)) continue;
    ensureOk(await call('POST', '/api/data/customers', token, c), `customer ${c.name}`);
    newCustomers++;
  }
  if (newCustomers) log.push(`customers +${newCustomers}`);

  const knownSuppliers = await existing(token, 'suppliers', 'name');
  let newSuppliers = 0;
  for (const s of ds.suppliers) {
    if (knownSuppliers.has(s.name)) continue;
    ensureOk(await call('POST', '/api/data/suppliers', token, s), `supplier ${s.name}`);
    newSuppliers++;
  }
  if (newSuppliers) log.push(`suppliers +${newSuppliers}`);

  if (ds.products.length) {
    const knownItems = await existing(token, 'items', 'barcode');
    let newItems = 0;
    for (const p of ds.products) {
      if (knownItems.has(p.barcode)) continue;
      ensureOk(await call('POST', '/api/data/items', token, {
        nameAr: p.nameAr, nameEn: p.nameEn, barcode: p.barcode, categoryId: catIds.get(p.categoryKey),
        price: p.price, costPrice: p.costPrice, taxRate: 15, minStock: p.minStock, isWeighted: !!p.isWeighted,
      }), `item ${p.nameAr}`);
      newItems++;
    }
    if (newItems) log.push(`items +${newItems}`);
  }
  return log;
}

/** Restaurant / cafe screens and the POS read these collections from the web bridge (fixed ids: re-runs overwrite). */
async function seedBridge(token: string, ds: DemoDataset): Promise<void> {
  if (!ds.menuItems.length) return;
  const catIdOf = new Map(ds.categories.map((c) => [c.key, `demo-cat-${c.key}`]));
  const collections: Record<string, { upsert: { id: string; seq: number; data: Json }[] }> = {
    warehouses: { upsert: ds.warehouses.map((w, i) => ({ id: w.id, seq: i + 1, data: { ...w } })) },
    categories: { upsert: ds.categories.map((c, i) => ({ id: catIdOf.get(c.key)!, seq: i + 1, data: { id: catIdOf.get(c.key), nameAr: c.nameAr, nameEn: c.nameEn, icon: '', sortOrder: c.sortOrder } })) },
    inventory: { upsert: ds.inventory.map((it, i) => ({ id: it.id, seq: i + 1, data: { ...it } })) },
    menuItems: {
      upsert: ds.menuItems.map((m, i) => ({
        id: m.id, seq: i + 1,
        data: {
          id: m.id, nameAr: m.nameAr, nameEn: m.nameEn, basePrice: m.basePrice, cost: m.cost, categoryId: catIdOf.get(m.categoryKey),
          image: '', available: m.available, variants: m.variants, addons: m.addons, recipe: m.recipe,
        },
      })),
    },
  };
  if (ds.tables.length) collections.tables = { upsert: ds.tables.map((t, i) => ({ id: t.id, seq: i + 1, data: { ...t, status: 'available' } })) };
  const r = ensureOk(await call('POST', '/api/bridge/sync', token, { collections }), 'bridge sync');
  const rejected = Array.isArray(r.rejected) ? r.rejected.length : 0;
  if (rejected) console.warn(`  bridge: ${rejected} record(s) rejected: ${JSON.stringify(r.rejected).slice(0, 300)}`);
}

async function main() {
  for (const store of DEMO_STORES) {
    const ds = DEMO_DATASETS[store.vertical];
    process.stdout.write(`[seed] ${store.slug} (${store.moduleLabelEn}) ... `);
    const token = await login(store);
    const log = await seedEntities(token, ds);
    await seedBridge(token, ds);
    console.log(log.length ? log.join(', ') : 'already seeded');
  }
  console.log('[seed] done');
}

main().catch((e) => {
  console.error(`[seed] ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});

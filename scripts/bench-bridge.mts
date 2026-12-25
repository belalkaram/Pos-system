// Measures the web bridge on a real PostgreSQL with a big store. Creates its own databases (prefix bench…) and drops them.
//   BENCH_PG_URL=postgres://… tsx scripts/bench-bridge.mts [folder of another checkout to compare with]
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = path.resolve(process.argv[2] ?? '.');
const load = (p: string) => import(pathToFileURL(path.join(root, p)).href);
const ORDERS = Number(process.env.BENCH_ORDERS) || 20_000;
const adminUrl = process.env.BENCH_PG_URL;
if (!adminUrl) throw new Error('BENCH_PG_URL is required');

const { startHarness, ADMIN } = await load('server/testing/harness.ts');
const { calculateTotals } = await load('services/totals.ts');
const h = await startHarness({ real: { adminUrl, prefix: `bench${Date.now().toString(36)}_` } });
try {
  const rootClient = h.client();
  await rootClient.request('POST', '/api/platform/auth/login', ADMIN);
  const pw = 'Bench-Owner-2026';
  const made = await rootClient.request('POST', '/api/platform/tenants', { vertical: 'supermarket', slug: 'bench', name: 'bench', planId: 'enterprise', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: pw, mustChangePassword: false } });
  if (made.status !== 201) throw new Error(`tenant: ${made.status} ${JSON.stringify(made.body)}`);
  const owner = h.client();
  await owner.request('POST', '/api/auth/login', { tenant: 'bench', username: 'owner', password: pw });

  const cluster = (await load('server/db/cluster.ts')).pgCluster('bench', adminUrl);
  const names: string[] = await cluster.listDatabases(h.topo.prefix);
  let db: any;
  for (const n of names) {
    const c = cluster.connect(n);
    if ((await c.query("SELECT to_regclass('bridge_records') AS t")).rows[0].t) { db = c; break; }
    await c.close();
  }
  if (!db) throw new Error(`no tenant database in ${names.join(', ')}`);
  const rec = (collection: string, n: number, id: string, json: string) => db.query(
    `INSERT INTO bridge_records (collection, id, seq, data, client_id, updated_at)
     SELECT '${collection}', ${id}, i, ${json}, 'seed-client-1', now() - interval '1 day' FROM generate_series(1, ${n}) i`);
  await rec('orders', ORDERS, "'ord-'||i", `jsonb_build_object('id','ord-'||i,'invoiceNumber','INV-01-'||i,'shiftId','sh-'||(i/200),'status','completed','type','takeaway','paymentMethod','cash','createdAt',(now()-make_interval(mins=>i))::text,'subtotal',20,'discount',0,'serviceCharge',0,'tax',3,'total',23,'items',jsonb_build_array(jsonb_build_object('id','m-'||(i%2000),'nameAr','صنف '||(i%2000),'nameEn','Item','quantity',1,'totalItemPrice',23,'basePrice',23,'selectedAddons','[]'::jsonb)))`);
  await rec('stockMovements', ORDERS * 2, "'mv-'||i", `jsonb_build_object('id','mv-'||i,'itemId','m-'||(i%2000),'warehouseId','1','type','sale','quantity',1,'date',now()::text,'notes','بيع')`);
  await rec('treasury', ORDERS, "'TX-S-ord-'||i", `jsonb_build_object('id','TX-S-ord-'||i,'type','income','category','sales','amount',23,'date',now()::text,'referenceId','ord-'||i,'description','بيع')`);
  await rec('inventory', 2000, "'m-'||(i-1)", `jsonb_build_object('id','m-'||(i-1),'nameAr','صنف','nameEn','Item','unit','pcs','minLevel',1,'costPerUnit',10,'warehouseQuantities',jsonb_build_object('1',5000))`);
  await db.query("INSERT INTO items (name_ar, price, bridge_id, bridge_seq, updated_at) SELECT 'صنف '||i, 2300, 'm-'||(i-1), i, now() - interval '1 day' FROM generate_series(1,2000) i");
  await db.query("INSERT INTO customers (name, bridge_id, bridge_seq, updated_at) SELECT 'عميل '||i, 'c-'||i, i, now() - interval '1 day' FROM generate_series(1,1000) i");
  await db.query(`INSERT INTO journal_entries (id, entry_number, entry_date, status, source_type, source_id, lines, created_at, updated_at, client_id)
    SELECT 'je-'||i, 'JE-'||i, '2026-12-01', 'posted', 'sale', 'ord-'||i, jsonb_build_array(jsonb_build_object('accountId','1110','accountCode','1110','accountName','نقدية','debit',23,'credit',0),jsonb_build_object('accountId','4110','accountCode','4110','accountName','مبيعات','debit',0,'credit',23)), now()::text, now()-interval '1 day', 'seed-client-1' FROM generate_series(1,${ORDERS}) i`);
  await db.exec('ANALYZE');

  const t = calculateTotals({ itemsGross: 23, taxRate: 0.15, pricesIncludeTax: true });
  const row = (label: string, ms: number[], extra = '') => {
    ms.sort((a, b) => a - b);
    console.log(`${label.padEnd(34)} median ${ms[ms.length >> 1].toFixed(1).padStart(7)} ms   p95 ${ms[Math.floor(ms.length * 0.95)].toFixed(1).padStart(7)} ms  ${extra}`);
  };
  const time = async (label: string, n: number, f: (i: number) => Promise<any>, size = false) => {
    const ms: number[] = [];
    let last: any;
    for (let i = 0; i < n; i++) { const s = performance.now(); last = await f(i); ms.push(performance.now() - s); if (last.status !== 200) throw new Error(`${label}: ${last.status} ${JSON.stringify(last.body).slice(0, 300)}`); }
    let extra = '';
    if (size) { const b = Buffer.from(JSON.stringify(last.body)); extra = `${(b.length / 1e6).toFixed(1)} MB, gzip ${(gzipSync(b, { level: 1 }).length / 1e6).toFixed(2)} MB, encoding ${last.headers.get('content-encoding') ?? 'none'}`; }
    row(label, ms, extra);
    return last;
  };
  const H = { 'x-client-id': 'bench-client-1' };
  const st = await time('open the app: state', 4, () => owner.request('GET', '/api/bridge/state', undefined, H), true);
  await time('open the app: journal (kv)', 4, () => owner.request('GET', '/api/bridge/kv', undefined, H), true);
  await time('session check only (/api/me)', 20, () => owner.request('GET', '/api/me', undefined, H));
  if (process.env.BENCH_EXPLAIN) {
    const cols = "ARRAY['orders','treasury','inventory','stockMovements','tables','purchases','employees','notifications']";
    for (const q of [
      `SELECT collection, id, seq, data FROM bridge_records WHERE collection = ANY(${cols}) AND (rev > ${st.body.rev} OR updated_at > now() - make_interval(secs => 15)) AND client_id IS DISTINCT FROM 'x' ORDER BY rev LIMIT 5000`,
      `SELECT * FROM items t WHERE (t.bridge_rev > ${st.body.rev} OR coalesce(t.deleted_at, t.updated_at) > now() - make_interval(secs => 15)) AND t.bridge_client IS DISTINCT FROM 'x' ORDER BY t.bridge_rev LIMIT 5000`,
      `SELECT * FROM journal_entries WHERE rev > ${st.body.rev} ORDER BY rev LIMIT 5000`,
      'SELECT key, value FROM bridge_kv WHERE rev > 5 ORDER BY rev',
    ]) console.log((await db.query(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) ${q}`)).rows.map((r: any) => r['QUERY PLAN']).join('\n') + '\n');
  }
  await time('poll, nothing new', 40, () => owner.request('GET', `/api/bridge/changes?since=${st.body.rev}`, undefined, H));
  const saleBody = (i: number, tag: string) => {
    const id = `new-${tag}-${i}`, item = `m-${i % 2000}`;
    return {
      collections: {
        orders: { upsert: [{ id, seq: 1e6 + i, data: { id, invoiceNumber: `N-${tag}-${i}`, items: [{ id: item, nameAr: 'x', totalItemPrice: 23, quantity: 1 }], subtotal: t.subtotal, discount: 0, serviceCharge: 0, tax: t.tax, total: t.total, paymentMethod: 'cash', type: 'takeaway', status: 'pending', shiftId: 'sh-1', createdAt: new Date().toISOString() } }] },
        inventory: { upsert: [{ id: item, seq: i, data: { id: item, nameAr: 'صنف', nameEn: 'Item', unit: 'pcs', minLevel: 1, costPerUnit: 10, warehouseQuantities: { 1: 4999 } } }] },
        stockMovements: { upsert: [{ id: `${id}-${item}-1-sale`, seq: -i, data: { id: `${id}-${item}-1-sale`, itemId: item, warehouseId: '1', type: 'sale', quantity: 1, date: '' } }] },
        treasury: { upsert: [{ id: `TX-S-${id}`, seq: -i, data: { id: `TX-S-${id}`, type: 'income', amount: 23, category: 'sales', referenceId: id } }] },
      },
      values: { activeShift: { id: 'sh-1', totalSales: 0 } },
      journalEntries: [{ id: `je-${id}`, entryNumber: `J-${id}`, date: '2026-12-25', status: 'posted', sourceType: 'sale', sourceId: id, createdAt: new Date().toISOString(), lines: [{ accountId: '1110', accountCode: '1110', debit: 23, credit: 0 }, { accountId: '4110', accountCode: '4110', debit: 0, credit: 23 }] }],
    };
  };
  await time('save one sale', 60, (i) => owner.request('POST', '/api/bridge/sync', saleBody(i, 'a'), H));
  await time('poll just after sales', 20, () => owner.request('GET', `/api/bridge/changes?since=${st.body.rev}`, undefined, { 'x-client-id': 'bench-client-2' }));
  const s = performance.now();
  const many = await Promise.all(Array.from({ length: 100 }, (_, i) => owner.request('POST', '/api/bridge/sync', saleBody(i, 'b'), { 'x-client-id': `bench-till-${i % 5}` })));
  if (many.some((r) => r.status !== 200)) throw new Error('a concurrent sale failed');
  console.log(`100 sales from 5 tills at once     ${((performance.now() - s) / 100).toFixed(1)} ms per sale`);
  await db.close();
  await cluster.dispose();
} finally {
  await h.close();
}

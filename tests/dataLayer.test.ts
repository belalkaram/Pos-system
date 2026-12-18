import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const { migrate, MIGRATIONS, LATEST_VERSION } = require('../database/migrations');
const { ENTITIES, SETTINGS_SPEC, toRow, fromRow } = require('../database/mappers');
const { createStore } = require('../database/store');
const backup = require('../database/backup');

// ---------------------------------------------------------------- fixtures (one full entity per type)
const FIX: Record<string, any> = {
  categories: { id: 'c1', nameAr: 'مشروبات', nameEn: 'Drinks', icon: '☕' },
  menuItems: { id: 'm1', nameEn: 'Tea', nameAr: 'شاي', basePrice: 12.5, cost: 3, categoryId: 'c1', image: 'x.png', available: false,
    variants: [{ id: 'v', nameAr: 'ك', nameEn: 'L', price: 2 }], addons: [], recipe: [{ inventoryItemId: 'i1', quantity: 0.5 }] },
  orders: { id: 'o1', items: [{ id: 'm1', quantity: 2 }], subtotal: 25, discount: 1.5, tax: 3.6, serviceCharge: 0, total: 27.1,
    paymentMethod: 'cash', amountReceived: 30, changeAmount: 2.9, customerId: 'cu1', type: 'dine-in', tableId: 't1',
    status: 'completed', createdAt: '2026-01-01T10:00:00Z', completedAt: '2026-01-01T10:05:00Z', shiftId: 's1',
    performedBy: { name: 'Ali', role: 'cashier' } },
  tables: { id: 't1', name: 'T1', capacity: 4, status: 'occupied', currentOrderId: 'o1', x: 10.5, y: 20 },
  inventory: { id: 'i1', nameEn: 'Milk', nameAr: 'حليب', unit: 'l', minLevel: 5, costPerUnit: 2.25, warehouseQuantities: { w1: 10, w2: 0.5 } },
  warehouses: { id: 'w1', name: 'Main', location: 'Floor 1' },
  stockMovements: { id: 'sm1', itemId: 'i1', warehouseId: 'w1', type: 'purchase', quantity: 10, date: '2026-01-01', notes: 'n' },
  customers: { id: 'cu1', name: 'Sara', phone: '050', address: 'Riyadh', balance: -12.5 },
  suppliers: { id: 'su1', name: 'Sup', phone: '051', address: 'Jeddah', companyName: 'ACME', balance: 100 },
  treasury: { id: 'tr1', type: 'income', category: 'sales', amount: 99.99, date: '2026-01-01', description: 'd', referenceId: 'o1',
    performedBy: { name: 'Ali', role: 'cashier' } },
  purchases: { id: 'p1', supplierId: 'su1', supplierName: 'Sup', warehouseId: 'w1', invoiceNumber: 'INV-1', date: '2026-01-02',
    items: [{ inventoryItemId: 'i1', itemName: 'Milk', quantity: 2, cost: 2.25, total: 4.5 }], totalAmount: 4.5,
    paymentMethod: 'credit', notes: 'x', performedBy: { name: 'A', role: 'admin' } },
  employees: { id: 'e1', nameEn: 'Ali', nameAr: 'علي', role: 'cashier', baseSalary: 3000, penaltyDays: 1, absenceDays: 0, bonuses: 150,
    insurance: 100, status: 'active', joinDate: '2025-01-01', leftDate: '2026-01-01', shiftStart: '09:00', shiftEnd: '17:00',
    phone: '055', username: 'ali', password: 'scrypt$salt$hash' },
  attendance: { id: 'a1', employeeId: 'e1', date: '2026-01-01', checkIn: '09:00', checkOut: '17:00', hoursWorked: 8, status: 'present' },
  loans: { id: 'l1', employeeId: 'e1', amount: 500, date: '2026-01-01', note: 'adv' },
  manufacturingOrders: { id: 'MO-1', orderNumber: 'MO-000001', outputItemId: 'm3', outputName: 'ماء مصنع', quantity: 4, status: 'completed', startDate: '2026-01-01', endDate: '2026-01-02', notes: 'n', createdAt: '2026-01-01T08:00:00.000Z' },
  notifications: { id: 'n1', titleAr: 'ت', titleEn: 'T', messageAr: 'م', messageEn: 'M', type: 'info', createdAt: '2026-01-01', isRead: true },
  shifts: { id: 's1', userId: 'u1', userName: 'Ali', startTime: '2026-01-01T08:00', endTime: '2026-01-01T16:00', startBalance: 100,
    endBalance: 900, expectedBalance: 905.5, totalSales: 805.5, status: 'closed' },
};

const SETTINGS = {
  restaurantNameEn: 'R', restaurantNameAr: 'م', branchNameAr: 'ف', taxId: '300000000000003', addressAr: 'ع', phone: '011',
  taxRate: 0.15, serviceRate: 0, currencyEn: 'SAR', currencyAr: 'ر.س', printerName: 'P', printFormat: 'thermal',
  autoBackup: true, defaultAutoPrint: false, defaultCompactView: true, adminUsername: 'admin', adminPassword: 'scrypt$x$y',
};

let dir: string;
let db: any;
let store: any;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-data-'));
  db = new Database(path.join(dir, 'test.db'));
  db.pragma('journal_mode = WAL');
  migrate(db);
  store = createStore(db);
});
afterEach(() => {
  try { db.close(); } catch { /* */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- mappers
describe('mappers: entity <-> row round trip', () => {
  for (const [key, spec] of Object.entries<any>(ENTITIES)) {
    it(`${key}: pure round-trip`, () => {
      expect(fromRow(spec, toRow(spec, FIX[key]))).toEqual(FIX[key]);
    });
    it(`${key}: round-trip through real SQLite`, () => {
      const data: any = { [key === 'shifts' ? 'shiftHistory' : key]: [FIX[key]] };
      store.saveAll(data);
      const loaded = store.loadAll();
      const got = key === 'shifts' ? loaded.shiftHistory : loaded[key];
      expect(got).toEqual([FIX[key]]);
    });
    it(`${key}: spec columns match the real table`, () => {
      const cols = db.prepare(`PRAGMA table_info(${spec.table})`).all().map((c: any) => c.name).sort();
      const expected = [...spec.fields.map((f: any) => f.col), 'sort_order'].sort();
      expect(cols).toEqual(expected);
    });
  }

  it('settings: round-trip incl. booleans', () => {
    expect(fromRow(SETTINGS_SPEC, toRow(SETTINGS_SPEC, SETTINGS))).toEqual(SETTINGS);
    store.saveAll({ settings: SETTINGS });
    expect(store.loadAll().settings).toEqual(SETTINGS);
    const cols = db.prepare('PRAGMA table_info(settings)').all().map((c: any) => c.name).sort();
    expect(cols).toEqual(['id', ...SETTINGS_SPEC.fields.map((f: any) => f.col)].sort());
  });

  it('optional fields are omitted (not null) and array fields default to []', () => {
    const spec = ENTITIES.orders;
    const minimal = { id: 'o2', subtotal: 1 };
    const back = fromRow(spec, toRow(spec, minimal));
    expect(back).toEqual({ id: 'o2', items: [], subtotal: 1 });
    expect('customerId' in back).toBe(false);
  });

  it('no plaintext password column exists (only *_hash)', () => {
    const names = ['employees', 'settings'].flatMap(t => db.prepare(`PRAGMA table_info(${t})`).all().map((c: any) => c.name));
    expect(names.filter(n => /password/i.test(n)).sort()).toEqual(['admin_password_hash', 'password_hash']);
  });

  it('v2 columns survive SQLite write + DB reopen + read round-trip', () => {
    const dbFile = path.join(dir, 'v2-roundtrip.db');
    const d1 = new Database(dbFile);
    migrate(d1);
    const s1 = createStore(d1);

    const v2Order = {
      ...FIX.orders,
      invoiceNumber: 'INV-000042',
      warehouseId: 'w1',
      cogs: 9.75,
      returnedQty: { m1: 1 },
      refunded: { subtotal: 10.87, serviceCharge: 0, tax: 1.63, total: 12.5, cogs: 4.88 },
      cancelReason: 'عميل غيّر رأيه',
      cancelledAt: '2026-01-01T10:10:00Z',
      promotions: [{ promotionId: 'pr1', name: 'خصم الغداء', amount: 1.5 }],
      salesRepId: 'e1',
      salesRepName: 'Ali',
    };
    const v2Purchase = {
      ...FIX.purchases,
      docNumber: 'PUR-000010',
      status: 'active',
      vat: 0.68,
      returnedQty: { i1: 1 },
      refunded: 2.25,
      refundedVat: 0.34,
      cancelReason: 'تلف',
      cancelledAt: '2026-01-03T12:00:00Z',
    };
    const v2MenuItem = { ...FIX.menuItems, barcode: '6281000000012', plu: '1042', isWeighted: true };
    const v2Table = {
      ...FIX.tables,
      tab: { openedAt: '2026-01-01T09:00:00Z', batches: [{ id: 'b1', sentAt: '2026-01-01T09:01:00Z', lines: [], status: 'served' }] },
    };
    const v2Customer = { ...FIX.customers, creditLimit: 5000 };
    const v2Treasury = { ...FIX.treasury, paymentMethod: 'card' };
    const v2Shift = {
      ...FIX.shifts,
      cashSales: 500, cardSales: 205.5, creditSales: 100, cashRefunds: 25, cashExpenses: 30, cashReceipts: 50, variance: -5.5,
    };
    const v2Settings = {
      ...SETTINGS,
      salesWarehouseId: 'w1',
      allowNegativeStock: true,
      scaleBarcode: { prefixes: ['20', '21'], itemDigits: 5, mode: 'weight' },
      receiptFooter: 'شكراً لزيارتكم',
    };

    s1.saveAll({
      orders: [v2Order],
      purchases: [v2Purchase],
      menuItems: [v2MenuItem],
      tables: [v2Table],
      customers: [v2Customer],
      treasury: [v2Treasury],
      shiftHistory: [v2Shift],
      activeShift: null,
      settings: v2Settings,
    });
    d1.close();

    const d2 = new Database(dbFile);
    migrate(d2);
    const loaded = createStore(d2).loadAll();
    d2.close();

    expect(loaded.orders).toEqual([v2Order]);
    expect(loaded.purchases).toEqual([v2Purchase]);
    expect(loaded.menuItems).toEqual([v2MenuItem]);
    expect(loaded.tables).toEqual([v2Table]);
    expect(loaded.customers).toEqual([v2Customer]);
    expect(loaded.treasury).toEqual([v2Treasury]);
    expect(loaded.shiftHistory).toEqual([v2Shift]);
    expect(loaded.settings).toEqual(v2Settings);
  });

  it('v3 columns survive SQLite write + DB reopen + read round-trip', () => {
    const dbFile = path.join(dir, 'v3-roundtrip.db');
    const d1 = new Database(dbFile);
    migrate(d1);
    const s1 = createStore(d1);

    const v3Order = {
      ...FIX.orders,
      paymentMethod: 'split',
      splitPayment: { cash: 10, card: 17.1 },
      branchId: 'BR-1',
    };
    const v3Purchase = {
      ...FIX.purchases,
      dueDate: '2026-02-02',
      branchId: 'BR-1',
    };
    const v3Treasury = {
      ...FIX.treasury,
      shiftId: 's1',
      branchId: 'BR-1',
    };
    const v3Shift = {
      ...FIX.shifts,
      branchId: 'BR-1',
    };
    const v3Customer = {
      ...FIX.customers,
      vatNumber: '310000000000003',
      crNumber: '1010123456',
      email: 'sara@example.com',
    };
    const v3Supplier = {
      ...FIX.suppliers,
      vatNumber: '300000000000003',
      crNumber: '4030123456',
    };

    s1.saveAll({
      orders: [v3Order],
      purchases: [v3Purchase],
      treasury: [v3Treasury],
      shiftHistory: [v3Shift],
      activeShift: null,
      customers: [v3Customer],
      suppliers: [v3Supplier],
    });
    d1.close();

    const d2 = new Database(dbFile);
    migrate(d2);
    const loaded = createStore(d2).loadAll();
    d2.close();

    expect(loaded.orders).toEqual([v3Order]);
    expect(loaded.purchases).toEqual([v3Purchase]);
    expect(loaded.treasury).toEqual([v3Treasury]);
    expect(loaded.shiftHistory).toEqual([v3Shift]);
    expect(loaded.customers).toEqual([v3Customer]);
    expect(loaded.suppliers).toEqual([v3Supplier]);
  });
});

// ---------------------------------------------------------------- migrations
describe('migrations (PRAGMA user_version)', () => {
  it('settings keep the chosen country and currency (migration 5: country_code)', () => {
    store.saveAll({ settings: { ...SETTINGS, countryCode: 'EG', currencyEn: 'EGP', currencyAr: 'ج.م' } });
    const s = store.loadAll().settings;
    expect([s.countryCode, s.currencyEn, s.currencyAr]).toEqual(['EG', 'EGP', 'ج.م']);
  });

  it('fresh DB reaches the latest version and creates default settings (SAR / 15%)', () => {
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    const s = db.prepare('SELECT * FROM settings WHERE id = 1').get();
    expect(s.currency_en).toBe('SAR');
    expect(s.tax_rate).toBe(0.15);
  });

  it('is idempotent', () => {
    const r = migrate(db);
    expect(r.applied).toEqual([]);
  });

  it('applies steps in order, one transaction per step; failing step rolls back and keeps previous version', () => {
    const mem = new Database(':memory:');
    const order: number[] = [];
    const steps = [
      { version: 1, name: 'a', up: (d: any) => { order.push(1); d.exec('CREATE TABLE a (x)'); } },
      { version: 2, name: 'b', up: (d: any) => { order.push(2); d.exec('CREATE TABLE b (x)'); } },
      { version: 3, name: 'bad', up: (d: any) => { d.exec('CREATE TABLE c (x)'); throw new Error('boom'); } },
    ];
    expect(() => migrate(mem, steps)).toThrow('boom');
    expect(order).toEqual([1, 2]);
    expect(mem.pragma('user_version', { simple: true })).toBe(2);
    expect(mem.prepare("SELECT 1 FROM sqlite_master WHERE name='c'").get()).toBeUndefined(); // rolled back
    // fixing the step resumes from v2
    steps[2] = { version: 3, name: 'ok', up: (d: any) => d.exec('CREATE TABLE c (x)') };
    expect(migrate(mem, steps).applied).toEqual([3]);
  });

  it('refuses a database newer than the app', () => {
    db.pragma('user_version = 99');
    expect(() => migrate(db)).toThrow(/newer/);
  });

  it('rejects non-contiguous migration lists', () => {
    expect(() => migrate(new Database(':memory:'), [{ version: 2, name: 'x', up() {} }])).toThrow(/contiguous/);
  });

  it('upgrades a legacy (v0) DB: empty legacy tables dropped, tables holding rows are kept as legacy_*', () => {
    const old = new Database(':memory:');
    old.exec(`CREATE TABLE categories (id TEXT PRIMARY KEY, name_ar TEXT, name_en TEXT, icon TEXT);
              CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT);
              INSERT INTO customers VALUES ('x','kept');
              CREATE TABLE settings (id INTEGER PRIMARY KEY, admin_password_encrypted TEXT);`);
    migrate(old);
    expect(old.prepare('SELECT name FROM legacy_customers').get().name).toBe('kept');
    expect(old.prepare("SELECT 1 FROM sqlite_master WHERE name='legacy_categories'").get()).toBeUndefined();
    const cols = old.prepare('PRAGMA table_info(customers)').all().map((c: any) => c.name);
    expect(cols).toContain('balance');
    expect(old.prepare('PRAGMA table_info(settings)').all().map((c: any) => c.name)).not.toContain('admin_password_encrypted');
  });

  it('migration list is contiguous', () => {
    expect(MIGRATIONS.map((m: any) => m.version)).toEqual(MIGRATIONS.map((_: any, i: number) => i + 1));
  });
});

// ---------------------------------------------------------------- diff sync
describe('diff-sync semantics', () => {
  const count = (t: string) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;

  it('never-saved DB loads as null; after a save it is initialized (even if saved empty)', () => {
    expect(store.loadAll()).toBeNull();
    store.saveAll({ categories: [] });
    expect(store.loadAll()).not.toBeNull();
    expect(store.loadAll().categories).toEqual([]);
  });

  it('inserts, updates and deletes by id', () => {
    const a = { ...FIX.customers, id: 'a' }, b = { ...FIX.customers, id: 'b' }, c = { ...FIX.customers, id: 'c' };
    expect(store.saveAll({ customers: [a, b] }).customers).toMatchObject({ inserted: 2, deleted: 0 });
    const s2 = store.saveAll({ customers: [a, { ...b, balance: 5 }, c] }).customers;
    expect(s2).toMatchObject({ inserted: 1, updated: 1, unchanged: 1, deleted: 0 });
    const s3 = store.saveAll({ customers: [c] }).customers;
    expect(s3.deleted).toBe(2);
    expect(store.loadAll().customers.map((x: any) => x.id)).toEqual(['c']);
  });

  it('EMPTY array deletes everything in that table', () => {
    store.saveAll({ orders: [FIX.orders], tables: [FIX.tables] });
    expect(count('orders')).toBe(1);
    store.saveAll({ orders: [] });
    expect(count('orders')).toBe(0);
    expect(count('tables')).toBe(1); // other tables untouched
  });

  it('absent / null keys never delete data', () => {
    store.saveAll({ orders: [FIX.orders] });
    store.saveAll({ tables: [FIX.tables] });
    store.saveAll({ orders: null, tables: undefined } as any);
    expect(count('orders')).toBe(1);
    expect(count('tables')).toBe(1);
  });

  it('preserves array order (e.g. newest-first lists) and reorders', () => {
    const mk = (id: string) => ({ ...FIX.treasury, id });
    store.saveAll({ treasury: [mk('1'), mk('2'), mk('3')] });
    store.saveAll({ treasury: [mk('new'), mk('1'), mk('2'), mk('3')] });
    expect(store.loadAll().treasury.map((x: any) => x.id)).toEqual(['new', '1', '2', '3']);
  });

  it('skips entities without id instead of failing the whole transaction', () => {
    const st = store.saveAll({ customers: [{ name: 'no id' }, FIX.customers] }).customers;
    expect(st).toMatchObject({ skipped: 1, inserted: 1 });
  });

  it('a failing table rolls back the entire save (atomic)', () => {
    store.saveAll({ customers: [FIX.customers] });
    const bad: any = { toString() { throw new Error('x'); } };
    expect(() => store.saveAll({ customers: [], orders: [{ id: bad }] })).toThrow();
    expect(count('customers')).toBe(1); // the earlier "customers: []" was rolled back
  });

  it('tables that were never saved before now persist: tables, stockMovements, attendance, loans, purchases, notifications', () => {
    store.saveAll({
      tables: [FIX.tables], stockMovements: [FIX.stockMovements], attendance: [FIX.attendance],
      loans: [FIX.loans], purchases: [FIX.purchases], notifications: [FIX.notifications],
    });
    const l = store.loadAll();
    expect(l.tables).toEqual([FIX.tables]);
    expect(l.stockMovements).toEqual([FIX.stockMovements]);
    expect(l.attendance).toEqual([FIX.attendance]);
    expect(l.loans).toEqual([FIX.loans]);
    expect(l.purchases).toEqual([FIX.purchases]);
    expect(l.notifications).toEqual([FIX.notifications]);
  });

  it('shifts: activeShift + shiftHistory share one table and split again on load; closing moves it', () => {
    const open = { ...FIX.shifts, id: 's2', status: 'open', endTime: undefined, endBalance: undefined, expectedBalance: undefined };
    store.saveAll({ shiftHistory: [FIX.shifts], activeShift: open });
    let l = store.loadAll();
    expect(l.activeShift.id).toBe('s2');
    expect(l.shiftHistory.map((s: any) => s.id)).toEqual(['s1']);
    store.saveAll({ shiftHistory: [FIX.shifts, { ...open, status: 'closed' }], activeShift: null });
    l = store.loadAll();
    expect(l.activeShift).toBeNull();
    expect(l.shiftHistory).toHaveLength(2);
    store.saveAll({ shiftHistory: [], activeShift: null });
    expect(count('shifts')).toBe(0);
  });

  it('nextOrderNumber lives in counters and never moves backwards; nextCounter is sequential', () => {
    store.saveAll({ nextOrderNumber: 10 });
    store.saveAll({ nextOrderNumber: 4 });
    expect(store.loadAll().nextOrderNumber).toBe(10);
    expect(store.nextCounter('invoice')).toBe(1);
    expect(store.nextCounter('invoice')).toBe(2);
    expect(store.getCounter('invoice')).toBe(2);
  });
});

// ---------------------------------------------------------------- kv store
describe('kv_store', () => {
  it('set / get / overwrite / remove / clear', () => {
    store.kvSet('chart_of_accounts', '[1]');
    store.kvSet('chart_of_accounts', '[1,2]');
    store.kvSet('banks_list', '[]');
    expect(store.kvGetAll()).toEqual({ chart_of_accounts: '[1,2]', banks_list: '[]' });
    store.kvRemove('banks_list');
    expect(Object.keys(store.kvGetAll())).toEqual(['chart_of_accounts']);
    store.kvClear();
    expect(store.kvGetAll()).toEqual({});
  });
  it('kvSetManyIfAbsent does not overwrite existing keys', () => {
    store.kvSet('a', 'db');
    expect(store.kvSetManyIfAbsent({ a: 'local', b: 'local' })).toBe(1);
    expect(store.kvGetAll()).toEqual({ a: 'db', b: 'local' });
  });
});

// ---------------------------------------------------------------- backup / restore
describe('backup & restore', () => {
  function seed() {
    store.saveAll({
      ...Object.fromEntries(Object.keys(FIX).filter(k => k !== 'shifts').map(k => [k, [FIX[k]]])),
      shiftHistory: [FIX.shifts], activeShift: null, settings: SETTINGS, nextOrderNumber: 42,
    });
    store.kvSet('journal_entries', '[{"id":1}]');
    store.kvSet('banks_list', '["x"]');
  }

  it('JSON export -> wipe -> import restores ALL tables incl. kv_store and counters', () => {
    seed();
    const before = store.exportSnapshot();
    const file = path.join(dir, 'b.json');
    backup.exportToFile(store, file);
    store.saveAll(Object.fromEntries(Object.keys(FIX).filter(k => k !== 'shifts').map(k => [k, []])));
    store.kvClear();
    expect(store.loadAll().orders).toEqual([]);

    const r = backup.importFromFile(store, file, { safetyDir: path.join(dir, 'safety') });
    expect(r.format).toBe('snapshot');
    expect(fs.existsSync(r.safetyCopy)).toBe(true);
    const after = store.exportSnapshot();
    expect(after.tables).toEqual(before.tables);
    expect(store.kvGetAll().journal_entries).toBe('[{"id":1}]');
    expect(store.loadAll().orders).toEqual([FIX.orders]);
    expect(store.loadAll().nextOrderNumber).toBe(42);
  });

  it('snapshot contains every table of the schema', () => {
    const user = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r: any) => r.name).sort();
    expect(Object.keys(store.exportSnapshot().tables).sort()).toEqual(user);
  });

  it('rejects invalid files and leaves the data untouched', () => {
    seed();
    const snap = store.exportSnapshot();
    const cases: Array<[string, any, RegExp]> = [
      ['not a backup', { hello: 1 }, /does not look|Not a POS/],
      ['wrong version', { ...snap, meta: { ...snap.meta, schemaVersion: 999 } }, /not compatible/],
      ['unknown table', { ...snap, tables: { ...snap.tables, evil: [] } }, /unknown table/],
      ['missing table', { ...snap, tables: { ...snap.tables, orders: undefined } }, /missing table/],
      ['unknown column', { ...snap, tables: { ...snap.tables, orders: [{ id: 'z', hack: 1 }] } }, /unknown column/],
      ['row without id', { ...snap, tables: { ...snap.tables, orders: [{ total: 1 }] } }, /missing "id"/],
    ];
    for (const [name, bad, re] of cases) {
      const f = path.join(dir, `${name}.json`);
      fs.writeFileSync(f, JSON.stringify(bad));
      expect(() => backup.importFromFile(store, f, { safetyDir: path.join(dir, 's') }), name).toThrow(re);
      expect(store.loadAll().orders, name).toEqual([FIX.orders]);
    }
    const garbage = path.join(dir, 'g.json');
    fs.writeFileSync(garbage, '{not json');
    expect(() => backup.importFromFile(store, garbage)).toThrow(/Cannot read/);
  });

  it('a failure in the middle of an import rolls everything back', () => {
    seed();
    const snap = store.exportSnapshot();
    // passes validation (known columns) but violates PRIMARY KEY -> fails mid-transaction
    snap.tables.customers = [{ id: 'dup', name: 'a' }, { id: 'dup', name: 'b' }];
    snap.tables.orders = [];
    expect(() => store.importSnapshot(snap)).toThrow();
    expect(store.loadAll().orders).toEqual([FIX.orders]); // untouched: the DELETE of orders was rolled back
    expect(store.loadAll().customers).toEqual([FIX.customers]);
  });

  it('imports the legacy entity-level JSON format', () => {
    const file = path.join(dir, 'legacy.json');
    fs.writeFileSync(file, JSON.stringify({ categories: [FIX.categories], settings: SETTINGS, backupMeta: { version: '2.5.0' } }));
    expect(backup.importFromFile(store, file).format).toBe('legacy');
    expect(store.loadAll().categories).toEqual([FIX.categories]);
  });

  it('automatic backup writes a real consistent .db copy and rotates (keep N)', () => {
    seed();
    const bdir = path.join(dir, 'backups');
    for (let i = 0; i < 5; i++) backup.autoBackup(db, bdir, { keep: 3, now: new Date(Date.UTC(2026, 0, 1, 0, 0, i)) });
    const files = fs.readdirSync(bdir).filter(f => f.endsWith('.db')).sort();
    expect(files).toHaveLength(3);
    expect(files[2]).toContain('2026-01-01T00-00-04');
    // the copy opens as a normal DB with the same content
    const copy = new Database(path.join(bdir, files[2]), { readonly: true });
    expect(copy.prepare('SELECT COUNT(*) c FROM orders').get().c).toBe(1);
    expect(copy.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    copy.close();
  });

  it('restore from an automatic .db backup', () => {
    seed();
    const bdir = path.join(dir, 'backups');
    const { path: file } = backup.autoBackup(db, bdir, { keep: 3 });
    store.saveAll({ orders: [], customers: [] });
    store.kvClear();
    const r = backup.restoreFromDbFile(store, file, { safetyDir: path.join(bdir, 'safety') });
    expect(r.format).toBe('db-copy');
    expect(store.loadAll().orders).toEqual([FIX.orders]);
    expect(store.kvGetAll().banks_list).toBe('["x"]');
  });
});

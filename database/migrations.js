'use strict';
/**
 * Ordered schema migrations driven by PRAGMA user_version.
 * RULES: never edit a released migration; add a new one at the end with version = previous + 1.
 * Each migration runs in its own transaction together with the user_version bump, so a failing
 * step leaves the database exactly at the previous version.
 */

const LEGACY_TABLES = [
  'categories', 'menu_items', 'orders', 'tables', 'inventory_items', 'warehouses', 'stock_movements',
  'customers', 'suppliers', 'purchases', 'treasury_transactions', 'employees', 'attendance_records',
  'loans', 'shifts', 'notifications', 'settings',
];

/** Old (pre-v1) tables never persisted reliably (INSERT columns did not match). Keep any that hold rows. */
function retireLegacyTables(db) {
  for (const t of LEGACY_TABLES) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
    if (!exists) continue;
    let count = 0;
    try { count = db.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get().c; } catch { count = 0; }
    db.exec(`DROP TABLE IF EXISTS "legacy_${t}"`);
    if (count > 0) db.exec(`ALTER TABLE "${t}" RENAME TO "legacy_${t}"`);
    else db.exec(`DROP TABLE "${t}"`);
  }
  // Old indexes are dropped together with their tables / renamed tables keep theirs; drop leftovers by name.
  for (const idx of ['idx_orders_created_at', 'idx_orders_status', 'idx_orders_shift_id', 'idx_menu_items_category',
    'idx_purchases_date', 'idx_treasury_date', 'idx_attendance_employee', 'idx_attendance_date']) {
    db.exec(`DROP INDEX IF EXISTS ${idx}`);
  }
}

const V1_SQL = `
CREATE TABLE categories (id TEXT PRIMARY KEY, sort_order INTEGER, name_ar TEXT, name_en TEXT, icon TEXT);

CREATE TABLE menu_items (id TEXT PRIMARY KEY, sort_order INTEGER, name_en TEXT, name_ar TEXT, base_price REAL, cost REAL,
  category_id TEXT, image TEXT, available INTEGER, variants TEXT, addons TEXT, recipe TEXT);

CREATE TABLE orders (id TEXT PRIMARY KEY, sort_order INTEGER, items TEXT, subtotal REAL, discount REAL, tax REAL,
  service_charge REAL, total REAL, payment_method TEXT, amount_received REAL, change_amount REAL, customer_id TEXT,
  type TEXT, table_id TEXT, status TEXT, created_at TEXT, completed_at TEXT, shift_id TEXT, performed_by TEXT);

CREATE TABLE tables (id TEXT PRIMARY KEY, sort_order INTEGER, name TEXT, capacity INTEGER, status TEXT,
  current_order_id TEXT, x REAL, y REAL);

CREATE TABLE inventory_items (id TEXT PRIMARY KEY, sort_order INTEGER, name_en TEXT, name_ar TEXT, unit TEXT,
  min_level REAL, cost_per_unit REAL, warehouse_quantities TEXT);

CREATE TABLE warehouses (id TEXT PRIMARY KEY, sort_order INTEGER, name TEXT, location TEXT);

CREATE TABLE stock_movements (id TEXT PRIMARY KEY, sort_order INTEGER, item_id TEXT, warehouse_id TEXT, type TEXT,
  quantity REAL, date TEXT, notes TEXT);

CREATE TABLE customers (id TEXT PRIMARY KEY, sort_order INTEGER, name TEXT, phone TEXT, address TEXT, balance REAL);

CREATE TABLE suppliers (id TEXT PRIMARY KEY, sort_order INTEGER, name TEXT, phone TEXT, address TEXT,
  company_name TEXT, balance REAL);

CREATE TABLE treasury_transactions (id TEXT PRIMARY KEY, sort_order INTEGER, type TEXT, category TEXT, amount REAL,
  date TEXT, description TEXT, reference_id TEXT, performed_by TEXT);

CREATE TABLE purchases (id TEXT PRIMARY KEY, sort_order INTEGER, supplier_id TEXT, supplier_name TEXT,
  warehouse_id TEXT, invoice_number TEXT, date TEXT, items TEXT, total_amount REAL, payment_method TEXT,
  notes TEXT, performed_by TEXT);

CREATE TABLE employees (id TEXT PRIMARY KEY, sort_order INTEGER, name_en TEXT, name_ar TEXT, role TEXT,
  base_salary REAL, penalty_days REAL, absence_days REAL, bonuses TEXT, insurance REAL, status TEXT,
  join_date TEXT, left_date TEXT, shift_start TEXT, shift_end TEXT, phone TEXT, username TEXT,
  password_hash TEXT);

CREATE TABLE attendance_records (id TEXT PRIMARY KEY, sort_order INTEGER, employee_id TEXT, date TEXT,
  check_in TEXT, check_out TEXT, hours_worked REAL, status TEXT);

CREATE TABLE loans (id TEXT PRIMARY KEY, sort_order INTEGER, employee_id TEXT, amount REAL, date TEXT, note TEXT);

CREATE TABLE notifications (id TEXT PRIMARY KEY, sort_order INTEGER, title_ar TEXT, title_en TEXT, message_ar TEXT,
  message_en TEXT, type TEXT, created_at TEXT, is_read INTEGER);

CREATE TABLE shifts (id TEXT PRIMARY KEY, sort_order INTEGER, user_id TEXT, user_name TEXT, start_time TEXT,
  end_time TEXT, start_balance REAL, end_balance REAL, expected_balance REAL, total_sales REAL, status TEXT);

CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), restaurant_name_en TEXT, restaurant_name_ar TEXT,
  branch_name_ar TEXT, tax_id TEXT, address_ar TEXT, phone TEXT, tax_rate REAL, service_rate REAL,
  currency_en TEXT, currency_ar TEXT, printer_name TEXT, print_format TEXT, auto_backup INTEGER,
  default_auto_print INTEGER, default_compact_view INTEGER, admin_username TEXT, admin_password_hash TEXT);

-- Sequential numbering (orders / invoices / purchases ...). Use nextCounter() for atomic increment.
CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL DEFAULT 0);

-- Generic key/value collections for modules that still keep JSON in localStorage (see docs/DECISIONS.md D-02).
CREATE TABLE kv_store (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);

CREATE INDEX idx_orders_created_at ON orders(created_at);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_shift_id ON orders(shift_id);
CREATE INDEX idx_menu_items_category ON menu_items(category_id);
CREATE INDEX idx_purchases_date ON purchases(date);
CREATE INDEX idx_treasury_date ON treasury_transactions(date);
CREATE INDEX idx_attendance_employee ON attendance_records(employee_id);
CREATE INDEX idx_attendance_date ON attendance_records(date);
CREATE INDEX idx_stock_movements_item ON stock_movements(item_id);
CREATE INDEX idx_shifts_status ON shifts(status);
`;

const MIGRATIONS = [
  {
    version: 1,
    name: 'baseline schema aligned with types.ts',
    up(db) {
      retireLegacyTables(db);
      db.exec(V1_SQL);
      // Saudi defaults (CLAUDE.md rule 9). Real values come from the app on first save.
      db.prepare(`INSERT INTO settings (id, tax_rate, service_rate, currency_en, currency_ar, print_format, auto_backup)
                  VALUES (1, 0.15, 0, 'SAR', 'ر.س', 'thermal', 1)`).run();
    },
  },
  {
    version: 2,
    name: 'add missing operational, retail, shift, and settings columns',
    up(db) {
      db.exec(`
ALTER TABLE orders ADD COLUMN invoice_number TEXT;
ALTER TABLE orders ADD COLUMN warehouse_id TEXT;
ALTER TABLE orders ADD COLUMN cogs REAL;
ALTER TABLE orders ADD COLUMN returned_qty TEXT;
ALTER TABLE orders ADD COLUMN refunded TEXT;
ALTER TABLE orders ADD COLUMN cancel_reason TEXT;
ALTER TABLE orders ADD COLUMN cancelled_at TEXT;
ALTER TABLE orders ADD COLUMN promotions TEXT;
ALTER TABLE orders ADD COLUMN sales_rep_id TEXT;
ALTER TABLE orders ADD COLUMN sales_rep_name TEXT;

ALTER TABLE purchases ADD COLUMN doc_number TEXT;
ALTER TABLE purchases ADD COLUMN status TEXT;
ALTER TABLE purchases ADD COLUMN vat REAL;
ALTER TABLE purchases ADD COLUMN returned_qty TEXT;
ALTER TABLE purchases ADD COLUMN refunded REAL;
ALTER TABLE purchases ADD COLUMN refunded_vat REAL;
ALTER TABLE purchases ADD COLUMN cancel_reason TEXT;
ALTER TABLE purchases ADD COLUMN cancelled_at TEXT;

ALTER TABLE menu_items ADD COLUMN barcode TEXT;
ALTER TABLE menu_items ADD COLUMN plu TEXT;
ALTER TABLE menu_items ADD COLUMN is_weighted INTEGER;

ALTER TABLE tables ADD COLUMN tab TEXT;

ALTER TABLE customers ADD COLUMN credit_limit REAL;

ALTER TABLE treasury_transactions ADD COLUMN payment_method TEXT;

ALTER TABLE shifts ADD COLUMN cash_sales REAL;
ALTER TABLE shifts ADD COLUMN card_sales REAL;
ALTER TABLE shifts ADD COLUMN credit_sales REAL;
ALTER TABLE shifts ADD COLUMN cash_refunds REAL;
ALTER TABLE shifts ADD COLUMN cash_expenses REAL;
ALTER TABLE shifts ADD COLUMN cash_receipts REAL;
ALTER TABLE shifts ADD COLUMN variance REAL;

ALTER TABLE settings ADD COLUMN sales_warehouse_id TEXT;
ALTER TABLE settings ADD COLUMN allow_negative_stock INTEGER;
ALTER TABLE settings ADD COLUMN scale_barcode TEXT;
ALTER TABLE settings ADD COLUMN receipt_footer TEXT;
      `);
    },
  },
  {
    version: 3,
    name: 'add split payment, due date, shift/branch, and tax/cr columns',
    up(db) {
      db.exec(`
ALTER TABLE orders ADD COLUMN split_payment TEXT;
ALTER TABLE orders ADD COLUMN branch_id TEXT;

ALTER TABLE purchases ADD COLUMN due_date TEXT;
ALTER TABLE purchases ADD COLUMN branch_id TEXT;

ALTER TABLE treasury_transactions ADD COLUMN shift_id TEXT;
ALTER TABLE treasury_transactions ADD COLUMN branch_id TEXT;

ALTER TABLE shifts ADD COLUMN branch_id TEXT;

ALTER TABLE customers ADD COLUMN vat_number TEXT;
ALTER TABLE customers ADD COLUMN cr_number TEXT;
ALTER TABLE customers ADD COLUMN email TEXT;

ALTER TABLE suppliers ADD COLUMN vat_number TEXT;
ALTER TABLE suppliers ADD COLUMN cr_number TEXT;
      `);
    },
  },
  {
    version: 4,
    name: 'manufacturing orders as a typed table (recipes stay on menu_items.recipe)',
    up(db) {
      db.exec(`
CREATE TABLE manufacturing_orders (id TEXT PRIMARY KEY, sort_order INTEGER, order_number TEXT, output_item_id TEXT,
  output_name TEXT, quantity REAL, status TEXT, start_date TEXT, end_date TEXT, notes TEXT, created_at TEXT);
      `);
    },
  },
  {
    version: 5,
    name: 'settings.country_code (country chosen together with the currency)',
    up(db) {
      db.exec(`ALTER TABLE settings ADD COLUMN country_code TEXT;`);
      // stores that already run on SAR are Saudi; other currencies stay unset and Settings derives the country from them
      db.prepare(`UPDATE settings SET country_code = 'SA' WHERE currency_en = 'SAR'`).run();
    },
  },
];

function currentVersion(db) {
  return db.pragma('user_version', { simple: true });
}

/**
 * Apply all pending migrations in order. Throws if the DB is newer than this build knows about.
 * @returns {{from:number,to:number,applied:number[]}}
 */
function migrate(db, migrations = MIGRATIONS) {
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  sorted.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Migrations must be contiguous from 1 (got ${m.version} at index ${i})`);
  });
  const latest = sorted.length;
  const from = currentVersion(db);
  if (from > latest) {
    throw new Error(`Database schema version ${from} is newer than this application supports (${latest}). Update the app.`);
  }
  const applied = [];
  for (const m of sorted) {
    if (m.version <= from) continue;
    const run = db.transaction(() => {
      m.up(db);
      db.pragma(`user_version = ${m.version}`);
    });
    run();
    applied.push(m.version);
  }
  return { from, to: currentVersion(db), applied };
}

const LATEST_VERSION = MIGRATIONS.length;

module.exports = { MIGRATIONS, migrate, currentVersion, LATEST_VERSION };

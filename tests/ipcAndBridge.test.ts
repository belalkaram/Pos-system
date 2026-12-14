import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { initKvBridge, isKvKey } from '../utils/kvBridge';

const require = createRequire(import.meta.url);
const dbService = require('../database/db-service');
const { registerDataIpc } = require('../database/ipc');

/** Minimal in-memory Storage with a real prototype (like window.Storage). */
class FakeStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

let dir: string;
let handlers: Record<string, (...a: any[]) => any>;
let dialogResult: any;
const ipcMain = { removeHandler() {}, handle(ch: string, fn: any) { handlers[ch] = fn; } };
const dialog = {
  showSaveDialog: async () => dialogResult.save,
  showOpenDialog: async () => dialogResult.open,
};
// ipcRenderer.invoke -> main handler (same async semantics, args passed through structured-clone-ish JSON)
const ipc = { invoke: async (ch: string, ...args: any[]) => handlers[ch]({}, ...JSON.parse(JSON.stringify(args))) };
const flush = () => new Promise(r => setTimeout(r, 5));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ipc-'));
  handlers = {};
  dbService.closeDatabase();
  dbService.initDatabase({ dbPath: path.join(dir, 'pos.db') });
  registerDataIpc({ ipcMain, dialog, app: { getPath: () => dir }, log: () => {}, service: dbService, autoTimer: false });
});
afterEach(() => {
  dbService.closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('kv key classification', () => {
  it('core entities and device/session keys are not mirrored; module keys are', () => {
    for (const k of ['orders', 'settings', 'employees', 'pos_cache', 'isAuthenticated', 'userRole', 'app-theme', 'pos_encryption_key', 'last_backup']) {
      expect(isKvKey(k), k).toBe(false);
    }
    for (const k of ['chart_of_accounts', 'journal_entries', 'price_lists', 'banks_list', 'seed_data_initialized']) {
      expect(isKvKey(k), k).toBe(true);
    }
  });
});

describe('localStorage <-> SQLite kv bridge (through the real IPC handlers + real SQLite)', () => {
  it('first run imports existing localStorage; later writes/removes are written through; a new profile is hydrated', async () => {
    const ls = new FakeStorage();
    ls.setItem('chart_of_accounts', '[{"c":1}]');
    ls.setItem('orders', '[]');              // core -> must NOT be imported
    ls.setItem('userRole', 'admin');         // session -> must NOT be imported
    const h = await initKvBridge(ipc, ls, FakeStorage.prototype);
    expect(h.migrated).toBe(1);

    ls.setItem('journal_entries', '[1]');
    ls.setItem('chart_of_accounts', '[{"c":2}]');
    ls.removeItem('chart_of_accounts');
    ls.setItem('banks_list', '["b"]');
    ls.setItem('userRole', 'cashier');       // not mirrored
    await flush();
    h.uninstall();

    expect(dbService.getStore().kvGetAll()).toEqual({ journal_entries: '[1]', banks_list: '["b"]' });

    // brand-new profile (empty localStorage) + same DB => hydrated from SQLite
    const ls2 = new FakeStorage();
    const h2 = await initKvBridge(ipc, ls2, FakeStorage.prototype);
    expect(h2.migrated).toBe(0);
    expect(ls2.getItem('journal_entries')).toBe('[1]');
    expect(ls2.getItem('banks_list')).toBe('["b"]');
    expect(ls2.getItem('userRole')).toBeNull();
    h2.uninstall();
  });

  it('stale local keys that are not in SQLite are removed after the first migration (DB is authoritative)', async () => {
    const first = new FakeStorage();
    const h1 = await initKvBridge(ipc, first, FakeStorage.prototype);
    h1.uninstall();
    const ls = new FakeStorage();
    ls.setItem('stale_module', 'x');
    const h = await initKvBridge(ipc, ls, FakeStorage.prototype);
    expect(ls.getItem('stale_module')).toBeNull();
    h.uninstall();
  });

  it('clear() removes only mirrored keys from SQLite', async () => {
    const ls = new FakeStorage();
    const h = await initKvBridge(ipc, ls, FakeStorage.prototype);
    ls.setItem('banks_list', '1');
    ls.clear();
    await flush();
    h.uninstall();
    expect(dbService.getStore().kvGetAll()).toEqual({});
  });
});

describe('IPC handlers', () => {
  it('db-read is null for a fresh DB, db-write persists, db-write with empty arrays deletes', async () => {
    expect(await handlers['db-read']({})).toBeNull();
    expect(await handlers['db-write']({}, { customers: [{ id: 'c', name: 'n', phone: '1', balance: 0 }], nextOrderNumber: 7 })).toBe(true);
    const r = await handlers['db-read']({});
    expect(r.customers).toHaveLength(1);
    expect(r.nextOrderNumber).toBe(7);
    await handlers['db-write']({}, { customers: [] });
    expect((await handlers['db-read']({})).customers).toEqual([]);
  });

  it('db-write returns false (and does not throw) on failure; db-read rejects instead of returning an empty DB', async () => {
    const bad = await handlers['db-write']({}, 'not-an-object');
    expect(bad).toBe(false);
    dbService.closeDatabase();
    // make initDatabase fail by pointing at an impossible path
    const svc = { ...dbService, getStore() { throw new Error('db down'); }, initDatabase() { return false; } };
    const local: any = {};
    registerDataIpc({ ipcMain: { removeHandler() {}, handle(c: string, f: any) { local[c] = f; } }, dialog, app: { getPath: () => dir }, log: () => {}, service: svc, autoTimer: false });
    await expect(local['db-read']({})).rejects.toThrow('db down');
  });

  it('backup-export -> wipe -> backup-restore round trip via the dialogs (all tables incl. kv)', async () => {
    await handlers['db-write']({}, { orders: [{ id: 'o1', items: [], total: 5 }], customers: [{ id: 'c1', name: 'x' }] });
    await handlers['db-kv-set']({}, 'journal_entries', '[9]');
    const file = path.join(dir, 'export.json');
    dialogResult = { save: { canceled: false, filePath: file } };
    expect(await handlers['backup-export']({})).toEqual({ success: true, path: file });

    await handlers['db-write']({}, { orders: [], customers: [] });
    await handlers['db-kv-clear']({});

    dialogResult = { open: { canceled: false, filePaths: [file] } };
    const r = await handlers['backup-restore']({});
    expect(r.success).toBe(true);
    expect(fs.existsSync(r.safetyCopy)).toBe(true);
    expect((await handlers['db-read']({})).orders.map((o: any) => o.id)).toEqual(['o1']);
    expect(dbService.getStore().kvGetAll().journal_entries).toBe('[9]');
  });

  it('backup-restore of an invalid file reports the error and leaves data intact; cancel is reported', async () => {
    await handlers['db-write']({}, { orders: [{ id: 'keep', items: [] }] });
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({ meta: { format: 'pos-backup', schemaVersion: 1 }, tables: { orders: 'nope' } }));
    dialogResult = { open: { canceled: false, filePaths: [bad] } };
    const r = await handlers['backup-restore']({});
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/unknown|missing|not/i);
    expect((await handlers['db-read']({})).orders.map((o: any) => o.id)).toEqual(['keep']);

    dialogResult = { open: { canceled: true, filePaths: [] } };
    expect(await handlers['backup-restore']({})).toEqual({ success: false, canceled: true });
  });

  it('backup-auto-run writes a .db copy under <userData>/backups and backup-list returns it', async () => {
    const r = await handlers['backup-auto-run']({});
    expect(r.success).toBe(true);
    expect(r.path.startsWith(path.join(dir, 'backups'))).toBe(true);
    const list = await handlers['backup-list']({});
    expect(list.map((f: any) => f.name)).toContain(path.basename(r.path));
  });

  it('db-next-counter is atomic and sequential', async () => {
    expect(await handlers['db-next-counter']({}, 'invoice')).toBe(1);
    expect(await handlers['db-next-counter']({}, 'invoice')).toBe(2);
  });

  it('persists v2 fields (cogs, returnedQty, refunded, status, vat, refundedVat, tab, isWeighted, barcode, plu, creditLimit, settings) across reopen', async () => {
    const payload = {
      menuItems: [{ id: 'm1', nameAr: 'تفاح', nameEn: 'Apple', basePrice: 10, cost: 6, categoryId: 'c1', available: true, variants: [], addons: [], barcode: '6280001112223', plu: '205', isWeighted: true }],
      orders: [{ id: 'o1', items: [], subtotal: 10, discount: 0, tax: 1.5, serviceCharge: 0, total: 11.5, paymentMethod: 'cash', type: 'takeaway', status: 'completed', createdAt: '2026-01-01T10:00:00Z', cogs: 6, returnedQty: { m1: 0.5 }, refunded: { subtotal: 5, serviceCharge: 0, tax: 0.75, total: 5.75, cogs: 3 } }],
      purchases: [{ id: 'p1', warehouseId: 'w1', invoiceNumber: 'P-1', date: '2026-01-01', items: [], totalAmount: 115, paymentMethod: 'cash', status: 'active', vat: 15, refunded: 20, refundedVat: 3, returnedQty: { i1: 2 } }],
      tables: [{ id: 't1', name: 'T1', capacity: 4, status: 'occupied', tab: { openedAt: '2026-01-01T10:00:00Z', batches: [] } }],
      customers: [{ id: 'c1', name: 'عميل', phone: '050', balance: 0, creditLimit: 2500 }],
      settings: { restaurantNameEn: 'Store', restaurantNameAr: 'متجر', branchNameAr: 'الفرع', taxId: '300000000000003', addressAr: 'الرياض', phone: '050', taxRate: 0.15, serviceRate: 0, currencyEn: 'SAR', currencyAr: 'ر.س', printerName: 'P', printFormat: 'thermal', autoBackup: true, salesWarehouseId: 'w1', allowNegativeStock: true, scaleBarcode: { prefixes: ['20'], itemDigits: 5, mode: 'weight' }, receiptFooter: 'أهلاً بكم' },
    };
    expect(await handlers['db-write']({}, payload)).toBe(true);

    // Close and reopen the underlying SQLite DB to verify real disk persistence
    dbService.closeDatabase();
    dbService.initDatabase({ dbPath: path.join(dir, 'pos.db') });
    registerDataIpc({ ipcMain, dialog, app: { getPath: () => dir }, log: () => {}, service: dbService, autoTimer: false });

    const loaded = await handlers['db-read']({});
    expect(loaded.menuItems[0]).toMatchObject({ barcode: '6280001112223', plu: '205', isWeighted: true });
    expect(loaded.orders[0]).toMatchObject({ cogs: 6, returnedQty: { m1: 0.5 }, refunded: { subtotal: 5, serviceCharge: 0, tax: 0.75, total: 5.75, cogs: 3 } });
    expect(loaded.purchases[0]).toMatchObject({ status: 'active', vat: 15, refunded: 20, refundedVat: 3, returnedQty: { i1: 2 } });
    expect(loaded.tables[0].tab).toEqual({ openedAt: '2026-01-01T10:00:00Z', batches: [] });
    expect(loaded.customers[0].creditLimit).toBe(2500);
    expect(loaded.settings).toMatchObject({ salesWarehouseId: 'w1', allowNegativeStock: true, scaleBarcode: { prefixes: ['20'], itemDigits: 5, mode: 'weight' }, receiptFooter: 'أهلاً بكم' });
  });
});

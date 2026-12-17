/**
 * localStorage <-> SQLite (kv_store) bridge. See docs/DECISIONS.md D-02.
 *
 * ~45 pages still keep their JSON in localStorage. In Electron we make SQLite the source of truth for those keys
 * WITHOUT touching every page:
 *   1. before React renders: bootstrap = one-time import of existing localStorage entries into SQLite, then hydrate
 *      localStorage from SQLite (so a restored backup / new profile shows the right data);
 *   2. afterwards every localStorage.setItem/removeItem for a "kv key" is written through to SQLite via IPC.
 * Core entity collections (orders, inventory, ...) go through the typed tables instead and are excluded here.
 */

export interface KvIpc {
  invoke(channel: string, ...args: any[]): Promise<any>;
}

/** Keys persisted by typed SQLite tables (db-read/db-write) - never mirrored into kv_store. */
export const CORE_KEYS = new Set([
  'categories', 'menuItems', 'orders', 'tables', 'nextOrderNumber', 'inventory', 'warehouses', 'stockMovements',
  'customers', 'suppliers', 'treasury', 'employees', 'attendance', 'loans', 'purchases', 'settings', 'manufacturingOrders',
  'notifications', 'activeShift', 'shiftHistory', 'pos_cache',
]);

/** Per-session / per-device state that must NOT be stored in the shared DB or travel in backups. */
export const LOCAL_ONLY_KEYS = new Set([
  'isAuthenticated', 'userRole', 'userName', 'currentEmployee', // login session (auth layer owns it)
  'app-theme', 'sidebarCollapsed', 'selectedTableId', 'language',  // UI preferences
  'pos_encryption_key',                                            // device key - never put keys in backups
  'last_backup',                                                   // derived from the backups folder now
  'smart-pos-cart-storage-v2',                                     // the open cart belongs to this till, not the store
  'pos_device_id', 'pos_device_codes', 'pos_device_counters', 'pos_pending_outbox', 'duplicate_printed_orders', // per-device J1/J2/R5 state
]);

export function isKvKey(key: string): boolean {
  return !!key && !CORE_KEYS.has(key) && !LOCAL_ONLY_KEYS.has(key);
}

export interface BridgeHandle {
  hydrated: number;     // keys loaded from SQLite
  migrated: number;     // keys imported from localStorage into SQLite for the first time
  uninstall(): void;
}

/**
 * @param proto   Storage prototype to patch (Storage.prototype in the browser)
 * @param target  the storage instance whose writes are mirrored (window.localStorage)
 */
export async function initKvBridge(ipc: KvIpc, target: any, proto: any = Object.getPrototypeOf(target)): Promise<BridgeHandle> {
  const origSet = proto.setItem;
  const origRemove = proto.removeItem;
  const origClear = proto.clear;

  // 1. collect eligible local entries
  const local: Record<string, string> = {};
  for (let i = 0; i < target.length; i++) {
    const k = target.key(i);
    if (k !== null && isKvKey(k)) local[k] = target.getItem(k) as string;
  }

  // 2. bootstrap (import-if-absent on first run) and hydrate from SQLite
  const { entries, migrated } = await ipc.invoke('db-kv-bootstrap', local);
  const kv: Record<string, string> = entries || {};
  for (const [k, v] of Object.entries(kv)) origSet.call(target, k, v);
  for (const k of Object.keys(local)) if (!(k in kv)) origRemove.call(target, k); // SQLite is authoritative

  // 3. write-through
  const fire = (channel: string, ...args: any[]) => {
    Promise.resolve(ipc.invoke(channel, ...args)).catch(e => console.error(`kv bridge ${channel} failed`, e));
  };
  proto.setItem = function (key: string, value: string) {
    origSet.call(this, key, value);
    if (this === target && isKvKey(String(key))) fire('db-kv-set', String(key), String(value));
  };
  proto.removeItem = function (key: string) {
    origRemove.call(this, key);
    if (this === target && isKvKey(String(key))) fire('db-kv-remove', String(key));
  };
  proto.clear = function () {
    const doomed: string[] = [];
    if (this === target) for (let i = 0; i < this.length; i++) { const k = this.key(i); if (k !== null && isKvKey(k)) doomed.push(k); }
    origClear.call(this);
    doomed.forEach(k => fire('db-kv-remove', k));
  };

  return {
    hydrated: Object.keys(kv).length,
    migrated: migrated || 0,
    uninstall() { proto.setItem = origSet; proto.removeItem = origRemove; proto.clear = origClear; },
  };
}

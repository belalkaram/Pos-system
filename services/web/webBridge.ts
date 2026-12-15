// Web implementation of the renderer's `ipcRenderer.invoke` contract (ADR-0008). The legacy screens keep calling
// the same channels; here they go to the API server instead of the Electron main process.
import { api, ApiError, NETWORK_ERROR, setExpectedSession } from './apiClient';
import { diffCollection, emptySnapshot, mergeRemote, snapshotFrom, VALUE_KEYS, type CollectionDiff, type CollectionSnapshot, type SnapRecord } from './sync';
import { BRIDGE_COLLECTIONS } from '../../core/bridge/collections';
import type { PermissionSet } from '../../core/permissions/engine';
import type { UserRole } from '../../types';
import { initKvBridge, type BridgeHandle } from '../../utils/kvBridge';
import { useCartStore } from '../../store/cartStore';
import { useToastStore } from '../../store/toastStore';
import {
  OUTBOX_KEY,
  diffJournalEntries,
  enqueueOutboxBatch,
  journalEntryFingerprint,
  loadOutbox,
  overlayOutboxOnCollections,
  overlayOutboxOnJournalEntries,
  removeOutboxBatch,
  type OutboxBatch,
} from './outbox';
import {
  DEVICE_CODES_KEY,
  DEVICE_COUNTERS_KEY,
  DEVICE_ID_KEY,
  DUPLICATE_PRINTED_ORDERS_KEY,
  getActiveDeviceCode,
  getDeviceCodeForTenant,
  getOrCreateDeviceId,
  setActiveDeviceTenant,
  setDeviceCodeForTenant,
} from '../device';

export interface WebMe {
  user: { id: string; username: string; displayName: string; isOwner: boolean; mustChangePassword: boolean; roles: string[] };
  tenant: { id: string; name: string; slug: string; vertical: 'supermarket' | 'restaurant' | 'cafe'; posMode: string; status: string };
  modules: string[];
  disabledPages?: string[];
  capabilities?: string[];
  featuresVersion?: string;
  permissions: PermissionSet;
}

/** Closest legacy role (for screens that still read `userRole`); access itself comes from `permissions`. */
export function legacyRoleOf(me: Pick<WebMe, 'user'>): UserRole {
  const r = new Set(me.user.roles);
  if (me.user.isOwner || r.has('owner')) return 'admin';
  if (r.has('accountant')) return 'accountant';
  if (r.has('branch_manager') || r.has('inventory_manager') || r.has('purchasing_officer')) return 'manager';
  if (r.has('chef') || r.has('barista')) return 'chef';
  return 'cashier';
}

export function sessionFromMe(me: WebMe) {
  return {
    username: me.user.username,
    role: legacyRoleOf(me),
    displayName: me.user.displayName,
    employee: null,
    mustChangePassword: me.user.mustChangePassword,
    access: {
      permissions: me.permissions,
      modules: me.modules,
      roles: me.user.roles,
      disabledPages: me.disabledPages,
      capabilities: me.capabilities,
    },
    tenant: me.tenant,
  };
}

/** localStorage keys that are per-device UI preferences, never business data. */
const DEVICE_KEYS = new Set([
  'app-theme', 'sidebarCollapsed', 'language', 'app_language', 'web_last_store', 'design-mode', 'pos_encryption_key',
  DEVICE_ID_KEY, DEVICE_CODES_KEY, DEVICE_COUNTERS_KEY, OUTBOX_KEY, DUPLICATE_PRINTED_ORDERS_KEY,
]);

/** Business data must not survive between sessions / tenants on a shared browser: the server is the source. */
export function clearBusinessStorage(storage: Storage = localStorage) {
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && !DEVICE_KEYS.has(k)) doomed.push(k);
  }
  // callers uninstall the kv bridge first, so these removals are local only (never deletes on the server)
  for (const k of doomed) storage.removeItem(k);
  try { sessionStorage.clear(); } catch { /* ignore */ }
  // in-memory state that would otherwise be written back under the next session (another store or cashier):
  // the open cart and held orders. A sign-in after an expired session happens without a page reload.
  useCartStore.setState({ cart: [], heldOrders: [] });
}

const AUTH_CODES: Record<string, string> = {
  INVALID_CREDENTIALS: 'INVALID', ACCOUNT_LOCKED: 'LOCKED', RATE_LIMITED: 'RATE_LIMITED',
};

function authFailure(e: unknown) {
  if (e instanceof ApiError) return { ok: false as const, code: AUTH_CODES[e.code] ?? e.code, reason: e.code === 'INVALID_CREDENTIALS' ? undefined : e.message };
  return { ok: false as const, code: 'NETWORK', reason: NETWORK_ERROR };
}

export interface WebBridge {
  readonly isWeb: true;
  invoke(channel: string, ...args: any[]): Promise<any>;
  /** After sign-in: hydrate localStorage-based modules from the server and mirror their writes. */
  startKv(): Promise<void>;
  /** Apply a change from db-changes to the CURRENT local array (call inside a state updater). */
  mergeInto<T>(collection: string, local: readonly T[], change: CollectionDiff): T[];
}

function mergeKvArrayById(localRaw: string | null, remoteRaw: string): string | null {
  let remoteArr: unknown;
  try { remoteArr = JSON.parse(remoteRaw); } catch { return null; }
  if (!Array.isArray(remoteArr)) return null;
  let localArr: unknown[] = [];
  if (localRaw) {
    try {
      const parsed = JSON.parse(localRaw);
      if (Array.isArray(parsed)) localArr = parsed;
    } catch { localArr = []; }
  }
  const byId = new Map<string, unknown>();
  const noId: unknown[] = [];
  for (const item of localArr) {
    if (item && typeof item === 'object' && !Array.isArray(item) && (item as any).id !== undefined && (item as any).id !== null) {
      byId.set(String((item as any).id), item);
    } else {
      noId.push(item);
    }
  }
  for (const item of remoteArr) {
    if (item && typeof item === 'object' && !Array.isArray(item) && (item as any).id !== undefined && (item as any).id !== null) {
      byId.set(String((item as any).id), item);
    } else if (!noId.some((x) => JSON.stringify(x) === JSON.stringify(item))) {
      noId.push(item);
    }
  }
  return JSON.stringify([...byId.values(), ...noId]);
}

function mergeKvCounters(localRaw: string | null, remoteRaw: string): string | null {
  let remoteObj: unknown;
  try { remoteObj = JSON.parse(remoteRaw); } catch { return null; }
  if (!remoteObj || typeof remoteObj !== 'object' || Array.isArray(remoteObj)) return null;
  let localObj: Record<string, unknown> = {};
  if (localRaw) {
    try {
      const parsed = JSON.parse(localRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) localObj = parsed as Record<string, unknown>;
    } catch { localObj = {}; }
  }
  const merged: Record<string, number> = {};
  const rObj = remoteObj as Record<string, unknown>;
  for (const k of new Set([...Object.keys(localObj), ...Object.keys(rObj)])) {
    const lv = Number(localObj[k] ?? 0);
    const rv = Number(rObj[k] ?? 0);
    merged[k] = Math.max(Number.isFinite(lv) ? lv : 0, Number.isFinite(rv) ? rv : 0);
  }
  return JSON.stringify(merged);
}

export function createWebBridge(): WebBridge {
  let snaps: Record<string, CollectionSnapshot> = {};
  let values: Record<string, string> = {};
  let kvCache: Record<string, string> = {};
  let writable = new Set<string>();
  let rev = 0;
  let lastLogin: { tenant: string; username: string } | null = null;
  let syncing: Promise<boolean> = Promise.resolve(true);
  const origSetItem = typeof Storage !== 'undefined' ? Storage.prototype.setItem : null;

  let kv: BridgeHandle | null = null;
  let kvStarting: Promise<void> | null = null;
  let pendingRetryData: Record<string, unknown> | null = null;
  const pendingKvOps = new Map<string, { op: 'set'; value: string } | { op: 'remove' }>();
  let onlineListener: (() => void) | null = null;
  let lastOfflineWarnAt = 0;
  let currentTenantId: string | null = null;
  let syncedJournalFingerprints = new Map<string, string>();
  let journalFlushQueued = false;
  let wroteInCurrentTick = false;

  const syncJournalBaseline = (entries: any[]) => {
    const next = new Map<string, string>();
    for (const e of entries) {
      if (e && typeof e === 'object' && typeof e.id === 'string' && e.id) {
        next.set(e.id, journalEntryFingerprint(e));
      }
    }
    syncedJournalFingerprints = next;
  };

  const isTransientSyncError = (e: unknown) => !(e instanceof ApiError) || e.status >= 500;

  const notifyOfflineSyncFailure = (e: unknown) => {
    const now = Date.now();
    if (now - lastOfflineWarnAt > 8000) {
      lastOfflineWarnAt = now;
      useToastStore.getState().addToast('تعذر حفظ العمليات على الخادم — تحقق من الاتصال بالإنترنت قبل إغلاق الصفحة', 'warning');
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bridge-sync-failed', { detail: { error: e instanceof Error ? e.message : String(e) } }));
    }
  };

  const ensureOnlineRetry = () => {
    if (onlineListener || typeof window === 'undefined') return;
    onlineListener = () => {
      if (currentTenantId && loadOutbox(currentTenantId).length > 0) {
        syncing = syncing.then(() => flushOutbox()).catch(() => false);
      }
      if (pendingRetryData) {
        const snap = pendingRetryData;
        pendingRetryData = null;
        void write(snap);
      }
      if (pendingKvOps.size > 0) {
        const entries = [...pendingKvOps.entries()];
        pendingKvOps.clear();
        void (async () => {
          for (const [key, entry] of entries) {
            try {
              if (entry.op === 'set') {
                await api('PUT', `/api/bridge/kv/${encodeURIComponent(key)}`, { value: entry.value });
                kvCache[key] = entry.value;
              } else {
                await api('DELETE', `/api/bridge/kv/${encodeURIComponent(key)}`);
                delete kvCache[key];
              }
            } catch (err) {
              if (isTransientSyncError(err)) {
                pendingKvOps.set(key, entry);
                notifyOfflineSyncFailure(err);
              }
            }
          }
        })();
      }
    };
    window.addEventListener('online', onlineListener);
  };

  const resetData = (preservePending = false) => {
    snaps = {}; values = {}; writable = new Set(); rev = 0;
    if (!preservePending) {
      kvCache = {};
      pendingRetryData = null;
      pendingKvOps.clear();
      if (onlineListener && typeof window !== 'undefined') {
        window.removeEventListener('online', onlineListener);
        onlineListener = null;
      }
    }
  };
  /** Drop everything of the previous session: kv mirroring first, so clearing storage stays local. */
  const resetSession = () => {
    kv?.uninstall(); kv = null; kvStarting = null;
    currentTenantId = null;
    syncedJournalFingerprints = new Map();
    setActiveDeviceTenant(null);
    clearBusinessStorage();
    resetData();
  };

  const getLocalKv = (k: string): string | null => {
    try {
      if (typeof localStorage !== 'undefined') return localStorage.getItem(k);
    } catch { /* ignore */ }
    return k in kvCache ? kvCache[k] : null;
  };

  const setLocalKvOnly = (k: string, v: string) => {
    try {
      if (typeof localStorage !== 'undefined') {
        if (origSetItem && typeof Storage !== 'undefined' && localStorage instanceof Storage) {
          origSetItem.call(localStorage, k, v);
        } else {
          localStorage.setItem(k, v);
        }
      }
    } catch { /* ignore */ }
  };

  let lastFeaturesVersion: string | null = null;

  async function me() {
    try {
      // /api/me tells which session the browser holds: from now on every request must still be that session
      const m = await api<WebMe>('GET', '/api/me', undefined, { expectSession: false });
      setExpectedSession(`${m.tenant.id}:${m.user.id}`);
      currentTenantId = m.tenant.id;
      setActiveDeviceTenant(m.tenant.id);
      // Re-register on every online /api/me so a server DB restore or cleared pos_devices is detected immediately.
      try {
        const reg = await api<{ data: { code: string; deviceId: string } }>('POST', '/api/bridge/device', {
          deviceId: getOrCreateDeviceId(),
        });
        if (reg?.data?.code) setDeviceCodeForTenant(m.tenant.id, reg.data.code);
      } catch (regErr) {
        console.warn('bridge: device registration skipped', regErr);
      }
      lastFeaturesVersion = m.featuresVersion ?? null;
      lastLogin = { tenant: m.tenant.slug, username: m.user.username }; // lets a password change sign in again after a reload
      return m;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { setExpectedSession(null); setActiveDeviceTenant(null); return null; }
      throw e;
    }
  }

  async function login(args: { username: string; password: string; tenant?: string }) {
    const tenant = (args.tenant ?? '').trim().toLowerCase();
    if (!tenant) return { ok: false, code: 'TENANT_REQUIRED', reason: 'أدخل رمز المتجر' };
    try {
      await api('POST', '/api/auth/login', { tenant, username: args.username, password: args.password });
    } catch (e) { return authFailure(e); }
    lastLogin = { tenant, username: args.username };
    resetSession();
    try { localStorage.setItem('web_last_store', tenant); } catch { /* ignore */ }
    const m = await me();
    return m ? { ok: true, session: sessionFromMe(m) } : { ok: false, code: 'NETWORK', reason: NETWORK_ERROR };
  }

  async function readState(opts?: { preservePending?: boolean }) {
    const s = await api<{ rev: number; collections: Record<string, { id: string; seq: number; data: any }[]>; values: Record<string, unknown>; access: { read: string[]; write: string[] } }>('GET', '/api/bridge/state');
    resetData(opts?.preservePending);
    rev = s.rev;
    writable = new Set(s.access.write);
    const out: Record<string, unknown> = {};
    for (const [name, rows] of Object.entries(s.collections)) {
      snaps[name] = snapshotFrom(rows);
      out[name] = rows.map((r) => r.data);
    }
    for (const name of s.access.read) if (BRIDGE_COLLECTIONS[name] && !snaps[name]) snaps[name] = emptySnapshot();
    for (const [k, v] of Object.entries(s.values)) { values[k] = JSON.stringify(v ?? null); out[k] = v; }
    const pendingBatches = loadOutbox(currentTenantId);
    if (pendingBatches.length > 0) {
      const overlaid = overlayOutboxOnCollections(
        Object.fromEntries(Object.entries(out).filter(([, v]) => Array.isArray(v)) as [string, any[]][]),
        pendingBatches,
      );
      for (const [col, arr] of Object.entries(overlaid)) out[col] = arr;
      ensureOnlineRetry();
      setTimeout(() => { syncing = syncing.then(() => flushOutbox()).catch(() => false); }, 250);
    }
    return out;
  }

  async function applyServerRejections(
    rejected: { collection: string; id: string; code?: string; reason: string }[],
    localOrdersList: any[],
  ) {
    const dupOrdersToKeepLocal: any[] = [];
    for (const x of rejected) {
      console.error('bridge: rejected', x.collection, x.id, x.reason);
      if (x.collection === 'orders' && x.code === 'DUPLICATE_NUMBER') {
        const orig = localOrdersList.find((o) => o && o.id === x.id);
        if (orig && (orig.invoiceNumber || orig.issuedAt || orig.printed || orig.printedAt)) {
          dupOrdersToKeepLocal.push(orig);
          try {
            const prevDup = JSON.parse(localStorage.getItem(DUPLICATE_PRINTED_ORDERS_KEY) || '[]');
            const entry = { ...orig, _rejectedReason: x.reason, _rejectedAt: new Date().toISOString() };
            const nextDup = Array.isArray(prevDup) ? [...prevDup.filter((d: any) => d?.id !== orig.id), entry] : [entry];
            localStorage.setItem(DUPLICATE_PRINTED_ORDERS_KEY, JSON.stringify(nextDup));
          } catch { /* ignore */ }
          useToastStore.getState().addToast(`تنبيه: فاتورة برقم مكرر (${orig.invoiceNumber ?? x.id}) — محفوظة في «فواتير تحتاج مراجعة» ولا يُعاد ترقيمها`, 'error');
          continue;
        }
      }
      useToastStore.getState().addToast(`لم يُحفظ ${x.collection === 'orders' ? 'الطلب' : 'السجل'} #${x.id}: ${x.reason}`, 'error');
    }

    try {
      const [fresh, kvRes] = await Promise.all([
        readState(),
        api<{ data: Record<string, string> }>('GET', '/api/bridge/kv').catch(() => null),
      ]);
      const serverOrders = Array.isArray(fresh.orders) ? (fresh.orders as any[]) : [];
      const mergedOrders = dupOrdersToKeepLocal.length
        ? [...dupOrdersToKeepLocal, ...serverOrders.filter((o) => !dupOrdersToKeepLocal.some((d) => d.id === o?.id))]
        : serverOrders;
      fresh.orders = mergedOrders;
      if (kvRes?.data?.journal_entries !== undefined) {
        setLocalKvOnly('journal_entries', kvRes.data.journal_entries);
        kvCache['journal_entries'] = kvRes.data.journal_entries;
        try {
          const parsedJe = JSON.parse(kvRes.data.journal_entries);
          if (Array.isArray(parsedJe)) syncJournalBaseline(parsedJe);
        } catch { /* ignore */ }
      }
      if (typeof window !== 'undefined') {
        for (const col of Object.keys(BRIDGE_COLLECTIONS)) {
          const serverRows = Array.isArray(fresh[col]) ? fresh[col] : [];
          if (typeof StorageEvent !== 'undefined') {
            window.dispatchEvent(new StorageEvent('storage', { key: col, newValue: JSON.stringify(serverRows) }));
          }
        }
        window.dispatchEvent(new CustomEvent('ledger-updated'));
        window.dispatchEvent(new CustomEvent('bridge-rejected', { detail: rejected }));
      }
    } catch (rePullErr) {
      console.error('bridge: failed to re-pull state after rejection', rePullErr);
    }
  }

  async function sendSyncPayload(payload: {
    collections: Record<string, CollectionDiff>;
    values: Record<string, unknown>;
    journalEntries?: any[];
    localOrders?: any[];
  }): Promise<{ ok: boolean }> {
    const body: Record<string, unknown> = { collections: payload.collections, values: payload.values };
    if (payload.journalEntries?.length) body.journalEntries = payload.journalEntries;
    const r = await api<{ denied: string[]; rejected?: { collection: string; id: string; code?: string; reason: string }[]; rev: number }>('POST', '/api/bridge/sync', body);
    const rejectedByCol = new Map<string, Set<string>>();
    for (const x of r.rejected ?? []) {
      let set = rejectedByCol.get(x.collection);
      if (!set) { set = new Set(); rejectedByCol.set(x.collection, set); }
      set.add(x.id);
    }
    for (const [name, s] of Object.entries(snaps)) {
      if (r.denied.includes(name)) continue;
      const badIds = rejectedByCol.get(name);
      if (!badIds?.size) continue;
      const order: string[] = [];
      const records = new Map<string, SnapRecord>();
      for (const id of s.order) {
        if (badIds.has(id)) continue;
        order.push(id);
        records.set(id, s.records.get(id)!);
      }
      snaps[name] = { order, records };
    }
    if (r.denied.length) console.warn('bridge: changes not permitted for', r.denied.join(', '));
    if (r.rejected?.length) {
      await applyServerRejections(r.rejected, payload.localOrders ?? []);
    }
    return { ok: true };
  }

  async function flushOutbox(): Promise<boolean> {
    if (!currentTenantId) return true;
    const batches = loadOutbox(currentTenantId);
    if (!batches.length) return true;
    for (const batch of batches) {
      try {
        const ordersUpsert = batch.collections?.orders?.upsert?.map((u) => u.data) ?? [];
        await sendSyncPayload({
          collections: batch.collections,
          values: batch.values,
          journalEntries: batch.journalEntries,
          localOrders: ordersUpsert,
        });
        removeOutboxBatch(currentTenantId, batch.id);
      } catch (e) {
        console.error('bridge sync failed', e);
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          return false;
        }
        if (isTransientSyncError(e)) {
          ensureOnlineRetry();
          notifyOfflineSyncFailure(e);
        }
        return false;
      }
    }
    pendingRetryData = null;
    return true;
  }

  async function write(data: Record<string, unknown>): Promise<boolean> {
    wroteInCurrentTick = true;
    // serialize writes: a diff is always computed against what the previous write left on the server
    const run = syncing.then(async () => {
      wroteInCurrentTick = false;
      const collections: Record<string, CollectionDiff> = {};
      const nextSnaps: Record<string, CollectionSnapshot> = {};
      for (const name of Object.keys(BRIDGE_COLLECTIONS)) {
        if (!writable.has(name) || !Array.isArray(data[name])) continue;
        const { diff, next } = diffCollection(snaps[name] ?? emptySnapshot(), data[name] as unknown[]);
        if (diff.upsert || diff.delete) collections[name] = diff;
        nextSnaps[name] = next;
      }
      const vals: Record<string, unknown> = {};
      for (const k of VALUE_KEYS) {
        if (!writable.has(k) || !(k in data)) continue;
        const json = JSON.stringify(data[k] ?? null);
        if (values[k] !== json) vals[k] = data[k] ?? null;
      }
      let journalDelta: any[] = [];
      let nextJournalFingerprints = syncedJournalFingerprints;
      try {
        const rawJe = getLocalKv('journal_entries');
        if (rawJe) {
          const parsedJe = JSON.parse(rawJe);
          if (Array.isArray(parsedJe)) {
            const diffed = diffJournalEntries(syncedJournalFingerprints, parsedJe);
            journalDelta = diffed.delta;
            nextJournalFingerprints = diffed.nextFingerprints;
          }
        }
      } catch { /* ignore */ }

      const hasChanges = Object.keys(collections).length > 0 || Object.keys(vals).length > 0 || journalDelta.length > 0;
      if (!hasChanges) {
        return currentTenantId ? await flushOutbox() : true;
      }

      for (const [name, s] of Object.entries(nextSnaps)) snaps[name] = s;
      for (const [k, v] of Object.entries(vals)) values[k] = JSON.stringify(v ?? null);
      syncedJournalFingerprints = nextJournalFingerprints;

      if (currentTenantId) {
        const batch: OutboxBatch = {
          id: `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          tenantId: currentTenantId,
          createdAt: new Date().toISOString(),
          collections,
          values: vals,
          journalEntries: journalDelta,
        };
        enqueueOutboxBatch(currentTenantId, batch);
        return await flushOutbox();
      }

      try {
        await sendSyncPayload({
          collections,
          values: vals,
          journalEntries: journalDelta,
          localOrders: Array.isArray(data.orders) ? (data.orders as any[]) : [],
        });
        if (pendingRetryData === data) pendingRetryData = null;
        return true;
      } catch (e) {
        console.error('bridge sync failed', e);
        if (isTransientSyncError(e)) {
          pendingRetryData = data;
          ensureOnlineRetry();
          notifyOfflineSyncFailure(e);
        }
        return false;
      }
    });
    syncing = run.catch(() => false);
    return run;
  }

  const applyRemoteKv = (entries: Record<string, string>, opts?: { skipPending?: boolean }) => {
    const updatedKv: Record<string, string> = {};
    let ledgerChanged = false;
    for (const [k, remoteVal] of Object.entries(entries)) {
      if (typeof remoteVal !== 'string') continue;
      if (opts?.skipPending && pendingKvOps.has(k)) continue;
      const localVal = getLocalKv(k);
      let nextVal: string | null = null;
      if (k === 'journal_entries' || k === 'deleted_invoices') {
        const merged = mergeKvArrayById(localVal, remoteVal);
        if (merged !== null && merged !== localVal) nextVal = merged;
      } else if (k === 'invoice_counters') {
        const merged = mergeKvCounters(localVal, remoteVal);
        if (merged !== null && merged !== localVal) nextVal = merged;
      } else if (remoteVal !== localVal) {
        nextVal = remoteVal;
      }
      if (nextVal !== null) {
        setLocalKvOnly(k, nextVal);
        kvCache[k] = nextVal;
        updatedKv[k] = nextVal;
        if (k === 'journal_entries' || k === 'chart_of_accounts' || k === 'accounting_lock') {
          ledgerChanged = true;
        }
      } else if (localVal !== null) {
        kvCache[k] = localVal;
      }
    }
    if (ledgerChanged && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ledger-updated'));
    }
    return updatedKv;
  };

  /** Changes made on other devices since the last poll; records we already hold are filtered out. */
  async function pollChanges() {
    await syncing; // never read changes in the middle of a write
    const c = await api<{ rev: number; collections: Record<string, CollectionDiff>; values: Record<string, unknown>; kv?: Record<string, string>; journalEntries?: any[]; featuresVersion?: string }>('GET', `/api/bridge/changes?since=${rev}`);
    if (c.featuresVersion) {
      if (lastFeaturesVersion && c.featuresVersion !== lastFeaturesVersion) {
        await syncing;
        const fresh = await readState({ preservePending: true });
        if (typeof window !== 'undefined' && typeof StorageEvent !== 'undefined') {
          for (const col of Object.keys(BRIDGE_COLLECTIONS)) {
            const serverRows = Array.isArray(fresh[col]) ? fresh[col] : [];
            window.dispatchEvent(new StorageEvent('storage', { key: col, newValue: JSON.stringify(serverRows) }));
          }
          for (const k of VALUE_KEYS) {
            if (k in fresh && fresh[k] !== undefined) {
              window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: JSON.stringify(fresh[k]) }));
            }
          }
        }
        const kvRes = await api<{ data: Record<string, string> }>('GET', '/api/bridge/kv');
        if (kvRes?.data && typeof kvRes.data === 'object') {
          applyRemoteKv(kvRes.data, { skipPending: true });
        }
        const freshMe = await me();
        if (freshMe && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('auth-session-updated', { detail: sessionFromMe(freshMe) }));
        }
      }
      lastFeaturesVersion = c.featuresVersion;
    }
    rev = Math.max(rev, c.rev);
    const out: { collections: Record<string, CollectionDiff>; values: Record<string, unknown>; kv?: Record<string, string> } = { collections: {}, values: {} };
    for (const [name, ch] of Object.entries(c.collections)) {
      const snap = snaps[name] ?? emptySnapshot();
      // the late-commit window re-sends recent records: keep only real differences
      const upsert = (ch.upsert ?? []).filter((u) => { const k = snap.records.get(u.id); return !k || k.seq !== u.seq || k.json !== JSON.stringify(u.data); });
      const del = (ch.delete ?? []).filter((id) => snap.records.has(id));
      if (upsert.length || del.length) out.collections[name] = { upsert, delete: del };
    }
    for (const [k, v] of Object.entries(c.values)) {
      const json = JSON.stringify(v ?? null);
      if (values[k] !== json) { values[k] = json; out.values[k] = v; }
    }
    if (c.kv && typeof c.kv === 'object' && Object.keys(c.kv).length > 0) {
      const updatedKv = applyRemoteKv(c.kv);
      if (Object.keys(updatedKv).length) out.kv = updatedKv;
    }
    if (Array.isArray(c.journalEntries) && c.journalEntries.length > 0) {
      try {
        const curRaw = getLocalKv('journal_entries');
        const curArr = curRaw ? JSON.parse(curRaw) : [];
        const byId = new Map<string, any>();
        if (Array.isArray(curArr)) {
          for (const item of curArr) if (item && typeof item.id === 'string') byId.set(item.id, item);
        }
        for (const inc of c.journalEntries) {
          if (inc && typeof inc.id === 'string') {
            byId.set(inc.id, inc);
            syncedJournalFingerprints.set(inc.id, journalEntryFingerprint(inc));
          }
        }
        const nextStr = JSON.stringify([...byId.values()]);
        setLocalKvOnly('journal_entries', nextStr);
        kvCache['journal_entries'] = nextStr;
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ledger-updated'));
        }
      } catch { /* ignore */ }
    }
    if (currentTenantId && loadOutbox(currentTenantId).length > 0) {
      void (syncing = syncing.then(() => flushOutbox()).catch(() => false));
    }
    return out;
  }

  const unsupported = (what: string) => ({ success: false, ok: false, error: `${what} غير متاح في نسخة الويب`, reason: `${what} غير متاح في نسخة الويب` });

  async function exportJson() {
    const [state, kv] = await Promise.all([api('GET', '/api/bridge/state'), api<{ data: Record<string, string> }>('GET', '/api/bridge/kv')]);
    const blob = new Blob([JSON.stringify({ backupMeta: { version: 'web-1', createdAt: new Date().toISOString(), source: 'web' }, state, kv: kv.data }, null, 2)], { type: 'application/json' });
    const name = `backup_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return { success: true, path: name };
  }

  const bridge: WebBridge = {
    isWeb: true,
    mergeInto(collection, local, change) {
      const { items, snapshot } = mergeRemote(local, change, snaps[collection] ?? emptySnapshot());
      snaps[collection] = snapshot;
      return items;
    },
    startKv() {
      // one installation per session, even when React mounts the gate twice (StrictMode) or concurrently
      kvStarting ??= initKvBridge(bridge, localStorage, Storage.prototype).then(
        (h) => { kv = h; },
        (e) => { kvStarting = null; throw e; },
      );
      return kvStarting;
    },
    async invoke(channel: string, ...args: any[]) {
      switch (channel) {
        // ---- auth ----
        case 'auth-status': return { needsSetup: false };
        case 'auth-session': { const m = await me(); return { session: m ? sessionFromMe(m) : null }; }
        case 'auth-login': return login(args[0] ?? {});
        case 'auth-setup': return { ok: false, code: 'NOT_SUPPORTED', reason: 'حسابات المتاجر تُنشأ من لوحة المنصة' };
        case 'auth-logout':
          await api('POST', '/api/auth/logout').catch(() => undefined);
          setExpectedSession(null);
          resetSession();
          return { ok: true };
        case 'auth-change-password': {
          const { oldPassword, newPassword } = args[0] ?? {};
          try { await api('POST', '/api/me/password', { oldPassword, newPassword }); } catch (e) { return authFailure(e); }
          // the server ended every session of this user (including this one): sign in again with the new password
          if (lastLogin) return login({ ...lastLogin, password: newPassword });
          // page was reloaded since sign-in: we do not keep the store/username, so ask for a fresh sign-in
          setExpectedSession(null);
          resetSession();
          return { ok: false, code: 'RELOGIN', reason: 'تم تغيير كلمة المرور بنجاح؛ سجّل الدخول بكلمة المرور الجديدة' };
        }
        case 'auth-set-user-password':
        case 'auth-rename-user':
        case 'auth-set-admin-credentials':
          return { ok: false, code: 'USE_USERS_SCREEN', reason: 'حسابات الدخول تُدار من: الإعدادات ← المستخدمون والصلاحيات' };

        // ---- data ----
        case 'db-read': return readState();
        case 'db-write': return write(args[0] ?? {});
        case 'db-changes': return pollChanges();
        case 'db-kv-bootstrap': {
          // the server is authoritative: local leftovers are never imported (they may belong to another store)
          const r = await api<{ data: Record<string, string> }>('GET', '/api/bridge/kv');
          const entries = { ...r.data };
          if (entries.journal_entries !== undefined) {
            try {
              const serverJe = JSON.parse(entries.journal_entries);
              if (Array.isArray(serverJe)) {
                syncJournalBaseline(serverJe);
                const pendingBatches = loadOutbox(currentTenantId);
                if (pendingBatches.length > 0) {
                  entries.journal_entries = JSON.stringify(overlayOutboxOnJournalEntries(serverJe, pendingBatches));
                }
              }
            } catch { /* ignore */ }
          }
          kvCache = { ...entries };
          return { entries, migrated: 0 };
        }
        case 'db-kv-set': {
          const k = String(args[0]);
          const v = String(args[1]);
          if (k === 'journal_entries') {
            kvCache[k] = v;
            pendingKvOps.delete(k);
            if (!journalFlushQueued) {
              journalFlushQueued = true;
              queueMicrotask(() => {
                journalFlushQueued = false;
                if (!wroteInCurrentTick) void write({});
              });
            }
            return true;
          }
          try {
            await api('PUT', `/api/bridge/kv/${encodeURIComponent(k)}`, { value: args[1] });
            kvCache[k] = v;
            pendingKvOps.delete(k);
            return true;
          } catch (e) {
            if (isTransientSyncError(e)) {
              pendingKvOps.set(k, { op: 'set', value: v });
              ensureOnlineRetry();
              notifyOfflineSyncFailure(e);
            }
            throw e;
          }
        }
        case 'db-kv-remove': {
          const k = String(args[0]);
          try {
            await api('DELETE', `/api/bridge/kv/${encodeURIComponent(k)}`);
            delete kvCache[k];
            pendingKvOps.delete(k);
            return true;
          } catch (e) {
            if (isTransientSyncError(e)) {
              pendingKvOps.set(k, { op: 'remove' });
              ensureOnlineRetry();
              notifyOfflineSyncFailure(e);
            }
            throw e;
          }
        }

        // ---- desktop-only features ----
        case 'backup-export': return exportJson();
        case 'backup-restore': return unsupported('الاستعادة من ملف (النسخ الاحتياطي يُدار على الخادم)');
        case 'backup-auto-run': return { success: false, skipped: 'النسخ الاحتياطي التلقائي يتم على الخادم' };
        case 'backup-list': return [];
        case 'get-app-path': return null;
        case 'open-data-folder': return unsupported('فتح مجلد البيانات');
        default:
          throw new Error(`channel not available on the web: ${channel}`);
      }
    },
  };
  return bridge;
}

// Web implementation of the renderer's `ipcRenderer.invoke` contract (ADR-0008). The legacy screens keep calling
// the same channels; here they go to the API server instead of the Electron main process.
import { api, ApiError, NETWORK_ERROR, setExpectedSession } from './apiClient';
import { diffCollection, emptySnapshot, keepMerged, mergeRemote, snapshotFrom, VALUE_KEYS, type CollectionDiff, type CollectionSnapshot, type SnapRecord } from './sync';
import { BRIDGE_COLLECTIONS } from '../../core/bridge/collections';
import { buildDefaultChart } from '../accounting/chart';
import type { PermissionSet } from '../../core/permissions/engine';
import type { UserRole } from '../../types';
import { initKvBridge, type BridgeHandle } from '../../utils/kvBridge';
import { useCartStore } from '../../store/cartStore';
import { useToastStore } from '../../store/toastStore';
import {
  OUTBOX_KEY,
  diffJournalEntries,
  enqueueOutboxBatch,
  isOwnBatch,
  journalEntryFingerprint,
  loadOutbox,
  openOutbox,
  overlayOutboxOnCollections,
  overlayOutboxOnJournalEntries,
  removeOutboxBatch,
  setOutboxBlocked,
  setOutboxUser,
  withOutboxLock,
  type OutboxBatch,
} from './outbox';
import { draftDeletesSent, getMemoryJournal, pendingDraftDeletes, resetMemoryJournal, setMemoryJournal, useMemoryJournal } from '../store';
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
      isOwner: me.user.isOwner,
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

interface SyncReply { denied: string[]; rejected?: { collection: string; id: string; code?: string; reason: string }[]; rev: number }

/** A request that never answers must not hold the queue. */
const SYNC_TIMEOUT_MS = 30_000;
/** Accounting entries alone are sent after this, if no screen saved its documents in the meantime. */
const JOURNAL_FALLBACK_MS = 3_000;
const MERGE_GRACE_MS = 2_000;
/** An entry waits this long at most for the sale or purchase it belongs to. */
const JOURNAL_HOLD_MS = 60_000;
const DOC_OF_SOURCE: Record<string, 'orders' | 'purchases'> = {
  sale: 'orders', sale_return: 'orders', purchase: 'purchases', purchase_return: 'purchases',
};

export function createWebBridge(): WebBridge {
  let snaps: Record<string, CollectionSnapshot> = {};
  let values: Record<string, string> = {};
  let kvCache: Record<string, string> = {};
  let writable = new Set<string>();
  let rev = 0;
  let lastLogin: { tenant: string; username: string } | null = null;
  /** sending to the server, one flush at a time */
  let syncing: Promise<boolean> = Promise.resolve(true);
  /** comparing with the snapshots and saving to the outbox, one write at a time */
  let queueing: Promise<unknown> = Promise.resolve();
  const origSetItem = typeof Storage !== 'undefined' ? Storage.prototype.setItem : null;

  let kv: BridgeHandle | null = null;
  let kvStarting: Promise<void> | null = null;
  let pendingRetryData: Record<string, unknown> | null = null;
  const pendingKvOps = new Map<string, { op: 'set'; value: string } | { op: 'remove' }>();
  let onlineListener: (() => void) | null = null;
  let lastOfflineWarnAt = 0;
  let currentTenantId: string | null = null;
  let syncedJournalFingerprints = new Map<string, string>();
  /** entry objects already compared (unchanged objects are skipped) */
  let seenEntries = new WeakSet<object>();
  let journalTimer: ReturnType<typeof setTimeout> | null = null;
  let currentUser: { id: string; name: string } | null = null;
  let blockedRetried = false;
  /** remote records merged a moment ago (see keepMerged) */
  let recentMerges: { at: number; name: string; id: string; before: string | undefined }[] = [];

  const scheduleJournalFlush = () => {
    if (journalTimer) clearTimeout(journalTimer);
    journalTimer = setTimeout(() => { journalTimer = null; void write({}).catch(() => false); }, JOURNAL_FALLBACK_MS);
  };
  useMemoryJournal(scheduleJournalFlush);

  const syncJournalBaseline = (entries: any[]) => {
    const next = new Map<string, string>();
    seenEntries = new WeakSet();
    for (const e of entries) {
      if (e && typeof e === 'object' && typeof e.id === 'string' && e.id) {
        next.set(e.id, journalEntryFingerprint(e));
        seenEntries.add(e);
      }
    }
    syncedJournalFingerprints = next;
  };
  /** Take the server's journal, plus what this device has not sent yet. */
  const loadServerJournal = (raw: string | undefined) => {
    let list: any[] = [];
    try { const parsed = raw ? JSON.parse(raw) : []; if (Array.isArray(parsed)) list = parsed; } catch { /* unreadable */ }
    const all = overlayOutboxOnJournalEntries(list, ownBatches());
    syncJournalBaseline(all);
    setMemoryJournal(all);
  };

  const ownBatches = () => loadOutbox(currentTenantId).filter((b) => isOwnBatch(b, currentUser?.id));

  const isTransientSyncError = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500;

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
      if (ownBatches().length > 0) void flush();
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
    currentUser = null;
    blockedRetried = false;
    setOutboxUser(null);
    if (journalTimer) { clearTimeout(journalTimer); journalTimer = null; }
    resetMemoryJournal();
    syncJournalBaseline([]);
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
      await openOutbox();
      currentTenantId = m.tenant.id;
      currentUser = { id: m.user.id, name: m.user.displayName || m.user.username };
      setOutboxUser(m.user.id);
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
    if (!blockedRetried) {
      // once per session: what refused a batch may have been fixed since
      blockedRetried = true;
      for (const b of ownBatches()) if (b.blocked) await setOutboxBlocked(b.tenantId, b.id, undefined);
    }
    const pendingBatches = ownBatches();
    if (pendingBatches.length > 0) {
      const lists = Object.fromEntries(Object.entries(out).filter(([, v]) => Array.isArray(v)) as [string, any[]][]);
      for (const [col, arr] of Object.entries(overlayOutboxOnCollections(lists, pendingBatches))) {
        out[col] = arr;
        // already queued: the next save must not queue them again
        if (BRIDGE_COLLECTIONS[col]) snaps[col] = diffCollection(snaps[col] ?? emptySnapshot(), arr).next;
      }
      for (const b of pendingBatches) {
        for (const [k, v] of Object.entries(b.values ?? {})) { out[k] = v; values[k] = JSON.stringify(v ?? null); }
      }
      ensureOnlineRetry();
      setTimeout(() => { void flush(); }, 250);
    }
    return out;
  }

  async function applyServerRejections(
    rejected: { collection: string; id: string; code?: string; reason: string }[],
    localOrdersList: any[],
  ) {
    for (const x of rejected) {
      console.error('bridge: rejected', x.collection, x.id, x.reason);
      if (x.code === 'SOURCE_REJECTED') continue; // reported with its document
      const invoice = x.collection === 'orders' ? localOrdersList.find((o) => o && o.id === x.id)?.invoiceNumber : undefined;
      useToastStore.getState().addToast(invoice && x.code !== 'STALE_DOCUMENT'
        ? `لم تُقبل الفاتورة ${invoice}: ${x.reason} — تجدها في «فواتير تحتاج مراجعة»`
        : `لم يُحفظ ${x.collection === 'orders' ? 'الطلب' : 'السجل'} ${invoice ?? `#${x.id}`}: ${x.reason}`, 'error');
    }

    try {
      const [fresh, kvRes] = await Promise.all([
        readState({ preservePending: true }),
        api<{ data: Record<string, string> }>('GET', '/api/bridge/kv').catch(() => null),
      ]);
      if (kvRes?.data) loadServerJournal(kvRes.data.journal_entries);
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

  /** Rejected records leave the snapshots, so the re-read state is compared correctly. */
  function forgetRejected(r: SyncReply) {
    const rejectedByCol = new Map<string, Set<string>>();
    for (const x of r.rejected ?? []) {
      let set = rejectedByCol.get(x.collection);
      if (!set) { set = new Set(); rejectedByCol.set(x.collection, set); }
      set.add(x.id);
    }
    for (const [name, badIds] of rejectedByCol) {
      const s = snaps[name];
      if (!s || r.denied.includes(name)) continue;
      const order: string[] = [];
      const records = new Map<string, SnapRecord>();
      for (const id of s.order) {
        if (badIds.has(id)) continue;
        order.push(id);
        records.set(id, s.records.get(id)!);
      }
      snaps[name] = { order, records };
    }
  }

  type Payload = Pick<OutboxBatch, 'collections' | 'values' | 'journalEntries' | 'journalDeletes'>;

  const postSync = (payload: Payload) => {
    const body: Record<string, unknown> = { collections: payload.collections, values: payload.values };
    if (payload.journalEntries?.length) body.journalEntries = payload.journalEntries;
    if (payload.journalDeletes?.length) body.journalDeletes = payload.journalDeletes;
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(SYNC_TIMEOUT_MS) : undefined;
    return api<SyncReply>('POST', '/api/bridge/sync', body, { signal });
  };

  const ordersIn = (payload: Payload) => payload.collections?.orders?.upsert?.map((u) => u.data) ?? [];

  /** What the user's role may not write any more: kept on the device instead of being lost in silence. */
  function deniedPart(batch: OutboxBatch, r: SyncReply): OutboxBatch | null {
    if (!r.denied.length || (r.rejected ?? []).some((x) => x.code === 'FEATURE_DISABLED')) return null;
    const collections = Object.fromEntries(Object.entries(batch.collections ?? {}).filter(([n]) => r.denied.includes(n)));
    const journalEntries = r.denied.includes('journal_entries') ? batch.journalEntries ?? [] : [];
    if (!Object.keys(collections).length && !journalEntries.length) return null;
    return {
      ...batch, id: `${batch.id}-d`, collections, values: {}, journalEntries, journalDeletes: undefined,
      blocked: { code: 'DENIED', message: 'صلاحياتك الحالية لا تسمح بحفظ هذه العمليات؛ راجع المدير' },
    };
  }

  /** Send this user's saved operations in order. True when none is left. */
  async function sendOutbox(): Promise<boolean> {
    const tenant = currentTenantId, user = currentUser;
    if (!tenant || !ownBatches().length) return true;
    return withOutboxLock(tenant, async () => {
      const tried = new Set<string>();
      for (;;) {
        if (currentTenantId !== tenant || currentUser?.id !== user?.id) return false;
        const batch = ownBatches().find((b) => !b.blocked && !tried.has(b.id));
        if (!batch) break;
        tried.add(batch.id);
        let r: SyncReply;
        try {
          r = await postSync(batch);
        } catch (e) {
          console.error('bridge sync failed', e);
          if (isTransientSyncError(e)) {
            ensureOnlineRetry();
            notifyOfflineSyncFailure(e);
            return false;
          }
          const err = e as ApiError;
          if (err.status === 401 || err.status === 403 || err.status === 409) return false; // the session, not the batch
          await setOutboxBlocked(tenant, batch.id, { code: err.code, message: err.message });
          useToastStore.getState().addToast(`عمليات محفوظة على الجهاز رفضها الخادم: ${err.message}`, 'error');
          continue;
        }
        const rest = deniedPart(batch, r);
        if (rest) {
          await enqueueOutboxBatch(tenant, rest);
          useToastStore.getState().addToast(rest.blocked!.message, 'error');
        }
        // removed before the state is read again: a refused invoice must not be laid over it and sent once more
        await removeOutboxBatch(tenant, batch.id);
        forgetRejected(r);
        if (r.rejected?.length) await applyServerRejections(r.rejected, ordersIn(batch));
      }
      return ownBatches().length === 0;
    });
  }

  function flush(): Promise<boolean> {
    syncing = syncing.then(sendOutbox).catch((e) => { console.error('bridge: flush failed', e); return false; });
    return syncing;
  }

  /** Entries whose sale / purchase is not saved yet wait for it: both must reach the server together. */
  function heldEntries(data: Record<string, unknown>, delta: any[]): Set<string> {
    const held = new Set<string>();
    const now = Date.now();
    const docs: Partial<Record<'orders' | 'purchases', Map<string, any>>> = {};
    for (const e of delta) {
      const col = DOC_OF_SOURCE[String(e.sourceType ?? '')];
      if (!col || !e.sourceId || !(now - Date.parse(String(e.createdAt)) < JOURNAL_HOLD_MS)) continue;
      const map = docs[col] ??= new Map((Array.isArray(data[col]) ? data[col] as any[] : []).map((d) => [String(d?.id), d]));
      const source = String(e.sourceId);
      const found = e.sourceType === 'sale' || e.sourceType === 'purchase'
        ? map.has(source) || !!snaps[col]?.records.has(source)
        : [...map.values()].some((d) => Array.isArray(d?.returnIds) && d.returnIds.includes(source));
      if (!found) held.add(e.id);
    }
    return held;
  }

  /** Compare with what was last saved and put the difference in the outbox. Throws when it cannot be stored. */
  async function collect(data: Record<string, unknown>, takenAt: number): Promise<Payload | null> {
    const collections: Record<string, CollectionDiff> = {};
    const nextSnaps: Record<string, CollectionSnapshot> = {};
    for (const name of Object.keys(BRIDGE_COLLECTIONS)) {
      if (!writable.has(name) || !Array.isArray(data[name])) continue;
      const snap = snaps[name] ?? emptySnapshot();
      const merged = new Map(recentMerges.filter((m) => m.name === name && m.at > takenAt - MERGE_GRACE_MS).map((m) => [m.id, m.before]));
      const { diff, next } = keepMerged(diffCollection(snap, data[name] as unknown[]), snap, merged);
      if (diff.upsert || diff.delete) collections[name] = diff;
      nextSnaps[name] = next;
    }
    const vals: Record<string, unknown> = {};
    for (const k of VALUE_KEYS) {
      if (!writable.has(k) || !(k in data)) continue;
      const json = JSON.stringify(data[k] ?? null);
      if (values[k] !== json) vals[k] = data[k] ?? null;
    }
    const local = getMemoryJournal() ?? [];
    const diffed = diffJournalEntries(syncedJournalFingerprints, local, seenEntries);
    const held = heldEntries(data, diffed.delta);
    const journalEntries = diffed.delta.filter((e) => !held.has(e.id));
    const journalDeletes = pendingDraftDeletes();

    if (!Object.keys(collections).length && !Object.keys(vals).length && !journalEntries.length && !journalDeletes.length) {
      if (held.size) scheduleJournalFlush();
      return null;
    }
    const payload: Payload = { collections, values: vals, journalEntries, ...(journalDeletes.length ? { journalDeletes } : {}) };
    const base = snaps;
    if (currentTenantId) {
      await enqueueOutboxBatch(currentTenantId, {
        id: `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        tenantId: currentTenantId, userId: currentUser?.id, userName: currentUser?.name,
        createdAt: new Date().toISOString(), ...payload,
      });
    }
    // only now is it safe to consider these changes saved (unless the state was read again meanwhile: it holds them)
    if (snaps === base) {
      for (const [name, s] of Object.entries(nextSnaps)) snaps[name] = s;
      for (const [k, v] of Object.entries(vals)) values[k] = JSON.stringify(v ?? null);
    }
    for (const e of journalEntries) syncedJournalFingerprints.set(e.id, journalEntryFingerprint(e));
    for (const e of local) if (e && typeof e === 'object' && !held.has((e as any).id)) seenEntries.add(e);
    draftDeletesSent(journalDeletes);
    if (held.size) scheduleJournalFlush();
    return payload;
  }

  const queue = (data: Record<string, unknown>) => {
    const takenAt = Date.now();
    const run = queueing.then(() => collect(data, takenAt));
    queueing = run.catch(() => null);
    return run;
  };

  /** True once the changes are stored on this device (or the server); sending goes on in the background. */
  async function saveLocally(data: Record<string, unknown>): Promise<boolean> {
    if (!currentTenantId) return write(data);
    try {
      await queue(data);
      void flush();
      return true;
    } catch (e) {
      console.error('bridge: the device could not store the operation', e);
      return false;
    }
  }

  async function write(data: Record<string, unknown>): Promise<boolean> {
    let payload: Payload | null;
    try {
      payload = await queue(data);
    } catch (e) {
      console.error('bridge: the device could not store the operation', e);
      useToastStore.getState().addToast('تعذر حفظ العمليات على هذا الجهاز (مساحة التخزين ممتلئة؟). لا تغلق الصفحة', 'error');
      return false;
    }
    if (currentTenantId) return flush();
    if (!payload) return true;
    try {
      const r = await postSync(payload);
      forgetRejected(r);
      if (r.rejected?.length) await applyServerRejections(r.rejected, ordersIn(payload));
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
  }

  const applyRemoteKv = (entries: Record<string, string>, opts?: { skipPending?: boolean }) => {
    const updatedKv: Record<string, string> = {};
    let ledgerChanged = false;
    for (const [k, remoteVal] of Object.entries(entries)) {
      if (typeof remoteVal !== 'string') continue;
      if (opts?.skipPending && pendingKvOps.has(k)) continue;
      if (k === 'journal_entries') { loadServerJournal(remoteVal); ledgerChanged = true; continue; }
      const localVal = getLocalKv(k);
      let nextVal: string | null = null;
      if (k === 'deleted_invoices') {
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
        if (k === 'chart_of_accounts' || k === 'accounting_lock') {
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
    if (ownBatches().some((b) => !b.blocked)) await flush();
    await queueing;
    await syncing; // never read changes in the middle of a write
    const c = await api<{ rev: number; collections: Record<string, CollectionDiff>; values: Record<string, unknown>; kv?: Record<string, string>; journalEntries?: any[]; journalDeletes?: string[]; featuresVersion?: string }>('GET', `/api/bridge/changes?since=${rev}`);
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
    const incoming = (c.journalEntries ?? []).filter((e) => e && typeof e.id === 'string');
    const removed = new Set((c.journalDeletes ?? []).filter((id) => syncedJournalFingerprints.has(id)));
    if (incoming.length || removed.size) {
      const byId = new Map<string, any>((getMemoryJournal() ?? []).filter((e: any) => !removed.has(e.id)).map((e: any) => [e.id, e]));
      for (const id of removed) syncedJournalFingerprints.delete(id);
      let changed = removed.size > 0;
      for (const inc of incoming) {
        const fp = journalEntryFingerprint(inc);
        if (byId.has(inc.id) && syncedJournalFingerprints.get(inc.id) === fp) continue;
        byId.set(inc.id, inc);
        syncedJournalFingerprints.set(inc.id, fp);
        seenEntries.add(inc);
        changed = true;
      }
      if (changed) {
        setMemoryJournal([...byId.values()]);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ledger-updated'));
      }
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
      const known = snaps[collection] ?? emptySnapshot();
      const { items, snapshot } = mergeRemote(local, change, known);
      const at = Date.now();
      recentMerges = recentMerges.filter((m) => m.at > at - 60_000);
      // React may run this updater twice: the second time the change is already in the snapshot
      for (const u of change.upsert ?? []) {
        const before = known.records.get(u.id)?.json;
        if (before !== JSON.stringify(u.data)) recentMerges.push({ at, name: collection, id: u.id, before });
      }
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
        case 'db-save-local': return saveLocally(args[0] ?? {});
        case 'db-changes': return pollChanges();
        case 'db-kv-bootstrap': {
          // the server is authoritative: local leftovers are never imported (they may belong to another store)
          const r = await api<{ data: Record<string, string> }>('GET', '/api/bridge/kv');
          const entries = { ...r.data };
          loadServerJournal(entries.journal_entries);
          delete entries.journal_entries; // held in memory, see services/store.ts
          kvCache = { ...entries };
          return { entries, migrated: 0 };
        }
        case 'db-kv-set': {
          const k = String(args[0]);
          const v = String(args[1]);
          if (k === 'journal_entries') return true; // sent with its documents
          // every screen builds the standard chart itself; it is stored only once somebody changes it
          if (k === 'chart_of_accounts' && kvCache[k] === undefined && v === JSON.stringify(buildDefaultChart())) return true;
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

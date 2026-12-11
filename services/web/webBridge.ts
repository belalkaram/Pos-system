// Web implementation of the renderer's `ipcRenderer.invoke` contract (ADR-0008). The legacy screens keep calling
// the same channels; here they go to the API server instead of the Electron main process.
import { api, ApiError, NETWORK_ERROR, setExpectedSession } from './apiClient';
import { diffCollection, emptySnapshot, mergeRemote, snapshotFrom, VALUE_KEYS, type CollectionDiff, type CollectionSnapshot } from './sync';
import { BRIDGE_COLLECTIONS } from '../../core/bridge/collections';
import type { PermissionSet } from '../../core/permissions/engine';
import type { UserRole } from '../../types';
import { initKvBridge, type BridgeHandle } from '../../utils/kvBridge';
import { useCartStore } from '../../store/cartStore';
import { useToastStore } from '../../store/toastStore';

export interface WebMe {
  user: { id: string; username: string; displayName: string; isOwner: boolean; mustChangePassword: boolean; roles: string[] };
  tenant: { id: string; name: string; slug: string; vertical: 'supermarket' | 'restaurant' | 'cafe'; posMode: string; status: string };
  modules: string[];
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
    access: { permissions: me.permissions, modules: me.modules, roles: me.user.roles },
    tenant: me.tenant,
  };
}

/** localStorage keys that are per-device UI preferences, never business data. */
const DEVICE_KEYS = new Set(['app-theme', 'sidebarCollapsed', 'language', 'web_last_store', 'design-mode', 'pos_encryption_key']);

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

export function createWebBridge(): WebBridge {
  let snaps: Record<string, CollectionSnapshot> = {};
  let values: Record<string, string> = {};
  let writable = new Set<string>();
  let rev = 0;
  let lastLogin: { tenant: string; username: string } | null = null;
  let syncing: Promise<boolean> = Promise.resolve(true);

  let kv: BridgeHandle | null = null;
  let kvStarting: Promise<void> | null = null;
  const resetData = () => { snaps = {}; values = {}; writable = new Set(); rev = 0; };
  /** Drop everything of the previous session: kv mirroring first, so clearing storage stays local. */
  const resetSession = () => { kv?.uninstall(); kv = null; kvStarting = null; clearBusinessStorage(); resetData(); };

  async function me() {
    try {
      // /api/me tells which session the browser holds: from now on every request must still be that session
      const m = await api<WebMe>('GET', '/api/me', undefined, { expectSession: false });
      setExpectedSession(`${m.tenant.id}:${m.user.id}`);
      lastLogin = { tenant: m.tenant.slug, username: m.user.username }; // lets a password change sign in again after a reload
      return m;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { setExpectedSession(null); return null; }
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

  async function readState() {
    const s = await api<{ rev: number; collections: Record<string, { id: string; seq: number; data: any }[]>; values: Record<string, unknown>; access: { read: string[]; write: string[] } }>('GET', '/api/bridge/state');
    resetData();
    rev = s.rev;
    writable = new Set(s.access.write);
    const out: Record<string, unknown> = {};
    for (const [name, rows] of Object.entries(s.collections)) {
      snaps[name] = snapshotFrom(rows);
      out[name] = rows.map((r) => r.data);
    }
    for (const name of s.access.read) if (BRIDGE_COLLECTIONS[name] && !snaps[name]) snaps[name] = emptySnapshot();
    for (const [k, v] of Object.entries(s.values)) { values[k] = JSON.stringify(v ?? null); out[k] = v; }
    return out;
  }

  async function write(data: Record<string, unknown>): Promise<boolean> {
    // serialize writes: a diff is always computed against what the previous write left on the server
    const run = syncing.then(async () => {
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
      if (!Object.keys(collections).length && !Object.keys(vals).length) return true;
      try {
        const r = await api<{ denied: string[]; rejected?: { collection: string; id: string; reason: string }[]; rev: number }>('POST', '/api/bridge/sync', { collections, values: vals });
        for (const [name, s] of Object.entries(nextSnaps)) if (!r.denied.includes(name)) snaps[name] = s;
        for (const [k, v] of Object.entries(vals)) if (!r.denied.includes(k)) values[k] = JSON.stringify(v ?? null);
        if (r.denied.length) console.warn('bridge: changes not permitted for', r.denied.join(', '));
        // the server refused these records (e.g. an invoice whose totals do not match its lines): say so, never hide it
        for (const x of r.rejected ?? []) {
          console.error('bridge: rejected', x.collection, x.id, x.reason);
          useToastStore.getState().addToast(`لم يُحفظ ${x.collection === 'orders' ? 'الطلب' : 'السجل'} #${x.id}: ${x.reason}`, 'error');
        }
        return true;
      } catch (e) {
        console.error('bridge sync failed', e);
        return false;
      }
    });
    syncing = run.catch(() => false);
    return run;
  }

  /** Changes made on other devices since the last poll; records we already hold are filtered out. */
  async function pollChanges() {
    await syncing; // never read changes in the middle of a write
    const c = await api<{ rev: number; collections: Record<string, CollectionDiff>; values: Record<string, unknown> }>('GET', `/api/bridge/changes?since=${rev}`);
    rev = Math.max(rev, c.rev);
    const out: { collections: Record<string, CollectionDiff>; values: Record<string, unknown> } = { collections: {}, values: {} };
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
          return { entries: r.data, migrated: 0 };
        }
        case 'db-kv-set': await api('PUT', `/api/bridge/kv/${encodeURIComponent(args[0])}`, { value: args[1] }); return true;
        case 'db-kv-remove': await api('DELETE', `/api/bridge/kv/${encodeURIComponent(args[0])}`); return true;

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

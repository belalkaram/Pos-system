// Operations saved on this device until the server confirms them (R5-2, R6-3).
// They live in IndexedDB (large, and a full disk is reported) with an in-memory copy for synchronous reads.
// localStorage is only the fallback for runtimes without IndexedDB.
import type { CollectionDiff } from './sync';
import { getActiveDeviceTenant } from '../device';

export const OUTBOX_KEY = 'pos_pending_outbox';

export interface OutboxBatch {
  id: string;
  tenantId: string;
  /** who made these operations: only their own session may send them */
  userId?: string;
  userName?: string;
  createdAt: string;
  collections: Record<string, CollectionDiff>;
  values: Record<string, unknown>;
  journalEntries: any[];
  journalDeletes?: string[];
  /** the server refused it as it is: kept for the user, later batches still go */
  blocked?: { code: string; message: string };
}

type OutboxListener = () => void;
const listeners = new Set<OutboxListener>();

function notifyListeners() {
  for (const cb of listeners) {
    try { cb(); } catch { /* ignore */ }
  }
}

export function subscribeOutbox(cb: OutboxListener): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

// ---------------------------------------------------------------- storage

const DB_NAME = 'smart-pos-outbox';
const STORE = 'batches';
let db: IDBDatabase | null = null;
let opening: Promise<void> | null = null;
/** copy of the IndexedDB store; null = localStorage fallback */
let mirror: OutboxBatch[] | null = null;

const request = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

/** Runs one durable transaction; rejects when the browser could not write it (disk full, private mode ...). */
function commit(work: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((ok, no) => {
    const tx = db!.transaction(STORE, 'readwrite', { durability: 'strict' });
    tx.oncomplete = () => ok();
    tx.onabort = () => no(tx.error ?? new Error('outbox write aborted'));
    tx.onerror = () => { /* onabort follows */ };
    work(tx.objectStore(STORE));
  });
}

const byAge = (a: OutboxBatch & { n?: number }, b: OutboxBatch & { n?: number }) =>
  a.createdAt.localeCompare(b.createdAt) || (a.n ?? 0) - (b.n ?? 0) || a.id.localeCompare(b.id);

/** Re-read the store: another tab may have added or sent batches. */
export async function refreshOutbox(): Promise<void> {
  if (!db) return;
  mirror = (await request(db.transaction(STORE).objectStore(STORE).getAll()) as OutboxBatch[]).sort(byAge);
  notifyListeners();
}

/** Open the store and take over batches an older version left in localStorage. Safe to call many times. */
export function openOutbox(): Promise<void> {
  opening ??= (async () => {
    if (typeof indexedDB === 'undefined') return;
    try {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore(STORE, { keyPath: 'id' }); };
      db = await request(open);
      db.onversionchange = () => { db?.close(); db = null; };
      const old = Object.values(readLocal()).flat().filter((b) => b && typeof b.id === 'string');
      if (old.length) await commit((st) => { for (const b of old) st.put(b); });
      if (typeof localStorage !== 'undefined') localStorage.removeItem(OUTBOX_KEY);
      await refreshOutbox();
    } catch (e) {
      console.error('outbox: IndexedDB is not available, using localStorage', e);
      db = null; mirror = null;
    }
  })();
  return opening;
}

function readLocal(): Record<string, OutboxBatch[]> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(OUTBOX_KEY) : null;
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, OutboxBatch[]>;
  } catch { /* unreadable: nothing to send */ }
  return {};
}

/** Throws when the storage is full: the caller must not report the operation as saved. */
function editLocal(tenantId: string, edit: (list: OutboxBatch[]) => OutboxBatch[]) {
  const all = readLocal();
  const next = edit(Array.isArray(all[tenantId]) ? all[tenantId] : []);
  if (next.length) all[tenantId] = next; else delete all[tenantId];
  if (typeof localStorage !== 'undefined') localStorage.setItem(OUTBOX_KEY, JSON.stringify(all));
}

let counter = 0;

export function loadOutbox(tenantId: string | null | undefined): OutboxBatch[] {
  if (!tenantId) return [];
  if (mirror) return mirror.filter((b) => b.tenantId === tenantId);
  const list = readLocal()[tenantId];
  return Array.isArray(list) ? list : [];
}

/** Resolves once the batch is really on the disk; rejects otherwise. */
export async function enqueueOutboxBatch(tenantId: string, batch: OutboxBatch): Promise<void> {
  if (db && mirror) {
    const row = { ...batch, n: ++counter };
    await commit((st) => { st.put(row); });
    mirror = [...mirror, row];
  } else {
    editLocal(tenantId, (list) => [...list, batch]);
  }
  notifyListeners();
}

export async function removeOutboxBatch(tenantId: string, batchId: string): Promise<void> {
  if (db && mirror) {
    mirror = mirror.filter((b) => b.id !== batchId);
    await commit((st) => { st.delete(batchId); });
  } else {
    editLocal(tenantId, (list) => list.filter((b) => b.id !== batchId));
  }
  notifyListeners();
}

export async function setOutboxBlocked(tenantId: string, batchId: string, blocked: OutboxBatch['blocked'] | undefined): Promise<void> {
  const edit = (b: OutboxBatch): OutboxBatch => {
    if (b.id !== batchId) return b;
    const { blocked: _old, ...rest } = b;
    return blocked ? { ...rest, blocked } : rest;
  };
  if (db && mirror) {
    mirror = mirror.map(edit);
    const row = mirror.find((b) => b.id === batchId);
    if (row) await commit((st) => { st.put(row); });
  } else {
    editLocal(tenantId, (list) => list.map(edit));
  }
  notifyListeners();
}

/** One tab at a time sends the outbox, so two tabs never send the same batch twice at once. */
export async function withOutboxLock<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks || !db) return work();
  return await locks.request(`smart-pos-outbox-${tenantId}`, async () => { await refreshOutbox(); return work(); }) as T;
}

/** Batches this user may send. Ones saved before users were recorded belong to whoever is signed in. */
export const isOwnBatch = (b: OutboxBatch, userId: string | null | undefined) => !b.userId || b.userId === userId;

export interface OutboxSummary { total: number; blocked: number; blockedReason?: string; others: { userName: string; count: number }[] }

let activeUserId: string | null = null;
export function setOutboxUser(userId: string | null) { activeUserId = userId; notifyListeners(); }

export function outboxSummary(tenantId: string | null | undefined = getActiveDeviceTenant()): OutboxSummary {
  const list = loadOutbox(tenantId);
  const others = new Map<string, number>();
  for (const b of list) {
    if (!isOwnBatch(b, activeUserId)) others.set(b.userName || '—', (others.get(b.userName || '—') ?? 0) + 1);
  }
  const blocked = list.filter((b) => b.blocked && isOwnBatch(b, activeUserId));
  return {
    total: list.length, blocked: blocked.length, blockedReason: blocked[0]?.blocked?.message,
    others: [...others].map(([userName, count]) => ({ userName, count })),
  };
}

export function getPendingOutboxCount(tenantId: string | null | undefined = getActiveDeviceTenant()): number {
  return loadOutbox(tenantId).length;
}

export function journalEntryFingerprint(entry: any): string {
  return JSON.stringify({
    entryNumber: entry?.entryNumber ?? '',
    date: entry?.date ?? '',
    description: entry?.description ?? '',
    status: entry?.status ?? 'posted',
    lines: Array.isArray(entry?.lines) ? entry.lines : [],
    sourceType: entry?.sourceType ?? null,
    sourceId: entry?.sourceId ?? null,
    reversalOf: entry?.reversalOf ?? null,
    isClosing: Boolean(entry?.isClosing),
  });
}

/** `sameObject`: entries last compared, so an unchanged object is not serialised again on every sale. */
export function diffJournalEntries(
  syncedFingerprints: Map<string, string>,
  localEntries: any[],
  sameObject?: WeakSet<object>,
): { delta: any[]; nextFingerprints: Map<string, string> } {
  const delta: any[] = [];
  const nextFingerprints = new Map(syncedFingerprints);
  for (const e of localEntries) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id) continue;
    if (sameObject?.has(e) && syncedFingerprints.has(e.id)) continue;
    const fp = journalEntryFingerprint(e);
    if (syncedFingerprints.get(e.id) !== fp) {
      delta.push(e);
      nextFingerprints.set(e.id, fp);
    }
  }
  return { delta, nextFingerprints };
}

export function overlayOutboxOnCollections(
  collections: Record<string, any[]>,
  batches: OutboxBatch[],
): Record<string, any[]> {
  if (!batches.length) return collections;
  const out: Record<string, any[]> = { ...collections };
  for (const batch of batches) {
    for (const [col, ch] of Object.entries(batch.collections ?? {})) {
      const cur = Array.isArray(out[col]) ? [...out[col]] : [];
      const byId = new Map<string, any>();
      for (const item of cur) {
        if (item && typeof item.id === 'string') byId.set(item.id, item);
      }
      for (const delId of ch.delete ?? []) byId.delete(delId);
      for (const up of ch.upsert ?? []) byId.set(up.id, up.data);
      out[col] = [...byId.values()];
    }
  }
  return out;
}

export function overlayOutboxOnJournalEntries(
  serverEntries: any[],
  batches: OutboxBatch[],
): any[] {
  if (!batches.length) return serverEntries;
  const byId = new Map<string, any>();
  for (const e of serverEntries) {
    if (e && typeof e.id === 'string') byId.set(e.id, e);
  }
  for (const batch of batches) {
    for (const e of batch.journalEntries ?? []) {
      if (e && typeof e.id === 'string') byId.set(e.id, e);
    }
    for (const id of batch.journalDeletes ?? []) byId.delete(id);
  }
  return [...byId.values()];
}

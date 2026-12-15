import type { CollectionDiff } from './sync';
import { getActiveDeviceTenant } from '../device';

export const OUTBOX_KEY = 'pos_pending_outbox';

export interface OutboxBatch {
  id: string;
  tenantId: string;
  createdAt: string;
  collections: Record<string, CollectionDiff>;
  values: Record<string, unknown>;
  journalEntries: any[];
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

function readAllOutboxes(): Record<string, OutboxBatch[]> {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(OUTBOX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, OutboxBatch[]>;
        }
      }
    }
  } catch { /* ignore */ }
  return {};
}

function writeAllOutboxes(map: Record<string, OutboxBatch[]>): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(map));
    }
  } catch { /* ignore */ }
  notifyListeners();
}

export function loadOutbox(tenantId: string | null | undefined): OutboxBatch[] {
  if (!tenantId) return [];
  const list = readAllOutboxes()[tenantId];
  return Array.isArray(list) ? list : [];
}

export function enqueueOutboxBatch(tenantId: string, batch: OutboxBatch): void {
  const all = readAllOutboxes();
  const list = Array.isArray(all[tenantId]) ? [...all[tenantId]] : [];
  list.push(batch);
  all[tenantId] = list;
  writeAllOutboxes(all);
}

export function removeOutboxBatch(tenantId: string, batchId: string): void {
  const all = readAllOutboxes();
  const list = Array.isArray(all[tenantId]) ? all[tenantId] : [];
  const next = list.filter((b) => b.id !== batchId);
  if (next.length === 0) delete all[tenantId];
  else all[tenantId] = next;
  writeAllOutboxes(all);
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

export function diffJournalEntries(
  syncedFingerprints: Map<string, string>,
  localEntries: any[],
): { delta: any[]; nextFingerprints: Map<string, string> } {
  const delta: any[] = [];
  const nextFingerprints = new Map(syncedFingerprints);
  for (const e of localEntries) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id) continue;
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
  }
  return [...byId.values()];
}

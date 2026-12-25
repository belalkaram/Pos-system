// Pure diff / merge logic of the web bridge (unit tested; no DOM, no fetch).
import { recordId } from '../../core/bridge/collections';

export interface SnapRecord { seq: number; json: string }
/** Last state known to be on the server, per collection: id -> {seq, json} plus the id order. */
export interface CollectionSnapshot { order: string[]; records: Map<string, SnapRecord> }

export interface Upsert { id: string; seq: number; data: Record<string, unknown> }
export interface CollectionDiff { upsert?: Upsert[]; delete?: string[] }

export function emptySnapshot(): CollectionSnapshot {
  return { order: [], records: new Map() };
}

export function snapshotFrom(rows: readonly { id: string; seq: number; data: unknown }[]): CollectionSnapshot {
  const s = emptySnapshot();
  for (const r of rows) {
    s.order.push(r.id);
    s.records.set(r.id, { seq: r.seq, json: JSON.stringify(r.data) });
  }
  return s;
}

/**
 * Diff a local array against the snapshot. Records keep the seq they have on the server; new records get a seq
 * between their neighbours so the server can return the same order. If existing records were re-ordered, every
 * record is renumbered (rare: drag & drop sorting).
 */
export function diffCollection(snap: CollectionSnapshot, items: readonly unknown[]): { diff: CollectionDiff; next: CollectionSnapshot } {
  const ids = items.map((it, i) => recordId(it, i));
  const jsons = items.map((it) => JSON.stringify(it ?? null));
  const seen = new Set<string>();
  const dupFree = ids.every((id) => (seen.has(id) ? false : (seen.add(id), true)));

  // relative order of records that already exist on the server
  const existing = ids.filter((id) => snap.records.has(id));
  const oldOrder = snap.order.filter((id) => seen.has(id));
  const reordered = !dupFree || existing.length !== oldOrder.length || existing.some((id, i) => id !== oldOrder[i]);

  const seqs: number[] = new Array(ids.length);
  if (reordered) {
    ids.forEach((_, i) => { seqs[i] = i + 1; });
  } else {
    for (let i = 0; i < ids.length; i++) {
      const known = snap.records.get(ids[i]);
      if (known) { seqs[i] = known.seq; continue; }
      // previous assigned seq and next existing seq
      const prev = i > 0 ? seqs[i - 1] : undefined;
      let next: number | undefined;
      for (let j = i + 1; j < ids.length; j++) {
        const k = snap.records.get(ids[j]);
        if (k) { next = k.seq; break; }
      }
      if (prev === undefined && next === undefined) seqs[i] = i + 1;
      else if (prev === undefined) seqs[i] = next! - 1;
      else if (next === undefined) seqs[i] = prev + 1;
      else seqs[i] = (prev + next) / 2;
      if (prev !== undefined && !(seqs[i] > prev)) seqs[i] = prev + 1e-6; // float exhausted: keep strictly increasing
    }
  }

  const upsert: Upsert[] = [];
  const next = emptySnapshot();
  for (let i = 0; i < ids.length; i++) {
    if (!dupFree && next.records.has(ids[i])) continue;
    const known = snap.records.get(ids[i]);
    if (!known || known.json !== jsons[i] || known.seq !== seqs[i]) {
      const data = items[i] && typeof items[i] === 'object' && !Array.isArray(items[i]) ? (items[i] as Record<string, unknown>) : { value: items[i] };
      upsert.push({ id: ids[i], seq: seqs[i], data });
    }
    next.order.push(ids[i]);
    next.records.set(ids[i], { seq: seqs[i], json: jsons[i] });
  }
  const del = snap.order.filter((id) => !next.records.has(id));
  const diff: CollectionDiff = {};
  if (upsert.length) diff.upsert = upsert;
  if (del.length) diff.delete = del;
  return { diff, next };
}

/**
 * A screen's copy taken just before a remote change was merged must not send the old version back, nor delete a
 * record that has only just arrived. `merged`: id -> what this device held before the merge (undefined = nothing).
 */
export function keepMerged(
  r: { diff: CollectionDiff; next: CollectionSnapshot }, snap: CollectionSnapshot, merged: ReadonlyMap<string, string | undefined>,
): { diff: CollectionDiff; next: CollectionSnapshot } {
  if (!merged.size) return r;
  const back = new Set<string>();
  const upsert = (r.diff.upsert ?? []).filter((u) => {
    const old = snap.records.has(u.id) && merged.has(u.id) && merged.get(u.id) === r.next.records.get(u.id)?.json;
    if (old) back.add(u.id);
    return !old;
  });
  const del = (r.diff.delete ?? []).filter((id) => {
    const arrived = merged.has(id) && merged.get(id) === undefined;
    if (arrived) back.add(id);
    return !arrived;
  });
  if (!back.size) return r;
  const records = new Map(r.next.records);
  for (const id of back) records.set(id, snap.records.get(id)!);
  const order = [...records.entries()].sort((a, b) => a[1].seq - b[1].seq).map(([id]) => id);
  return { diff: { ...(upsert.length ? { upsert } : {}), ...(del.length ? { delete: del } : {}) }, next: { order, records } };
}

/** Apply changes from other devices to a local array, keeping server order for new records. */
export function mergeRemote<T>(local: readonly T[], change: CollectionDiff, snap: CollectionSnapshot): { items: T[]; snapshot: CollectionSnapshot } {
  const deleted = new Set(change.delete ?? []);
  const incoming = new Map((change.upsert ?? []).map((u) => [u.id, u]));
  const out: { id: string; seq: number; item: T }[] = [];
  local.forEach((it, i) => {
    const id = recordId(it, i);
    if (deleted.has(id)) return;
    const u = incoming.get(id);
    if (u) { out.push({ id, seq: u.seq, item: u.data as T }); incoming.delete(id); return; }
    out.push({ id, seq: snap.records.get(id)?.seq ?? Number.POSITIVE_INFINITY, item: it });
  });
  // genuinely new records: insert before the first local record with a larger seq
  for (const u of incoming.values()) {
    const at = out.findIndex((x) => x.seq > u.seq);
    const entry = { id: u.id, seq: u.seq, item: u.data as T };
    if (at < 0) out.push(entry); else out.splice(at, 0, entry);
  }
  const snapshot = emptySnapshot();
  // copy the server view: everything previously known, plus / minus the remote change
  for (const id of snap.order) if (!deleted.has(id)) snapshot.records.set(id, snap.records.get(id)!);
  for (const u of change.upsert ?? []) snapshot.records.set(u.id, { seq: u.seq, json: JSON.stringify(u.data) });
  snapshot.order = [...snapshot.records.entries()].sort((a, b) => a[1].seq - b[1].seq).map(([id]) => id);
  return { items: out.map((x) => x.item), snapshot };
}

/** Keys of DataContext that are values (not arrays). */
export const VALUE_KEYS = ['settings', 'nextOrderNumber', 'activeShift'] as const;

// Bridge collections stored in typed tables (migration 0004): the legacy screens and /api/data share one table.
// The legacy record shape is rebuilt on read: mapped columns + bridge_data (legacy-only fields such as address).
// Legacy ids are kept in bridge_id (orders reference them); rows created through /api/data use their uuid.
// Permissions on this path stay those of the bridge collection (ADR-0008); /api/data applies field + record rules.
import type { Queryable } from '../db/driver';
import { fromMinor, toMinor } from '../../services/money';

interface Mapped { field: string; column: string; kind: 'text' | 'money' }
export interface TypedCollection { table: string; mapped: Mapped[]; required: { field: string; column: string; fallback: string } }

export const TYPED_COLLECTIONS: Record<string, TypedCollection> = {
  customers: {
    table: 'customers',
    required: { field: 'name', column: 'name', fallback: '—' },
    mapped: [
      { field: 'phone', column: 'phone', kind: 'text' },
      { field: 'email', column: 'email', kind: 'text' },
      { field: 'address', column: 'address', kind: 'text' },
      { field: 'vatNumber', column: 'vat_number', kind: 'text' },
      { field: 'crNumber', column: 'cr_number', kind: 'text' },
      { field: 'notes', column: 'notes', kind: 'text' },
      { field: 'balance', column: 'balance', kind: 'money' },
    ],
  },
};

export const isTyped = (collection: string) => Object.prototype.hasOwnProperty.call(TYPED_COLLECTIONS, collection);

type Row = Record<string, any>;
const legacyId = (r: Row) => (r.bridge_id as string | null) ?? String(r.id);
const MATCH = '(bridge_id = $1 OR (bridge_id IS NULL AND id::text = $1))';

export function toLegacy(def: TypedCollection, r: Row) {
  const data: Record<string, unknown> = { ...(r.bridge_data ?? {}), id: legacyId(r), [def.required.field]: r[def.required.column] };
  for (const m of def.mapped) {
    const v = r[m.column];
    if (m.kind === 'money') data[m.field] = fromMinor(Number(v ?? 0));
    else if (v != null) data[m.field] = v;
    else if (m.field === 'phone') data[m.field] = ''; // legacy screens expect a string
  }
  // typed rows never had a legacy position: order them by creation time after the legacy ones
  const seq = Number(r.bridge_seq) || new Date(r.created_at).getTime();
  return { id: legacyId(r), seq, data };
}

function fromLegacy(def: TypedCollection, data: Record<string, unknown>) {
  const cols: Record<string, unknown> = {};
  const req = data[def.required.field];
  cols[def.required.column] = typeof req === 'string' && req.trim() ? req.trim().slice(0, 200) : def.required.fallback;
  const rest: Record<string, unknown> = { ...data };
  delete rest.id;
  delete rest[def.required.field];
  for (const m of def.mapped) {
    if (!(m.field in data)) continue;
    const v = data[m.field];
    delete rest[m.field];
    if (m.kind === 'money') { const n = Number(v); cols[m.column] = Number.isFinite(n) ? toMinor(n) : 0; }
    else cols[m.column] = v == null || v === '' ? null : String(v).slice(0, 500);
  }
  return { cols, rest };
}

/** All live rows (initial state). */
export async function readAll(db: Queryable, collection: string) {
  const def = TYPED_COLLECTIONS[collection];
  const { rows } = await db.query<Row>(`SELECT * FROM ${def.table} WHERE deleted_at IS NULL ORDER BY bridge_seq, created_at, id`);
  return rows.map((r) => toLegacy(def, r));
}

/** Rows changed by other writers since `since` (+ the late-commit window). Deleted rows become tombstones. */
export async function readChanges(db: Queryable, collection: string, since: number, clientId: string | null, windowSeconds: number) {
  const def = TYPED_COLLECTIONS[collection];
  const { rows } = await db.query<Row>(
    `SELECT * FROM ${def.table}
      WHERE (bridge_rev > $1 OR coalesce(deleted_at, updated_at) > now() - make_interval(secs => ${windowSeconds}))
        AND bridge_client IS DISTINCT FROM $2
      ORDER BY bridge_rev LIMIT 5000`, [since, clientId]);
  const upsert = rows.filter((r) => !r.deleted_at).map((r) => toLegacy(def, r));
  const del = rows.filter((r) => r.deleted_at).map(legacyId);
  return { upsert, delete: del };
}

/** Apply a client diff inside the caller's transaction (the caller set app.bridge_client). */
export async function applyChanges(
  q: Queryable, collection: string, ch: { upsert?: { id: string; seq: number; data: Record<string, unknown> }[]; delete?: string[] },
  actor: { userId: string; branchId: string | null },
) {
  const def = TYPED_COLLECTIONS[collection];
  for (const u of ch.upsert ?? []) {
    const { cols, rest } = fromLegacy(def, u.data);
    const names = Object.keys(cols);
    const values = names.map((n) => cols[n]);
    const set = names.map((n, i) => `${n} = $${i + 4}`).join(', ');
    const upd = await q.query(
      `UPDATE ${def.table} SET ${set}, bridge_seq = $2, bridge_data = $3::jsonb, version = version + 1, updated_at = now()
        WHERE ${MATCH} AND deleted_at IS NULL`,
      [u.id, u.seq, JSON.stringify(rest), ...values]);
    if (!upd.rowCount) {
      await q.query(
        `INSERT INTO ${def.table} (${names.join(', ')}, bridge_id, bridge_seq, bridge_data, created_by, branch_id)
         VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}, $${names.length + 1}, $${names.length + 2}, $${names.length + 3}::jsonb, $${names.length + 4}, $${names.length + 5})`,
        [...values, u.id, u.seq, JSON.stringify(rest), actor.userId, actor.branchId]);
    }
  }
  if (ch.delete?.length) {
    for (const id of ch.delete) {
      await q.query(`UPDATE ${def.table} SET deleted_at = now(), version = version + 1 WHERE ${MATCH} AND deleted_at IS NULL`, [id]);
    }
  }
}

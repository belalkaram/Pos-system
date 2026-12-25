// Bridge collections stored in typed tables (migrations 0004, 0005): the legacy screens and /api/data share one table.
// The legacy record shape is rebuilt on read: legacy defaults + bridge_data (legacy-only fields) + mapped columns.
// Legacy ids are kept in bridge_id (orders and items reference them); rows created through /api/data use their uuid.
// Permissions on this path stay those of the bridge collection (ADR-0008); /api/data applies field + record rules.
import type { Queryable } from '../db/driver';
import { fromMinor, toMinor } from '../../services/money';

type Kind = 'text' | 'money' | 'bool' | 'ref';
interface Mapped {
  field: string;
  column: string;
  kind: Kind;
  /** kind 'ref': the typed table the legacy id points to (it must have bridge_id) */
  refTable?: string;
  /** a unique column: a value already used by another live row stays legacy-only (bridge_data) instead of failing the sync */
  unique?: boolean;
  /** money columns with CHECK (>= 0) */
  nonNegative?: boolean;
}
export interface TypedCollection {
  table: string;
  mapped: Mapped[];
  required: { field: string; column: string; fallback: string };
  /** fields the legacy screens expect on every record (rows created through /api/data have none of them) */
  defaults?: Record<string, unknown>;
  /** lower syncs first: referenced collections before the ones that reference them */
  order: number;
}

export const TYPED_COLLECTIONS: Record<string, TypedCollection> = {
  customers: {
    table: 'customers',
    order: 1,
    required: { field: 'name', column: 'name', fallback: '—' },
    defaults: { phone: '', balance: 0 },
    mapped: [
      { field: 'phone', column: 'phone', kind: 'text' },
      { field: 'email', column: 'email', kind: 'text' },
      { field: 'address', column: 'address', kind: 'text' },
      { field: 'vatNumber', column: 'vat_number', kind: 'text' },
      { field: 'crNumber', column: 'cr_number', kind: 'text' },
      { field: 'notes', column: 'notes', kind: 'text' },
      { field: 'balance', column: 'balance', kind: 'money' },
      { field: 'creditLimit', column: 'credit_limit', kind: 'money', nonNegative: true },
    ],
  },
  suppliers: {
    table: 'suppliers',
    order: 1,
    required: { field: 'name', column: 'name', fallback: '—' },
    defaults: { phone: '', balance: 0 },
    mapped: [
      { field: 'phone', column: 'phone', kind: 'text' },
      { field: 'address', column: 'address', kind: 'text' },
      { field: 'companyName', column: 'company_name', kind: 'text' },
      { field: 'vatNumber', column: 'vat_number', kind: 'text' },
      { field: 'crNumber', column: 'cr_number', kind: 'text' },
      { field: 'notes', column: 'notes', kind: 'text' },
      { field: 'balance', column: 'balance', kind: 'money' },
    ],
  },
  categories: {
    table: 'categories',
    order: 0,
    required: { field: 'nameAr', column: 'name_ar', fallback: '—' },
    defaults: { nameEn: '' },
    mapped: [{ field: 'nameEn', column: 'name_en', kind: 'text' }],
  },
  menuItems: {
    table: 'items',
    order: 2,
    required: { field: 'nameAr', column: 'name_ar', fallback: '—' },
    defaults: { nameEn: '', image: '', available: true, variants: [], addons: [], categoryId: '', cost: 0 },
    mapped: [
      { field: 'nameEn', column: 'name_en', kind: 'text' },
      { field: 'basePrice', column: 'price', kind: 'money', nonNegative: true },
      { field: 'cost', column: 'cost_price', kind: 'money', nonNegative: true },
      { field: 'categoryId', column: 'category_id', kind: 'ref', refTable: 'categories' },
      { field: 'barcode', column: 'barcode', kind: 'text', unique: true },
      { field: 'plu', column: 'plu', kind: 'text' },
      { field: 'isWeighted', column: 'is_weighted', kind: 'bool' },
    ],
  },
};

export const isTyped = (collection: string) => Object.prototype.hasOwnProperty.call(TYPED_COLLECTIONS, collection);
/** Sort key for a sync body: referenced collections first, untyped ones last. */
export const syncOrder = (collection: string) => (isTyped(collection) ? TYPED_COLLECTIONS[collection].order : 100);

type Row = Record<string, any>;
const legacyId = (r: Row) => (r.bridge_id as string | null) ?? String(r.id);
const MATCH = '(bridge_id = $1 OR (bridge_id IS NULL AND id::text = $1))';
const refAlias = (m: Mapped) => `${m.column}__ref`;

/** SELECT list: the row plus, for each reference, the legacy id of the referenced row. */
function selectList(def: TypedCollection) {
  const refs = def.mapped.filter((m) => m.kind === 'ref')
    .map((m) => `(SELECT coalesce(x.bridge_id, x.id::text) FROM ${m.refTable} x WHERE x.id = t.${m.column}) AS ${refAlias(m)}`);
  return ['t.*', ...refs].join(', ');
}

export function toLegacy(def: TypedCollection, r: Row) {
  const data: Record<string, unknown> = {
    ...(def.defaults ?? {}), ...(r.bridge_data ?? {}), id: legacyId(r), [def.required.field]: r[def.required.column],
  };
  for (const m of def.mapped) {
    const v = m.kind === 'ref' ? r[refAlias(m)] : r[m.column];
    if (v == null) continue; // legacy-only value (bridge_data) or the default stays
    data[m.field] = m.kind === 'money' ? fromMinor(Number(v)) : m.kind === 'bool' ? Boolean(v) : v;
  }
  // typed rows never had a legacy position: order them by creation time after the legacy ones
  const seq = Number(r.bridge_seq) || new Date(r.created_at).getTime();
  return { id: legacyId(r), seq, data };
}

async function fromLegacy(q: Queryable, def: TypedCollection, id: string, data: Record<string, unknown>) {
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
    if (m.kind === 'money') {
      const n = Number(v);
      const minor = Number.isFinite(n) ? toMinor(n) : 0;
      cols[m.column] = m.nonNegative ? Math.max(0, minor) : minor;
    } else if (m.kind === 'bool') {
      cols[m.column] = v === true || v === 'true' || v === 1;
    } else if (m.kind === 'ref') {
      const s = v == null ? '' : String(v);
      if (!s) { cols[m.column] = null; continue; }
      const hit = await q.query<{ id: string }>(
        `SELECT id FROM ${m.refTable} WHERE (bridge_id = $1 OR (bridge_id IS NULL AND id::text = $1)) AND deleted_at IS NULL LIMIT 1`, [s]);
      cols[m.column] = hit.rows[0]?.id ?? null;
      if (!hit.rows[0]) rest[m.field] = s; // unknown target: keep what the screen sent
    } else {
      const s = v == null || v === '' ? null : String(v).slice(0, 500);
      if (s !== null && m.unique) {
        const taken = await q.query(
          `SELECT 1 FROM ${def.table} WHERE ${m.column} = $2 AND deleted_at IS NULL AND NOT ${MATCH} LIMIT 1`, [id, s]);
        if (taken.rows.length) { cols[m.column] = null; rest[m.field] = s; continue; }
      }
      cols[m.column] = s;
    }
  }
  return { cols, rest };
}

/** All live rows (initial state), or only the given legacy ids. */
export async function readAll(db: Queryable, collection: string, onlyIds?: readonly string[]) {
  const def = TYPED_COLLECTIONS[collection];
  const { rows } = await db.query<Row>(
    `SELECT ${selectList(def)} FROM ${def.table} t WHERE t.deleted_at IS NULL
       ${onlyIds ? 'AND (t.bridge_id = ANY($1::text[]) OR (t.bridge_id IS NULL AND t.id::text = ANY($1::text[])))' : ''}
     ORDER BY t.bridge_seq, t.created_at, t.id`, onlyIds ? [onlyIds] : []);
  return rows.map((r) => toLegacy(def, r));
}

/** Rows changed by other writers since `since` (+ the late-commit window). Deleted rows become tombstones. */
export async function readChanges(db: Queryable, collection: string, since: number, clientId: string | null, windowSeconds: number) {
  const def = TYPED_COLLECTIONS[collection];
  const { rows } = await db.query<Row>(
    `SELECT ${selectList(def)} FROM ${def.table} t
      WHERE (t.bridge_rev > $1 OR coalesce(t.deleted_at, t.updated_at) > now() - make_interval(secs => ${windowSeconds}))
        AND t.bridge_client IS DISTINCT FROM $2
      ORDER BY t.bridge_rev LIMIT 5000`, [since, clientId]);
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
  const inserted = new Set<string>();
  for (const u of ch.upsert ?? []) {
    const { cols, rest } = await fromLegacy(q, def, u.id, u.data);
    // an existing balance only moves through journal entries (integrity.ts applyPartyBalances)
    const { balance, ...editable } = cols;
    const insertCols: Record<string, unknown> = balance === undefined ? editable : { ...editable, balance };
    const names = Object.keys(editable);
    const values = names.map((n) => editable[n]);
    const set = names.map((n, i) => `${n} = $${i + 4}`).join(', ');
    const upd = await q.query(
      `UPDATE ${def.table} SET ${set}, bridge_seq = $2, bridge_data = $3::jsonb, version = version + 1, updated_at = now()
        WHERE ${MATCH} AND deleted_at IS NULL`,
      [u.id, u.seq, JSON.stringify(rest), ...values]);
    if (!upd.rowCount) {
      inserted.add(u.id);
      const insNames = Object.keys(insertCols), n = insNames.length;
      await q.query(
        `INSERT INTO ${def.table} (${insNames.join(', ')}, bridge_id, bridge_seq, bridge_data, created_by, branch_id)
         VALUES (${insNames.map((_, i) => `$${i + 1}`).join(', ')}, $${n + 1}, $${n + 2}, $${n + 3}::jsonb, $${n + 4}, $${n + 5})`,
        [...insNames.map((k) => insertCols[k]), u.id, u.seq, JSON.stringify(rest), actor.userId, actor.branchId]);
    }
  }
  if (ch.delete?.length) {
    for (const id of ch.delete) {
      await q.query(`UPDATE ${def.table} SET deleted_at = now(), version = version + 1 WHERE ${MATCH} AND deleted_at IS NULL`, [id]);
    }
  }
  return { inserted };
}

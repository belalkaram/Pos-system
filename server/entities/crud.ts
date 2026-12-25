// Generic, permission-enforced CRUD driven by core/forms entity definitions.
// Order on writes: module enabled → action permission (+ scope) → field-level write access → validation → SQL.
// Identifiers come only from the definitions (whitelist); values are always bound parameters.
import { can, guardWrite, projectRecord, scopeOf, type Action, type RecordContext } from '../../core/permissions/engine';
import { RESOURCE_MODULE } from '../../core/modules/registry';
import { ENTITIES } from '../../core/forms/entities';
import { validateRecord, type EntityDef, type FieldType } from '../../core/forms/schema';
import { fromMinor, toMinor } from '../../services/money';
import { quoteIdent } from '../db/identifiers';
import type { TenantPrincipal } from '../auth/service';
import { AppError, forbidden, notFound } from '../http/errors';
import { assertWithinPlan } from '../tenant/admin';
import { withLiveStock } from './itemStock';

type Kind = 'text' | 'money' | 'number' | 'bool';
interface Column { field: string; column: string; kind: Kind }

export interface TableDef {
  resource: string;
  table: string;
  entity: EntityDef;
  columns: Column[];
  search: string[];
  defaultSort: string;
}

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const kindOf = (t: FieldType): Kind =>
  t === 'money' ? 'money' : t === 'number' || t === 'integer' || t === 'percent' ? 'number' : t === 'boolean' ? 'bool' : 'text';

function tableDef(resource: string, table: string, search: string[], defaultSort: string): TableDef {
  const entity = ENTITIES[resource];
  if (!entity) throw new Error(`no entity definition for ${resource}`);
  const columns = entity.fields.filter((f) => f.name !== 'id').map((f) => ({ field: f.name, column: snake(f.name), kind: kindOf(f.type) }));
  for (const c of columns) quoteIdent(c.column);
  return { resource, table: quoteIdent(table), entity, columns, search: search.map(snake), defaultSort };
}

export const TABLES: Record<string, TableDef> = {
  customers: tableDef('customers', 'customers', ['name', 'phone'], 'name'),
  items: tableDef('items', 'items', ['nameAr', 'nameEn', 'barcode'], 'nameAr'),
  categories: tableDef('categories', 'categories', ['nameAr', 'nameEn'], 'sortOrder'),
  suppliers: tableDef('suppliers', 'suppliers', ['name', 'phone', 'companyName'], 'name'),
  promotions: tableDef('promotions', 'promotions', ['name'], 'name'),
  batches: tableDef('batches', 'batches', ['batchNo'], 'expiresOn'),
  drivers: tableDef('drivers', 'drivers', ['name', 'phone'], 'name'),
  delivery_zones: tableDef('delivery_zones', 'delivery_zones', ['name'], 'name'),
};

/** Keys clients often echo back; they are ignored, never written. */
const SYSTEM_KEYS = new Set(['id', 'version', 'createdAt', 'updatedAt', 'deletedAt', 'createdBy', 'branchId']);
const PROTECTED = ['id', 'tenantId', 'version', 'createdAt', 'updatedAt', 'deletedAt', 'createdBy', 'branchId', 'balance', 'stock'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolve(p: TenantPrincipal, resource: string, mode: 'read' | 'write' = 'read'): TableDef {
  const def = TABLES[resource];
  if (!def) throw notFound();
  const moduleId = RESOURCE_MODULE.get(resource);
  if (!moduleId || !p.tenant.modules.has(moduleId)) throw new AppError(403, 'MODULE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
  if (mode === 'write' && p.tenant.features.disabledResources.has(resource)) {
    throw new AppError(403, 'FEATURE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
  }
  return def;
}

function requireAction(p: TenantPrincipal, resource: string, action: Action, ctx?: RecordContext) {
  if (!can(p.permissions, resource, action, ctx)) throw forbidden();
}

const ctxOf = (p: TenantPrincipal, row: { created_by?: string | null; branch_id?: string | null }): RecordContext =>
  ({ userId: p.userId, userBranchIds: p.branchIds, ownerId: row.created_by ?? null, branchId: row.branch_id ?? null });

function toApi(def: TableDef, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { id: row.id };
  for (const c of def.columns) {
    const v = row[c.column];
    out[c.field] = v == null ? v : c.kind === 'money' ? fromMinor(Number(v)) : c.kind === 'number' ? Number(v) : v;
  }
  out.version = row.version;
  out.createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
  out.updatedAt = row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at;
  return out;
}

const toDb = (c: Column, v: unknown) => (v == null ? v : c.kind === 'money' ? toMinor(Number(v)) : v);

/** Rows as the API shows them; items carry their live stock. */
async function apiRows(p: TenantPrincipal, def: TableDef, rows: Record<string, unknown>[]) {
  const out = rows.map((r) => toApi(def, r));
  return def.resource === 'items' ? withLiveStock(p.db, out) : out;
}

/** Read-scope filter as SQL (own / branch / all). */
function scopeFilter(p: TenantPrincipal, resource: string, params: unknown[]): string {
  const scope = scopeOf(p.permissions, resource, 'view');
  if (scope === 'own') { params.push(p.userId); return ` AND created_by = $${params.length}`; }
  if (scope === 'branch') { params.push(p.branchIds); return ` AND branch_id = ANY($${params.length}::uuid[])`; }
  return '';
}

/** Largest page one request may ask for (pickers read page after page, see dataApi.listAll). */
const MAX_PAGE = 1000;

export interface ListQuery { q?: unknown; limit?: unknown; offset?: unknown; sort?: unknown; dir?: unknown }

export async function listRecords(p: TenantPrincipal, resource: string, query: ListQuery) {
  const def = resolve(p, resource);
  requireAction(p, resource, 'view');
  const params: unknown[] = [];
  let where = 'deleted_at IS NULL' + scopeFilter(p, resource, params);
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
  if (q && def.search.length) {
    params.push(`%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%`);
    where += ` AND (${def.search.map((c) => `${quoteIdent(c)}::text ILIKE $${params.length}`).join(' OR ')})`;
  }
  const limit = Math.min(Math.max(Number.parseInt(String(query.limit ?? '50'), 10) || 50, 1), MAX_PAGE);
  const offset = Math.max(Number.parseInt(String(query.offset ?? '0'), 10) || 0, 0);
  const sortField = typeof query.sort === 'string' && def.columns.some((c) => c.field === query.sort) ? query.sort : def.defaultSort;
  // sorting by a field the user cannot see would leak its order
  const sortCol = def.columns.find((c) => c.field === sortField)!;
  const visibleSort = projectRecord(p.permissions, resource, { [sortField]: 1 })[sortField] !== undefined ? sortCol.column : snake(def.defaultSort);
  const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
  const total = await p.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${def.table} WHERE ${where}`, params);
  const rows = await p.db.query(`SELECT * FROM ${def.table} WHERE ${where} ORDER BY ${quoteIdent(visibleSort)} ${dir}, id LIMIT ${limit} OFFSET ${offset}`, params);
  return {
    data: (await apiRows(p, def, rows.rows)).map((r) => projectRecord(p.permissions, resource, r)),
    total: total.rows[0].n, limit, offset,
  };
}

async function loadRow(p: TenantPrincipal, def: TableDef, id: string) {
  if (!UUID.test(id)) throw notFound();
  const { rows } = await p.db.query<Record<string, any>>(`SELECT * FROM ${def.table} WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

export async function getRecord(p: TenantPrincipal, resource: string, id: string) {
  const def = resolve(p, resource);
  requireAction(p, resource, 'view');
  const row = await loadRow(p, def, id);
  // out-of-scope records look exactly like missing ones (no existence oracle)
  if (!can(p.permissions, resource, 'view', ctxOf(p, row))) throw notFound();
  return projectRecord(p.permissions, resource, (await apiRows(p, def, [row]))[0]);
}

function checkInput(p: TenantPrincipal, def: TableDef, action: 'create' | 'update', input: unknown, ctx?: RecordContext) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError(400, 'BAD_REQUEST', 'بيانات غير صالحة');
  const body = Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k]) => !SYSTEM_KEYS.has(k)));
  const guard = guardWrite(p.permissions, def.resource, action, body, { ctx, protectedFields: PROTECTED });
  if (!guard.ok) throw forbidden();
  const known = new Set(def.entity.fields.filter((f) => !f.readOnly).map((f) => f.name));
  const unknown = Object.keys(body).filter((k) => !known.has(k));
  if (unknown.length) throw new AppError(422, 'UNKNOWN_FIELDS', 'حقول غير معروفة', Object.fromEntries(unknown.map((k) => [k, 'حقل غير معروف'])));
  if (guard.deniedFields.length) {
    throw new AppError(403, 'FIELD_FORBIDDEN', 'ليس لديك صلاحية تعديل بعض الحقول', Object.fromEntries(guard.deniedFields.map((k) => [k, 'غير مسموح'])));
  }
  const v = validateRecord(def.entity, guard.data, action);
  if (!v.ok) throw new AppError(422, 'VALIDATION_FAILED', 'تحقق من البيانات المدخلة', (v as { errors: Record<string, string> }).errors);
  return v.value;
}

async function audit(p: TenantPrincipal, action: string, resource: string, id: string, changes: Record<string, unknown>, ip?: string) {
  await p.db.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [p.userId, action, resource, id, JSON.stringify(changes), ip ?? null]);
}

export async function createRecord(p: TenantPrincipal, resource: string, input: unknown, ip?: string) {
  const def = resolve(p, resource, 'write');
  requireAction(p, resource, 'create');
  const value = checkInput(p, def, 'create', input);
  if (resource === 'items') {
    await assertWithinPlan(p, 'maxItems', async () => Number((await p.db.query<{ n: number }>('SELECT count(*)::int AS n FROM items WHERE deleted_at IS NULL')).rows[0].n));
  }
  const cols = def.columns.filter((c) => c.field in value);
  const params = cols.map((c) => toDb(c, value[c.field]));
  params.push(p.userId, p.branchIds[0] ?? null);
  const sql = `INSERT INTO ${def.table} (${[...cols.map((c) => quoteIdent(c.column)), 'created_by', 'branch_id'].join(', ')})
               VALUES (${params.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`;
  const { rows } = await p.db.query<Record<string, any>>(sql, params);
  await audit(p, 'create', resource, rows[0].id, value, ip);
  return projectRecord(p.permissions, resource, toApi(def, rows[0]));
}

export async function updateRecord(p: TenantPrincipal, resource: string, id: string, input: unknown, ip?: string) {
  const def = resolve(p, resource, 'write');
  requireAction(p, resource, 'update');
  const row = await loadRow(p, def, id);
  const ctx = ctxOf(p, row);
  if (!can(p.permissions, resource, 'view', ctx)) throw notFound();
  if (!can(p.permissions, resource, 'update', ctx)) throw forbidden();
  const expectedVersion = (input as Record<string, unknown> | null)?.version;
  const value = checkInput(p, def, 'update', input, ctx);
  const cols = def.columns.filter((c) => c.field in value);
  if (!cols.length) return projectRecord(p.permissions, resource, toApi(def, row));
  const params: unknown[] = cols.map((c) => toDb(c, value[c.field]));
  params.push(id);
  let sql = `UPDATE ${def.table} SET ${cols.map((c, i) => `${quoteIdent(c.column)} = $${i + 1}`).join(', ')}, version = version + 1, updated_at = now()
             WHERE id = $${params.length} AND deleted_at IS NULL`;
  if (expectedVersion !== undefined) { params.push(Number(expectedVersion)); sql += ` AND version = $${params.length}`; }
  const { rows } = await p.db.query<Record<string, any>>(sql + ' RETURNING *', params);
  if (!rows[0]) throw new AppError(409, 'VERSION_CONFLICT', 'عدّل مستخدم آخر هذا السجل؛ أعد التحميل ثم حاول مجدداً');
  const changes: Record<string, unknown> = {};
  for (const c of cols) changes[c.field] = { from: toApi(def, row)[c.field], to: value[c.field] };
  await audit(p, 'update', resource, id, changes, ip);
  return projectRecord(p.permissions, resource, toApi(def, rows[0]));
}

export async function deleteRecord(p: TenantPrincipal, resource: string, id: string, ip?: string) {
  const def = resolve(p, resource, 'write');
  requireAction(p, resource, 'delete');
  const row = await loadRow(p, def, id);
  const ctx = ctxOf(p, row);
  if (!can(p.permissions, resource, 'view', ctx)) throw notFound();
  if (!can(p.permissions, resource, 'delete', ctx)) throw forbidden();
  await p.db.query(`UPDATE ${def.table} SET deleted_at = now(), version = version + 1 WHERE id = $1 AND deleted_at IS NULL`, [id]);
  await audit(p, 'delete', resource, id, {}, ip);
}

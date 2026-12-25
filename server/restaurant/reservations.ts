// Table reservations (module `reservations`). Two bookings of one table never overlap: the check and the write
// run in one transaction holding an advisory lock on the table. Switching the module off stops new bookings and
// edits, but an existing booking can still be closed (seated / cancelled / no show).
import { can, type Action } from '../../core/permissions/engine';
import { canChangeReservation, holdsTable, type Reservation, type ReservationStatus } from '../../services/pos/reservations';
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import { AppError, forbidden, notFound } from '../http/errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES: readonly ReservationStatus[] = ['booked', 'seated', 'cancelled', 'no_show'];
const invalid = (field: string, message: string) => new AppError(422, 'VALIDATION_FAILED', message, { [field]: message });

function allow(p: TenantPrincipal, action: Action) {
  if (!can(p.permissions, 'reservations', action)) throw forbidden();
}
function requireOn(p: TenantPrincipal) {
  if (!p.tenant.modules.has('reservations')) throw new AppError(403, 'MODULE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
  if (p.tenant.features.disabledResources.has('reservations')) throw new AppError(403, 'FEATURE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
}
const branchesOf = (p: TenantPrincipal) => (p.permissions.superuser || !p.branchIds.length ? null : p.branchIds);

type Row = Record<string, any>;
const toApi = (r: Row): Reservation => ({
  id: r.id, name: r.name, phone: r.phone ?? '', guests: Number(r.guests), tableId: r.table_ref ?? '',
  startsAt: new Date(r.starts_at).toISOString(), durationMinutes: Number(r.duration_minutes),
  status: r.status, note: r.note ?? '', version: Number(r.version),
});

function isoTime(v: unknown, field: string): string {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) throw invalid(field, 'وقت الحجز غير صالح');
  return new Date(t).toISOString();
}

/** Validated copy of the editable fields that were sent. */
function fields(body: Record<string, unknown>) {
  const out: Partial<Omit<Reservation, 'id' | 'version' | 'status'>> = {};
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  if (body.name !== undefined) {
    out.name = text(body.name, 120);
    if (!out.name) throw invalid('name', 'اكتب اسم صاحب الحجز');
  }
  if (body.phone !== undefined) out.phone = text(body.phone, 30);
  if (body.note !== undefined) out.note = text(body.note, 500);
  if (body.tableId !== undefined) out.tableId = text(body.tableId, 200);
  if (body.startsAt !== undefined) out.startsAt = isoTime(body.startsAt, 'startsAt');
  const int = (v: unknown, field: string, min: number, max: number, message: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw invalid(field, message);
    return n;
  };
  if (body.guests !== undefined) out.guests = int(body.guests, 'guests', 1, 200, 'عدد الأشخاص غير صالح');
  if (body.durationMinutes !== undefined) out.durationMinutes = int(body.durationMinutes, 'durationMinutes', 15, 720, 'مدة الحجز غير صالحة');
  return out;
}

/** Lock the table's bookings for this transaction and refuse a time that is already taken. */
async function assertFree(q: Queryable, tableId: string, startsAt: string, minutes: number, selfId: string | null) {
  if (!tableId) return;
  await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`reservation:${tableId}`]);
  const table = await q.query("SELECT 1 FROM bridge_records WHERE collection = 'tables' AND id = $1", [tableId]);
  if (!table.rows.length) throw invalid('tableId', 'الطاولة غير موجودة');
  const clash = await q.query<Row>(
    `SELECT name, starts_at FROM reservations
      WHERE table_ref = $1 AND status IN ('booked','seated') AND id IS DISTINCT FROM $4::uuid
        AND starts_at < $2::timestamptz + make_interval(mins => $3)
        AND starts_at + make_interval(mins => duration_minutes) > $2::timestamptz
      ORDER BY starts_at LIMIT 1`,
    [tableId, startsAt, minutes, selfId]);
  if (clash.rows[0]) throw new AppError(409, 'RESERVATION_OVERLAP', `الطاولة محجوزة في هذا الوقت باسم ${clash.rows[0].name}`);
}

export async function listReservations(p: TenantPrincipal, query: { from?: unknown; to?: unknown }): Promise<Reservation[]> {
  allow(p, 'view');
  const from = isoTime(query.from, 'from');
  const to = isoTime(query.to, 'to');
  const { rows } = await p.db.query<Row>(
    `SELECT * FROM reservations WHERE starts_at >= $1 AND starts_at < $2
       AND ($3::uuid[] IS NULL OR branch_id IS NULL OR branch_id = ANY($3::uuid[]))
     ORDER BY starts_at, created_at LIMIT 500`,
    [from, to, branchesOf(p)]);
  return rows.map(toApi);
}

export async function createReservation(p: TenantPrincipal, body: unknown): Promise<Reservation> {
  requireOn(p);
  allow(p, 'create');
  const b = fields((body ?? {}) as Record<string, unknown>);
  if (!b.name) throw invalid('name', 'اكتب اسم صاحب الحجز');
  if (!b.startsAt) throw invalid('startsAt', 'اختر وقت الحجز');
  if (Date.parse(b.startsAt) < Date.now() - 86_400_000) throw invalid('startsAt', 'وقت الحجز في الماضي');
  const minutes = b.durationMinutes ?? 90;
  return p.db.tx(async (q) => {
    await assertFree(q, b.tableId ?? '', b.startsAt!, minutes, null);
    const { rows } = await q.query<Row>(
      `INSERT INTO reservations (name, phone, guests, table_ref, starts_at, duration_minutes, note, branch_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [b.name, b.phone ?? '', b.guests ?? 2, b.tableId || null, b.startsAt, minutes, b.note ?? '', p.branchIds[0] ?? null, p.userId]);
    return toApi(rows[0]);
  });
}

export async function updateReservation(p: TenantPrincipal, id: string, body: unknown): Promise<Reservation> {
  allow(p, 'update');
  if (!UUID.test(id)) throw notFound();
  const raw = (body ?? {}) as Record<string, unknown>;
  const b = fields(raw);
  const status = raw.status as ReservationStatus | undefined;
  if (status !== undefined && !STATUSES.includes(status)) throw invalid('status', 'حالة غير معروفة');
  if (Object.keys(b).length) requireOn(p);
  return p.db.tx(async (q) => {
    const cur = await q.query<Row>(
      `SELECT * FROM reservations WHERE id = $1 AND ($2::uuid[] IS NULL OR branch_id IS NULL OR branch_id = ANY($2::uuid[])) FOR UPDATE`,
      [id, branchesOf(p)]);
    if (!cur.rows[0]) throw notFound();
    const old = toApi(cur.rows[0]);
    if (raw.version !== undefined && Number(raw.version) !== old.version) {
      throw new AppError(409, 'CONFLICT', 'عدّل شخص آخر هذا الحجز؛ حدّث الصفحة ثم أعد المحاولة');
    }
    if (status && status !== old.status && !canChangeReservation(old.status, status)) throw invalid('status', 'لا يمكن تغيير الحالة بهذا الشكل');
    const next = { ...old, ...b, status: status ?? old.status };
    const moved = next.tableId !== old.tableId || next.startsAt !== old.startsAt || next.durationMinutes !== old.durationMinutes;
    // a booking that starts holding the table again (reopened) is checked like a new one
    if (holdsTable(next.status) && (moved || !holdsTable(old.status))) await assertFree(q, next.tableId, next.startsAt, next.durationMinutes, id);
    const { rows } = await q.query<Row>(
      `UPDATE reservations SET name=$2, phone=$3, guests=$4, table_ref=$5, starts_at=$6, duration_minutes=$7, note=$8, status=$9,
         version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, next.name, next.phone, next.guests, next.tableId || null, next.startsAt, next.durationMinutes, next.note, next.status]);
    return toApi(rows[0]);
  });
}

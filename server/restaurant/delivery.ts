// Delivery (module `delivery`). The row is created from `order.delivery` inside the sync transaction that stores
// the invoice, so an offline sale arrives with it and re-sending never duplicates it. Switching the module off
// stops new deliveries; open ones can still be moved and their cash handed in.
import { can, type Action } from '../../core/permissions/engine';
import { fromMinor, toMinor } from '../../services/money';
import { canMoveDelivery, cashDue, DELIVERY_ITEM_ID, type DeliveryStatus, type OrderDelivery } from '../../services/delivery';
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import { AppError, forbidden, notFound } from '../http/errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES: readonly DeliveryStatus[] = ['pending', 'assigned', 'out', 'delivered', 'returned'];

type Row = Record<string, any>;
const enabled = (p: TenantPrincipal) => p.tenant.modules.has('delivery') && !p.tenant.features.disabledResources.has('deliveries');
const branchesOf = (p: TenantPrincipal) => (p.permissions.superuser || !p.branchIds.length ? null : p.branchIds);
const BRANCH = (n: number) => `($${n}::uuid[] IS NULL OR d.branch_id IS NULL OR d.branch_id = ANY($${n}::uuid[]))`;
function allow(p: TenantPrincipal, resource: string, action: Action) {
  if (!can(p.permissions, resource, action)) throw forbidden();
}
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Called by the bridge sync with the invoices it is about to store (rejected ones are already left out). */
export async function syncDeliveries(q: Queryable, p: TenantPrincipal, upsert: readonly { id: string; data: Record<string, any> }[]) {
  if (!upsert.length) return;
  const existing = await q.query<{ order_ref: string }>('SELECT order_ref FROM deliveries WHERE order_ref = ANY($1::text[])', [upsert.map((u) => u.id)]);
  const known = new Set(existing.rows.map((r) => r.order_ref));
  for (const { id, data } of upsert) {
    const due = toMinor(cashDue(data));
    if (known.has(id)) {
      // cancelling the invoice is what "returned from the road" means; refunds lower the cash still to hand in
      await q.query(
        `UPDATE deliveries SET
           status = CASE WHEN $2 THEN 'returned' ELSE status END,
           returned_at = CASE WHEN $2 THEN coalesce(returned_at, now()) ELSE returned_at END,
           cash_due = CASE WHEN settled_at IS NULL THEN $3 ELSE cash_due END,
           version = version + 1, updated_at = now()
         WHERE order_ref = $1 AND ((($2) AND status <> 'returned') OR (settled_at IS NULL AND cash_due <> $3))`,
        [id, data.status === 'cancelled', due]);
      continue;
    }
    const d = data.delivery as OrderDelivery | undefined;
    if (!d || typeof d !== 'object' || data.type !== 'delivery' || data.status === 'cancelled' || !enabled(p)) continue;
    const fee = (Array.isArray(data.items) ? data.items : [])
      .filter((l: Row) => l?.id === DELIVERY_ITEM_ID)
      .reduce((s: number, l: Row) => s + toMinor(Number(l.totalItemPrice) * Number(l.quantity)), 0);
    let zoneId: string | null = null;
    if (typeof d.zoneId === 'string' && UUID.test(d.zoneId)) {
      const z = await q.query<{ id: string; fee: string }>('SELECT id, fee FROM delivery_zones WHERE id = $1', [d.zoneId]);
      if (z.rows[0]) {
        zoneId = z.rows[0].id;
        // the sale already happened (maybe offline with an older price): record the difference, do not reject
        if (Number(z.rows[0].fee) !== fee) {
          await q.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes) VALUES ($1, $2, $3, $4, $5)',
            [p.userId, 'delivery_fee_mismatch', 'deliveries', id, JSON.stringify({ zoneFee: fromMinor(Number(z.rows[0].fee)), charged: fromMinor(fee) })]);
        }
      }
    }
    await q.query(
      `INSERT INTO deliveries (order_ref, order_number, customer_ref, name, phone, address, note, zone_id, fee, cash_due, branch_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (order_ref) DO NOTHING`,
      [id, text(data.orderNumber, 40) || text(data.invoiceNumber, 40), text(data.customerId, 200) || null, text(d.name, 120), text(d.phone, 30),
        text(d.address, 500), text(d.note, 500), zoneId, fee, due, p.branchIds[0] ?? null, p.userId]);
  }
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const toApi = (r: Row) => ({
  id: r.id as string, orderRef: r.order_ref as string, orderNumber: r.order_number as string, name: r.name as string, phone: r.phone as string,
  address: r.address as string, note: r.note as string, zoneName: (r.zone_name ?? '') as string, fee: fromMinor(Number(r.fee)),
  driverId: (r.driver_id ?? '') as string, driverName: (r.driver_name ?? '') as string, status: r.status as DeliveryStatus,
  cashDue: fromMinor(Number(r.cash_due)), createdAt: iso(r.created_at)!, settledAt: iso(r.settled_at), version: Number(r.version),
});
export type DeliveryRow = ReturnType<typeof toApi>;

const SELECT = `SELECT d.*, z.name AS zone_name, dr.name AS driver_name FROM deliveries d
  LEFT JOIN delivery_zones z ON z.id = d.zone_id LEFT JOIN drivers dr ON dr.id = d.driver_id`;

/** scope=open: everything still on the road or with cash not handed in; otherwise also what was closed in the last 2 days. */
export async function listDeliveries(p: TenantPrincipal, scope: unknown): Promise<DeliveryRow[]> {
  if (!can(p.permissions, 'deliveries', 'view') && !can(p.permissions, 'delivery_settlement', 'view')) throw forbidden();
  const open = "d.status IN ('pending','assigned','out') OR (d.settled_at IS NULL AND d.cash_due > 0 AND d.status <> 'returned')";
  const recent = "d.created_at > now() - interval '2 days' OR d.settled_at > now() - interval '1 day'";
  const { rows } = await p.db.query<Row>(
    `${SELECT} WHERE (${open}${scope === 'open' ? '' : ` OR ${recent}`}) AND ${BRANCH(1)} ORDER BY d.created_at DESC LIMIT 500`, [branchesOf(p)]);
  return rows.map(toApi);
}

/** Zones and drivers for the POS and the board. `enabled: false` means the POS keeps "delivery" as a plain order type. */
export async function deliveryOptions(p: TenantPrincipal) {
  if (!can(p.permissions, 'pos', 'create') && !can(p.permissions, 'deliveries', 'view')) throw forbidden();
  const on = enabled(p);
  const zones = on ? await p.db.query<Row>('SELECT id, name, fee FROM delivery_zones WHERE deleted_at IS NULL AND is_active ORDER BY name') : { rows: [] as Row[] };
  const drivers = can(p.permissions, 'deliveries', 'view')
    ? await p.db.query<Row>('SELECT id, name, phone FROM drivers WHERE deleted_at IS NULL AND is_active ORDER BY name')
    : { rows: [] as Row[] };
  return {
    enabled: on,
    zones: zones.rows.map((z) => ({ id: z.id as string, name: z.name as string, fee: fromMinor(Number(z.fee)) })),
    drivers: drivers.rows.map((d) => ({ id: d.id as string, name: d.name as string, phone: (d.phone ?? '') as string })),
  };
}

/** Counts for the shift-closing warning (no names, so anyone who handles the drawer may see them). */
export async function outstandingDeliveries(p: TenantPrincipal) {
  if (!can(p.permissions, 'shifts', 'view') && !can(p.permissions, 'deliveries', 'view')) throw forbidden();
  const { rows } = await p.db.query<Row>(
    `SELECT count(*) FILTER (WHERE d.status IN ('pending','assigned','out'))::int AS open,
            count(*) FILTER (WHERE d.settled_at IS NULL AND d.cash_due > 0 AND d.status <> 'returned')::int AS unsettled,
            coalesce(sum(d.cash_due) FILTER (WHERE d.settled_at IS NULL AND d.status <> 'returned'), 0) AS amount
       FROM deliveries d WHERE ${BRANCH(1)}`, [branchesOf(p)]);
  return { open: Number(rows[0].open), unsettled: Number(rows[0].unsettled), amount: fromMinor(Number(rows[0].amount)) };
}

export async function updateDelivery(p: TenantPrincipal, id: string, body: unknown): Promise<DeliveryRow> {
  allow(p, 'deliveries', 'update');
  if (!UUID.test(id)) throw notFound();
  const b = (body ?? {}) as Record<string, unknown>;
  const to = b.status as DeliveryStatus;
  if (!STATUSES.includes(to)) throw new AppError(422, 'VALIDATION_FAILED', 'حالة غير معروفة');
  return p.db.tx(async (q) => {
    const cur = await q.query<Row>(`SELECT * FROM deliveries d WHERE d.id = $1 AND ${BRANCH(2)} FOR UPDATE`, [id, branchesOf(p)]);
    const old = cur.rows[0];
    if (!old) throw notFound();
    if (b.version !== undefined && Number(b.version) !== Number(old.version)) throw new AppError(409, 'CONFLICT', 'تغيّر هذا التوصيل من جهاز آخر؛ حدّث الصفحة');
    let driverId: string | null = old.driver_id;
    if (to === 'pending') driverId = null;
    else if (typeof b.driverId === 'string' && b.driverId && b.driverId !== old.driver_id) {
      if (to !== 'assigned') throw new AppError(422, 'VALIDATION_FAILED', 'يتغيّر السائق قبل خروج الطلب فقط');
      const d = UUID.test(b.driverId) ? await q.query('SELECT 1 FROM drivers WHERE id = $1 AND deleted_at IS NULL AND is_active', [b.driverId]) : { rows: [] };
      if (!d.rows.length) throw new AppError(422, 'VALIDATION_FAILED', 'السائق غير موجود', { driverId: 'السائق غير موجود' });
      driverId = b.driverId;
    }
    if (!canMoveDelivery(old.status, to, !!driverId)) {
      throw new AppError(422, 'BAD_STATUS', to === 'returned' ? 'المرتجع من الطريق يتم بإلغاء الفاتورة' : !driverId ? 'اختر السائق أولاً' : 'لا يمكن تغيير الحالة بهذا الشكل');
    }
    const stamp = to === 'assigned' ? ', assigned_at = now()' : to === 'out' ? ', out_at = now()' : to === 'delivered' ? ', delivered_at = now()' : '';
    await q.query(`UPDATE deliveries SET status = $2, driver_id = $3, version = version + 1, updated_at = now()${stamp} WHERE id = $1`, [id, to, driverId]);
    const { rows } = await q.query<Row>(`${SELECT} WHERE d.id = $1`, [id]);
    return toApi(rows[0]);
  });
}

/** The cashier received the drivers' cash. The money is already in the books from the invoice; this only closes it. */
export async function settleDeliveries(p: TenantPrincipal, body: unknown) {
  allow(p, 'delivery_settlement', 'create');
  const ids = (body as { ids?: unknown })?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((x) => typeof x === 'string' && UUID.test(x))) {
    throw new AppError(422, 'VALIDATION_FAILED', 'اختر الطلبات المطلوب تسويتها');
  }
  return p.db.tx(async (q) => {
    const { rows } = await q.query<{ cash_due: string }>(
      `UPDATE deliveries d SET settled_at = now(), settled_by = $2, version = version + 1, updated_at = now()
        WHERE d.id = ANY($1::uuid[]) AND d.status = 'delivered' AND d.settled_at IS NULL AND d.cash_due > 0 AND ${BRANCH(3)}
        RETURNING d.cash_due`, [ids, p.userId, branchesOf(p)]);
    const amount = fromMinor(rows.reduce((s, r) => s + Number(r.cash_due), 0));
    await q.query('INSERT INTO audit_log (user_id, action, resource, changes) VALUES ($1, $2, $3, $4)',
      [p.userId, 'delivery_settle', 'deliveries', JSON.stringify({ count: rows.length, amount })]);
    return { settled: rows.length, amount };
  });
}

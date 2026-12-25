// Server-side refusal of tampered bridge changes: other branches, money the role may not move or rewrite,
// history that must never disappear. Runs inside the sync transaction, before the change is stored.
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import type { CollectionChange, RejectedRecord } from '../bridge/service';
import { can, type Action } from '../../core/permissions/engine';
import { financialFingerprint } from '../../services/orderCheck';
import { toMinor } from '../../services/money';
import { TREASURY_PREFIX } from '../../services/treasuryPrefixes';
import {
  BRANCH_SCOPED_COLLECTIONS, CASH_KEEPERS, hidesCosts, hidesEmployeeDetails, isBranchLimited, isForeignBranch, stripCosts,
} from './readScope';

type Data = Record<string, unknown>;
type Upsert = NonNullable<CollectionChange['upsert']>[number];

const MAX_AMOUNT = 1_000_000_000;
const GUARDED = new Set([...BRANCH_SCOPED_COLLECTIONS, 'employees', 'stockMovements', 'menuItems', 'inventory']);

const holds = (p: TenantPrincipal, ...grants: `${string}:${Action}`[]) => grants.some((g) => {
  const [resource, action] = g.split(':');
  return can(p.permissions, resource, action as Action);
});
const keepsCash = (p: TenantPrincipal) => CASH_KEEPERS.some((r) => (['create', 'update', 'delete'] as const).some((a) => can(p.permissions, r, a)));
const amountOk = (v: unknown) => {
  if (v === undefined) return true;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT;
};
const differs = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);

/** Puts back the cost values a cost-free role never received, so saving its change does not erase them. */
function restoreCosts(collection: string, sent: Data, stored: Data): Data {
  const out: Data = { ...sent };
  for (const k of ['cost', 'costPerUnit', 'cogs']) if (k in stored && !(k in stripCosts(collection, { [k]: stored[k] }))) out[k] = stored[k];
  if (Array.isArray(out.items) && Array.isArray(stored.items)) {
    const plain = (stripCosts(collection, stored).items ?? []) as unknown[];
    if (financialFingerprint({ items: out.items }) === financialFingerprint({ items: plain })) out.items = stored.items;
  }
  return out;
}

export interface GuardContext {
  /** what this sync already refused (a refused invoice must not leave its money behind) */
  rejected: readonly RejectedRecord[];
  /** the invoices and the open shift sent together with this change */
  batch: { collections?: Record<string, CollectionChange>; values?: Record<string, unknown> };
}

/** Reason a new treasury row from someone who does not keep the cash book is not acceptable, or null. */
async function manualCashReason(q: Queryable, p: TenantPrincipal, u: Upsert, ctx: GuardContext): Promise<string | null> {
  const d = u.data;
  const no = 'تسجيل حركة خزينة بدون مستند مسموح لمن يملك صلاحية الخزينة فقط';
  const ref = d.referenceId === undefined || d.referenceId === null ? '' : String(d.referenceId);
  if (!ref) return no;
  const document = async (collection: string) =>
    ctx.batch.collections?.[collection]?.upsert?.find((x) => x.id === ref)?.data
    ?? (await q.query<{ data: Data }>('SELECT data FROM bridge_records WHERE collection = $1 AND id = $2', [collection, ref])).rows[0]?.data;

  if (u.id.startsWith(TREASURY_PREFIX.SHIFT_VARIANCE)) {
    if (!holds(p, 'shifts:create') || u.id !== `${TREASURY_PREFIX.SHIFT_VARIANCE}${ref}`) return no;
    const open = (await q.query<{ id: string | null }>("SELECT value->>'id' AS id FROM bridge_values WHERE key = $1", [`activeShift:${p.userId}`])).rows[0]?.id;
    return open === ref || (await document('shiftHistory')) ? null : no;
  }
  if (u.id.startsWith(TREASURY_PREFIX.SALE)) {
    if (!holds(p, 'pos:create', 'sales_invoices:create') || d.type !== 'income') return no;
    const order = await document('orders');
    return order && toMinor(Number(d.amount)) <= toMinor(Number(order.total)) + 1 ? null : no;
  }
  const byPrefix: [string, boolean][] = [
    [TREASURY_PREFIX.SALE_RETURN, holds(p, 'sales_returns:create', 'sales_invoices:void', 'pos:void', 'pos:refund', 'mobile_operations:void')],
    [TREASURY_PREFIX.PURCHASE_RETURN, holds(p, 'purchase_returns:create', 'purchase_invoices:void')],
    [TREASURY_PREFIX.PURCHASE, holds(p, 'purchase_invoices:create')],
  ];
  const hit = byPrefix.find(([prefix]) => u.id.startsWith(prefix));
  if (!hit || !hit[1]) return no;
  return (await document(u.id.startsWith(TREASURY_PREFIX.SALE_RETURN) ? 'orders' : 'purchases')) ? null : no;
}

/** Reason this created / changed record is refused, or null. */
async function upsertReason(q: Queryable, p: TenantPrincipal, name: string, u: Upsert, old: Data | undefined, ctx: GuardContext): Promise<string | null> {
  const d = u.data;
  if (BRANCH_SCOPED_COLLECTIONS.has(name) && (isForeignBranch(p, old?.branchId) || isForeignBranch(p, d.branchId))) {
    return 'هذا السجل يخص فرعاً آخر';
  }
  if (name === 'employees' && (hidesEmployeeDetails(p, old ?? {}) || hidesEmployeeDetails(p, d))) return 'هذا الموظف يخص فرعاً آخر';
  if (p.permissions.superuser) {
    if (name === 'treasury' && !amountOk(d.amount)) return 'مبلغ غير صالح';
    return null;
  }
  if (name === 'treasury') {
    if (!amountOk(d.amount)) return 'مبلغ غير صالح';
    if (old) {
      const moved = ['amount', 'type', 'category', 'paymentMethod', 'referenceId'].some((f) => f in d && differs(old[f], d[f]));
      return moved && !holds(p, 'treasury:update', 'cash:update') ? 'ليس لديك صلاحية تعديل حركات الخزينة' : null;
    }
    const refused = ctx.rejected.some((r) => r.collection === 'orders' && r.code !== 'DUPLICATE_NUMBER' && r.id === d.referenceId);
    if (refused) return 'رُفضت الفاتورة المرتبطة فلم تُسجّل حركة الخزينة';
    return keepsCash(p) ? null : manualCashReason(q, p, u, ctx);
  }
  if (name === 'orders') {
    const voids = holds(p, 'sales_invoices:void', 'pos:void', 'mobile_operations:void');
    if (!old) return d.status === 'cancelled' && !voids ? 'ليس لديك صلاحية الإلغاء' : null;
    const returned = ['refunded', 'returnedQty'].some((f) => f in d && differs(old[f], d[f]));
    if (returned && !voids && !holds(p, 'sales_returns:create', 'sales_invoices:refund', 'pos:refund')) return 'ليس لديك صلاحية المرتجع';
    // money of a stored invoice; a status change (kitchen, delivery, cancel) leaves it as it was
    const money = d.status !== 'cancelled' && financialFingerprint(old) !== financialFingerprint(d);
    return money && !holds(p, 'sales_invoices:update') ? 'ليس لديك صلاحية تعديل مبالغ فاتورة محفوظة' : null;
  }
  if (name === 'purchases') {
    if (!amountOk(d.totalAmount)) return 'مبلغ غير صالح';
    const returned = !!old && ['refunded', 'refundedVat', 'returnedQty'].some((f) => f in d && differs(old[f], d[f]));
    return returned && !holds(p, 'purchase_returns:create', 'purchase_invoices:void') ? 'ليس لديك صلاحية مرتجع المشتريات' : null;
  }
  if (name === 'stockMovements' && old && ['itemId', 'quantity', 'type', 'warehouseId'].some((f) => f in d && differs(old[f], d[f]))) {
    return 'حركة المخزون لا تُعدَّل؛ سجّل حركة تسوية';
  }
  return null;
}

function deleteReason(p: TenantPrincipal, name: string, old: Data | undefined): string | null {
  if (BRANCH_SCOPED_COLLECTIONS.has(name) && isForeignBranch(p, old?.branchId)) return 'هذا السجل يخص فرعاً آخر';
  if (name === 'employees' && hidesEmployeeDetails(p, old ?? {})) return 'هذا الموظف يخص فرعاً آخر';
  if (p.permissions.superuser) return null;
  const no = 'ليس لديك صلاحية الحذف';
  if (name === 'orders' || name === 'stockMovements') return no; // voided or reversed, never removed
  if (name === 'treasury') return holds(p, 'treasury:delete', 'cash:delete', 'loans:delete', 'loans:void', 'fixed_assets:delete') ? null : no;
  if (name === 'purchases') return holds(p, 'purchase_invoices:delete', 'purchase_invoices:void') ? null : no;
  if (name === 'shiftHistory') return holds(p, 'shifts:delete') ? null : no;
  return null;
}

/**
 * Filters `ch` in place and returns what was refused. Also keeps a record's branch when the screen omits it
 * and restores cost values hidden from the role.
 */
export async function guardBridgeChange(q: Queryable, p: TenantPrincipal, name: string, ch: CollectionChange, ctx: GuardContext): Promise<RejectedRecord[]> {
  if (!GUARDED.has(name)) return [];
  const ids = [...(ch.upsert ?? []).map((u) => u.id), ...(ch.delete ?? [])];
  if (!ids.length) return [];
  const { rows } = await q.query<{ id: string; data: Data }>(
    'SELECT id, data FROM bridge_records WHERE collection = $1 AND id = ANY($2::text[])', [name, ids]);
  const before = new Map(rows.map((r) => [r.id, r.data]));
  const rejected: RejectedRecord[] = [];
  const refuse = (id: string, reason: string) => { rejected.push({ collection: name, id, code: 'FORBIDDEN', reason }); };

  const kept: Upsert[] = [];
  for (const u of ch.upsert ?? []) {
    const old = before.get(u.id);
    if (old && hidesCosts(p)) u.data = restoreCosts(name, u.data, old);
    if (old?.branchId && BRANCH_SCOPED_COLLECTIONS.has(name) && isBranchLimited(p) && !u.data.branchId) u.data = { ...u.data, branchId: old.branchId };
    const reason = await upsertReason(q, p, name, u, old, ctx);
    if (reason) refuse(u.id, reason); else kept.push(u);
  }
  if (ch.upsert) ch.upsert = kept;
  if (ch.delete) {
    ch.delete = ch.delete.filter((id) => {
      const reason = deleteReason(p, name, before.get(id));
      if (reason) refuse(id, reason);
      return !reason;
    });
  }
  return rejected;
}

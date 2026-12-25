// Which stored records a principal receives: own branches only, and (for front-line staff) only their own cash
// movements and shifts. Cost prices are removed for roles that may not see them and never sell.
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import { can, fieldAccess, scopeOf } from '../../core/permissions/engine';

export const BRANCH_SCOPED_COLLECTIONS = new Set(['orders', 'purchases', 'treasury', 'shifts', 'shiftHistory']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Data = Record<string, unknown>;

export const isBranchLimited = (p: TenantPrincipal) => !p.permissions.superuser && p.branchIds.length > 0;

/** A record belonging to a branch the user is not assigned to. Records without a branch are shared. */
export function isForeignBranch(p: TenantPrincipal, branchId: unknown): boolean {
  if (!isBranchLimited(p) || branchId === undefined || branchId === null || branchId === '') return false;
  return !p.branchIds.includes(String(branchId));
}

/** Roles that see the whole cash book (of their branches), by viewing it or by keeping it. */
const CASH_VIEWERS = ['treasury', 'cash', 'daily_journal', 'monthly_profits', 'bank_statements', 'reconciliation', 'reports', 'dashboard'];
export const CASH_KEEPERS = ['treasury', 'cash', 'transfers', 'checks', 'installments', 'payroll', 'loans', 'settlements', 'supplier_payments', 'customer_receipts'];
const WRITES = ['create', 'update', 'delete'] as const;

const seesAllCash = (p: TenantPrincipal) => p.permissions.superuser
  || CASH_VIEWERS.some((r) => can(p.permissions, r, 'view'))
  || CASH_KEEPERS.some((r) => WRITES.some((a) => can(p.permissions, r, a)))
  || ['branch', 'all'].includes(scopeOf(p.permissions, 'shifts', 'view') ?? '');

const seesAllShifts = (p: TenantPrincipal) => p.permissions.superuser
  || ['reports', 'pos_reports', 'daily_journal'].some((r) => can(p.permissions, r, 'view'))
  || ['branch', 'all'].includes(scopeOf(p.permissions, 'shifts', 'view') ?? '');

/** Ids of the shifts this user opened (the open one and the closed ones). */
export async function ownShiftIds(db: Queryable, p: TenantPrincipal): Promise<Set<string>> {
  const { rows } = await db.query<{ id: string | null }>(
    `SELECT value->>'id' AS id FROM bridge_values WHERE key = $1
     UNION SELECT id FROM bridge_records WHERE collection = 'shiftHistory' AND (updated_by = $2::uuid OR data->>'userId' = $2::text)`,
    [`activeShift:${p.userId}`, p.userId]);
  return new Set(rows.map((r) => r.id).filter((id): id is string => !!id));
}

const costFree = (p: TenantPrincipal) => !p.permissions.superuser
  && !can(p.permissions, 'pos', 'create') && !can(p.permissions, 'sales_invoices', 'create');

/**
 * Cost fields this role must not receive. Only roles that never sell: the till posts the cost of goods sold from
 * these values (services/business.ts), so removing them from a selling role would corrupt the books.
 */
export function hidesCosts(p: TenantPrincipal): boolean {
  return costFree(p) && (fieldAccess(p.permissions, 'items', 'costPrice') === 'hidden'
    || fieldAccess(p.permissions, 'stock_balances', 'costPrice') === 'hidden');
}

const without = (o: unknown, key: string) => {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
  const { [key]: _removed, ...rest } = o as Data;
  return rest;
};

/** The record as a cost-free role receives it. */
export function stripCosts(collection: string, data: Data): Data {
  if (collection === 'menuItems') return without(data, 'cost') as Data;
  if (collection === 'inventory') return without(data, 'costPerUnit') as Data;
  if (collection === 'orders' || collection === 'purchases') {
    const out = without(data, 'cogs') as Data;
    if (Array.isArray(out.items)) out.items = out.items.map((l) => without(l, 'cost'));
    return out;
  }
  return data;
}

export interface ReadScope {
  visible(collection: string, data: Data, updatedBy: string | null): boolean;
}

export async function readScope(db: Queryable, p: TenantPrincipal): Promise<ReadScope> {
  const allCash = seesAllCash(p), allShifts = seesAllShifts(p);
  const mine = allCash ? new Set<string>() : await ownShiftIds(db, p);
  return {
    visible(collection, data, updatedBy) {
      if (BRANCH_SCOPED_COLLECTIONS.has(collection) && isForeignBranch(p, data.branchId)) return false;
      if (collection === 'treasury' && !allCash) return updatedBy === p.userId || mine.has(String(data.shiftId ?? ''));
      if (collection === 'shiftHistory' && !allShifts) return updatedBy === p.userId || data.userId === p.userId;
      return true;
    },
  };
}

/** Another branch's employee: identity only (names are needed on documents), no salary or personal data. */
export const hidesEmployeeDetails = (p: TenantPrincipal, data: Data) =>
  typeof data.branchId === 'string' && UUID.test(data.branchId) && isForeignBranch(p, data.branchId);

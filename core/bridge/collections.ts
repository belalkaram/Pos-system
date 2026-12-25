// Web bridge (ADR-0008): which DataContext collections exist and which permissions read / write them.
// Shared by the server (enforcement) and the browser (only syncs what it may write).
import { can, type Action, type PermissionSet } from '../permissions/engine';

export interface BridgeEntry {
  /** any of these resources with `view` ⇒ may read. Empty = every signed-in user. */
  read: readonly string[];
  /** any of these resources with a write action ⇒ may write. Empty = every signed-in user. */
  write: readonly string[];
}

const POS_SALE = ['pos', 'sales_invoices', 'sales_returns'];
const STOCK_WRITERS = ['pos', 'sales_invoices', 'sales_returns', 'purchase_invoices', 'purchase_returns', 'stock_counts', 'stock_orders', 'manufacturing_orders', 'items', 'warehouses', 'vehicle_inventory', 'mobile_operations'];
const CASH_WRITERS = ['treasury', 'cash', 'transfers', 'checks', 'installments', 'pos', 'shifts', 'sales_invoices', 'sales_returns', 'purchase_invoices', 'purchase_returns', 'supplier_payments', 'customer_receipts', 'payroll', 'loans', 'settlements'];

/** Array collections of DataContext (records with an `id`). */
export const BRIDGE_COLLECTIONS: Record<string, BridgeEntry> = {
  categories: { read: ['categories', 'items', 'pos', 'kitchen'], write: ['categories'] },
  menuItems: { read: ['items', 'pos', 'kitchen', 'bom', 'stock_balances', 'item_profits', 'barcodes'], write: ['items', 'bom'] },
  orders: {
    read: [...POS_SALE, 'kitchen', 'tables', 'invoice_reports', 'deleted_invoices', 'pos_reports', 'reports', 'dashboard', 'customer_accounts', 'item_profits', 'monthly_profits', 'mobile_operations'],
    write: [...POS_SALE, 'kitchen', 'tables', 'mobile_operations'],
  },
  tables: { read: ['tables', 'pos'], write: ['tables', 'pos'] },
  inventory: { read: ['stock_balances', 'items', 'pos', 'kitchen', 'stock_movements', 'stock_shortage', 'stock_counts', 'bom', 'purchase_invoices', 'vehicle_inventory'], write: STOCK_WRITERS },
  warehouses: { read: ['warehouses', 'stock_balances', 'pos', 'purchase_invoices', 'stock_movements', 'vehicles', 'branches'], write: ['warehouses', 'vehicles'] },
  stockMovements: { read: ['stock_movements', 'stock_balances', 'item_profits', 'manufacturing_movement'], write: STOCK_WRITERS },
  customers: { read: ['customers', 'pos', 'sales_invoices', 'customer_accounts', 'customer_receipts', 'customer_pricing', 'customer_discounts'], write: ['customers', 'pos', 'sales_invoices', 'customer_receipts'] },
  suppliers: { read: ['suppliers', 'purchase_invoices', 'supplier_accounts', 'supplier_payments', 'supplier_discounts'], write: ['suppliers', 'purchase_invoices', 'supplier_payments'] },
  treasury: { read: ['treasury', 'cash', 'daily_journal', 'monthly_profits', 'bank_statements', 'reconciliation', 'reports', 'dashboard', 'shifts'], write: CASH_WRITERS },
  // everyone sees who is who (names, roles); the rest of an employee record needs `employees:view` (see projectEmployee)
  employees: { read: [], write: ['employees'] },
  attendance: { read: ['attendance', 'payroll'], write: ['attendance'] },
  loans: { read: ['loans', 'payroll'], write: ['loans', 'payroll'] },
  // production orders; the recipes they use are menuItems (items / bom), the stock they move is inventory
  manufacturingOrders: { read: ['manufacturing_orders', 'manufacturing_movement'], write: ['manufacturing_orders'] },
  purchases: { read: ['purchase_invoices', 'purchase_returns', 'supplier_accounts', 'invoice_reports', 'reports', 'item_profits'], write: ['purchase_invoices', 'purchase_returns'] },
  notifications: { read: [], write: [] },
  shiftHistory: { read: ['shifts', 'pos_reports', 'reports', 'daily_journal'], write: ['shifts', 'pos'] },
};

/** Scalar / object values of DataContext. */
export const BRIDGE_VALUES: Record<string, BridgeEntry> = {
  settings: { read: [], write: ['system_settings'] },
  nextOrderNumber: { read: POS_SALE, write: POS_SALE },
  activeShift: { read: ['shifts', 'pos'], write: ['shifts', 'pos'] },
};

const WRITE_ACTIONS: readonly Action[] = ['create', 'update', 'delete', 'void', 'refund', 'approve', 'manage'];

type Enabled = (resource: string) => boolean;
const always: Enabled = () => true;

function mayRead(p: PermissionSet, e: BridgeEntry, on: Enabled) {
  return !e.read.length || e.read.some((r) => on(r) && can(p, r, 'view'));
}
function mayWrite(p: PermissionSet, e: BridgeEntry, on: Enabled) {
  return !e.write.length || e.write.some((r) => on(r) && WRITE_ACTIONS.some((a) => can(p, r, a)));
}

export interface BridgeAccess { read: Set<string>; write: Set<string> }

/**
 * Names (collections and values) this permission set may read / write. Write implies read.
 * `enabled` filters resources whose module is switched off for the tenant.
 */
export function bridgeAccess(p: PermissionSet, enabled: Enabled = always): BridgeAccess {
  const read = new Set<string>();
  const write = new Set<string>();
  for (const [name, e] of [...Object.entries(BRIDGE_COLLECTIONS), ...Object.entries(BRIDGE_VALUES)]) {
    const w = mayWrite(p, e, enabled);
    if (w) write.add(name);
    if (w || mayRead(p, e, enabled)) read.add(name);
  }
  // The kitchen reads table rounds and marks their status (server/restaurant/kitchenWrites.ts limits it to that).
  // Tables belong to the sales screen, so this only applies while the POS is on.
  if (enabled('pos') && enabled('kitchen') && can(p, 'kitchen', 'update')) { read.add('tables'); write.add('tables'); }
  return { read, write };
}

/** Fields never stored or returned by the bridge (credentials live in the users table only). */
export const SECRET_FIELDS = new Set(['password', 'passwordEncrypted', 'passwordHash', 'adminPassword', 'pin', 'pinCode']);

export function stripSecrets<T>(value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (!SECRET_FIELDS.has(k)) out[k] = v;
  return out as T;
}

/** Identity fields every user may see about an employee; the rest needs employees:view. */
const EMPLOYEE_PUBLIC = new Set(['id', 'nameAr', 'nameEn', 'name', 'role', 'username', 'isActive', 'status', 'branchId', 'avatar']);

export function projectEmployee(p: PermissionSet, emp: Record<string, unknown>): Record<string, unknown> {
  const clean = stripSecrets(emp);
  if (can(p, 'employees', 'view')) return clean;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(clean)) if (EMPLOYEE_PUBLIC.has(k)) out[k] = v;
  return out;
}

/** Stable record id used by the bridge (records without one get a positional id). */
export function recordId(rec: unknown, index: number): string {
  const id = rec && typeof rec === 'object' ? (rec as Record<string, unknown>).id : undefined;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : `__idx_${index}`;
}

export const KV_KEY = /^[A-Za-z0-9_.:-]{1,120}$/;

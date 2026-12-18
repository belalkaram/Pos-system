'use strict';
/**
 * Declarative entity <-> SQLite row mapping (camelCase fields <-> snake_case columns).
 * Pure functions, no DB or Electron dependency, so they are unit-testable.
 *
 * Field types:
 *   text  -> TEXT        (undefined/null stored as NULL, NULL read back as "field omitted")
 *   real  -> REAL
 *   int   -> INTEGER
 *   bool  -> INTEGER 0/1
 *   json  -> TEXT (JSON.stringify)
 * `def` = value used on read when the column is NULL (so array fields never come back undefined).
 *
 * Every table additionally has `sort_order INTEGER` which preserves the array order of the
 * React state (e.g. newest-first treasury list).
 */

const f = (field, col, type, def) => ({ field, col, type, def });

const ENTITIES = {
  categories: {
    table: 'categories',
    fields: [f('id', 'id', 'text'), f('nameAr', 'name_ar', 'text'), f('nameEn', 'name_en', 'text'), f('icon', 'icon', 'text')],
  },
  menuItems: {
    table: 'menu_items',
    fields: [
      f('id', 'id', 'text'), f('nameEn', 'name_en', 'text'), f('nameAr', 'name_ar', 'text'),
      f('basePrice', 'base_price', 'real'), f('cost', 'cost', 'real'), f('categoryId', 'category_id', 'text'),
      f('image', 'image', 'text'), f('available', 'available', 'bool'),
      f('variants', 'variants', 'json', []), f('addons', 'addons', 'json', []), f('recipe', 'recipe', 'json'),
      f('barcode', 'barcode', 'text'), f('plu', 'plu', 'text'), f('isWeighted', 'is_weighted', 'bool'),
    ],
  },
  orders: {
    table: 'orders',
    fields: [
      f('id', 'id', 'text'), f('items', 'items', 'json', []), f('subtotal', 'subtotal', 'real'),
      f('discount', 'discount', 'real'), f('tax', 'tax', 'real'), f('serviceCharge', 'service_charge', 'real'),
      f('total', 'total', 'real'), f('paymentMethod', 'payment_method', 'text'),
      f('amountReceived', 'amount_received', 'real'), f('changeAmount', 'change_amount', 'real'),
      f('customerId', 'customer_id', 'text'), f('type', 'type', 'text'), f('tableId', 'table_id', 'text'),
      f('status', 'status', 'text'), f('createdAt', 'created_at', 'text'), f('completedAt', 'completed_at', 'text'),
      f('shiftId', 'shift_id', 'text'), f('performedBy', 'performed_by', 'json'),
      f('invoiceNumber', 'invoice_number', 'text'), f('warehouseId', 'warehouse_id', 'text'),
      f('cogs', 'cogs', 'real'), f('returnedQty', 'returned_qty', 'json'), f('refunded', 'refunded', 'json'),
      f('cancelReason', 'cancel_reason', 'text'), f('cancelledAt', 'cancelled_at', 'text'),
      f('promotions', 'promotions', 'json'), f('salesRepId', 'sales_rep_id', 'text'),
      f('salesRepName', 'sales_rep_name', 'text'), f('splitPayment', 'split_payment', 'json'),
      f('branchId', 'branch_id', 'text'),
    ],
  },
  tables: {
    table: 'tables',
    fields: [
      f('id', 'id', 'text'), f('name', 'name', 'text'), f('capacity', 'capacity', 'int'), f('status', 'status', 'text'),
      f('currentOrderId', 'current_order_id', 'text'), f('x', 'x', 'real'), f('y', 'y', 'real'),
      f('tab', 'tab', 'json'),
    ],
  },
  inventory: {
    table: 'inventory_items',
    fields: [
      f('id', 'id', 'text'), f('nameEn', 'name_en', 'text'), f('nameAr', 'name_ar', 'text'), f('unit', 'unit', 'text'),
      f('minLevel', 'min_level', 'real'), f('costPerUnit', 'cost_per_unit', 'real'),
      f('warehouseQuantities', 'warehouse_quantities', 'json', {}),
    ],
  },
  warehouses: {
    table: 'warehouses',
    fields: [f('id', 'id', 'text'), f('name', 'name', 'text'), f('location', 'location', 'text')],
  },
  stockMovements: {
    table: 'stock_movements',
    fields: [
      f('id', 'id', 'text'), f('itemId', 'item_id', 'text'), f('warehouseId', 'warehouse_id', 'text'),
      f('type', 'type', 'text'), f('quantity', 'quantity', 'real'), f('date', 'date', 'text'), f('notes', 'notes', 'text'),
    ],
  },
  customers: {
    table: 'customers',
    fields: [
      f('id', 'id', 'text'), f('name', 'name', 'text'), f('phone', 'phone', 'text'), f('address', 'address', 'text'),
      f('balance', 'balance', 'real'), f('creditLimit', 'credit_limit', 'real'),
      f('vatNumber', 'vat_number', 'text'), f('crNumber', 'cr_number', 'text'), f('email', 'email', 'text'),
    ],
  },
  suppliers: {
    table: 'suppliers',
    fields: [
      f('id', 'id', 'text'), f('name', 'name', 'text'), f('phone', 'phone', 'text'), f('address', 'address', 'text'),
      f('companyName', 'company_name', 'text'), f('balance', 'balance', 'real'),
      f('vatNumber', 'vat_number', 'text'), f('crNumber', 'cr_number', 'text'),
    ],
  },
  treasury: {
    table: 'treasury_transactions',
    fields: [
      f('id', 'id', 'text'), f('type', 'type', 'text'), f('category', 'category', 'text'), f('amount', 'amount', 'real'),
      f('date', 'date', 'text'), f('description', 'description', 'text'), f('referenceId', 'reference_id', 'text'),
      f('performedBy', 'performed_by', 'json'), f('paymentMethod', 'payment_method', 'text'),
      f('shiftId', 'shift_id', 'text'), f('branchId', 'branch_id', 'text'),
    ],
  },
  purchases: {
    table: 'purchases',
    fields: [
      f('id', 'id', 'text'), f('supplierId', 'supplier_id', 'text'), f('supplierName', 'supplier_name', 'text'),
      f('warehouseId', 'warehouse_id', 'text'), f('invoiceNumber', 'invoice_number', 'text'), f('date', 'date', 'text'),
      f('dueDate', 'due_date', 'text'), f('branchId', 'branch_id', 'text'),
      f('items', 'items', 'json', []), f('totalAmount', 'total_amount', 'real'),
      f('paymentMethod', 'payment_method', 'text'), f('notes', 'notes', 'text'), f('performedBy', 'performed_by', 'json'),
      f('docNumber', 'doc_number', 'text'), f('status', 'status', 'text'), f('vat', 'vat', 'real'),
      f('returnedQty', 'returned_qty', 'json'), f('refunded', 'refunded', 'real'), f('refundedVat', 'refunded_vat', 'real'),
      f('cancelReason', 'cancel_reason', 'text'), f('cancelledAt', 'cancelled_at', 'text'),
    ],
  },
  employees: {
    table: 'employees',
    fields: [
      f('id', 'id', 'text'), f('nameEn', 'name_en', 'text'), f('nameAr', 'name_ar', 'text'), f('role', 'role', 'text'),
      f('baseSalary', 'base_salary', 'real'), f('penaltyDays', 'penalty_days', 'real'), f('absenceDays', 'absence_days', 'real'),
      f('bonuses', 'bonuses', 'json'), f('insurance', 'insurance', 'real'), f('status', 'status', 'text'),
      f('joinDate', 'join_date', 'text'), f('leftDate', 'left_date', 'text'), f('shiftStart', 'shift_start', 'text'),
      f('shiftEnd', 'shift_end', 'text'), f('phone', 'phone', 'text'), f('username', 'username', 'text'),
      // Opaque credential string owned by the auth layer (must already be a hash; never plaintext).
      f('password', 'password_hash', 'text'),
    ],
  },
  attendance: {
    table: 'attendance_records',
    fields: [
      f('id', 'id', 'text'), f('employeeId', 'employee_id', 'text'), f('date', 'date', 'text'),
      f('checkIn', 'check_in', 'text'), f('checkOut', 'check_out', 'text'), f('hoursWorked', 'hours_worked', 'real'),
      f('status', 'status', 'text'),
    ],
  },
  manufacturingOrders: {
    table: 'manufacturing_orders',
    fields: [
      f('id', 'id', 'text'), f('orderNumber', 'order_number', 'text'), f('outputItemId', 'output_item_id', 'text'),
      f('outputName', 'output_name', 'text'), f('quantity', 'quantity', 'real'), f('status', 'status', 'text'),
      f('startDate', 'start_date', 'text'), f('endDate', 'end_date', 'text'), f('notes', 'notes', 'text'),
      f('createdAt', 'created_at', 'text'),
    ],
  },
  loans: {
    table: 'loans',
    fields: [
      f('id', 'id', 'text'), f('employeeId', 'employee_id', 'text'), f('amount', 'amount', 'real'),
      f('date', 'date', 'text'), f('note', 'note', 'text'),
    ],
  },
  notifications: {
    table: 'notifications',
    fields: [
      f('id', 'id', 'text'), f('titleAr', 'title_ar', 'text'), f('titleEn', 'title_en', 'text'),
      f('messageAr', 'message_ar', 'text'), f('messageEn', 'message_en', 'text'), f('type', 'type', 'text'),
      f('createdAt', 'created_at', 'text'), f('isRead', 'is_read', 'bool'),
    ],
  },
  shifts: {
    table: 'shifts',
    fields: [
      f('id', 'id', 'text'), f('userId', 'user_id', 'text'), f('userName', 'user_name', 'text'),
      f('startTime', 'start_time', 'text'), f('endTime', 'end_time', 'text'), f('startBalance', 'start_balance', 'real'),
      f('endBalance', 'end_balance', 'real'), f('expectedBalance', 'expected_balance', 'real'),
      f('totalSales', 'total_sales', 'real'), f('status', 'status', 'text'),
      f('cashSales', 'cash_sales', 'real'), f('cardSales', 'card_sales', 'real'), f('creditSales', 'credit_sales', 'real'),
      f('cashRefunds', 'cash_refunds', 'real'), f('cashExpenses', 'cash_expenses', 'real'),
      f('cashReceipts', 'cash_receipts', 'real'), f('variance', 'variance', 'real'),
      f('branchId', 'branch_id', 'text'),
    ],
  },
};

// Single-row settings table (id = 1)
const SETTINGS_SPEC = {
  table: 'settings',
  fields: [
    f('restaurantNameEn', 'restaurant_name_en', 'text'), f('restaurantNameAr', 'restaurant_name_ar', 'text'),
    f('branchNameAr', 'branch_name_ar', 'text'), f('taxId', 'tax_id', 'text'), f('addressAr', 'address_ar', 'text'),
    f('phone', 'phone', 'text'), f('taxRate', 'tax_rate', 'real'), f('serviceRate', 'service_rate', 'real'),
    f('currencyEn', 'currency_en', 'text'), f('currencyAr', 'currency_ar', 'text'), f('countryCode', 'country_code', 'text'), f('printerName', 'printer_name', 'text'),
    f('printFormat', 'print_format', 'text'), f('autoBackup', 'auto_backup', 'bool'),
    f('defaultAutoPrint', 'default_auto_print', 'bool'), f('defaultCompactView', 'default_compact_view', 'bool'),
    f('adminUsername', 'admin_username', 'text'),
    // Opaque credential string owned by the auth layer (must already be a hash; never plaintext).
    f('adminPassword', 'admin_password_hash', 'text'),
    f('salesWarehouseId', 'sales_warehouse_id', 'text'), f('allowNegativeStock', 'allow_negative_stock', 'bool'),
    f('scaleBarcode', 'scale_barcode', 'json'), f('receiptFooter', 'receipt_footer', 'text'),
  ],
};

function encode(type, v) {
  if (v === undefined || v === null) return null;
  switch (type) {
    case 'text': return String(v);
    case 'real': { const n = Number(v); return Number.isFinite(n) ? n : null; }
    case 'int': { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : null; }
    case 'bool': return v ? 1 : 0;
    case 'json': return JSON.stringify(v);
    default: throw new Error(`Unknown field type ${type}`);
  }
}

function decode(type, v) {
  if (v === null || v === undefined) return undefined;
  switch (type) {
    case 'bool': return v === 1 || v === true || v === '1';
    case 'json': try { return JSON.parse(v); } catch { return undefined; }
    default: return v;
  }
}

function cloneDef(d) { return d === undefined ? undefined : JSON.parse(JSON.stringify(d)); }

/** entity -> { column: sqlValue } (without sort_order) */
function toRow(spec, entity) {
  const row = {};
  for (const fd of spec.fields) row[fd.col] = encode(fd.type, entity[fd.field]);
  return row;
}

/** { column: sqlValue } -> entity. NULL columns are omitted (or filled from `def`). */
function fromRow(spec, row) {
  const entity = {};
  for (const fd of spec.fields) {
    const v = decode(fd.type, row[fd.col]);
    if (v !== undefined) entity[fd.field] = v;
    else if (fd.def !== undefined) entity[fd.field] = cloneDef(fd.def);
  }
  return entity;
}

module.exports = { ENTITIES, SETTINGS_SPEC, toRow, fromRow, encode, decode };

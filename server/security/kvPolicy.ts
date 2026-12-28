// Extra rules for the shared financial documents kept as key/value: the journal and the cancelled-invoice log are
// not for front-line staff, and only the owner or an accountant may wipe or rewrite them.
import type { TenantPrincipal } from '../auth/service';
import { can } from '../../core/permissions/engine';

/** Viewing any of these is enough to need the books on screen. */
const LEDGER_VIEWERS = [
  'chart_of_accounts', 'journal_entries', 'general_ledger', 'cost_centers', 'fixed_assets', 'trial_balance', 'balance_sheet',
  'income_statement', 'accounting_periods', 'accounting', 'reports', 'monthly_profits', 'daily_journal', 'treasury', 'cash',
  'bank_statements', 'reconciliation', 'transfers', 'checks', 'installments', 'customer_accounts', 'supplier_accounts',
  'customer_receipts', 'supplier_payments', 'payroll', 'loans', 'deleted_invoices', 'invoice_reports',
];
/** Roles that reverse documents post against existing entries. */
const REVERSERS = ['sales_returns', 'purchase_returns', 'purchase_invoices'];

const booksUser = (p: TenantPrincipal) => p.permissions.superuser
  || LEDGER_VIEWERS.some((r) => can(p.permissions, r, 'view'))
  || REVERSERS.some((r) => (['create', 'void'] as const).some((a) => can(p.permissions, r, a)));

/** invoice_counters stay readable: every till numbers its invoices from them. */
export function canReadFinancialKv(p: TenantPrincipal, key: string): boolean {
  return key === 'invoice_counters' || booksUser(p);
}

export function canRemoveKv(p: TenantPrincipal, key: string): boolean {
  if (p.permissions.superuser) return true;
  if (key === 'invoice_counters') return false; // reusing invoice numbers is never a staff action
  if (key === 'journal_entries' || key === 'journal_entries_legacy' || key === 'deleted_invoices') {
    return can(p.permissions, 'journal_entries', 'delete');
  }
  return true;
}

/** For these users an entry already logged wins over the one they send (they may only append). */
export function keepExistingEntries(p: TenantPrincipal, key: string): boolean {
  return key === 'deleted_invoices' && !p.permissions.superuser && !can(p.permissions, 'deleted_invoices', 'delete')
    && !can(p.permissions, 'journal_entries', 'delete');
}

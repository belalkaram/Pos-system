// Pure helpers for the role permission matrix (unit-tested). The server re-validates and blocks escalation;
// these only keep the editor state consistent.
import type { Action, FieldAccess, Scope } from '../../core/permissions/engine';
import type { RoleFieldRule, RoleGrant } from './adminApi';

export const SCOPE_LABELS: Record<Scope, string> = { own: 'سجلاته فقط', branch: 'فرعه', all: 'الكل' };
export const ACTION_LABELS: Record<string, string> = {
  view: 'عرض', create: 'إضافة', update: 'تعديل', delete: 'حذف', approve: 'اعتماد', export: 'تصدير', print: 'طباعة', manage: 'إدارة',
  void: 'إلغاء', refund: 'استرداد', discount: 'خصم', price_override: 'تعديل السعر',
};
export const FIELD_ACCESS_LABELS: Record<FieldAccess, string> = { write: 'تعديل', read: 'عرض فقط', hidden: 'مخفي' };

export const hasGrant = (grants: readonly RoleGrant[], resource: string, action: Action) =>
  grants.some((g) => g.resource === resource && g.action === action);

/** Scope used for a resource: the one already on its grants, else 'all'. */
export const scopeOf = (grants: readonly RoleGrant[], resource: string): Scope =>
  grants.find((g) => g.resource === resource)?.scope ?? 'all';

/**
 * Turn one action on/off. Turning on any action also turns on `view` (an edit without view is useless);
 * turning `view` off removes every action of that resource.
 */
export function toggleGrant(grants: readonly RoleGrant[], resource: string, action: Action, on: boolean, available: readonly Action[]): RoleGrant[] {
  const scope = scopeOf(grants, resource);
  const others = grants.filter((g) => g.resource !== resource);
  let mine = new Set(grants.filter((g) => g.resource === resource).map((g) => g.action));
  if (on) {
    mine.add(action);
    if (available.includes('view')) mine.add('view');
  } else if (action === 'view') {
    mine = new Set();
  } else {
    mine.delete(action);
  }
  return [...others, ...available.filter((a) => mine.has(a)).map((a) => ({ resource, action: a, scope }))];
}

export function setAllActions(grants: readonly RoleGrant[], resource: string, available: readonly Action[], on: boolean): RoleGrant[] {
  const scope = scopeOf(grants, resource);
  const others = grants.filter((g) => g.resource !== resource);
  return on ? [...others, ...available.map((a) => ({ resource, action: a, scope }))] : others;
}

export function setScope(grants: readonly RoleGrant[], resource: string, scope: Scope): RoleGrant[] {
  return grants.map((g) => (g.resource === resource ? { ...g, scope } : g));
}

/** Field rules: 'write' is the default (no rule) — storing it is redundant, so it is removed. */
export function setFieldRule(rules: readonly RoleFieldRule[], resource: string, field: string, access: FieldAccess): RoleFieldRule[] {
  const rest = rules.filter((r) => !(r.resource === resource && r.field === field));
  return access === 'write' ? rest : [...rest, { resource, field, access }];
}

export const fieldRuleOf = (rules: readonly RoleFieldRule[], resource: string, field: string): FieldAccess =>
  rules.find((r) => r.resource === resource && r.field === field)?.access ?? 'write';

/** Drop grants/rules for resources not in the catalog (e.g. a module disabled after the role was made). */
export function pruneToCatalog<T extends { resource: string }>(items: readonly T[], resources: ReadonlySet<string>): T[] {
  return items.filter((i) => resources.has(i.resource));
}

/** Role slug from an English name: lowercase, a-z0-9_, 2..41 chars. */
export function slugify(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 41);
  return /^[a-z]/.test(s) ? s : `role_${s}`.slice(0, 41);
}

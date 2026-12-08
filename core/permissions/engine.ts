// Permission engine — pure, shared by renderer, Electron main and (later) the API server.
// Model: resource:action [@scope] + per-field access. The UI uses it to hide; the backend uses
// the SAME functions to enforce.

export const ACTIONS = [
  'view', 'create', 'update', 'delete', 'export', 'print',
  'approve', 'void', 'refund', 'discount', 'price_override', 'manage',
] as const;
export type Action = (typeof ACTIONS)[number];

/** own < branch < all */
export type Scope = 'own' | 'branch' | 'all';
const SCOPE_RANK: Record<Scope, number> = { own: 1, branch: 2, all: 3 };

export type FieldAccess = 'hidden' | 'read' | 'write';
const FIELD_RANK: Record<FieldAccess, number> = { hidden: 0, read: 1, write: 2 };

export const WILDCARD = '*';

export interface Grant {
  /** resource id or '*' */
  resource: string;
  /** action or '*' */
  action: Action | typeof WILDCARD;
  /** default 'all' */
  scope?: Scope;
}

export interface FieldRule {
  resource: string;
  field: string;
  access: FieldAccess;
}

export interface RoleDefinition {
  slug: string;
  nameAr: string;
  nameEn: string;
  /** System templates cannot be deleted (but tenants may copy them). */
  isSystem?: boolean;
  /** Full access inside the tenant (owner). Never platform-level. */
  superuser?: boolean;
  grants: Grant[];
  fieldRules?: FieldRule[];
}

/** Compiled, serialisable permission set (safe to send over IPC / JSON). */
export interface PermissionSet {
  superuser: boolean;
  /** key `${resource}:${action}` (either side may be '*') -> widest scope */
  grants: Record<string, Scope>;
  /** key `${resource}.${field}` -> effective access (already merged across roles) */
  fields: Record<string, FieldAccess>;
}

export const EMPTY_PERMISSIONS: PermissionSet = Object.freeze({ superuser: false, grants: {}, fields: {} }) as PermissionSet;

const gkey = (resource: string, action: string) => `${resource}:${action}`;
const fkey = (resource: string, field: string) => `${resource}.${field}`;

function widerScope(a: Scope | undefined, b: Scope): Scope {
  return !a || SCOPE_RANK[b] > SCOPE_RANK[a] ? b : a;
}

function compileOne(role: RoleDefinition): PermissionSet {
  const grants: Record<string, Scope> = {};
  for (const g of role.grants) {
    if (!g || typeof g.resource !== 'string' || typeof g.action !== 'string') continue;
    const k = gkey(g.resource, g.action);
    grants[k] = widerScope(grants[k], g.scope ?? 'all');
  }
  const fields: Record<string, FieldAccess> = {};
  for (const r of role.fieldRules ?? []) fields[fkey(r.resource, r.field)] = r.access;
  return { superuser: !!role.superuser, grants, fields };
}

/** Lookup with wildcards: exact, resource:*, *:action, *:* — widest scope wins. */
export function scopeOf(set: PermissionSet, resource: string, action: Action): Scope | null {
  if (set.superuser) return 'all';
  let best: Scope | undefined;
  for (const k of [gkey(resource, action), gkey(resource, WILDCARD), gkey(WILDCARD, action), gkey(WILDCARD, WILDCARD)]) {
    const s = set.grants[k];
    if (s) best = widerScope(best, s);
  }
  return best ?? null;
}

export interface RecordContext {
  /** the acting user */
  userId?: string;
  /** branches the acting user belongs to */
  userBranchIds?: readonly string[];
  /** owner (creator / assigned user) of the record */
  ownerId?: string | null;
  /** branch of the record */
  branchId?: string | null;
}

/**
 * Is the action allowed? Without `ctx` it answers "on at least some records".
 * With `ctx` the scope is enforced: own → ownerId === userId, branch → branch membership.
 */
export function can(set: PermissionSet, resource: string, action: Action, ctx?: RecordContext): boolean {
  const scope = scopeOf(set, resource, action);
  if (!scope) return false;
  if (!ctx || scope === 'all') return true;
  if (scope === 'branch') {
    return !!ctx.branchId && !!ctx.userBranchIds?.includes(ctx.branchId);
  }
  // own
  return !!ctx.userId && !!ctx.ownerId && ctx.ownerId === ctx.userId;
}

/** Access for one role's compiled set (explicit rule, else derived from actions). */
function fieldAccessOne(set: PermissionSet, resource: string, field: string): FieldAccess {
  if (set.superuser) return 'write';
  const explicit = set.fields[fkey(resource, field)] ?? set.fields[fkey(resource, WILDCARD)];
  const derived: FieldAccess = (scopeOf(set, resource, 'update') || scopeOf(set, resource, 'create'))
    ? 'write' : scopeOf(set, resource, 'view') ? 'read' : 'hidden';
  if (!explicit) return derived;
  // an explicit rule can only restrict what the actions allow, never widen it
  return FIELD_RANK[explicit] <= FIELD_RANK[derived] ? explicit : derived;
}

/**
 * Merge several roles. Union semantics: the most permissive role wins per action and per field.
 */
export function compilePermissions(roles: readonly RoleDefinition[]): PermissionSet {
  const compiled = roles.map(compileOne);
  const out: PermissionSet = { superuser: compiled.some((c) => c.superuser), grants: {}, fields: {} };
  if (out.superuser) return out;
  for (const c of compiled) {
    for (const [k, s] of Object.entries(c.grants)) out.grants[k] = widerScope(out.grants[k], s);
  }
  // Field keys mentioned anywhere: effective = max over roles of that role's own effective access.
  const keys = new Set(compiled.flatMap((c) => Object.keys(c.fields)));
  for (const k of keys) {
    const dot = k.lastIndexOf('.');
    const resource = k.slice(0, dot), field = k.slice(dot + 1);
    let best: FieldAccess = 'hidden';
    for (const c of compiled) {
      const a = fieldAccessOne(c, resource, field);
      if (FIELD_RANK[a] > FIELD_RANK[best]) best = a;
    }
    out.fields[k] = best;
  }
  return out;
}

export function fieldAccess(set: PermissionSet, resource: string, field: string): FieldAccess {
  return fieldAccessOne(set, resource, field);
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Remove fields the user may not see (use on every read that leaves the trusted layer). */
export function projectRecord<T extends Record<string, unknown>>(set: PermissionSet, resource: string, record: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (fieldAccess(set, resource, k) !== 'hidden') out[k] = v;
  }
  return out as Partial<T>;
}

export interface WriteGuardResult {
  ok: boolean;
  /** input with only writable fields */
  data: Record<string, unknown>;
  /** fields the caller tried to set without write access */
  deniedFields: string[];
  code?: 'FORBIDDEN';
}

/**
 * Check a create/update request: action permission (with scope) + field-level write access.
 * `protectedFields` (id, tenantId, audit columns, balances…) can never be written by a request,
 * which blocks mass-assignment even for superusers.
 */
export function guardWrite(
  set: PermissionSet,
  resource: string,
  action: Extract<Action, 'create' | 'update'>,
  input: Record<string, unknown>,
  opts: { ctx?: RecordContext; protectedFields?: readonly string[] } = {},
): WriteGuardResult {
  if (!can(set, resource, action, opts.ctx)) return { ok: false, data: {}, deniedFields: [], code: 'FORBIDDEN' };
  const protectedSet = new Set(opts.protectedFields ?? []);
  const data: Record<string, unknown> = {};
  const deniedFields: string[] = [];
  for (const [k, v] of Object.entries(input ?? {})) {
    if (FORBIDDEN_KEYS.has(k) || protectedSet.has(k) || fieldAccess(set, resource, k) !== 'write') {
      deniedFields.push(k);
      continue;
    }
    data[k] = v;
  }
  return { ok: true, data, deniedFields };
}

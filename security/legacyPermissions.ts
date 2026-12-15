// TEMPORARY bridge (until R2 stores roles in SQLite): maps the 5 hard-coded roles onto the new
// permission engine so the app keeps exactly today's access rules (proved by tests/platform-tenancy-nav.test.ts).
import { compilePermissions, type PermissionSet, type RoleDefinition } from '../core/permissions/engine';
import { CAPABILITIES, MODULES } from '../core/modules/registry';
import { effectiveModules, type TenantConfig } from '../core/tenancy/tenancy';
import type { AccessContext } from '../core/modules/navigation';
import { ROUTE_GROUPS, type Role } from './routeGuard';

/** The single-tenant desktop install: a restaurant with every module it uses today. */
export const LEGACY_TENANT: TenantConfig = {
  id: 'local',
  vertical: 'restaurant',
  planId: 'enterprise',
  status: 'active',
  moduleOverrides: { enable: ['sales-team', 'mobile-sales', 'expiry'] },
};

const LEGACY_NAMES: Record<Role, [string, string]> = {
  admin: ['مدير النظام', 'Admin'], manager: ['مدير', 'Manager'], accountant: ['محاسب', 'Accountant'],
  cashier: ['كاشير', 'Cashier'], chef: ['شيف', 'Chef'],
};

export function legacyRoleDefinition(role: Role): RoleDefinition {
  const groups = new Set(Object.entries(ROUTE_GROUPS).filter(([, roles]) => (roles as readonly string[]).includes(role)).map(([g]) => g));
  const grants = MODULES
    .filter((m) => m.legacyGroup && groups.has(m.legacyGroup))
    .flatMap((m) => m.resources.flatMap((res) => res.actions.map((action) => ({ resource: res.id, action }))));
  const [nameAr, nameEn] = LEGACY_NAMES[role];
  return { slug: `legacy_${role}`, nameAr, nameEn, isSystem: true, grants };
}

const cache = new Map<Role, PermissionSet>();
export function legacyPermissions(role: Role | null | undefined): PermissionSet {
  if (!role) return { superuser: false, grants: {}, fields: {} };
  let set = cache.get(role);
  if (!set) { set = compilePermissions([legacyRoleDefinition(role)]); cache.set(role, set); }
  return set;
}

let legacyModules: ReadonlySet<string> | null = null;
const legacyDisabledPages: ReadonlySet<string> = new Set();
const legacyCapabilities: ReadonlySet<string> = new Set(CAPABILITIES.map((c) => c.id));
export function legacyAccessContext(role: Role | null | undefined): AccessContext {
  legacyModules ??= effectiveModules(LEGACY_TENANT);
  return {
    permissions: legacyPermissions(role),
    modules: legacyModules,
    disabledPages: legacyDisabledPages,
    capabilities: legacyCapabilities,
  };
}

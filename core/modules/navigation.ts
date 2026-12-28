// Route access + sidebar generation from the module registry, the tenant's modules and the user's permissions.
import { can, type PermissionSet } from '../permissions/engine';
import { MODULES, MODULE_BY_ID, NAV_GROUPS, findPage, type ModuleManifest, type NavGroupId, type PageDef } from './registry';

export interface AccessContext {
  permissions: PermissionSet;
  /** modules enabled for the tenant (see core/tenancy effectiveModules) */
  modules: ReadonlySet<string>;
  /** page ids disabled for the tenant (see core/tenancy effectiveFeatures) */
  disabledPages?: ReadonlySet<string>;
  /** in-page capabilities enabled for the tenant */
  capabilities?: ReadonlySet<string>;
  /** true only for the store owner (never implied by role/superuser) */
  isOwner?: boolean;
}

/** Unknown paths are denied (secure default). Platform pages need no tenant module, only the permission. */
export function canAccessPath(ctx: AccessContext, pathname: string): boolean {
  const page = findPage(pathname);
  if (!page) return false;
  const mod = MODULE_BY_ID.get(page.moduleId);
  if (!mod) return false;
  if (!mod.platform && !ctx.modules.has(mod.id)) return false;
  if (!mod.platform && ctx.disabledPages) {
    if (ctx.disabledPages.has(page.id)) return false;
    if (page.aliasOf && ctx.disabledPages.has(page.aliasOf)) return false;
  }
  if (page.ownerOnly) return ctx.isOwner === true;
  if (page.resource === null) return true;
  return can(ctx.permissions, page.resource, 'view');
}

/** Whether a tenant capability is enabled (defaults to true when capabilities set is omitted, e.g. legacy desktop). */
export function hasCapability(ctx: AccessContext, capId: string): boolean {
  if (!ctx.capabilities) return true;
  return ctx.capabilities.has(capId);
}

export interface NavModule {
  id: string;
  labelAr: string;
  labelEn: string;
  pages: PageDef[];
}

export interface NavGroup {
  id: NavGroupId;
  labelAr: string;
  labelEn: string;
  modules: NavModule[];
}

/** Sidebar tree: only enabled, active, tenant-level modules with at least one visible page. */
export function buildNavigation(ctx: AccessContext, modules: readonly ModuleManifest[] = MODULES): NavGroup[] {
  const groups = new Map<NavGroupId, NavGroup>();
  for (const m of modules) {
    if (m.platform || m.status === 'planned' || !ctx.modules.has(m.id)) continue;
    const pages = m.pages.filter((pg) => !pg.hidden && canAccessPath(ctx, pg.path));
    if (!pages.length) continue;
    const g = groups.get(m.group) ?? { id: m.group, labelAr: NAV_GROUPS[m.group].labelAr, labelEn: NAV_GROUPS[m.group].labelEn, modules: [] };
    g.modules.push({ id: m.id, labelAr: m.labelAr, labelEn: m.labelEn, pages });
    groups.set(m.group, g);
  }
  return [...groups.values()].sort((a, b) => NAV_GROUPS[a.id].order - NAV_GROUPS[b.id].order);
}

/** First page the user may open — used as a "home" redirect when "/" is not allowed. */
export function firstAccessiblePath(ctx: AccessContext): string | null {
  for (const g of buildNavigation(ctx)) {
    for (const m of g.modules) {
      const pg = m.pages.find((p) => p.resource !== null);
      if (pg) return pg.path;
    }
  }
  return null;
}

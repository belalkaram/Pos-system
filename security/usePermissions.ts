// React access point for permissions.
// Web (API server): the compiled PermissionSet + enabled modules come from /api/me — the same data the
// server enforces with. Desktop (Electron, until R9): derived from the legacy role (proved equivalent by tests).
import { useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { can, fieldAccess, type Action, type FieldAccess } from '../core/permissions/engine';
import { buildNavigation, canAccessPath, firstAccessiblePath, hasCapability, type AccessContext, type NavGroup } from '../core/modules/navigation';
import { PAGE_BY_ID, findPage } from '../core/modules/registry';
import { legacyAccessContext } from './legacyPermissions';
import type { AuthSession } from './authClient';
import type { UserRole } from '../types';

export interface UsePermissions {
  can: (resource: string, action?: Action) => boolean;
  fieldAccess: (resource: string, field: string) => FieldAccess;
  canAccessPath: (path: string) => boolean;
  navigation: NavGroup[];
  accessContext: AccessContext;
  hasModule: (moduleId: string) => boolean;
  hasPage: (pageId: string) => boolean;
  hasCapability: (capId: string) => boolean;
  isPageDisabledForTenant: (path: string) => boolean;
  /** where to send the user when a page is not allowed */
  homePath: string;
}

export function accessContextFor(role: UserRole | null, access: AuthSession['access'] | null | undefined): AccessContext {
  if (access) {
    return {
      permissions: access.permissions,
      modules: new Set(access.modules),
      disabledPages: access.disabledPages ? new Set(access.disabledPages) : undefined,
      capabilities: access.capabilities ? new Set(access.capabilities) : undefined,
      isOwner: access.isOwner === true,
    };
  }
  return legacyAccessContext(role);
}

/** Landing page: dashboard for managers, the till for cashiers, the kitchen screen for kitchen staff. */
export function homePathFor(ctx: AccessContext): string {
  for (const path of ['/', '/pos', '/pos/kitchen']) if (canAccessPath(ctx, path)) return path;
  return firstAccessiblePath(ctx) ?? '/';
}

export function usePermissions(): UsePermissions {
  const { userRole, access } = useAuth();
  return useMemo(() => {
    const ctx = accessContextFor(userRole, access);
    return {
      can: (resource, action = 'view') => can(ctx.permissions, resource, action),
      fieldAccess: (resource, field) => fieldAccess(ctx.permissions, resource, field),
      canAccessPath: (path) => canAccessPath(ctx, path),
      navigation: buildNavigation(ctx),
      accessContext: ctx,
      hasModule: (id) => ctx.modules.has(id),
      hasPage: (pageId) => {
        const pg = PAGE_BY_ID.get(pageId);
        if (!pg || !ctx.modules.has(pg.moduleId)) return false;
        if (ctx.disabledPages?.has(pageId)) return false;
        if (pg.aliasOf && ctx.disabledPages?.has(pg.aliasOf)) return false;
        return true;
      },
      hasCapability: (capId) => hasCapability(ctx, capId),
      isPageDisabledForTenant: (path) => {
        const pg = findPage(path);
        if (!pg) return false;
        if (!ctx.modules.has(pg.moduleId)) return true;
        if (ctx.disabledPages?.has(pg.id)) return true;
        if (pg.aliasOf && ctx.disabledPages?.has(pg.aliasOf)) return true;
        return false;
      },
      homePath: homePathFor(ctx),
    };
  }, [userRole, access]);
}

// React access point for permissions.
// Web (API server): the compiled PermissionSet + enabled modules come from /api/me — the same data the
// server enforces with. Desktop (Electron, until R9): derived from the legacy role (proved equivalent by tests).
import { useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { can, fieldAccess, type Action, type FieldAccess } from '../core/permissions/engine';
import { buildNavigation, canAccessPath, firstAccessiblePath, type AccessContext, type NavGroup } from '../core/modules/navigation';
import { legacyAccessContext } from './legacyPermissions';
import type { AuthSession } from './authClient';
import type { UserRole } from '../types';

export interface UsePermissions {
  can: (resource: string, action?: Action) => boolean;
  fieldAccess: (resource: string, field: string) => FieldAccess;
  canAccessPath: (path: string) => boolean;
  navigation: NavGroup[];
  hasModule: (moduleId: string) => boolean;
  /** where to send the user when a page is not allowed */
  homePath: string;
}

export function accessContextFor(role: UserRole | null, access: AuthSession['access'] | null | undefined): AccessContext {
  if (access) return { permissions: access.permissions, modules: new Set(access.modules) };
  return legacyAccessContext(role);
}

/** Landing page: dashboard for managers, the till for cashiers, the kitchen screen for kitchen staff. */
export function homePathFor(ctx: AccessContext): string {
  for (const path of ['/', '/pos', '/pos/kitchen']) if (canAccessPath(ctx, path)) return path;
  return firstAccessiblePath(ctx) ?? '/login';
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
      hasModule: (id) => ctx.modules.has(id),
      homePath: homePathFor(ctx),
    };
  }, [userRole, access]);
}

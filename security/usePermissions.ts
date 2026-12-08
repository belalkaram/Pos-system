// React access point for permissions. Today it derives them from the legacy role (main-process session);
// in R2 the session will carry a compiled PermissionSet and only this file changes.
import { useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { can, fieldAccess, type Action, type FieldAccess } from '../core/permissions/engine';
import { buildNavigation, canAccessPath, type NavGroup } from '../core/modules/navigation';
import { legacyAccessContext } from './legacyPermissions';

export interface UsePermissions {
  can: (resource: string, action?: Action) => boolean;
  fieldAccess: (resource: string, field: string) => FieldAccess;
  canAccessPath: (path: string) => boolean;
  navigation: NavGroup[];
  hasModule: (moduleId: string) => boolean;
}

export function usePermissions(): UsePermissions {
  const { userRole } = useAuth();
  return useMemo(() => {
    const ctx = legacyAccessContext(userRole);
    return {
      can: (resource, action = 'view') => can(ctx.permissions, resource, action),
      fieldAccess: (resource, field) => fieldAccess(ctx.permissions, resource, field),
      canAccessPath: (path) => canAccessPath(ctx, path),
      navigation: buildNavigation(ctx),
      hasModule: (id) => ctx.modules.has(id),
    };
  }, [userRole]);
}

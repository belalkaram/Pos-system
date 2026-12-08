// Typed client for the tenant administration API (/api/admin/*). Server enforces every rule;
// these types only describe the responses.
import { api } from './apiClient';
import type { Action, FieldAccess, Scope } from '../../core/permissions/engine';

export interface CatalogResource { id: string; labelAr: string; labelEn: string; actions: Action[]; fields: { name: string; labelAr: string; labelEn: string }[] }
export interface CatalogModule { id: string; labelAr: string; labelEn: string; group: string; groupLabelAr?: string; resources: CatalogResource[] }
export interface RoleGrant { resource: string; action: Action; scope: Scope }
export interface RoleFieldRule { resource: string; field: string; access: FieldAccess }
export interface AdminRole { id: string; slug: string; nameAr: string; nameEn: string; isSystem: boolean; superuser: boolean; users: number; grants: RoleGrant[]; fieldRules: RoleFieldRule[] }
export interface AdminUser {
  id: string; username: string; displayName: string; email: string | null; isOwner: boolean; isActive: boolean;
  mustChangePassword: boolean; locked: boolean; lastLoginAt: string | null; createdAt: string | null; roles: string[]; branchIds: string[];
}
export interface AdminBranch { id: string; code: string; name: string; isActive: boolean }
export interface AuditEntry { id: number; at: string; user_id: string | null; display_name: string | null; action: string; resource: string | null; record_id: string | null; changes: unknown; ip: string | null }

const data = <T>(p: Promise<{ data: T }>) => p.then((r) => r.data);

export const adminApi = {
  catalog: () => data<CatalogModule[]>(api('GET', '/api/admin/catalog')),
  users: () => data<AdminUser[]>(api('GET', '/api/admin/users')),
  createUser: (body: { username: string; displayName: string; email?: string | null; password: string; roles: string[]; branchIds: string[]; mustChangePassword?: boolean }) =>
    data<AdminUser>(api('POST', '/api/admin/users', body)),
  updateUser: (id: string, body: Partial<Pick<AdminUser, 'displayName' | 'email' | 'isActive' | 'roles' | 'branchIds'>>) =>
    data<AdminUser>(api('PATCH', `/api/admin/users/${encodeURIComponent(id)}`, body)),
  resetPassword: (id: string, password: string) => api('POST', `/api/admin/users/${encodeURIComponent(id)}/password`, { password }),
  roles: () => data<AdminRole[]>(api('GET', '/api/admin/roles')),
  createRole: (body: { slug: string; nameAr: string; nameEn: string; grants: RoleGrant[]; fieldRules: RoleFieldRule[] }) => data<AdminRole>(api('POST', '/api/admin/roles', body)),
  updateRole: (id: string, body: { nameAr?: string; nameEn?: string; grants?: RoleGrant[]; fieldRules?: RoleFieldRule[] }) =>
    data<AdminRole>(api('PUT', `/api/admin/roles/${encodeURIComponent(id)}`, body)),
  deleteRole: (id: string) => api('DELETE', `/api/admin/roles/${encodeURIComponent(id)}`),
  branches: () => data<AdminBranch[]>(api('GET', '/api/admin/branches')),
  createBranch: (body: { code: string; name: string }) => data<AdminBranch>(api('POST', '/api/admin/branches', body)),
  updateBranch: (id: string, body: { name?: string; isActive?: boolean }) => data<AdminBranch>(api('PATCH', `/api/admin/branches/${encodeURIComponent(id)}`, body)),
  audit: (before?: number) => data<AuditEntry[]>(api('GET', `/api/admin/audit?limit=50${before ? `&before=${before}` : ''}`)),
};

// Typed client for the Super Admin API (/api/platform/*). Separate cookie (erp_platform) from tenant sessions.
import { api } from './apiClient';
import type { Vertical } from '../../core/modules/registry';
import type { FeatureChange } from '../../core/tenancy/tenancy';

export type TenantStatus = 'provisioning' | 'trial' | 'active' | 'past_due' | 'suspended' | 'cancelled' | 'failed';
export interface PlatformPlan { id: string; nameAr: string; nameEn: string; modules: string[] | 'all'; limits: { maxUsers: number; maxBranches: number; maxDevices: number; maxItems: number } }
export interface PlatformVertical { id: Vertical; labelAr: string; labelEn: string; posMode: string; defaultModules: string[]; tenants: Partial<Record<TenantStatus, number>>; plans: PlatformPlan[] }
export interface TenantListItem {
  id: string; slug: string; name: string; vertical: Vertical; status: TenantStatus; planId: string; trialEndsAt: string | null; createdAt: string | null;
  database: { name: string | null; status: string | null; schemaVersion: string | null };
}
export interface TenantOwnerAccount {
  username: string; displayName: string; email: string | null; isActive: boolean; mustChangePassword: boolean; locked: boolean; lastLoginAt: string | null;
}
export interface TenantDatabaseInfo {
  name: string | null; status: string | null; schemaVersion: string | null; serverKey: string | null; lastError: string | null;
}
export interface TenantDetail {
  id: string; slug: string; name: string; vertical: Vertical; status: TenantStatus; planId: string; trialEndsAt: string | null; ownerName: string | null;
  ownerEmail: string | null; ownerUsername?: string | null; ownerAccount?: TenantOwnerAccount | null; database?: TenantDatabaseInfo | null;
  phone: string | null; suspendedReason: string | null; createdAt: string | null; modules: string[]; moduleOverrides: { enable?: string[]; disable?: string[] };
  features?: { disabledPages: string[]; capabilities: string[]; overrides: Record<string, { enabled: boolean; reason: string | null }>; reasons?: Record<string, string> };
}
export interface PlatformAdmin { id: string; email: string; name: string; isActive: boolean; locked: boolean; lastLoginAt: string | null; createdAt: string | null; twoFactor?: boolean }
export interface TenantUsage { users: number; branches: number; lastActivityAt: string | null; databaseBytes: number | null; records: Record<'orders' | 'menuItems' | 'customers' | 'suppliers' | 'inventory' | 'purchases', number> }
export interface PlatformAuditRow { id: string | number; at: string; admin_id: string | null; admin_name?: string | null; admin_email?: string | null; action: string; entity: string | null; entity_id: string | null; meta: unknown; ip: string | null }
export interface CreateTenantInput {
  vertical: Vertical; slug: string; name: string; planId: string; status: 'trial' | 'active'; trialDays?: number; phone?: string;
  owner: { username: string; displayName: string; email?: string; password: string };
}

const data = <T>(p: Promise<{ data: T }>) => p.then((r) => r.data);
const q = (o: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();
  return s ? `?${s}` : '';
};

export const platformApi = {
  login: (email: string, password: string, code?: string) => api('POST', '/api/platform/auth/login', code ? { email, password, code } : { email, password }),
  logout: () => api('POST', '/api/platform/auth/logout'),
  me: () => api<{ admin: { adminId: string; email?: string; name?: string } }>('GET', '/api/platform/me'),
  verticals: () => data<PlatformVertical[]>(api('GET', '/api/platform/verticals')),
  tenants: (f: { vertical?: string; status?: string; q?: string }) => data<TenantListItem[]>(api('GET', `/api/platform/tenants${q(f)}`)),
  tenant: (id: string) => data<TenantDetail>(api('GET', `/api/platform/tenants/${encodeURIComponent(id)}`)),
  createTenant: (body: CreateTenantInput) => data<TenantDetail>(api('POST', '/api/platform/tenants', body)),
  setStatus: (id: string, status: 'active' | 'suspended' | 'cancelled', reason?: string) => api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/status`, { status, reason }),
  setModules: (id: string, modules: Record<string, boolean | null>) => data<unknown>(api('PUT', `/api/platform/tenants/${encodeURIComponent(id)}/modules`, { modules })),
  featureCatalog: () => data<{ groups: unknown; modules: unknown[]; capabilities: unknown[] }>(api('GET', '/api/platform/catalog/features')),
  previewFeatures: (id: string, changes: FeatureChange[]) =>
    data<unknown>(api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/features/preview`, { changes })),
  saveFeatures: (id: string, changes: FeatureChange[], acceptCascades: boolean) =>
    data<TenantDetail>(api('PUT', `/api/platform/tenants/${encodeURIComponent(id)}/features`, { changes, acceptCascades })),
  setPlan: (id: string, planId: string) => api('PUT', `/api/platform/tenants/${encodeURIComponent(id)}/plan`, { planId }),
  retryProvisioning: (id: string) => api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/retry-provisioning`),
  audit: () => data<PlatformAuditRow[]>(api('GET', '/api/platform/audit?limit=200')),
  updateTenant: (id: string, body: { name?: string; phone?: string | null; ownerName?: string | null; ownerEmail?: string | null; ownerUsername?: string }) => api('PATCH', `/api/platform/tenants/${encodeURIComponent(id)}`, body),
  usage: (id: string) => data<TenantUsage>(api('GET', `/api/platform/tenants/${encodeURIComponent(id)}/usage`)),
  resetOwnerPassword: (id: string, password: string) => data<{ username: string }>(api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/owner-password`, { password })),
  extendTrial: (id: string, days: number) => data<{ trialEndsAt: string }>(api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/extend-trial`, { days })),
  backups: (id: string) => data<{ enabled: boolean; runs: { run: string; at: string; bytes: number; sha256: string }[] }>(api('GET', `/api/platform/tenants/${encodeURIComponent(id)}/backups`)),
  backupNow: (id: string) => data<{ run: string; bytes: number }>(api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/backups`)),
  admins: () => data<PlatformAdmin[]>(api('GET', '/api/platform/admins')),
  addAdmin: (body: { email: string; name: string; password: string }) => data<PlatformAdmin>(api('POST', '/api/platform/admins', body)),
  setAdminActive: (id: string, isActive: boolean) => api('PATCH', `/api/platform/admins/${encodeURIComponent(id)}`, { isActive }),
  changePassword: (oldPassword: string, newPassword: string) => api('POST', '/api/platform/me/password', { oldPassword, newPassword }),
  twoFactor: () => data<{ enabled: boolean; recoveryCodesLeft: number }>(api('GET', '/api/platform/me/2fa')),
  twoFactorSetup: () => data<{ secret: string; otpauthUrl: string }>(api('POST', '/api/platform/me/2fa/setup')),
  twoFactorEnable: (code: string) => data<{ recoveryCodes: string[] }>(api('POST', '/api/platform/me/2fa/enable', { code })),
  twoFactorDisable: (password: string, code: string) => api('POST', '/api/platform/me/2fa/disable', { password, code }),
  resetAdminTwoFactor: (id: string) => api('POST', `/api/platform/admins/${encodeURIComponent(id)}/reset-2fa`),
};

export const STATUS_LABELS: Record<TenantStatus, { label: string; cls: string }> = {
  provisioning: { label: 'قيد التجهيز', cls: 'bg-blue-500/10 text-blue-400' },
  trial: { label: 'تجربة', cls: 'bg-amber-500/10 text-amber-500' },
  active: { label: 'نشط', cls: 'bg-green-500/10 text-green-500' },
  past_due: { label: 'متأخر السداد', cls: 'bg-orange-500/10 text-orange-400' },
  suspended: { label: 'موقوف', cls: 'bg-red-500/10 text-red-400' },
  cancelled: { label: 'ملغي', cls: 'bg-gray-500/10 text-secondary' },
  failed: { label: 'فشل التجهيز', cls: 'bg-red-500/20 text-red-500' },
};

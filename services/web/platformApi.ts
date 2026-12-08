// Typed client for the Super Admin API (/api/platform/*). Separate cookie (erp_platform) from tenant sessions.
import { api } from './apiClient';
import type { Vertical } from '../../core/modules/registry';

export type TenantStatus = 'provisioning' | 'trial' | 'active' | 'past_due' | 'suspended' | 'cancelled' | 'failed';
export interface PlatformPlan { id: string; nameAr: string; nameEn: string; modules: string[] | 'all'; limits: { maxUsers: number; maxBranches: number; maxDevices: number; maxItems: number } }
export interface PlatformVertical { id: Vertical; labelAr: string; labelEn: string; posMode: string; defaultModules: string[]; tenants: Partial<Record<TenantStatus, number>>; plans: PlatformPlan[] }
export interface TenantListItem {
  id: string; slug: string; name: string; vertical: Vertical; status: TenantStatus; planId: string; trialEndsAt: string | null; createdAt: string | null;
  database: { name: string | null; status: string | null; schemaVersion: string | null };
}
export interface TenantDetail {
  id: string; slug: string; name: string; vertical: Vertical; status: TenantStatus; planId: string; trialEndsAt: string | null; ownerName: string | null;
  ownerEmail: string | null; phone: string | null; suspendedReason: string | null; createdAt: string | null; modules: string[]; moduleOverrides: { enable?: string[]; disable?: string[] };
}
export interface PlatformAuditRow { id: string | number; at: string; admin_id: string | null; action: string; entity: string | null; entity_id: string | null; meta: unknown; ip: string | null }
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
  login: (email: string, password: string) => api('POST', '/api/platform/auth/login', { email, password }),
  logout: () => api('POST', '/api/platform/auth/logout'),
  me: () => api<{ admin: { adminId: string; email?: string; name?: string } }>('GET', '/api/platform/me'),
  verticals: () => data<PlatformVertical[]>(api('GET', '/api/platform/verticals')),
  tenants: (f: { vertical?: string; status?: string; q?: string }) => data<TenantListItem[]>(api('GET', `/api/platform/tenants${q(f)}`)),
  tenant: (id: string) => data<TenantDetail>(api('GET', `/api/platform/tenants/${encodeURIComponent(id)}`)),
  createTenant: (body: CreateTenantInput) => data<TenantDetail>(api('POST', '/api/platform/tenants', body)),
  setStatus: (id: string, status: 'active' | 'suspended' | 'cancelled', reason?: string) => api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/status`, { status, reason }),
  setModules: (id: string, modules: Record<string, boolean | null>) => data<unknown>(api('PUT', `/api/platform/tenants/${encodeURIComponent(id)}/modules`, { modules })),
  setPlan: (id: string, planId: string) => api('PUT', `/api/platform/tenants/${encodeURIComponent(id)}/plan`, { planId }),
  retryProvisioning: (id: string) => api('POST', `/api/platform/tenants/${encodeURIComponent(id)}/retry-provisioning`),
  audit: () => data<PlatformAuditRow[]>(api('GET', '/api/platform/audit?limit=200')),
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

// Tenancy: business types (verticals), subscription plans, per-tenant module entitlements and access state.
import { MODULES, MODULE_BY_ID, type Vertical } from '../modules/registry';

export type PosMode = 'retail' | 'table-service' | 'quick-service';

export interface VerticalDef {
  id: Vertical;
  labelAr: string;
  labelEn: string;
  posMode: PosMode;
  /** modules switched on by default for a new tenant of this type (core modules are always on) */
  defaultModules: readonly string[];
  /** role templates seeded for a new tenant */
  roleTemplates: readonly string[];
}

export const VERTICALS: Record<Vertical, VerticalDef> = {
  supermarket: {
    id: 'supermarket', labelAr: 'سوبر ماركت', labelEn: 'Supermarket', posMode: 'retail',
    defaultModules: ['customers', 'suppliers', 'treasury', 'accounting', 'hr', 'reports', 'sales-team', 'mobile-sales', 'retail-pos', 'promotions', 'expiry', 'online-orders', 'loyalty', 'ai-connect'],
    roleTemplates: ['owner', 'branch_manager', 'cashier', 'accountant', 'inventory_manager', 'purchasing_officer'],
  },
  restaurant: {
    id: 'restaurant', labelAr: 'مطعم', labelEn: 'Restaurant', posMode: 'table-service',
    defaultModules: ['customers', 'suppliers', 'treasury', 'accounting', 'hr', 'reports', 'manufacturing', 'tables', 'kitchen', 'delivery', 'reservations', 'modifiers', 'order-display', 'promotions', 'loyalty', 'ai-connect'],
    roleTemplates: ['owner', 'branch_manager', 'cashier', 'waiter', 'chef', 'accountant', 'inventory_manager', 'purchasing_officer', 'order_display'],
  },
  cafe: {
    id: 'cafe', labelAr: 'كافيه', labelEn: 'Cafe', posMode: 'quick-service',
    defaultModules: ['customers', 'suppliers', 'treasury', 'accounting', 'hr', 'reports', 'manufacturing', 'tables', 'kitchen', 'modifiers', 'order-display', 'loyalty', 'promotions', 'ai-connect'],
    roleTemplates: ['owner', 'branch_manager', 'cashier', 'barista', 'accountant', 'inventory_manager', 'order_display'],
  },
};

export interface PlanLimits {
  maxUsers: number;
  maxBranches: number;
  maxDevices: number;
  maxItems: number;
}

export interface PlanDef {
  id: string;
  nameAr: string;
  nameEn: string;
  /** 'all' or the modules the plan includes (core modules are always included) */
  modules: readonly string[] | 'all';
  limits: PlanLimits;
}

export const UNLIMITED = Number.POSITIVE_INFINITY;

/** Default catalogue — the super admin edits plans in the control plane; these are seeds. */
export const DEFAULT_PLANS: readonly PlanDef[] = [
  { id: 'trial', nameAr: 'تجريبي', nameEn: 'Trial', modules: 'all', limits: { maxUsers: 3, maxBranches: 1, maxDevices: 1, maxItems: 200 } },
  {
    id: 'basic', nameAr: 'أساسي', nameEn: 'Basic',
    modules: ['customers', 'suppliers', 'reports', 'tables', 'kitchen', 'retail-pos', 'modifiers', 'order-display'],
    limits: { maxUsers: 5, maxBranches: 1, maxDevices: 2, maxItems: 1000 },
  },
  {
    id: 'pro', nameAr: 'احترافي', nameEn: 'Professional',
    modules: ['customers', 'suppliers', 'reports', 'tables', 'kitchen', 'retail-pos', 'modifiers', 'order-display', 'treasury', 'accounting', 'hr', 'manufacturing', 'promotions', 'loyalty', 'expiry', 'delivery', 'reservations', 'ai-connect'],
    limits: { maxUsers: 20, maxBranches: 3, maxDevices: 10, maxItems: 20000 },
  },
  { id: 'enterprise', nameAr: 'مؤسسي', nameEn: 'Enterprise', modules: 'all', limits: { maxUsers: UNLIMITED, maxBranches: UNLIMITED, maxDevices: UNLIMITED, maxItems: UNLIMITED } },
];

export type TenantStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'cancelled';

export interface TenantConfig {
  id: string;
  vertical: Vertical;
  planId: string;
  status: TenantStatus;
  trialEndsAt?: string | null;
  /** super-admin decisions; `enable` may go beyond the vertical/plan, `disable` always wins */
  moduleOverrides?: { enable?: readonly string[]; disable?: readonly string[] };
  /** per-page / per-capability overrides from tenant_features ('page:<id>' | 'cap:<id>') */
  featureOverrides?: Record<string, boolean>;
  /** stored reason for each feature override ('manual' | 'cascade:<sourceKey>') */
  featureReasons?: Record<string, string>;
}

export function planById(id: string, plans: readonly PlanDef[] = DEFAULT_PLANS): PlanDef | undefined {
  return plans.find((pl) => pl.id === id);
}

/**
 * Modules the tenant can use:
 *   core modules ∪ (vertical defaults ∩ plan) ∪ overrides.enable − overrides.disable,
 *   excluding platform/planned modules and anything whose `requires` is not satisfied.
 */
export function effectiveModules(tenant: TenantConfig, plans: readonly PlanDef[] = DEFAULT_PLANS, opts: { includePlanned?: boolean } = {}): Set<string> {
  const plan = planById(tenant.planId, plans);
  const vertical = VERTICALS[tenant.vertical];
  const inPlan = (id: string) => !!plan && (plan.modules === 'all' || plan.modules.includes(id));
  const usable = (id: string) => {
    const m = MODULE_BY_ID.get(id);
    return !!m && !m.platform && (opts.includePlanned || m.status !== 'planned');
  };

  const set = new Set<string>();
  for (const m of MODULES) if (m.core && usable(m.id)) set.add(m.id);
  if (vertical) for (const id of vertical.defaultModules) if (usable(id) && inPlan(id)) set.add(id);
  for (const id of tenant.moduleOverrides?.enable ?? []) if (usable(id)) set.add(id);
  for (const id of tenant.moduleOverrides?.disable ?? []) {
    const m = MODULE_BY_ID.get(id);
    if (m && !m.core) set.delete(id);
  }
  // drop modules with unmet dependencies until stable
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...set]) {
      const req = MODULE_BY_ID.get(id)?.requires ?? [];
      if (req.some((d) => !set.has(d))) { set.delete(id); changed = true; }
    }
  }
  return set;
}

export type AccessDeniedReason = 'SUSPENDED' | 'CANCELLED' | 'TRIAL_EXPIRED' | 'PAST_DUE';
/** allowed=false always carries a reason (flat shape: the project is compiled without strictNullChecks). */
export interface AccessState { allowed: boolean; readOnly?: boolean; trialDaysLeft?: number; reason?: AccessDeniedReason }

/** Whether the tenant may operate right now. */
export function tenantAccess(tenant: Pick<TenantConfig, 'status' | 'trialEndsAt'>, now: Date = new Date()): AccessState {
  switch (tenant.status) {
    case 'suspended': return { allowed: false, reason: 'SUSPENDED' };
    case 'cancelled': return { allowed: false, reason: 'CANCELLED' };
    case 'past_due': return { allowed: false, reason: 'PAST_DUE' };
    case 'trial': {
      const end = tenant.trialEndsAt ? Date.parse(tenant.trialEndsAt) : NaN;
      if (!Number.isFinite(end) || end <= now.getTime()) return { allowed: false, reason: 'TRIAL_EXPIRED' };
      return { allowed: true, readOnly: false, trialDaysLeft: Math.ceil((end - now.getTime()) / 86_400_000) };
    }
    case 'active': return { allowed: true, readOnly: false };
    default: return { allowed: false, reason: 'SUSPENDED' };
  }
}

export type LimitKey = keyof PlanLimits;

/** Can one more <key> be added? */
export function withinLimit(plan: PlanDef | undefined, key: LimitKey, currentCount: number): boolean {
  if (!plan) return false;
  return currentCount < plan.limits[key];
}

export {
  effectiveFeatures,
  analyzeFeatureChange,
  type EffectiveFeatures,
  type FeatureChange,
  type ImpactItem,
  type ChangeAnalysis,
} from './features';

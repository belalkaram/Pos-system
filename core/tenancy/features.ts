// Effective feature calculation and dependency-aware change analysis.
// Pure functions shared identically between Super Admin UI (live preview) and the server (validation & enforcement).
import {
  ALL_PAGES,
  CAPABILITIES,
  CAPABILITY_BY_ID,
  MODULE_BY_ID,
  MODULES,
  PAGE_BY_ID,
  type DependencyDef,
} from '../modules/registry';
import { DEFAULT_PLANS, effectiveModules, type PlanDef, type TenantConfig } from './tenancy';

export interface EffectiveFeatures {
  modules: Set<string>;
  disabledPages: Set<string>;
  capabilities: Set<string>;
  /** Resources whose non-alias pages are all disabled (or owning module is disabled) -> server blocks writes. */
  disabledResources: Set<string>;
}

export interface FeatureChange {
  /** 'module:<id>' | 'page:<pageId>' | 'cap:<capId>' */
  key: string;
  /** true = enable, false = disable, null = revert to default */
  enabled: boolean | null;
}

export interface ImpactItem {
  key: string;
  labelAr: string;
  severity: 'blocked' | 'cascade' | 'warning' | 'info';
  causeKey: string;
  impactAr: string;
  fallbackAr?: string;
}

export interface ChangeAnalysis {
  ok: boolean;
  blocked: ImpactItem[];
  cascades: ImpactItem[];
  warnings: ImpactItem[];
  reenableSuggestions: ImpactItem[];
  next: EffectiveFeatures;
}

function labelForKey(key: string): string {
  if (key.startsWith('module:')) return MODULE_BY_ID.get(key.slice(7))?.labelAr ?? key;
  if (key.startsWith('page:')) return PAGE_BY_ID.get(key.slice(5))?.labelAr ?? key;
  if (key.startsWith('cap:')) return CAPABILITY_BY_ID.get(key.slice(4))?.labelAr ?? key;
  return key;
}

function isTargetActive(target: string, modules: ReadonlySet<string>, disabledPages: ReadonlySet<string>, capabilities: ReadonlySet<string>): boolean {
  if (target.startsWith('module:')) return modules.has(target.slice(7));
  if (target.startsWith('page:')) return !disabledPages.has(target.slice(5));
  if (target.startsWith('cap:')) return capabilities.has(target.slice(4));
  return true;
}

/** Compute effective modules, disabled pages, enabled capabilities, and disabled resources for a tenant. */
export function effectiveFeatures(tenant: TenantConfig, plans: readonly PlanDef[] = DEFAULT_PLANS): EffectiveFeatures {
  const modules = effectiveModules(tenant, plans);
  const disabledPages = new Set<string>();
  const capabilities = new Set<string>();
  const overrides = tenant.featureOverrides ?? {};

  for (const pg of ALL_PAGES) {
    if (pg.moduleId === 'platform') continue;
    if (!modules.has(pg.moduleId)) {
      disabledPages.add(pg.id);
      continue;
    }
    if (!pg.aliasOf && pg.lock !== 'locked' && overrides[`page:${pg.id}`] === false) {
      disabledPages.add(pg.id);
    }
  }

  for (const cap of CAPABILITIES) {
    if (overrides[`cap:${cap.id}`] !== false) {
      capabilities.add(cap.id);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;

    for (const modId of [...modules]) {
      const m = MODULE_BY_ID.get(modId);
      if (!m || m.core) continue;
      if (m.dependsOn?.some((d) => d.kind === 'hard' && !isTargetActive(d.target, modules, disabledPages, capabilities))) {
        modules.delete(modId);
        changed = true;
      }
    }

    for (const pg of ALL_PAGES) {
      if (pg.moduleId === 'platform' || disabledPages.has(pg.id)) continue;
      if (!modules.has(pg.moduleId)) {
        disabledPages.add(pg.id);
        changed = true;
        continue;
      }
      if (pg.aliasOf && disabledPages.has(pg.aliasOf)) {
        disabledPages.add(pg.id);
        changed = true;
        continue;
      }
      if (pg.lock !== 'locked' && pg.dependsOn?.some((d) => d.kind === 'hard' && !isTargetActive(d.target, modules, disabledPages, capabilities))) {
        disabledPages.add(pg.id);
        changed = true;
      }
    }

    for (const cap of CAPABILITIES) {
      if (!capabilities.has(cap.id)) continue;
      if (disabledPages.has(cap.pageId)) {
        capabilities.delete(cap.id);
        changed = true;
        continue;
      }
      if (cap.dependsOn?.some((d) => d.kind === 'hard' && !isTargetActive(d.target, modules, disabledPages, capabilities))) {
        capabilities.delete(cap.id);
        changed = true;
        continue;
      }
      if (cap.id === 'pos.customer_pricing' && disabledPages.has('customers.pricing') && disabledPages.has('customers.discounts')) {
        capabilities.delete(cap.id);
        changed = true;
      }
    }
  }

  const disabledResources = new Set<string>();
  for (const m of MODULES) {
    if (m.platform || m.status === 'planned') continue;
    for (const res of m.resources) {
      if (!modules.has(m.id)) {
        disabledResources.add(res.id);
        continue;
      }
      const pagesForRes = ALL_PAGES.filter((pg) => !pg.aliasOf && pg.resource === res.id);
      if (pagesForRes.length > 0 && pagesForRes.every((pg) => disabledPages.has(pg.id))) {
        disabledResources.add(res.id);
      }
    }
  }

  return { modules, disabledPages, capabilities, disabledResources };
}

function cloneConfigWithChanges(tenant: TenantConfig, changes: readonly FeatureChange[]): TenantConfig {
  const enable = new Set(tenant.moduleOverrides?.enable ?? []);
  const disable = new Set(tenant.moduleOverrides?.disable ?? []);
  const featureOverrides: Record<string, boolean> = { ...(tenant.featureOverrides ?? {}) };

  for (const c of changes) {
    if (c.key.startsWith('module:')) {
      const id = c.key.slice(7);
      enable.delete(id);
      disable.delete(id);
      if (c.enabled === true) enable.add(id);
      else if (c.enabled === false) disable.add(id);
    } else if (c.key.startsWith('page:') || c.key.startsWith('cap:')) {
      if (c.enabled === null) delete featureOverrides[c.key];
      else featureOverrides[c.key] = c.enabled;
    }
  }

  return {
    ...tenant,
    moduleOverrides: { enable: [...enable], disable: [...disable] },
    featureOverrides,
  };
}

function validateChangeKey(c: FeatureChange): ImpactItem | null {
  if (c.key.startsWith('module:')) {
    const m = MODULE_BY_ID.get(c.key.slice(7));
    if (!m || m.platform || m.status === 'planned') {
      return { key: c.key, labelAr: c.key, severity: 'blocked', causeKey: c.key, impactAr: 'موديول غير معروف أو غير قابل للتعديل' };
    }
    if (m.core && c.enabled === false) {
      return { key: c.key, labelAr: m.labelAr, severity: 'blocked', causeKey: c.key, impactAr: `«${m.labelAr}» موديول أساسي لا يمكن تعطيله بالكامل (يمكنك قفل صفحاته غير المقفلة)` };
    }
    return null;
  }
  if (c.key.startsWith('page:')) {
    const pg = PAGE_BY_ID.get(c.key.slice(5));
    if (!pg || pg.moduleId === 'platform' || pg.aliasOf) {
      return { key: c.key, labelAr: c.key, severity: 'blocked', causeKey: c.key, impactAr: 'صفحة غير معروفة أو مسار بديل غير قابل للتعديل المباشر' };
    }
    if (pg.lock === 'locked' && c.enabled === false) {
      return { key: c.key, labelAr: pg.labelAr, severity: 'blocked', causeKey: c.key, impactAr: `صفحة «${pg.labelAr}» مقفولة للنظام ولا يمكن تعطيلها` };
    }
    return null;
  }
  if (c.key.startsWith('cap:')) {
    const cap = CAPABILITY_BY_ID.get(c.key.slice(4));
    if (!cap) {
      return { key: c.key, labelAr: c.key, severity: 'blocked', causeKey: c.key, impactAr: 'قدرة غير معروفة' };
    }
    return null;
  }
  return { key: c.key, labelAr: c.key, severity: 'blocked', causeKey: c.key, impactAr: 'مفتاح ميزة غير صالح' };
}

function collectHardDepsForKey(key: string): DependencyDef[] {
  if (key.startsWith('module:')) {
    const m = MODULE_BY_ID.get(key.slice(7));
    const reqs: DependencyDef[] = (m?.requires ?? []).map((r) => ({
      target: `module:${r}`,
      kind: 'hard' as const,
      impactAr: `يتطلب تفعيل موديول «${MODULE_BY_ID.get(r)?.labelAr ?? r}»`,
    }));
    return [...reqs, ...(m?.dependsOn ?? []).filter((d) => d.kind === 'hard')];
  }
  if (key.startsWith('page:')) {
    const pg = PAGE_BY_ID.get(key.slice(5));
    const modDep: DependencyDef[] = pg ? [{
      target: `module:${pg.moduleId}`,
      kind: 'hard',
      impactAr: `يتطلب تفعيل موديول «${MODULE_BY_ID.get(pg.moduleId)?.labelAr ?? pg.moduleId}»`,
    }] : [];
    return [...modDep, ...(pg?.dependsOn ?? []).filter((d) => d.kind === 'hard')];
  }
  if (key.startsWith('cap:')) {
    const cap = CAPABILITY_BY_ID.get(key.slice(4));
    const pageDep: DependencyDef[] = cap ? [{
      target: `page:${cap.pageId}`,
      kind: 'hard',
      impactAr: `يتطلب تفعيل صفحة «${PAGE_BY_ID.get(cap.pageId)?.labelAr ?? cap.pageId}»`,
    }] : [];
    return [...pageDep, ...(cap?.dependsOn ?? []).filter((d) => d.kind === 'hard')];
  }
  return [];
}

/** Analyze proposed feature changes without mutating any state. */
export function analyzeFeatureChange(
  tenant: TenantConfig,
  changes: readonly FeatureChange[],
  plans: readonly PlanDef[] = DEFAULT_PLANS,
): ChangeAnalysis {
  const base = effectiveFeatures(tenant, plans);
  const blocked: ImpactItem[] = [];
  const cascades: ImpactItem[] = [];
  const warnings: ImpactItem[] = [];
  const reenableSuggestions: ImpactItem[] = [];

  for (const c of changes) {
    const err = validateChangeKey(c);
    if (err) blocked.push(err);
  }

  // Handle reverse cascades when explicitly enabling a key whose hard dependency is currently disabled.
  const expandedChanges = [...changes];
  const explicitKeys = new Set(changes.map((c) => c.key));
  const reverseCascadeSeen = new Set<string>();

  const queue = changes.filter((c) => c.enabled === true).map((c) => c.key);
  let draftForEnableCheck = cloneConfigWithChanges(tenant, expandedChanges);
  let draftEnableFeatures = effectiveFeatures(draftForEnableCheck, plans);

  while (queue.length > 0) {
    const k = queue.shift()!;
    for (const dep of collectHardDepsForKey(k)) {
      if (!isTargetActive(dep.target, draftEnableFeatures.modules, draftEnableFeatures.disabledPages, draftEnableFeatures.capabilities)) {
        if (!explicitKeys.has(dep.target) && !reverseCascadeSeen.has(dep.target)) {
          reverseCascadeSeen.add(dep.target);
          expandedChanges.push({ key: dep.target, enabled: true });
          cascades.push({
            key: dep.target,
            labelAr: labelForKey(dep.target),
            severity: 'cascade',
            causeKey: k,
            impactAr: `سيتم تفعيله تلقائياً لأن «${labelForKey(k)}» يعتمد عليه`,
          });
          queue.push(dep.target);
          draftForEnableCheck = cloneConfigWithChanges(tenant, expandedChanges);
          draftEnableFeatures = effectiveFeatures(draftForEnableCheck, plans);
        }
      }
    }
  }

  const nextConfig = cloneConfigWithChanges(tenant, expandedChanges);
  const next = effectiveFeatures(nextConfig, plans);

  // Critical stock-receiving invariant (§5.13 #4): cannot disable both purchases and inventory stock orders.
  if (next.disabledPages.has('invoices.purchases') && next.disabledPages.has('inventory.orders')) {
    const cause = changes.find((c) => c.key === 'page:invoices.purchases' || c.key === 'page:inventory.orders')?.key ?? 'page:inventory.orders';
    blocked.push({
      key: cause,
      labelAr: labelForKey(cause),
      severity: 'blocked',
      causeKey: cause,
      impactAr: 'لا يمكن قفل «فواتير المشتريات» و«أذونات الصرف والإضافة» معاً — لن تبقى أي طريقة لإدخال المخزون',
    });
  }

  // Forward cascades: anything that was active in `base`, became inactive in `next`, and wasn't explicitly disabled.
  const explicitlyDisabled = new Set(changes.filter((c) => c.enabled === false).map((c) => c.key));
  const findCause = (deps: readonly DependencyDef[] | undefined, fallbackTarget?: string): string => {
    for (const d of deps ?? []) {
      if (d.kind === 'hard' && !isTargetActive(d.target, next.modules, next.disabledPages, next.capabilities)) {
        return d.target;
      }
    }
    return fallbackTarget ?? changes[0]?.key ?? 'unknown';
  };

  for (const m of MODULES) {
    if (m.platform || m.status === 'planned') continue;
    const key = `module:${m.id}`;
    if (base.modules.has(m.id) && !next.modules.has(m.id) && !explicitlyDisabled.has(key)) {
      const causeKey = findCause(m.dependsOn, m.requires?.[0] ? `module:${m.requires[0]}` : undefined);
      const dep = m.dependsOn?.find((d) => d.target === causeKey);
      cascades.push({
        key,
        labelAr: m.labelAr,
        severity: 'cascade',
        causeKey,
        impactAr: dep?.impactAr ?? `سيتوقف موديول «${m.labelAr}» لاعتماده على «${labelForKey(causeKey)}»`,
        fallbackAr: dep?.fallbackAr,
      });
    }
  }

  for (const pg of ALL_PAGES) {
    if (pg.moduleId === 'platform' || pg.aliasOf) continue;
    const key = `page:${pg.id}`;
    if (!base.disabledPages.has(pg.id) && next.disabledPages.has(pg.id) && !explicitlyDisabled.has(key)) {
      // Skip listing pages whose entire owning module was already listed as a cascade/explicit disable unless helpful
      const modKey = `module:${pg.moduleId}`;
      if (!next.modules.has(pg.moduleId) && (explicitlyDisabled.has(modKey) || cascades.some((c) => c.key === modKey))) {
        continue;
      }
      const causeKey = findCause(pg.dependsOn, modKey);
      const dep = pg.dependsOn?.find((d) => d.target === causeKey);
      cascades.push({
        key,
        labelAr: pg.labelAr,
        severity: 'cascade',
        causeKey,
        impactAr: dep?.impactAr ?? `ستتوقف صفحة «${pg.labelAr}» لاعتمادها على «${labelForKey(causeKey)}»`,
        fallbackAr: dep?.fallbackAr,
      });
    }
  }

  for (const cap of CAPABILITIES) {
    const key = `cap:${cap.id}`;
    if (base.capabilities.has(cap.id) && !next.capabilities.has(cap.id) && !explicitlyDisabled.has(key)) {
      const causeKey = next.disabledPages.has(cap.pageId) ? `page:${cap.pageId}` : findCause(cap.dependsOn, 'page:customers.pricing');
      const dep = cap.dependsOn?.find((d) => d.target === causeKey);
      cascades.push({
        key,
        labelAr: cap.labelAr,
        severity: 'cascade',
        causeKey,
        impactAr: dep?.impactAr ?? `ستتوقف قدرة «${cap.labelAr}» لاعتمادها على «${labelForKey(causeKey)}»`,
        fallbackAr: dep?.fallbackAr,
      });
    }
  }

  // Warnings: soft dependencies whose targets are disabled in `next`, plus guarded pages and §5.13 checks.
  const warningKeys = new Set<string>();
  const pushWarning = (w: ImpactItem) => {
    const sig = `${w.key}|${w.causeKey}|${w.impactAr}`;
    if (warningKeys.has(sig)) return;
    warningKeys.add(sig);
    warnings.push(w);
  };

  for (const c of changes) {
    if (c.enabled === false && c.key.startsWith('page:')) {
      const pg = PAGE_BY_ID.get(c.key.slice(5));
      if (pg?.lock === 'guarded') {
        pushWarning({
          key: c.key,
          labelAr: pg.labelAr,
          severity: 'warning',
          causeKey: c.key,
          impactAr: `صفحة «${pg.labelAr}» محمية ولها تأثير تشغيلي واسع — تأكد من وجود بديل قبل القفل`,
        });
      }
    }
  }

  for (const pg of ALL_PAGES) {
    if (pg.moduleId === 'platform' || pg.aliasOf || next.disabledPages.has(pg.id)) continue;
    for (const d of pg.dependsOn ?? []) {
      if (d.kind === 'soft' && !isTargetActive(d.target, next.modules, next.disabledPages, next.capabilities)) {
        // Only warn if this target just got disabled or was changed in this batch (or is newly broken)
        const wasActive = isTargetActive(d.target, base.modules, base.disabledPages, base.capabilities);
        if (wasActive || changes.some((c) => c.key === d.target)) {
          pushWarning({
            key: `page:${pg.id}`,
            labelAr: pg.labelAr,
            severity: 'warning',
            causeKey: d.target,
            impactAr: d.impactAr,
            fallbackAr: d.fallbackAr,
          });
        }
      }
    }
  }

  if (next.disabledPages.has('treasury.cash') && next.disabledPages.has('accounting.journal')) {
    if (!base.disabledPages.has('treasury.cash') || !base.disabledPages.has('accounting.journal')) {
      pushWarning({
        key: 'page:treasury.cash',
        labelAr: 'الخزينة والنقدية',
        severity: 'warning',
        causeKey: 'page:accounting.journal',
        impactAr: 'قفل «الخزينة والنقدية» و«القيود المحاسبية» معاً يمنع تسجيل أي مصروف تشغيلي يدوي',
      });
    }
  }

  if (next.disabledPages.has('customers.receipts') && next.capabilities.has('pos.credit_sale')) {
    if (!base.disabledPages.has('customers.receipts')) {
      pushWarning({
        key: 'page:customers.receipts',
        labelAr: 'تحصيلات العملاء',
        severity: 'warning',
        causeKey: 'page:customers.receipts',
        impactAr: 'البيع الآجل مفعّل بدون شاشة تحصيلات العملاء — الأرصدة الآجلة لن تُحصَّل من شاشة التحصيل',
      });
    }
  }

  if (next.disabledPages.has('suppliers.payments') && next.capabilities.has('purchases.credit')) {
    if (!base.disabledPages.has('suppliers.payments')) {
      pushWarning({
        key: 'page:suppliers.payments',
        labelAr: 'مدفوعات الموردين',
        severity: 'warning',
        causeKey: 'page:suppliers.payments',
        impactAr: 'الشراء الآجل مفعّل بدون شاشة مدفوعات الموردين — لن تتوفر شاشة سداد الموردين',
      });
    }
  }

  if (next.disabledPages.has('invoices.purchases') && !base.disabledPages.has('invoices.purchases')) {
    pushWarning({
      key: 'page:invoices.purchases',
      labelAr: 'فواتير المشتريات',
      severity: 'warning',
      causeKey: 'page:invoices.purchases',
      impactAr: 'المخزون يدخل من أذونات الإضافة فقط، ومتوسط تكلفة الأصناف لن يتحدّث',
      fallbackAr: 'أذونات الصرف والإضافة (inventory.orders)',
    });
  }

  if (next.disabledPages.has('manufacturing.bom') && !base.disabledPages.has('manufacturing.bom')) {
    pushWarning({
      key: 'page:manufacturing.bom',
      labelAr: 'مكونات التصنيع والوصفات',
      severity: 'warning',
      causeKey: 'page:manufacturing.bom',
      impactAr: 'الوصفات القديمة تستمر في الخصم عند البيع، لكن لا يمكن تعديلها أو إضافة وصفات جديدة',
    });
  }

  if (next.disabledPages.has('mobile-sales.settlements') && !base.disabledPages.has('mobile-sales.settlements')) {
    pushWarning({
      key: 'page:mobile-sales.settlements',
      labelAr: 'تسويات العهدة',
      severity: 'warning',
      causeKey: 'page:mobile-sales.settlements',
      impactAr: 'لن تتوفر شاشة تسوية العهدة مع المناديب',
    });
  }

  if (next.disabledPages.has('treasury.cash') && !base.disabledPages.has('treasury.cash')) {
    pushWarning({
      key: 'page:treasury.cash',
      labelAr: 'الخزينة والنقدية',
      severity: 'warning',
      causeKey: 'page:treasury.cash',
      impactAr: 'لا توجد شاشة لتسجيل المصروفات التشغيلية اليدوية في الخزينة',
      fallbackAr: 'قيد يدوي من المحاسبة إن كانت مفعّلة',
    });
  }

  if (next.disabledPages.has('treasury.checks') && !base.disabledPages.has('treasury.checks') && !next.disabledPages.has('suppliers.payments')) {
    pushWarning({
      key: 'page:treasury.checks',
      labelAr: 'الشيكات والأوراق المالية',
      severity: 'warning',
      causeKey: 'page:treasury.checks',
      impactAr: 'الشيكات الصادرة من مدفوعات الموردين لن تُتابع (تحصيل/ارتداد)',
    });
  }

  // Re-enable suggestions: BFS over stored cascade:<sourceKey> chains so transitive cascades are also suggested.
  const reasons = tenant.featureReasons ?? {};
  const seenSuggestions = new Set<string>();
  const suggestQueue = changes.filter((c) => c.enabled === true || c.enabled === null).map((c) => c.key);
  while (suggestQueue.length > 0) {
    const srcKey = suggestQueue.shift()!;
    const expectedReason = `cascade:${srcKey}`;
    for (const [k, reason] of Object.entries(reasons)) {
      if (reason === expectedReason && !explicitKeys.has(k) && !seenSuggestions.has(k)) {
        seenSuggestions.add(k);
        reenableSuggestions.push({
          key: k,
          labelAr: labelForKey(k),
          severity: 'info',
          causeKey: srcKey,
          impactAr: `تم قفل «${labelForKey(k)}» سابقاً بسبب قفل «${labelForKey(srcKey)}» — يمكنك إعادة تفعيله الآن`,
        });
        suggestQueue.push(k);
      }
    }
  }

  return {
    ok: blocked.length === 0,
    blocked,
    cascades,
    warnings,
    reenableSuggestions,
    next,
  };
}

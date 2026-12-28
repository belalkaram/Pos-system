import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, ChevronDown, ChevronLeft, Eye, Lock, RotateCcw, Search, Shield, Sparkles } from 'lucide-react';
import {
  CAPABILITIES,
  CAPABILITY_BY_ID,
  MODULE_BY_ID,
  MODULES,
  NAV_GROUPS,
  PAGE_BY_ID,
  type ModuleManifest,
  type NavGroupId,
} from '../../core/modules/registry';
import { SIDEBAR_ICONS } from '../../components/Layout';
import { HUB_BY_PAGE_ID, HUB_SECTIONS, buildHubs, type BuiltHub, type HubSectionId } from '../../core/modules/hubs';
import { compilePermissions } from '../../core/permissions/engine';
import { ROLE_TEMPLATES } from '../../core/roles/templates';
import {
  analyzeFeatureChange,
  type FeatureChange,
  type PlanDef,
  type TenantConfig,
  type TenantStatus,
} from '../../core/tenancy/tenancy';
import { platformApi, type PlatformPlan, type TenantDetail } from '../../services/web/platformApi';
import { useToastStore } from '../../store/toastStore';
import { useLanguage } from '../../context/LanguageContext';

interface Props {
  tenant: TenantDetail;
  plans: PlatformPlan[];
  onSaved: () => void;
}

const TriCheckbox: React.FC<{
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}> = ({ checked, indeterminate, disabled, label, onChange }) => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      role="switch"
      aria-label={label}
      className="w-4 h-4 accent-primary cursor-pointer disabled:opacity-50"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
};

export const TenantFeaturesPanel: React.FC<Props> = ({ tenant, plans, onSaved }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const addToast = useToastStore((s) => s.addToast);
  const [draft, setDraft] = useState<Record<string, boolean | null>>({});
  const [acceptCascades, setAcceptCascades] = useState(false);
  const [search, setSearch] = useState('');
  const [disabledOnly, setDisabledOnly] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showPlanned, setShowPlanned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Clear draft when switching tenant or after reload
  useEffect(() => {
    setDraft({});
    setAcceptCascades(false);
  }, [tenant.id, tenant.modules.join(','), (tenant.features?.disabledPages ?? []).join(','), (tenant.features?.capabilities ?? []).join(',')]);

  const tenantConfig: TenantConfig = useMemo(() => {
    const featureOverrides: Record<string, boolean> = {};
    const featureReasons: Record<string, string> = { ...(tenant.features?.reasons ?? {}) };
    for (const [k, v] of Object.entries(tenant.features?.overrides ?? {})) {
      featureOverrides[k] = v.enabled;
      if (v.reason) featureReasons[k] = v.reason;
    }
    return {
      id: tenant.id,
      vertical: tenant.vertical,
      planId: tenant.planId,
      status: (tenant.status === 'provisioning' || tenant.status === 'failed' ? 'suspended' : tenant.status) as TenantStatus,
      trialEndsAt: tenant.trialEndsAt,
      moduleOverrides: tenant.moduleOverrides,
      featureOverrides,
      featureReasons,
    };
  }, [tenant]);

  const planDefs: PlanDef[] = useMemo(
    () => plans.map((p) => ({ id: p.id, nameAr: p.nameAr, nameEn: p.nameEn, modules: p.modules, limits: p.limits })),
    [plans],
  );

  const changes: FeatureChange[] = useMemo(
    () => Object.entries(draft).map(([key, enabled]) => ({ key, enabled })),
    [draft],
  );

  const analysis = useMemo(
    () => analyzeFeatureChange(tenantConfig, changes, planDefs.length ? planDefs : undefined),
    [tenantConfig, changes, planDefs],
  );

  const baseEff = useMemo(
    () => analyzeFeatureChange(tenantConfig, [], planDefs.length ? planDefs : undefined).next,
    [tenantConfig, planDefs],
  );

  const nextEff = analysis.next;

  const setDraftChange = (key: string, enabled: boolean | null) => {
    setAcceptCascades(false);
    setDraft((prev) => {
      const next = { ...prev };
      // R1-14: If the user toggles back to the original persisted state, remove from draft instead of forcing an override.
      let isSameAsPersisted = false;
      if (key.startsWith('module:')) {
        const id = key.slice(7);
        const origOver = tenant.moduleOverrides?.enable?.includes(id) ? true : tenant.moduleOverrides?.disable?.includes(id) ? false : null;
        if (enabled === null && origOver === null) isSameAsPersisted = true;
        if (origOver === null && enabled === baseEff.modules.has(id)) isSameAsPersisted = true;
        if (origOver !== null && enabled === origOver) isSameAsPersisted = true;
      } else {
        const origOver = tenant.features?.overrides?.[key]?.enabled ?? null;
        const origEff = key.startsWith('page:') ? !baseEff.disabledPages.has(key.slice(5)) : baseEff.capabilities.has(key.slice(4));
        if (enabled === null && origOver === null) isSameAsPersisted = true;
        if (origOver === null && enabled === origEff) isSameAsPersisted = true;
        if (origOver !== null && enabled === origOver) isSameAsPersisted = true;
      }
      if (isSameAsPersisted) delete next[key];
      else next[key] = enabled;
      return next;
    });
  };

  const eligibleModules = useMemo(
    () => MODULES.filter((m) => !m.platform && m.status !== 'planned' && m.verticals.includes(tenant.vertical)),
    [tenant.vertical],
  );

  const plannedModules = useMemo(
    () => MODULES.filter((m) => !m.platform && m.status === 'planned' && m.verticals.includes(tenant.vertical)),
    [tenant.vertical],
  );

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byGroup = new Map<NavGroupId, ModuleManifest[]>();
    for (const m of eligibleModules) {
      const list = byGroup.get(m.group) ?? [];
      list.push(m);
      byGroup.set(m.group, list);
    }
    return [...byGroup.entries()]
      .sort(([a], [b]) => NAV_GROUPS[a].order - NAV_GROUPS[b].order)
      .map(([groupId, mods]) => {
        const filteredMods = mods.filter((m) => {
          const pages = m.pages.filter((p) => !p.hidden);
          if (disabledOnly) {
            const modOff = !nextEff.modules.has(m.id);
            const anyPageOff = pages.some((p) => nextEff.disabledPages.has(p.id));
            const anyCapOff = CAPABILITIES.some((c) => pages.some((p) => p.id === c.pageId) && !nextEff.capabilities.has(c.id));
            if (!modOff && !anyPageOff && !anyCapOff) return false;
          }
          if (!q) return true;
          if (m.labelAr.toLowerCase().includes(q) || m.labelEn.toLowerCase().includes(q)) return true;
          return pages.some(
            (p) =>
              p.labelAr.toLowerCase().includes(q) ||
              p.labelEn.toLowerCase().includes(q) ||
              CAPABILITIES.some((c) => c.pageId === p.id && (c.labelAr.toLowerCase().includes(q) || c.labelEn.toLowerCase().includes(q))),
          );
        });
        return { groupId, label: ar ? NAV_GROUPS[groupId].labelAr : NAV_GROUPS[groupId].labelEn, modules: filteredMods };
      })
      .filter((g) => g.modules.length > 0);
  }, [eligibleModules, search, disabledOnly, nextEff, ar]);

  const diffCounts = useMemo(() => {
    let disabled = 0;
    let enabled = 0;
    for (const m of eligibleModules) {
      if (baseEff.modules.has(m.id) && !nextEff.modules.has(m.id)) disabled++;
      if (!baseEff.modules.has(m.id) && nextEff.modules.has(m.id)) enabled++;
      for (const pg of m.pages) {
        if (pg.aliasOf) continue;
        if (!baseEff.disabledPages.has(pg.id) && nextEff.disabledPages.has(pg.id)) disabled++;
        if (baseEff.disabledPages.has(pg.id) && !nextEff.disabledPages.has(pg.id)) enabled++;
      }
    }
    for (const c of CAPABILITIES) {
      if (baseEff.capabilities.has(c.id) && !nextEff.capabilities.has(c.id)) disabled++;
      if (!baseEff.capabilities.has(c.id) && nextEff.capabilities.has(c.id)) enabled++;
    }
    return { disabled, enabled };
  }, [eligibleModules, baseEff, nextEff]);

  const ownerPreviewNav = useMemo(() => {
    if (!showPreview) return [];
    const owner = compilePermissions([ROLE_TEMPLATES.owner]);
    const hubs = buildHubs(
      {
        permissions: owner,
        modules: nextEff.modules,
        disabledPages: nextEff.disabledPages,
        capabilities: nextEff.capabilities,
        isOwner: true,
      },
      { isWeb: true },
    );
    const bySection = new Map<HubSectionId, BuiltHub[]>();
    for (const h of hubs) {
      const list = bySection.get(h.section) ?? [];
      list.push(h);
      bySection.set(h.section, list);
    }
    return [...bySection.entries()]
      .sort(([a], [b]) => HUB_SECTIONS[a].order - HUB_SECTIONS[b].order)
      .map(([sectionId, sectionHubs]) => ({
        id: sectionId,
        labelAr: HUB_SECTIONS[sectionId].labelAr,
        labelEn: HUB_SECTIONS[sectionId].labelEn,
        hubs: sectionHubs,
      }));
  }, [showPreview, nextEff]);

  const handleSave = async () => {
    if (!changes.length || !analysis.ok) return;
    if (analysis.cascades.length > 0 && !acceptCascades) {
      addToast(ar ? 'يرجى تأكيد التغييرات المتسلسلة أولاً' : 'Please confirm cascading changes first', 'warning');
      return;
    }
    setSaving(true);
    try {
      await platformApi.saveFeatures(tenant.id, changes, acceptCascades);
      addToast(ar ? 'تم حفظ إعدادات الأقسام والصفحات' : 'Module & page settings saved', 'success');
      setDraft({});
      setAcceptCascades(false);
      onSaved();
    } catch (e) {
      addToast(e instanceof Error ? e.message : (ar ? 'تعذر الحفظ' : 'Save failed'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const cascadeMap = useMemo(() => new Map(analysis.cascades.map((c) => [c.key, c])), [analysis.cascades]);

  const labelFor = (key: string) => {
    if (key.startsWith('module:')) {
      const m = MODULE_BY_ID.get(key.slice(7));
      return m ? (ar ? m.labelAr : m.labelEn) : key;
    }
    if (key.startsWith('page:')) {
      const p = PAGE_BY_ID.get(key.slice(5));
      return p ? (ar ? p.labelAr : p.labelEn) : key;
    }
    if (key.startsWith('cap:')) {
      const c = CAPABILITY_BY_ID.get(key.slice(4));
      return c ? (ar ? c.labelAr : c.labelEn) : key;
    }
    return key;
  };

  const renderReasonBadge = (reason?: string | null) => {
    if (!reason) return null;
    if (reason === 'rollout') {
      return (
        <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-sky-500/10 text-sky-400">
          {ar ? 'جديد — لم يُفعَّل بعد' : 'New — not enabled yet'}
        </span>
      );
    }
    if (!reason.startsWith('cascade:')) return null;
    const src = reason.slice(8);
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-orange-500/10 text-orange-400">
        {ar ? `مقفول تلقائياً بسبب ${labelFor(src)}` : `Auto-disabled due to ${labelFor(src)}`}
      </span>
    );
  };

  return (
    <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-black text-lg">{ar ? 'الأقسام والصفحات والقدرات' : 'Modules, Pages & Capabilities'}</h2>
          <p className="text-xs text-secondary font-bold">{ar ? 'تحكم دقيق في الموديولات والصفحات الداخلية وقدرات الكاشير والمشتريات. التغييرات لا تُحفظ إلا بعد المراجعة.' : 'Fine-grained control over modules, pages, and POS/purchasing capabilities. Changes are saved only after review.'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border ${showPreview ? 'border-primary text-primary bg-primary/10' : 'border-cardAccent text-secondary'}`}
          >
            <Eye size={14} /> {ar ? 'معاينة السايد بار' : 'Sidebar Preview'}
          </button>
          <button
            type="button"
            onClick={() => setDisabledOnly((v) => !v)}
            className={`px-3 py-1.5 rounded-xl text-xs font-black border ${disabledOnly ? 'border-amber-500 text-amber-500 bg-amber-500/10' : 'border-cardAccent text-secondary'}`}
          >
            {ar ? 'المقفول فقط' : 'Disabled Only'}
          </button>
        </div>
      </div>

      <div className="relative">
        <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-secondary" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={ar ? 'ابحث عن موديول أو صفحة أو قدرة...' : 'Search module, page, or capability...'}
          className="w-full ps-9 pe-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-bold text-textPrimary"
        />
      </div>

      <div className={`grid gap-4 ${changes.length > 0 || showPreview ? 'lg:grid-cols-3' : ''}`}>
        <div className={`${changes.length > 0 || showPreview ? 'lg:col-span-2' : ''} space-y-3`}>
          {grouped.map((g) => {
            const toggleableMods = g.modules.filter((m) => !m.core && m.status !== 'planned');
            const activeMods = toggleableMods.filter((m) => nextEff.modules.has(m.id)).length;
            const groupAllOn = toggleableMods.length > 0 && activeMods === toggleableMods.length;
            const groupSomeOn = activeMods > 0 && activeMods < toggleableMods.length;
            const isCollapsed = !!collapsedGroups[g.groupId];
            return (
              <div key={g.groupId} className="border border-cardAccent rounded-2xl overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-background/60 border-b border-cardAccent">
                  <button
                    type="button"
                    onClick={() => setCollapsedGroups((prev) => ({ ...prev, [g.groupId]: !prev[g.groupId] }))}
                    className="flex items-center gap-2 font-black text-sm text-textPrimary"
                  >
                    {isCollapsed ? <ChevronLeft size={16} /> : <ChevronDown size={16} />}
                    <span>{g.label}</span>
                  </button>
                  {toggleableMods.length > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold text-secondary">{activeMods}/{toggleableMods.length}</span>
                      <TriCheckbox
                        checked={groupAllOn}
                        indeterminate={groupSomeOn}
                        label={ar ? `تبديل مجموعة ${g.label}` : `Toggle ${g.label} group`}
                        onChange={(checked) => {
                          setAcceptCascades(false);
                          setDraft((prev) => {
                            const next = { ...prev };
                            for (const m of toggleableMods) next[`module:${m.id}`] = checked;
                            return next;
                          });
                        }}
                      />
                    </div>
                  )}
                </div>

                {!isCollapsed && (
                  <div className="p-3 space-y-2.5">
                    {g.modules.map((m) => {
                      const modKey = `module:${m.id}`;
                      const modOn = nextEff.modules.has(m.id);
                      const modLocked = !!m.core || m.status === 'planned';
                      const modOverridden = (tenant.moduleOverrides?.enable ?? []).includes(m.id) ||
                        (tenant.moduleOverrides?.disable ?? []).includes(m.id) ||
                        modKey in draft;
                      const modReason = tenantConfig.featureReasons?.[modKey];
                      const ModIcon = m.icon ? SIDEBAR_ICONS[m.icon] : null;
                      const visiblePages = m.pages.filter((p) => !p.hidden);
                      const activePages = visiblePages.filter((p) => !nextEff.disabledPages.has(p.id)).length;
                      const modCascade = cascadeMap.get(modKey);

                      return (
                        <div key={m.id} className={`rounded-xl border p-3 space-y-2 ${modOn ? 'border-primary/30 bg-primary/5' : 'border-cardAccent bg-background/30'}`}>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              {ModIcon && <ModIcon size={15} className="text-primary shrink-0" />}
                              <span className="font-black text-sm">{ar ? m.labelAr : m.labelEn}</span>
                              {m.core && <span className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-blue-500/10 text-blue-400">{ar ? 'أساسي' : 'Core'}</span>}
                              {!m.core && m.status !== 'planned' && !modOverridden && (
                                <span className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-cardAccent text-secondary">{ar ? 'حسب الخطة' : 'Plan Default'}</span>
                              )}
                              {!m.core && m.status !== 'planned' && modOverridden && !modReason?.startsWith('cascade:') && (
                                <span className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-primary/15 text-primary">{ar ? 'مخصص' : 'Custom'}</span>
                              )}
                              {renderReasonBadge(modReason)}
                              {m.status === 'planned' && <span className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-gray-500/10 text-secondary">{ar ? 'قريباً' : 'Planned'}</span>}
                              {modCascade && <span className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-orange-500/10 text-orange-400">{ar ? 'تأثير متسلسل' : 'Cascade'}</span>}
                              {visiblePages.length > 0 && (
                                <span className="text-[11px] font-bold text-secondary">({activePages}/{visiblePages.length} {ar ? 'صفحة' : 'pages'})</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {!modLocked && modOverridden && (
                                <button
                                  type="button"
                                  className="text-[11px] font-black text-secondary underline"
                                  onClick={() => setDraftChange(modKey, null)}
                                >
                                  {ar ? 'افتراضي' : 'Default'}
                                </button>
                              )}
                              <TriCheckbox
                                checked={modOn}
                                indeterminate={modOn && visiblePages.length > 0 && activePages > 0 && activePages < visiblePages.length}
                                disabled={modLocked}
                                label={ar ? m.labelAr : m.labelEn}
                                onChange={(checked) => setDraftChange(modKey, checked)}
                              />
                            </div>
                          </div>

                          {visiblePages.length > 0 && (
                            <div className="ps-4 border-s-2 border-cardAccent space-y-1.5">
                              {visiblePages.map((pg) => {
                                const pgKey = `page:${pg.id}`;
                                const pgOn = !nextEff.disabledPages.has(pg.id);
                                const pgLocked = pg.lock === 'locked' || !modOn;
                                const pgCaps = CAPABILITIES.filter((c) => c.pageId === pg.id);
                                const pgCascade = cascadeMap.get(pgKey);
                                const pgReason = tenant.features?.overrides?.[pgKey]?.reason;
                                const PgIcon = pg.icon ? SIDEBAR_ICONS[pg.icon] : null;
                                const hasOverride = pgKey in (tenant.features?.overrides ?? {}) || pgKey in draft;
                                const pgHub = pg.id === 'dashboard.presentation' ? undefined : HUB_BY_PAGE_ID.get(pg.aliasOf ?? pg.id);
                                return (
                                  <div key={pg.id} className="space-y-1">
                                    <div className="flex items-center justify-between gap-2 py-1 px-2 rounded-lg hover:bg-background/70">
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                          {PgIcon && <PgIcon size={13} className="text-secondary shrink-0" />}
                                          <span className={`text-xs font-bold ${pgOn ? 'text-textPrimary' : 'text-secondary line-through'}`}>{ar ? pg.labelAr : pg.labelEn}</span>
                                          {pg.lock === 'locked' && (
                                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-black bg-amber-500/10 text-amber-500">
                                              <Lock size={10} /> {ar ? 'مقفل' : 'Locked'}
                                            </span>
                                          )}
                                          {pg.lock === 'guarded' && (
                                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-black bg-purple-500/10 text-purple-400">
                                              <Shield size={10} /> {ar ? 'محمي' : 'Guarded'}
                                            </span>
                                          )}
                                          {hasOverride && !pgReason?.startsWith('cascade:') && (
                                            <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-primary/15 text-primary">{ar ? 'مخصص' : 'Custom'}</span>
                                          )}
                                          {renderReasonBadge(pgReason)}
                                          {pgCascade && (
                                            <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-orange-500/10 text-orange-400">{ar ? 'تأثير متسلسل' : 'Cascade'}</span>
                                          )}
                                        </div>
                                        {(pg.id === 'dashboard.presentation' || pgHub) && (
                                          <p className="text-[10px] font-bold text-secondary/80 mt-0.5">
                                            {pg.id === 'dashboard.presentation'
                                              ? (ar ? 'رابط أسفل القائمة' : 'Footer link')
                                              : (ar ? `يظهر داخل: ${pgHub!.labelAr}` : `Appears in: ${pgHub!.labelEn}`)}
                                          </p>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-2">
                                        {pg.lock !== 'locked' && modOn && hasOverride && (
                                          <button
                                            type="button"
                                            className="text-[10px] font-black text-secondary underline"
                                            onClick={() => setDraftChange(pgKey, null)}
                                          >
                                            {ar ? 'افتراضي' : 'Default'}
                                          </button>
                                        )}
                                        <input
                                          type="checkbox"
                                          role="switch"
                                          aria-label={ar ? pg.labelAr : pg.labelEn}
                                          className="w-4 h-4 accent-primary cursor-pointer disabled:opacity-40"
                                          checked={pgOn}
                                          disabled={pgLocked}
                                          onChange={(e) => setDraftChange(pgKey, e.target.checked)}
                                        />
                                      </div>
                                    </div>

                                    {pgCaps.length > 0 && (
                                      <div className="ps-5 space-y-1">
                                        {pgCaps.map((cap) => {
                                          const capKey = `cap:${cap.id}`;
                                          const capOn = nextEff.capabilities.has(cap.id);
                                          const capOverridden = capKey in (tenant.features?.overrides ?? {}) || capKey in draft;
                                          return (
                                            <div key={cap.id} className="flex items-center justify-between gap-2 py-0.5 px-2 rounded bg-background/40">
                                              <span className="text-[11px] font-bold text-secondary">↳ {ar ? cap.labelAr : cap.labelEn}</span>
                                              <div className="flex items-center gap-2">
                                                {pgOn && capOverridden && (
                                                  <button
                                                    type="button"
                                                    className="text-[10px] font-black text-secondary underline"
                                                    onClick={() => setDraftChange(capKey, null)}
                                                  >
                                                    {ar ? 'افتراضي' : 'Default'}
                                                  </button>
                                                )}
                                                <input
                                                  type="checkbox"
                                                  role="switch"
                                                  aria-label={ar ? cap.labelAr : cap.labelEn}
                                                  className="w-3.5 h-3.5 accent-primary cursor-pointer disabled:opacity-40"
                                                  checked={capOn}
                                                  disabled={!pgOn}
                                                  onChange={(e) => setDraftChange(capKey, e.target.checked)}
                                                />
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {plannedModules.length > 0 && (
            <div className="border border-cardAccent rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowPlanned((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-4 py-2.5 bg-background/60 text-sm font-black text-secondary hover:text-textPrimary"
              >
                <span className="flex items-center gap-2">
                  {showPlanned ? <ChevronDown size={16} /> : <ChevronLeft size={16} />}
                  <span>{ar ? `أقسام قادمة (${plannedModules.length})` : `Upcoming Modules (${plannedModules.length})`}</span>
                </span>
              </button>
              {showPlanned && (
                <div className="p-3 flex flex-wrap gap-1.5 border-t border-cardAccent bg-background/30">
                  {plannedModules.map((m) => (
                    <span
                      key={m.id}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold bg-background border border-cardAccent text-secondary"
                    >
                      {ar ? m.labelAr : m.labelEn}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {(changes.length > 0 || showPreview) && (
          <div className="space-y-4">
            {changes.length > 0 && (
              <div className="border border-cardAccent rounded-2xl p-4 bg-background/60 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-black text-sm">{ar ? 'ملخص الأثر قبل الحفظ' : 'Impact Summary Before Save'}</h3>
                  <button
                    type="button"
                    onClick={() => { setDraft({}); setAcceptCascades(false); }}
                    className="inline-flex items-center gap-1 text-xs font-black text-secondary hover:text-textPrimary"
                  >
                    <RotateCcw size={12} /> {ar ? 'تراجع' : 'Reset'}
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 text-xs font-black">
                  <span className="px-2 py-1 rounded-lg bg-red-500/10 text-red-400">{ar ? 'سيُقفل' : 'Will disable'}: {diffCounts.disabled}</span>
                  <span className="px-2 py-1 rounded-lg bg-green-500/10 text-green-500">{ar ? 'سيُفتح' : 'Will enable'}: {diffCounts.enabled}</span>
                  <span className="px-2 py-1 rounded-lg bg-amber-500/10 text-amber-500">{ar ? 'تحذيرات' : 'Warnings'}: {analysis.warnings.length}</span>
                </div>

                <ul className="space-y-1 text-xs font-bold border-t border-cardAccent pt-2">
                  {changes.map((c) => (
                    <li key={c.key} className="flex items-center justify-between gap-2">
                      <span className="text-textPrimary">{labelFor(c.key)}</span>
                      <span className={c.enabled === false ? 'text-red-400' : c.enabled === true ? 'text-green-500' : 'text-secondary'}>
                        {c.enabled === false ? (ar ? 'قفل' : 'Disable') : c.enabled === true ? (ar ? 'فتح' : 'Enable') : (ar ? 'افتراضي' : 'Default')}
                      </span>
                    </li>
                  ))}
                </ul>

                {analysis.blocked.length > 0 && (
                  <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 space-y-1.5">
                    <p className="text-xs font-black text-red-400 flex items-center gap-1"><Ban size={14} /> {ar ? 'تغييرات ممنوعة' : 'Blocked Changes'}</p>
                    {analysis.blocked.map((b, i) => (
                      <p key={i} className="text-xs font-bold text-red-300">• {b.impactAr}</p>
                    ))}
                  </div>
                )}

                {analysis.cascades.length > 0 && (
                  <div className="p-3 rounded-xl bg-orange-500/10 border border-orange-500/30 space-y-2">
                    <p className="text-xs font-black text-orange-400 flex items-center gap-1"><AlertTriangle size={14} /> {ar ? 'تأثيرات متسلسلة مطلوبة' : 'Required Cascading Effects'}</p>
                    {analysis.cascades.map((c, i) => (
                      <div key={i} className="text-xs">
                        <p className="font-black text-textPrimary">• {c.labelAr}</p>
                        <p className="text-secondary font-bold">{c.impactAr}</p>
                      </div>
                    ))}
                    <label className="flex items-center gap-2 pt-1 text-xs font-black text-textPrimary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={acceptCascades}
                        onChange={(e) => setAcceptCascades(e.target.checked)}
                        className="w-4 h-4 accent-primary"
                      />
                      {ar ? 'أوافق على تطبيق التغييرات المتسلسلة' : 'I agree to apply cascading changes'}
                    </label>
                  </div>
                )}

                {analysis.warnings.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5">
                    <p className="text-xs font-black text-amber-500">{ar ? 'تحذيرات التشغيل' : 'Operational Warnings'}</p>
                    {analysis.warnings.map((w, i) => (
                      <div key={i} className="text-xs">
                        <p className="font-bold text-textPrimary">• {w.impactAr}</p>
                        {w.fallbackAr && <p className="text-[11px] text-secondary">{ar ? 'البديل' : 'Fallback'}: {w.fallbackAr}</p>}
                      </div>
                    ))}
                  </div>
                )}

                {analysis.reenableSuggestions.length > 0 && (
                  <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 space-y-1.5">
                    <p className="text-xs font-black text-blue-400 flex items-center gap-1"><Sparkles size={14} /> {ar ? 'اقتراحات إعادة التفعيل' : 'Re-enable Suggestions'}</p>
                    {analysis.reenableSuggestions.map((s) => (
                      <div key={s.key} className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-textPrimary">{s.labelAr}</span>
                        <button
                          type="button"
                          onClick={() => setDraftChange(s.key, null)}
                          className="text-[11px] font-black text-blue-400 underline"
                        >
                          {ar ? 'إعادة تفعيل' : 'Re-enable'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={saving || !analysis.ok || (analysis.cascades.length > 0 && !acceptCascades)}
                  onClick={handleSave}
                  className="w-full py-2.5 rounded-xl bg-primary text-background font-black text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <CheckCircle2 size={16} />
                  {saving ? (ar ? 'جارٍ الحفظ...' : 'Saving...') : (ar ? 'تأكيد وحفظ التغييرات' : 'Confirm & Save Changes')}
                </button>
              </div>
            )}

            {showPreview && (
              <div className="border border-cardAccent rounded-2xl p-4 bg-background/60 space-y-2">
                <h3 className="font-black text-sm">{ar ? 'معاينة السايد بار (المالك)' : 'Sidebar Preview (Owner)'}</h3>
                <div className="space-y-2 max-h-96 overflow-y-auto custom-scrollbar">
                  {ownerPreviewNav.map((sec) => (
                    <div key={sec.id} className="space-y-1">
                      <p className="text-[11px] font-black text-secondary uppercase">{ar ? sec.labelAr : sec.labelEn}</p>
                      {sec.hubs.map((hub) => {
                        const HubIcon = SIDEBAR_ICONS[hub.icon];
                        return (
                          <div key={hub.id} className="ps-2 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-xs font-black text-primary">
                                {HubIcon && <HubIcon size={12} className="shrink-0" />}
                                {ar ? hub.labelAr : hub.labelEn}
                              </span>
                              {hub.showTabs && (
                                <span className="text-[10px] font-bold text-secondary">
                                  ({hub.tabs.length} {ar ? 'تبويبات' : 'tabs'})
                                </span>
                              )}
                            </div>
                            {hub.showTabs && (
                              <div className="ps-3 flex flex-wrap gap-1">
                                {hub.tabs.map((tab) => (
                                  <span
                                    key={tab.pageId}
                                    className="px-1.5 py-0.5 rounded bg-background border border-cardAccent text-[10px] font-bold text-textPrimary"
                                  >
                                    {ar ? tab.labelAr : tab.labelEn}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

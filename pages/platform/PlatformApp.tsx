// Super Admin (platform owner) console on the web: separate login and session from store users.
// Dashboard per business type, tenants (create / status / plan / modules / retry provisioning) and platform audit.
// Every action is enforced and audited by /api/platform; this UI only presents it.
import React, { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Activity, ArrowRight, Bot, Building, Copy, ExternalLink, LayoutDashboard, LogOut, Menu, Plus, RefreshCw, Search, ShieldAlert, Store, Unplug, User, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { Modal } from '../../components/ui/Modal';
import { DataTable, type Column } from '../../components/dynamic/DataTable';
import { useAsync } from '../../components/dynamic/useAsync';
import { useToastStore } from '../../store/toastStore';
import { ApiError } from '../../services/web/apiClient';
import {
  STATUS_LABELS, platformApi, type CreateTenantInput, type PlatformAuditRow, type PlatformVertical, type TenantDetail, type TenantListItem, type TenantStatus,
} from '../../services/web/platformApi';
import { MODULES, type Vertical } from '../../core/modules/registry';
import { AUDIT_ACTIONS, AdminsNavIcon, ChangeMyPasswordDialog, TwoFactorDialog, PlatformAdminsPage, TenantAdminActions, TenantBackupsCard, TenantUsageCard } from './PlatformExtras';
import { TenantFeaturesPanel } from './TenantFeaturesPanel';
import { platformMcpApi } from '../../services/web/mcpApi';
import PlatformAiConnect from './PlatformAiConnect';
import PlatformConnectAuthorize from './PlatformConnectAuthorize';
import { KeyRound, Smartphone } from 'lucide-react';
import { promptDialog } from '../../store/dialogStore';
import { Select } from '../../components/ui/fields';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

const inputCls = 'w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold';
const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border border-cardAccent text-secondary hover:text-textPrimary disabled:opacity-50';
const errText = (e: unknown, ar: boolean) => (e instanceof Error ? e.message : (ar ? 'حدث خطأ غير متوقع' : 'Unexpected error'));
const fmt = (iso: string | null, ar: boolean) => (iso ? new Date(iso).toLocaleDateString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'medium' }) : '—');
const VLABEL: Record<Vertical, { nameAr: string; nameEn: string }> = {
  supermarket: { nameAr: 'سوبر ماركت', nameEn: 'Supermarket' },
  restaurant: { nameAr: 'مطعم', nameEn: 'Restaurant' },
  cafe: { nameAr: 'كافيه', nameEn: 'Cafe' },
};

const StatusBadge: React.FC<{ s: TenantStatus }> = ({ s }) => (
  <span className={`px-2 py-0.5 rounded-lg text-xs font-black ${STATUS_LABELS[s]?.cls ?? ''}`}>{STATUS_LABELS[s]?.label ?? s}</span>
);

// ====================================================================== shell + auth
type AuthState = { kind: 'loading' } | { kind: 'out' } | { kind: 'in'; name: string; email: string } | { kind: 'error'; message: string };

const PlatformApp: React.FC = () => {
  const { language, dir } = useLanguage();
  const ar = language === 'ar';
  const [auth, setAuth] = useState<AuthState>({ kind: 'loading' });
  const [changingPw, setChangingPw] = useState(false);
  const [twoFactor, setTwoFactor] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const check = () => {
    setAuth({ kind: 'loading' });
    platformApi.me().then(
      (r) => setAuth({ kind: 'in', name: (r.admin as any).name ?? '', email: (r.admin as any).email ?? '' }),
      (e) => setAuth(e instanceof ApiError && (e.status === 401 || e.status === 403) ? { kind: 'out' } : { kind: 'error', message: errText(e, ar) }),
    );
  };
  useEffect(check, []);

  if (auth.kind === 'loading') return <Centered><RefreshCw className="animate-spin text-primary" /></Centered>;
  if (auth.kind === 'error') {
    return (
      <Centered>
        <div className="text-center space-y-3" role="alert">
          <ShieldAlert className="mx-auto text-red-400" size={36} />
          <p className="font-black text-textPrimary">{auth.message}</p>
          <button onClick={check} className="px-5 py-2 rounded-2xl bg-primary text-background font-black">{ar ? 'إعادة المحاولة' : 'Retry'}</button>
        </div>
      </Centered>
    );
  }
  if (auth.kind === 'out') return <PlatformLogin onDone={check} />;

  const logout = async () => {
    try { await platformApi.logout(); } finally { setAuth({ kind: 'out' }); }
  };
  const nav = [
    { to: '/platform', end: true, label: ar ? 'لوحة المنصة' : 'Platform Dashboard', icon: LayoutDashboard },
    { to: '/platform/tenants', end: false, label: ar ? 'العملاء (المتاجر)' : 'Tenants (Stores)', icon: Store },
    { to: '/platform/admins', end: false, label: ar ? 'مشرفو المنصة' : 'Platform Admins', icon: AdminsNavIcon },
    { to: '/platform/audit', end: false, label: ar ? 'سجل المنصة' : 'Platform Audit', icon: Activity },
    { to: '/platform/ai-connect', end: false, label: ar ? 'الربط بالذكاء الاصطناعي' : 'AI Connect', icon: Bot },
  ];
  return (
    <div className="platform-console min-h-screen bg-background text-textPrimary flex flex-col md:flex-row" dir={dir}>
      <div className="md:hidden flex items-center justify-between px-4 py-3 bg-surface border-b border-cardAccent">
        <p className="font-black text-primary text-base">{ar ? 'إدارة المنصة' : 'Platform Admin'}</p>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(v => !v)}
          aria-label={ar ? 'تبديل القائمة' : 'Toggle Menu'}
          className="p-2 rounded-xl bg-background border border-cardAccent text-textPrimary"
        >
          {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}
      <aside className={`${mobileMenuOpen ? 'fixed inset-y-0 start-0 z-50 flex' : 'hidden'} md:flex w-60 shrink-0 bg-surface border-e border-cardAccent p-4 flex-col gap-1`}>
        <div className="mb-4 flex items-center justify-between">
          <div className="min-w-0">
            <p className="font-black text-primary text-lg">{ar ? 'إدارة المنصة' : 'Platform Admin'}</p>
            <p className="text-xs text-secondary font-bold truncate">{auth.name || auth.email}</p>
          </div>
          <button type="button" onClick={() => setMobileMenuOpen(false)} className="md:hidden p-1.5 text-secondary hover:text-textPrimary">
            <X size={16} />
          </button>
        </div>
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) => `flex items-center gap-2 px-3 py-2 rounded-2xl font-black text-sm ${isActive ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}>
            <n.icon size={16} /> {n.label}
          </NavLink>
        ))}
        <button onClick={() => setChangingPw(true)} className="mt-auto flex items-center gap-2 px-3 py-2 rounded-2xl font-black text-sm text-secondary hover:text-textPrimary"><KeyRound size={16} /> {ar ? 'تغيير كلمة مروري' : 'Change Password'}</button>
        <button onClick={() => setTwoFactor(true)} className="flex items-center gap-2 px-3 py-2 rounded-2xl font-black text-sm text-secondary hover:text-textPrimary"><Smartphone size={16} /> {ar ? 'التحقق بخطوتين' : 'Two-Factor Auth'}</button>
        <button onClick={logout} className="flex items-center gap-2 px-3 py-2 rounded-2xl font-black text-sm text-red-400 border border-red-500/20"><LogOut size={16} /> {ar ? 'خروج' : 'Sign Out'}</button>
        {changingPw && <ChangeMyPasswordDialog onClose={() => setChangingPw(false)} />}
        {twoFactor && <TwoFactorDialog onClose={() => setTwoFactor(false)} />}
      </aside>
      <main className="flex-1 min-w-0 p-4 md:p-6 overflow-y-auto">
        <Routes>
          <Route index element={<PlatformDashboard />} />
          <Route path="tenants" element={<TenantsPage />} />
          <Route path="tenants/:id" element={<TenantPage />} />
          <Route path="admins" element={<PlatformAdminsPage myEmail={auth.email} />} />
          <Route path="audit" element={<PlatformAudit />} />
          <Route path="ai-connect" element={<PlatformAiConnect />} />
          <Route path="connect" element={<PlatformConnectAuthorize />} />
          <Route path="*" element={<Navigate to="/platform" replace />} />
        </Routes>
      </main>
    </div>
  );
};
export default PlatformApp;

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { dir } = useLanguage();
  return <div className="platform-console min-h-screen bg-background flex items-center justify-center p-4" dir={dir}>{children}</div>;
};

const PlatformLogin: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) { setErr(ar ? 'أدخل البريد وكلمة المرور' : 'Enter email and password'); return; }
    if (needCode && !code.trim()) { setErr(ar ? 'أدخل رمز التحقق' : 'Enter verification code'); return; }
    setBusy(true); setErr('');
    try { await platformApi.login(email.trim(), password, needCode ? code.trim() : undefined); setPassword(''); setCode(''); onDone(); }
    catch (e2) {
      // the password was right and the account has two-step sign-in: ask for the code (no error shown for this step)
      if (e2 instanceof ApiError && e2.code === 'TOTP_REQUIRED') { setNeedCode(true); setErr(''); }
      else { setErr(errText(e2, ar)); if (e2 instanceof ApiError && e2.code === 'TOTP_INVALID') setCode(''); }
    } finally { setBusy(false); }
  };
  return (
    <Centered>
      <form onSubmit={submit} noValidate className="w-full max-w-sm bg-surface border border-cardAccent rounded-2xl p-6 space-y-4">
        <div className="text-center">
          <ShieldAlert className="mx-auto text-primary" size={36} />
          <h1 className="text-xl font-black text-textPrimary mt-2">{ar ? 'دخول مدير المنصة' : 'Platform Admin Sign In'}</h1>
          <p className="text-xs text-secondary font-bold">{ar ? 'هذه الصفحة لمالك المنصة فقط، وليست لموظفي المتاجر.' : 'This page is for platform owners only, not store staff.'}</p>
        </div>
        {err && <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{err}</p>}
        <div><label htmlFor="pl-email" className="text-xs font-black text-secondary">{ar ? 'البريد الإلكتروني' : 'Email'}</label>
          <input placeholder={language === 'ar' ? "admin@example.com" : "admin@example.com"} id="pl-email" type="email" dir="ltr" autoComplete="username" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div><label htmlFor="pl-pass" className="text-xs font-black text-secondary">{ar ? 'كلمة المرور' : 'Password'}</label>
          <input placeholder={language === 'ar' ? "كلمة المرور" : "Password"} id="pl-pass" type="password" dir="ltr" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        {needCode && <div><label htmlFor="pl-code" className="text-xs font-black text-secondary">{ar ? 'رمز التحقق (من تطبيق المصادقة، أو رمز استرداد)' : 'Verification Code (Authenticator app or recovery code)'}</label>
          <input placeholder={language === 'ar' ? "مثال: 123456" : "e.g. 123456"} id="pl-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={11} className={inputCls + ' tracking-widest text-center'} value={code} onChange={(e) => setCode(e.target.value)} /></div>}
        <button type="submit" disabled={busy} className="w-full bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? '...' : (ar ? 'دخول' : 'Sign In')}</button>
        <Link to="/login" className="block text-center text-xs text-secondary font-bold">{ar ? 'دخول موظفي المتجر' : 'Store Staff Sign In'}</Link>
      </form>
    </Centered>
  );
};

// ====================================================================== dashboard
const PlatformDashboard: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const v = useAsync(() => platformApi.verticals(), []);
  const totals = useMemo(() => {
    const t: Record<string, number> = {};
    for (const x of v.data ?? []) for (const [s, n] of Object.entries(x.tenants)) t[s] = (t[s] ?? 0) + (n ?? 0);
    return t;
  }, [v.data]);
  const all = Object.values(totals).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-black">{ar ? 'لوحة المنصة' : 'Platform Dashboard'}</h1>
        <p className="text-sm text-secondary font-bold">{ar ? 'كل فئة نشاط لها قاعدة بيانات مركزية، ولكل متجر قاعدة بيانات مستقلة.' : 'Each business vertical has a central registry, and each store has an isolated database.'}</p>
      </div>
      {v.error ? (
        <div role="alert" className="bg-red-500/10 border border-red-500/20 rounded-2xl p-5 text-red-400 font-black flex items-center justify-between">
          {v.error}<button className={btn} onClick={v.reload}>{ar ? 'إعادة المحاولة' : 'Retry'}</button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[{ k: 'all', label: ar ? 'إجمالي المتاجر' : 'Total Stores', n: all }, { k: 'active', label: ar ? 'نشط' : 'Active', n: totals.active ?? 0 }, { k: 'trial', label: ar ? 'تجربة' : 'Trial', n: totals.trial ?? 0 },
              { k: 'suspended', label: ar ? 'موقوف / فشل' : 'Suspended / Failed', n: (totals.suspended ?? 0) + (totals.failed ?? 0) }].map((c) => (
              <div key={c.k} className="bg-surface border border-cardAccent rounded-2xl p-5">
                <p className="text-xs text-secondary font-black">{c.label}</p>
                <p className="text-3xl font-black mt-1.5">{v.loading && !v.data ? '…' : c.n}</p>
              </div>
            ))}
          </div>
          <div className="grid md:grid-cols-3 gap-4">
            {(v.data ?? []).map((x) => (
              <VerticalCard key={x.id} v={x} />
            ))}
          </div>
        </>
      )}
    </div>
  );
};

const VerticalCard: React.FC<{ v: PlatformVertical }> = ({ v }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const n = Object.values(v.tenants).reduce((a, b) => a + (b ?? 0), 0);
  return (
    <div className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-black text-lg flex items-center gap-2"><Building size={18} className="text-primary shrink-0" /> {ar ? v.labelAr : v.labelEn}</h2>
        <Link to={`/platform/tenants?vertical=${v.id}`} className="text-xs font-black text-primary shrink-0">{n} {ar ? 'متجر' : 'stores'}</Link>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(Object.entries(v.tenants) as [TenantStatus, number][]).map(([s, c]) => <span key={s} className={`px-2.5 py-1 rounded-lg text-xs font-black ${STATUS_LABELS[s]?.cls}`}>{STATUS_LABELS[s]?.label ?? s}: {c}</span>)}
        {n === 0 && <span className="text-xs text-secondary font-bold">{ar ? 'لا متاجر بعد' : 'No stores yet'}</span>}
      </div>
      <div>
        <p className="text-xs font-black text-secondary mb-1.5">{ar ? 'الخطط' : 'Plans'}</p>
        <ul className="space-y-1.5">
          {v.plans.map((p) => (
            <li key={p.id} className="text-xs font-bold flex justify-between gap-2 bg-background/50 rounded-xl px-3 py-2">
              <span>{ar ? p.nameAr : p.nameEn}</span>
              <span className="text-secondary">{lim(p.limits.maxUsers)} {ar ? 'مستخدم' : 'users'} · {lim(p.limits.maxBranches)} {ar ? 'فرع' : 'branches'}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
const lim = (n: number) => (n >= 1e9 || !Number.isFinite(n) ? '∞' : String(n));

// ====================================================================== tenants list
const TenantsPage: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const [searchParams, setSearchParams] = useSearchParams();
  const vertical = searchParams.get('vertical') ?? '';
  const setVertical = (v: string) => {
    const next = new URLSearchParams(searchParams);
    if (v) next.set('vertical', v);
    else next.delete('vertical');
    setSearchParams(next, { replace: true });
  };
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const verticals = useAsync(() => platformApi.verticals(), []);
  const list = useAsync(() => platformApi.tenants({ vertical: vertical || undefined, status: status || undefined, q: query || undefined }), [vertical, status, query]);
  const navigate = useNavigate();

  const columns: Column<TenantListItem>[] = [
    { key: 'name', label: ar ? 'المتجر' : 'Store', render: (t) => (
      <Link to={`/platform/tenants/${t.id}`} className="block group">
        <p className="font-black group-hover:text-primary transition-colors">{t.name}</p>
        <p className="text-xs text-secondary" dir="ltr">{t.slug}</p>
      </Link>
    ) },
    { key: 'vertical', label: ar ? 'الفئة' : 'Vertical', render: (t) => ar ? VLABEL[t.vertical].nameAr : VLABEL[t.vertical].nameEn },
    { key: 'planId', label: ar ? 'الخطة' : 'Plan', render: (t) => { const p = verticals.data?.find((v) => v.id === t.vertical)?.plans.find((pl) => pl.id === t.planId); return p ? (ar ? p.nameAr : p.nameEn) : t.planId; } },
    { key: 'status', label: ar ? 'الحالة' : 'Status', render: (t) => <StatusBadge s={t.status} /> },
    { key: 'db', label: ar ? 'قاعدة البيانات' : 'Database', render: (t) => <span className="text-xs" dir="ltr">{t.database.status ?? '—'}{t.database.schemaVersion ? ` · v${t.database.schemaVersion}` : ''}</span> },
    { key: 'createdAt', label: ar ? 'الإنشاء' : 'Created', render: (t) => fmt(t.createdAt, ar) },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h1 className="text-2xl font-black">{ar ? 'العملاء (المتاجر)' : 'Tenants (Stores)'}</h1>
        <button disabled={!verticals.data} onClick={() => setCreating(true)} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm disabled:opacity-50"><Plus size={16} /> {ar ? 'متجر جديد' : 'New Store'}</button>
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(search.trim()); }}>
        <Select aria-label={ar ? 'الفئة' : 'Vertical'} value={vertical} onChange={(e) => setVertical(e.target.value)} className="px-3 py-2 bg-surface border border-cardAccent rounded-2xl font-bold text-sm">
          <option value="">{ar ? 'كل الفئات' : 'All Verticals'}</option>
          {(Object.keys(VLABEL) as Vertical[]).map((v) => <option key={v} value={v}>{ar ? VLABEL[v].nameAr : VLABEL[v].nameEn}</option>)}
        </Select>
        <Select aria-label={ar ? 'الحالة' : 'Status'} value={status} onChange={(e) => setStatus(e.target.value)} className="px-3 py-2 bg-surface border border-cardAccent rounded-2xl font-bold text-sm">
          <option value="">{ar ? 'كل الحالات' : 'All Statuses'}</option>
          {(Object.keys(STATUS_LABELS) as TenantStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s].label}</option>)}
        </Select>
        <div className="flex-1 min-w-[200px] flex gap-2">
          <input aria-label={ar ? 'بحث' : 'Search'} placeholder={ar ? 'بحث بالاسم أو الرمز' : 'Search by name or code'} value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} className="flex-1 px-3 py-2 bg-surface border border-cardAccent rounded-2xl font-bold text-sm" />
          <button type="submit" className={btn}><Search size={14} /> {ar ? 'بحث' : 'Search'}</button>
        </div>
      </form>
      <DataTable columns={columns} rows={list.data} rowKey={(t) => t.id} loading={list.loading} error={list.error} onRetry={list.reload}
        emptyTitle={query || status || vertical ? (ar ? 'لا نتائج مطابقة' : 'No matching results') : (ar ? 'لا توجد متاجر بعد' : 'No stores yet')} emptyHint={query || status || vertical ? (ar ? 'غيّر عوامل التصفية.' : 'Try changing filters.') : (ar ? 'أنشئ أول متجر من زر «متجر جديد».' : 'Create your first store using "New Store".')}
        actions={(t) => <Link className={btn} to={`/platform/tenants/${t.id}`}>{ar ? 'إدارة' : 'Manage'}</Link>} />
      {creating && verticals.data && (
        <CreateTenantDialog verticals={verticals.data} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); navigate(`/platform/tenants/${id}`); }} />
      )}
    </div>
  );
};

const CreateTenantDialog: React.FC<{ verticals: PlatformVertical[]; onClose: () => void; onCreated: (id: string) => void }> = ({ verticals, onClose, onCreated }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const [f, setF] = useState({ vertical: verticals[0]?.id ?? 'restaurant', name: '', slug: '', planId: '', status: 'trial' as 'trial' | 'active', trialDays: '14', phone: '',
    ownerUsername: 'owner', ownerName: '', ownerEmail: '', ownerPassword: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const plans = verticals.find((v) => v.id === f.vertical)?.plans ?? [];
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (f.name.trim().length < 2) errs.name = ar ? 'اسم المتجر مطلوب' : 'Store name is required';
    if (!/^[a-z0-9][a-z0-9-]{3,31}$/.test(f.slug.trim().toLowerCase())) errs.slug = ar ? 'رمز المتجر: 4-32 حرفاً إنجليزياً صغيراً/أرقام/شرطة' : 'Store code: 4-32 lowercase letters/numbers/hyphens';
    if (!f.planId) errs.planId = ar ? 'اختر الخطة' : 'Select a plan';
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(f.ownerUsername.trim().toLowerCase())) errs['owner.username'] = ar ? 'اسم الدخول: 3-32 حرفاً إنجليزياً صغيراً أو أرقاماً' : 'Username: 3-32 lowercase letters or numbers';
    if (f.ownerName.trim().length < 2) errs['owner.displayName'] = ar ? 'اسم المالك مطلوب' : 'Owner name is required';
    if (f.ownerPassword.length < 8) errs['owner.password'] = ar ? 'كلمة المرور 8 أحرف على الأقل' : 'Password must be at least 8 characters';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body: CreateTenantInput = {
      vertical: f.vertical as Vertical, name: f.name.trim(), slug: f.slug.trim().toLowerCase(), planId: f.planId, status: f.status,
      trialDays: f.status === 'trial' ? Number(f.trialDays) || 14 : undefined, phone: f.phone.trim() || undefined,
      owner: { username: f.ownerUsername.trim().toLowerCase(), displayName: f.ownerName.trim(), email: f.ownerEmail.trim() || undefined, password: f.ownerPassword },
    };
    try {
      const t = await platformApi.createTenant(body);
      addToast(ar ? `تم إنشاء «${t.name}» وقاعدة بياناته` : `Created "${t.name}" and its database`, 'success');
      onCreated(t.id);
    } catch (err) {
      setErrors(err instanceof ApiError && err.fields ? err.fields : { _: errText(err, ar) });
    } finally { setBusy(false); }
  };
  const Err = ({ k }: { k: string }) => (errors[k] ? <p className="text-xs font-bold text-red-400 mt-1">{errors[k]}</p> : null);
  const L = ({ id, children }: { id: string; children: React.ReactNode }) => <label htmlFor={id} className="text-xs font-black text-secondary">{children}</label>;
  return (
    <Modal isOpen onClose={busy ? () => undefined : onClose}>
      <Modal.Header title={ar ? 'متجر جديد' : 'New Store'} subtitle={ar ? 'تُنشأ له قاعدة بيانات مستقلة تحت قاعدة فئته المركزية' : 'Provisions an isolated database under its vertical registry'} />
      <Modal.Body>
        <form id="tenant-form" onSubmit={submit} noValidate className="space-y-3">
          {errors._ && <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{errors._}</p>}
          <div className="grid grid-cols-2 gap-2">
            <div><L id="t-v">{ar ? 'الفئة' : 'Vertical'}</L>
              <Select id="t-v" placeholder={ar ? 'اختر الفئة...' : 'Select vertical...'} className={inputCls} value={f.vertical} onChange={(e) => setF({ ...f, vertical: e.target.value as Vertical, planId: '' })}>
                {verticals.map((v) => <option key={v.id} value={v.id}>{ar ? v.labelAr : v.labelEn}</option>)}
              </Select></div>
            <div><L id="t-plan">{ar ? 'الخطة *' : 'Plan *'}</L>
              <Select id="t-plan" placeholder={ar ? 'اختر الخطة...' : 'Select plan...'} className={inputCls} value={f.planId} onChange={set('planId')}>
                <option value="">—</option>
                {plans.map((p) => <option key={p.id} value={p.id}>{ar ? p.nameAr : p.nameEn}</option>)}
              </Select><Err k="planId" /></div>
          </div>
          <div><L id="t-name">{ar ? 'اسم المتجر *' : 'Store Name *'}</L><input id="t-name" placeholder={ar ? 'مثال: متجر البركة' : 'e.g. Al-Baraka Store'} className={inputCls} value={f.name} onChange={set('name')} /><Err k="name" /></div>
          <div><L id="t-slug">{ar ? 'رمز المتجر (يُكتب عند الدخول) *' : 'Store Code (used at login) *'}</L><input id="t-slug" dir="ltr" placeholder={ar ? 'مثال: albaraka-store' : 'albaraka-store'} className={inputCls} value={f.slug} onChange={set('slug')} /><Err k="slug" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><L id="t-status">{ar ? 'الحالة' : 'Status'}</L>
              <Select id="t-status" placeholder={ar ? 'اختر الحالة...' : 'Select status...'} className={inputCls} value={f.status} onChange={set('status')}><option value="trial">{ar ? 'تجربة' : 'Trial'}</option><option value="active">{ar ? 'نشط' : 'Active'}</option></Select></div>
            {f.status === 'trial' && <div><L id="t-days">{ar ? 'أيام التجربة' : 'Trial Days'}</L><input id="t-days" dir="ltr" inputMode="numeric" placeholder="14" className={inputCls} value={f.trialDays} onChange={set('trialDays')} /><Err k="trialDays" /></div>}
          </div>
          <div><L id="t-phone">{ar ? 'الهاتف' : 'Phone'}</L><input id="t-phone" dir="ltr" inputMode="tel" placeholder="05xxxxxxxx" className={inputCls} value={f.phone} onChange={set('phone')} /></div>
          <fieldset className="border border-cardAccent rounded-2xl p-4 space-y-2.5">
            <legend className="text-xs font-black text-secondary px-1">{ar ? 'حساب المالك' : 'Owner Account'}</legend>
            <div className="grid grid-cols-2 gap-2">
              <div><L id="o-user">{ar ? 'اسم الدخول' : 'Username'}</L><input id="o-user" dir="ltr" placeholder={ar ? 'مثال: owner' : 'owner'} className={inputCls} value={f.ownerUsername} onChange={set('ownerUsername')} /><Err k="owner.username" /></div>
              <div><L id="o-name">{ar ? 'الاسم *' : 'Name *'}</L><input id="o-name" placeholder={ar ? 'أدخل اسم المالك...' : 'Enter owner name...'} className={inputCls} value={f.ownerName} onChange={set('ownerName')} /><Err k="owner.displayName" /></div>
            </div>
            <div><L id="o-email">{ar ? 'البريد' : 'Email'}</L><input id="o-email" dir="ltr" type="email" placeholder={ar ? 'مثال: owner@example.com' : 'owner@example.com'} className={inputCls} value={f.ownerEmail} onChange={set('ownerEmail')} /></div>
            <div><L id="o-pass">{ar ? 'كلمة مرور مؤقتة *' : 'Temporary Password *'}</L><input id="o-pass" dir="ltr" type="password" autoComplete="new-password" placeholder={ar ? '8 أحرف على الأقل...' : 'At least 8 characters...'} className={inputCls} value={f.ownerPassword} onChange={set('ownerPassword')} /><Err k="owner.password" />
              <p className="text-[11px] text-secondary font-bold mt-1">{ar ? 'سيُطلب من المالك تغييرها عند أول دخول.' : 'Owner will be asked to change it on first sign in.'}</p></div>
          </fieldset>
        </form>
      </Modal.Body>
      <Modal.Footer>
        <div className="flex gap-2">
          <button type="submit" form="tenant-form" disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? (ar ? 'جارٍ إنشاء قاعدة البيانات…' : 'Creating database…') : (ar ? 'إنشاء المتجر' : 'Create Store')}</button>
          <button type="button" disabled={busy} onClick={onClose} className="px-5 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">{ar ? 'إلغاء' : 'Cancel'}</button>
        </div>
      </Modal.Footer>
    </Modal>
  );
};

// ====================================================================== tenant detail
const TenantPage: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { id = '' } = useParams();
  const { addToast } = useToastStore();
  const t = useAsync(() => platformApi.tenant(id), [id]);
  const verticals = useAsync(() => platformApi.verticals(), []);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); addToast(ok, 'success'); t.reload(); } catch (e) { addToast(errText(e, ar), 'error'); } finally { setBusy(null); }
  };

  if (t.error) {
    return (
      <div role="alert" className="space-y-3">
        <Link to="/platform/tenants" className="text-sm font-black text-secondary inline-flex items-center gap-1"><ArrowRight size={14} /> {ar ? 'العملاء' : 'Tenants'}</Link>
        <p className="text-red-400 font-black">{t.error}</p><button className={btn} onClick={t.reload}>{ar ? 'إعادة المحاولة' : 'Retry'}</button>
      </div>
    );
  }
  if (!t.data) return <RefreshCw className="animate-spin text-primary" />;
  const d: TenantDetail = t.data;
  const plans = verticals.data?.find((v) => v.id === d.vertical)?.plans ?? [];
  const currentPlan = plans.find((p) => p.id === d.planId);
  const ownerUsername = d.ownerUsername ?? d.ownerAccount?.username ?? null;
  const ownerDisplayName = d.ownerName ?? d.ownerAccount?.displayName ?? null;
  const ownerEmail = d.ownerEmail ?? d.ownerAccount?.email ?? null;
  const loginQuery = new URLSearchParams({ store: d.slug, ...(ownerUsername ? { username: ownerUsername } : {}) }).toString();
  const loginHashPath = `/login?${loginQuery}`;
  const loginFullUrl = `${window.location.origin}${window.location.pathname}#${loginHashPath}`;

  const copyText = (value: string, label: string) => {
    void navigator.clipboard?.writeText(value).then(
      () => addToast(ar ? `تم نسخ ${label}` : `Copied ${label}`, 'success'),
      () => addToast(ar ? 'تعذر النسخ إلى الحافظة' : 'Failed to copy to clipboard', 'error'),
    );
  };

  const copyLoginSummary = () => {
    const lines = [
      `${ar ? 'المؤسسة' : 'Organization'}: ${d.name}`,
      `${ar ? 'رمز المتجر' : 'Store Code'}: ${d.slug}`,
      ...(ownerUsername ? [`${ar ? 'اسم المستخدم' : 'Username'}: ${ownerUsername}`] : []),
      ...(ownerEmail ? [`${ar ? 'البريد الإلكتروني' : 'Email'}: ${ownerEmail}`] : []),
      `${ar ? 'رابط الدخول' : 'Login URL'}: ${loginFullUrl}`,
    ];
    copyText(lines.join('\n'), ar ? 'بيانات الدخول' : 'login details');
  };

  const suspend = async () => {
    const reason = await promptDialog(ar ? 'سبب الإيقاف (يظهر في السجل):' : 'Suspension reason (shown in log):', '');
    if (reason === null) return;
    void run('status', () => platformApi.setStatus(d.id, 'suspended', reason), ar ? 'تم إيقاف المتجر؛ لن يتمكن مستخدموه من العمل حتى إعادة التفعيل' : 'Store suspended; users cannot access until reactivated');
  };

  return (
    <div className="space-y-4">
      <Link to="/platform/tenants" className="text-sm font-black text-secondary inline-flex items-center gap-1"><ArrowRight size={14} /> {ar ? 'العملاء' : 'Tenants'}</Link>
      <div className="bg-surface border border-cardAccent rounded-2xl p-5 flex flex-wrap gap-4 justify-between">
        <div>
          <h1 className="text-2xl font-black">{d.name}</h1>
          <p className="text-sm text-secondary font-bold"><span dir="ltr">{d.slug}</span> · {ar ? VLABEL[d.vertical].nameAr : VLABEL[d.vertical].nameEn} · {ar ? 'أنشئ' : 'Created'} {fmt(d.createdAt, ar)}</p>
          <p className="text-sm text-secondary font-bold mt-1">
            {ar ? 'المالك' : 'Owner'}: {ownerDisplayName ?? '—'}
            {ownerUsername ? <> · {ar ? 'اسم المستخدم' : 'Username'}: <span dir="ltr" className="font-mono text-textPrimary">{ownerUsername}</span></> : null}
            {ownerEmail ? <> · <span dir="ltr">{ownerEmail}</span></> : null}
          </p>
          {d.status === 'suspended' && d.suspendedReason && <p className="text-sm text-red-400 font-bold mt-1">{ar ? 'سبب الإيقاف' : 'Suspension Reason'}: {d.suspendedReason}</p>}
          {d.status === 'trial' && <p className="text-sm text-amber-500 font-bold mt-1">{ar ? 'تنتهي التجربة' : 'Trial Ends'}: {fmt(d.trialEndsAt, ar)}</p>}
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusBadge s={d.status} />
          <div className="flex flex-wrap gap-1.5">
            {d.status !== 'active' && d.status !== 'provisioning' && d.status !== 'failed' && (
              <button className={btn} disabled={!!busy} onClick={() => run('status', () => platformApi.setStatus(d.id, 'active'), ar ? 'تم تفعيل المتجر' : 'Store activated')}>{ar ? 'تفعيل' : 'Activate'}</button>
            )}
            {(d.status === 'active' || d.status === 'trial' || d.status === 'past_due') && <button className={btn} disabled={!!busy} onClick={suspend}>{ar ? 'إيقاف' : 'Suspend'}</button>}
            {(d.status === 'failed' || d.status === 'provisioning') && (
              <button className={btn} disabled={!!busy} onClick={() => run('retry', () => platformApi.retryProvisioning(d.id), ar ? 'تمت إعادة التجهيز' : 'Provisioning retried')}><RefreshCw size={13} /> {ar ? 'إعادة التجهيز' : 'Retry Provisioning'}</button>
            )}
          </div>
          <TenantAdminActions d={d} busy={!!busy} onChanged={t.reload} />
        </div>
      </div>

      {/* Full organization & owner login details */}
      <div className="grid lg:grid-cols-2 gap-4">
        <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-black flex items-center gap-2"><Building size={16} className="text-primary" /> {ar ? 'بيانات المؤسسة' : 'Organization Details'}</h2>
            <span className="text-xs font-bold text-secondary">{ar ? VLABEL[d.vertical].nameAr : VLABEL[d.vertical].nameEn}</span>
          </div>
          <dl className="grid sm:grid-cols-2 gap-2.5 text-sm">
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">{ar ? 'اسم المؤسسة / المتجر' : 'Organization / Store Name'}</dt>
              <dd className="font-black text-textPrimary mt-0.5 break-words">{d.name}</dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">{ar ? 'رمز المتجر (للدخول)' : 'Store Code (Login)'}</dt>
              <dd className="mt-0.5 flex items-center justify-between gap-2">
                <span dir="ltr" className="font-mono font-black text-primary select-all">{d.slug}</span>
                <button type="button" className="text-secondary hover:text-primary" title={ar ? 'نسخ رمز المتجر' : 'Copy store code'} onClick={() => copyText(d.slug, ar ? 'رمز المتجر' : 'store code')}><Copy size={14} /></button>
              </dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">{ar ? 'رقم الهاتف' : 'Phone'}</dt>
              <dd className="mt-0.5 flex items-center justify-between gap-2">
                <span dir="ltr" className="font-bold text-textPrimary">{d.phone || '—'}</span>
                {d.phone && <button type="button" className="text-secondary hover:text-primary" title={ar ? 'نسخ الهاتف' : 'Copy phone'} onClick={() => copyText(d.phone!, ar ? 'رقم الهاتف' : 'phone')}><Copy size={14} /></button>}
              </dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">{ar ? 'الخطة الحالية' : 'Current Plan'}</dt>
              <dd className="font-black text-textPrimary mt-0.5">{currentPlan ? (ar ? currentPlan.nameAr : currentPlan.nameEn) : d.planId}</dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">{ar ? 'تاريخ الإنشاء' : 'Created At'}</dt>
              <dd className="font-bold text-textPrimary mt-0.5">{fmt(d.createdAt, ar)}</dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">{ar ? 'قاعدة البيانات' : 'Database'}</dt>
              <dd dir="ltr" className="font-mono text-xs font-bold text-textPrimary mt-0.5 truncate" title={d.database?.name ?? ''}>
                {d.database?.name ?? '—'}{d.database?.schemaVersion ? ` · v${d.database.schemaVersion}` : ''}
              </dd>
            </div>
            <div className="sm:col-span-2 bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">{ar ? 'المعرّف الفريد (Tenant ID)' : 'Unique ID (Tenant ID)'}</dt>
              <dd className="mt-0.5 flex items-center justify-between gap-2">
                <span dir="ltr" className="font-mono text-xs font-bold text-secondary select-all truncate">{d.id}</span>
                <button type="button" className="text-secondary hover:text-primary shrink-0" title={ar ? 'نسخ المعرّف' : 'Copy ID'} onClick={() => copyText(d.id, ar ? 'معرّف المؤسسة' : 'Tenant ID')}><Copy size={14} /></button>
              </dd>
            </div>
          </dl>
        </section>

        <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-black flex items-center gap-2"><User size={16} className="text-primary" /> {ar ? 'بيانات المالك والدخول' : 'Owner & Login Details'}</h2>
              {d.ownerAccount && (
                <span className={`px-2.5 py-0.5 rounded-lg text-xs font-black ${!d.ownerAccount.isActive || d.ownerAccount.locked ? 'bg-red-500/10 text-red-400' : 'bg-green-500/10 text-green-500'}`}>
                  {!d.ownerAccount.isActive ? (ar ? 'حساب موقوف' : 'Inactive Account') : d.ownerAccount.locked ? (ar ? 'مقفل مؤقتاً' : 'Temporarily Locked') : (ar ? 'حساب نشط' : 'Active Account')}
                </span>
              )}
            </div>
            <dl className="grid sm:grid-cols-2 gap-2.5 text-sm">
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">{ar ? 'اسم المالك' : 'Owner Name'}</dt>
                <dd className="font-black text-textPrimary mt-0.5 break-words">{ownerDisplayName || '—'}</dd>
              </div>
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">{ar ? 'اسم المستخدم (Username)' : 'Username'}</dt>
                <dd className="mt-0.5 flex items-center justify-between gap-2">
                  <span dir="ltr" className="font-mono font-black text-primary select-all">{ownerUsername || '—'}</span>
                  {ownerUsername && <button type="button" className="text-secondary hover:text-primary" title={ar ? 'نسخ اسم المستخدم' : 'Copy username'} onClick={() => copyText(ownerUsername, ar ? 'اسم المستخدم' : 'username')}><Copy size={14} /></button>}
                </dd>
              </div>
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">{ar ? 'البريد الإلكتروني' : 'Email'}</dt>
                <dd className="mt-0.5 flex items-center justify-between gap-2">
                  <span dir="ltr" className="font-bold text-textPrimary truncate">{ownerEmail || '—'}</span>
                  {ownerEmail && <button type="button" className="text-secondary hover:text-primary shrink-0" title={ar ? 'نسخ البريد' : 'Copy email'} onClick={() => copyText(ownerEmail, ar ? 'البريد الإلكتروني' : 'email')}><Copy size={14} /></button>}
                </dd>
              </div>
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">{ar ? 'آخر دخول للمالك' : 'Owner Last Login'}</dt>
                <dd className="font-bold text-textPrimary mt-0.5">
                  {d.ownerAccount?.lastLoginAt ? new Date(d.ownerAccount.lastLoginAt).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) : (ar ? 'لم يسجّل الدخول بعد' : 'Never signed in')}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-secondary font-bold">
              {ar ? 'كلمة المرور محفوظة مشفّرة ولا يمكن عرضها؛ للدخول بحساب المالك يمكنك تعيين كلمة مرور مؤقتة جديدة من زر «كلمة مرور المالك» أعلاه.' : 'Password is stored encrypted and cannot be viewed; you can set a new temporary password via "Owner Password" above.'}
              {d.ownerAccount?.mustChangePassword ? (ar ? ' (سيُطلب تغيير كلمة المرور عند الدخول القادم)' : ' (Password change required on next login)') : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 pt-2 border-t border-cardAccent/60">
            <a
              href={`#${loginHashPath}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-background text-xs font-black"
            >
              <ExternalLink size={14} /> {ar ? 'فتح صفحة الدخول للمتجر' : 'Open Store Login Page'}
            </a>
            <button type="button" className={btn} onClick={copyLoginSummary}>
              <Copy size={14} /> {ar ? 'نسخ بيانات الدخول' : 'Copy Login Details'}
            </button>
          </div>
        </section>
      </div>

      {d.status !== 'provisioning' && d.status !== 'failed' && <TenantUsageCard tenantId={d.id} />}
      {d.status !== 'provisioning' && d.status !== 'failed' && <TenantBackupsCard tenantId={d.id} />}
      {d.status !== 'provisioning' && d.status !== 'failed' && <TenantMcpOversightCard tenantId={d.id} />}

      <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
        <h2 className="font-black">{ar ? 'الخطة' : 'Plan'}</h2>
        <div className="flex flex-wrap gap-2.5">
          {plans.map((p) => (
            <button key={p.id} disabled={!!busy || p.id === d.planId} onClick={() => run('plan', () => platformApi.setPlan(d.id, p.id), ar ? `تم التحويل إلى ${p.nameAr}` : `Switched to ${p.nameEn}`)}
              className={`px-4 py-2.5 rounded-xl border text-sm font-black ${p.id === d.planId ? 'bg-primary text-background border-primary' : 'border-cardAccent text-secondary'}`}>
              {ar ? p.nameAr : p.nameEn}<span className="block text-[11px] font-bold opacity-80">{lim(p.limits.maxUsers)} {ar ? 'مستخدم' : 'users'} · {lim(p.limits.maxBranches)} {ar ? 'فرع' : 'branches'} · {lim(p.limits.maxItems)} {ar ? 'صنف' : 'items'}</span>
            </button>
          ))}
          {verticals.loading && !plans.length && <span className="text-secondary text-sm">…</span>}
        </div>
      </section>

      <TenantFeaturesPanel tenant={d} plans={plans} onSaved={t.reload} />
    </div>
  );
};

const TenantMcpOversightCard: React.FC<{ tenantId: string }> = ({ tenantId }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const s = useAsync(() => platformMcpApi.getTenantOversight(tenantId), [tenantId]);
  const [revoking, setRevoking] = useState(false);

  const revokeAll = async () => {
    setRevoking(true);
    try {
      await platformMcpApi.revokeAllTenantGrants(tenantId);
      addToast(ar ? 'تم فصل كل اتصالات المتجر' : 'All store AI connections disconnected', 'success');
      s.reload();
    } catch (e) {
      addToast(errText(e, ar), 'error');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-black flex items-center gap-2">
          <Bot size={16} className="text-primary" /> {ar ? 'اتصالات الذكاء الاصطناعي (MCP)' : 'AI Connections (MCP)'}
        </h2>
        {(s.data?.activeGrants ?? 0) > 0 && (
          <button type="button" disabled={revoking} onClick={revokeAll} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20 text-xs font-black disabled:opacity-50">
            <Unplug size={13} /> {ar ? 'فصل كل اتصالات المتجر' : 'Disconnect All Connections'}
          </button>
        )}
      </div>
      {s.error ? (
        <p className="text-xs font-bold text-red-400">{s.error}</p>
      ) : !s.data ? (
        <RefreshCw className="animate-spin text-primary" size={16} />
      ) : (
        <div className="grid sm:grid-cols-2 gap-2.5 text-sm">
          <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
            <p className="text-[11px] font-black text-secondary">{ar ? 'الاتصالات النشطة' : 'Active Connections'}</p>
            <p className="font-black text-textPrimary mt-0.5">{s.data.activeGrants}</p>
          </div>
          <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
            <p className="text-[11px] font-black text-secondary">{ar ? 'آخر استخدام' : 'Last Used'}</p>
            <p className="font-bold text-textPrimary mt-0.5">
              {s.data.lastUsedAt ? new Date(s.data.lastUsedAt).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}
            </p>
          </div>
        </div>
      )}
    </section>
  );
};

// ====================================================================== audit
const PlatformAudit: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const a = useAsync(() => platformApi.audit(), []);
  const columns: Column<PlatformAuditRow>[] = [
    { key: 'at', label: ar ? 'الوقت' : 'Time', render: (r) => new Date(r.at).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'short', timeStyle: 'medium' }) },
    { key: 'admin', label: ar ? 'المشرف' : 'Admin', render: (r) => r.admin_name ?? '—' },
    { key: 'action', label: ar ? 'العملية' : 'Action', render: (r) => <span className="font-black">{AUDIT_ACTIONS[r.action] ? (ar ? AUDIT_ACTIONS[r.action].labelAr : AUDIT_ACTIONS[r.action].labelEn) : r.action}</span> },
    { key: 'entity', label: ar ? 'الكيان' : 'Entity', render: (r) => <span className="text-xs" dir="ltr">{r.entity ?? '—'} {r.entity_id ? String(r.entity_id).slice(0, 8) : ''}</span> },
    { key: 'meta', label: ar ? 'التفاصيل' : 'Details', render: (r) => <span dir="ltr" className="text-xs text-secondary font-mono break-all">{r.meta ? JSON.stringify(r.meta).slice(0, 140) : '—'}</span> },
    { key: 'ip', label: 'IP', render: (r) => <span dir="ltr" className="text-xs">{r.ip ?? '—'}</span> },
  ];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-black">{ar ? 'سجل المنصة' : 'Platform Audit'}</h1>
      <DataTable columns={columns} rows={a.data} rowKey={(r) => String(r.id)} loading={a.loading} error={a.error} onRetry={a.reload} emptyTitle={ar ? 'لا عمليات بعد' : 'No audit entries yet'} />
    </div>
  );
};

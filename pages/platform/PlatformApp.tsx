// Super Admin (platform owner) console on the web: separate login and session from store users.
// Dashboard per business type, tenants (create / status / plan / modules / retry provisioning) and platform audit.
// Every action is enforced and audited by /api/platform; this UI only presents it.
import React, { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Activity, ArrowRight, Building, Copy, ExternalLink, LayoutDashboard, LogOut, Menu, Plus, RefreshCw, Search, ShieldAlert, Store, User, X } from 'lucide-react';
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
import { KeyRound, Smartphone } from 'lucide-react';
import { promptDialog } from '../../store/dialogStore';
import { Select } from '../../components/ui/fields';

const inputCls = 'w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold';
const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border border-cardAccent text-secondary hover:text-textPrimary disabled:opacity-50';
const errText = (e: unknown) => (e instanceof Error ? e.message : 'حدث خطأ غير متوقع');
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('ar-SA', { dateStyle: 'medium' }) : '—');
const VLABEL: Record<Vertical, string> = { supermarket: 'سوبر ماركت', restaurant: 'مطعم', cafe: 'كافيه' };

const StatusBadge: React.FC<{ s: TenantStatus }> = ({ s }) => (
  <span className={`px-2 py-0.5 rounded-lg text-xs font-black ${STATUS_LABELS[s]?.cls ?? ''}`}>{STATUS_LABELS[s]?.label ?? s}</span>
);

// ====================================================================== shell + auth
type AuthState = { kind: 'loading' } | { kind: 'out' } | { kind: 'in'; name: string; email: string } | { kind: 'error'; message: string };

const PlatformApp: React.FC = () => {
  const { dir } = useLanguage();
  const [auth, setAuth] = useState<AuthState>({ kind: 'loading' });
  const [changingPw, setChangingPw] = useState(false);
  const [twoFactor, setTwoFactor] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const check = () => {
    setAuth({ kind: 'loading' });
    platformApi.me().then(
      (r) => setAuth({ kind: 'in', name: (r.admin as any).name ?? '', email: (r.admin as any).email ?? '' }),
      (e) => setAuth(e instanceof ApiError && (e.status === 401 || e.status === 403) ? { kind: 'out' } : { kind: 'error', message: errText(e) }),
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
          <button onClick={check} className="px-5 py-2 rounded-2xl bg-primary text-background font-black">إعادة المحاولة</button>
        </div>
      </Centered>
    );
  }
  if (auth.kind === 'out') return <PlatformLogin onDone={check} />;

  const logout = async () => {
    try { await platformApi.logout(); } finally { setAuth({ kind: 'out' }); }
  };
  const nav = [
    { to: '/platform', end: true, label: 'لوحة المنصة', icon: LayoutDashboard },
    { to: '/platform/tenants', end: false, label: 'العملاء (المتاجر)', icon: Store },
    { to: '/platform/admins', end: false, label: 'مشرفو المنصة', icon: AdminsNavIcon },
    { to: '/platform/audit', end: false, label: 'سجل المنصة', icon: Activity },
  ];
  return (
    <div className="platform-console min-h-screen bg-background text-textPrimary flex flex-col md:flex-row" dir={dir}>
      <div className="md:hidden flex items-center justify-between px-4 py-3 bg-surface border-b border-cardAccent">
        <p className="font-black text-primary text-base">إدارة المنصة</p>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(v => !v)}
          aria-label="Toggle Menu"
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
            <p className="font-black text-primary text-lg">إدارة المنصة</p>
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
        <button onClick={() => setChangingPw(true)} className="mt-auto flex items-center gap-2 px-3 py-2 rounded-2xl font-black text-sm text-secondary hover:text-textPrimary"><KeyRound size={16} /> تغيير كلمة مروري</button>
        <button onClick={() => setTwoFactor(true)} className="flex items-center gap-2 px-3 py-2 rounded-2xl font-black text-sm text-secondary hover:text-textPrimary"><Smartphone size={16} /> التحقق بخطوتين</button>
        <button onClick={logout} className="flex items-center gap-2 px-3 py-2 rounded-2xl font-black text-sm text-red-400 border border-red-500/20"><LogOut size={16} /> خروج</button>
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) { setErr('أدخل البريد وكلمة المرور'); return; }
    if (needCode && !code.trim()) { setErr('أدخل رمز التحقق'); return; }
    setBusy(true); setErr('');
    try { await platformApi.login(email.trim(), password, needCode ? code.trim() : undefined); setPassword(''); setCode(''); onDone(); }
    catch (e2) {
      // the password was right and the account has two-step sign-in: ask for the code (no error shown for this step)
      if (e2 instanceof ApiError && e2.code === 'TOTP_REQUIRED') { setNeedCode(true); setErr(''); }
      else { setErr(errText(e2)); if (e2 instanceof ApiError && e2.code === 'TOTP_INVALID') setCode(''); }
    } finally { setBusy(false); }
  };
  return (
    <Centered>
      <form onSubmit={submit} noValidate className="w-full max-w-sm bg-surface border border-cardAccent rounded-2xl p-6 space-y-4">
        <div className="text-center">
          <ShieldAlert className="mx-auto text-primary" size={36} />
          <h1 className="text-xl font-black text-textPrimary mt-2">دخول مدير المنصة</h1>
          <p className="text-xs text-secondary font-bold">هذه الصفحة لمالك المنصة فقط، وليست لموظفي المتاجر.</p>
        </div>
        {err && <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{err}</p>}
        <div><label htmlFor="pl-email" className="text-xs font-black text-secondary">البريد الإلكتروني</label>
          <input id="pl-email" type="email" dir="ltr" autoComplete="username" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div><label htmlFor="pl-pass" className="text-xs font-black text-secondary">كلمة المرور</label>
          <input id="pl-pass" type="password" dir="ltr" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        {needCode && <div><label htmlFor="pl-code" className="text-xs font-black text-secondary">رمز التحقق (من تطبيق المصادقة، أو رمز استرداد)</label>
          <input id="pl-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={11} className={inputCls + ' tracking-widest text-center'} value={code} onChange={(e) => setCode(e.target.value)} /></div>}
        <button type="submit" disabled={busy} className="w-full bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? '...' : 'دخول'}</button>
        <Link to="/login" className="block text-center text-xs text-secondary font-bold">دخول موظفي المتجر</Link>
      </form>
    </Centered>
  );
};

// ====================================================================== dashboard
const PlatformDashboard: React.FC = () => {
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
        <h1 className="text-2xl font-black">لوحة المنصة</h1>
        <p className="text-sm text-secondary font-bold">كل فئة نشاط لها قاعدة بيانات مركزية، ولكل متجر قاعدة بيانات مستقلة.</p>
      </div>
      {v.error ? (
        <div role="alert" className="bg-red-500/10 border border-red-500/20 rounded-2xl p-5 text-red-400 font-black flex items-center justify-between">
          {v.error}<button className={btn} onClick={v.reload}>إعادة المحاولة</button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[{ k: 'all', label: 'إجمالي المتاجر', n: all }, { k: 'active', label: 'نشط', n: totals.active ?? 0 }, { k: 'trial', label: 'تجربة', n: totals.trial ?? 0 },
              { k: 'suspended', label: 'موقوف / فشل', n: (totals.suspended ?? 0) + (totals.failed ?? 0) }].map((c) => (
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
  const n = Object.values(v.tenants).reduce((a, b) => a + (b ?? 0), 0);
  return (
    <div className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-black text-lg flex items-center gap-2"><Building size={18} className="text-primary shrink-0" /> {v.labelAr}</h2>
        <Link to={`/platform/tenants?vertical=${v.id}`} className="text-xs font-black text-primary shrink-0">{n} متجر</Link>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(Object.entries(v.tenants) as [TenantStatus, number][]).map(([s, c]) => <span key={s} className={`px-2.5 py-1 rounded-lg text-xs font-black ${STATUS_LABELS[s]?.cls}`}>{STATUS_LABELS[s]?.label ?? s}: {c}</span>)}
        {n === 0 && <span className="text-xs text-secondary font-bold">لا متاجر بعد</span>}
      </div>
      <div>
        <p className="text-xs font-black text-secondary mb-1.5">الخطط</p>
        <ul className="space-y-1.5">
          {v.plans.map((p) => (
            <li key={p.id} className="text-xs font-bold flex justify-between gap-2 bg-background/50 rounded-xl px-3 py-2">
              <span>{p.nameAr}</span>
              <span className="text-secondary">{lim(p.limits.maxUsers)} مستخدم · {lim(p.limits.maxBranches)} فرع</span>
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
    { key: 'name', label: 'المتجر', render: (t) => (
      <Link to={`/platform/tenants/${t.id}`} className="block group">
        <p className="font-black group-hover:text-primary transition-colors">{t.name}</p>
        <p className="text-xs text-secondary" dir="ltr">{t.slug}</p>
      </Link>
    ) },
    { key: 'vertical', label: 'الفئة', render: (t) => VLABEL[t.vertical] },
    { key: 'planId', label: 'الخطة', render: (t) => verticals.data?.find((v) => v.id === t.vertical)?.plans.find((p) => p.id === t.planId)?.nameAr ?? t.planId },
    { key: 'status', label: 'الحالة', render: (t) => <StatusBadge s={t.status} /> },
    { key: 'db', label: 'قاعدة البيانات', render: (t) => <span className="text-xs" dir="ltr">{t.database.status ?? '—'}{t.database.schemaVersion ? ` · v${t.database.schemaVersion}` : ''}</span> },
    { key: 'createdAt', label: 'الإنشاء', render: (t) => fmt(t.createdAt) },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h1 className="text-2xl font-black">العملاء (المتاجر)</h1>
        <button disabled={!verticals.data} onClick={() => setCreating(true)} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm disabled:opacity-50"><Plus size={16} /> متجر جديد</button>
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(search.trim()); }}>
        <Select aria-label="الفئة" value={vertical} onChange={(e) => setVertical(e.target.value)} className="px-3 py-2 bg-surface border border-cardAccent rounded-2xl font-bold text-sm">
          <option value="">كل الفئات</option>
          {(Object.keys(VLABEL) as Vertical[]).map((v) => <option key={v} value={v}>{VLABEL[v]}</option>)}
        </Select>
        <Select aria-label="الحالة" value={status} onChange={(e) => setStatus(e.target.value)} className="px-3 py-2 bg-surface border border-cardAccent rounded-2xl font-bold text-sm">
          <option value="">كل الحالات</option>
          {(Object.keys(STATUS_LABELS) as TenantStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s].label}</option>)}
        </Select>
        <div className="flex-1 min-w-[200px] flex gap-2">
          <input aria-label="بحث" placeholder="بحث بالاسم أو الرمز" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} className="flex-1 px-3 py-2 bg-surface border border-cardAccent rounded-2xl font-bold text-sm" />
          <button type="submit" className={btn}><Search size={14} /> بحث</button>
        </div>
      </form>
      <DataTable columns={columns} rows={list.data} rowKey={(t) => t.id} loading={list.loading} error={list.error} onRetry={list.reload}
        emptyTitle={query || status || vertical ? 'لا نتائج مطابقة' : 'لا توجد متاجر بعد'} emptyHint={query || status || vertical ? 'غيّر عوامل التصفية.' : 'أنشئ أول متجر من زر «متجر جديد».'}
        actions={(t) => <Link className={btn} to={`/platform/tenants/${t.id}`}>إدارة</Link>} />
      {creating && verticals.data && (
        <CreateTenantDialog verticals={verticals.data} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); navigate(`/platform/tenants/${id}`); }} />
      )}
    </div>
  );
};

const CreateTenantDialog: React.FC<{ verticals: PlatformVertical[]; onClose: () => void; onCreated: (id: string) => void }> = ({ verticals, onClose, onCreated }) => {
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
    if (f.name.trim().length < 2) errs.name = 'اسم المتجر مطلوب';
    if (!/^[a-z0-9][a-z0-9-]{3,31}$/.test(f.slug.trim().toLowerCase())) errs.slug = 'رمز المتجر: 4-32 حرفاً إنجليزياً صغيراً/أرقام/شرطة';
    if (!f.planId) errs.planId = 'اختر الخطة';
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(f.ownerUsername.trim().toLowerCase())) errs['owner.username'] = 'اسم الدخول: 3-32 حرفاً إنجليزياً صغيراً أو أرقاماً';
    if (f.ownerName.trim().length < 2) errs['owner.displayName'] = 'اسم المالك مطلوب';
    if (f.ownerPassword.length < 8) errs['owner.password'] = 'كلمة المرور 8 أحرف على الأقل';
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
      addToast(`تم إنشاء «${t.name}» وقاعدة بياناته`, 'success');
      onCreated(t.id);
    } catch (err) {
      setErrors(err instanceof ApiError && err.fields ? err.fields : { _: errText(err) });
    } finally { setBusy(false); }
  };
  const Err = ({ k }: { k: string }) => (errors[k] ? <p className="text-xs font-bold text-red-400 mt-1">{errors[k]}</p> : null);
  const L = ({ id, children }: { id: string; children: React.ReactNode }) => <label htmlFor={id} className="text-xs font-black text-secondary">{children}</label>;
  return (
    <Modal isOpen onClose={busy ? () => undefined : onClose}>
      <Modal.Header title="متجر جديد" subtitle="تُنشأ له قاعدة بيانات مستقلة تحت قاعدة فئته المركزية" />
      <Modal.Body>
        <form id="tenant-form" onSubmit={submit} noValidate className="space-y-3">
          {errors._ && <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{errors._}</p>}
          <div className="grid grid-cols-2 gap-2">
            <div><L id="t-v">الفئة</L>
              <Select id="t-v" placeholder="اختر الفئة..." className={inputCls} value={f.vertical} onChange={(e) => setF({ ...f, vertical: e.target.value as Vertical, planId: '' })}>
                {verticals.map((v) => <option key={v.id} value={v.id}>{v.labelAr}</option>)}
              </Select></div>
            <div><L id="t-plan">الخطة *</L>
              <Select id="t-plan" placeholder="اختر الخطة..." className={inputCls} value={f.planId} onChange={set('planId')}>
                <option value="">—</option>
                {plans.map((p) => <option key={p.id} value={p.id}>{p.nameAr}</option>)}
              </Select><Err k="planId" /></div>
          </div>
          <div><L id="t-name">اسم المتجر *</L><input id="t-name" placeholder="مثال: متجر البركة" className={inputCls} value={f.name} onChange={set('name')} /><Err k="name" /></div>
          <div><L id="t-slug">رمز المتجر (يُكتب عند الدخول) *</L><input id="t-slug" dir="ltr" placeholder="albaraka-store" className={inputCls} value={f.slug} onChange={set('slug')} /><Err k="slug" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><L id="t-status">الحالة</L>
              <Select id="t-status" placeholder="اختر الحالة..." className={inputCls} value={f.status} onChange={set('status')}><option value="trial">تجربة</option><option value="active">نشط</option></Select></div>
            {f.status === 'trial' && <div><L id="t-days">أيام التجربة</L><input id="t-days" dir="ltr" inputMode="numeric" placeholder="14" className={inputCls} value={f.trialDays} onChange={set('trialDays')} /><Err k="trialDays" /></div>}
          </div>
          <div><L id="t-phone">الهاتف</L><input id="t-phone" dir="ltr" inputMode="tel" placeholder="05xxxxxxxx" className={inputCls} value={f.phone} onChange={set('phone')} /></div>
          <fieldset className="border border-cardAccent rounded-2xl p-4 space-y-2.5">
            <legend className="text-xs font-black text-secondary px-1">حساب المالك</legend>
            <div className="grid grid-cols-2 gap-2">
              <div><L id="o-user">اسم الدخول</L><input id="o-user" dir="ltr" placeholder="owner" className={inputCls} value={f.ownerUsername} onChange={set('ownerUsername')} /><Err k="owner.username" /></div>
              <div><L id="o-name">الاسم *</L><input id="o-name" placeholder="أدخل اسم المالك..." className={inputCls} value={f.ownerName} onChange={set('ownerName')} /><Err k="owner.displayName" /></div>
            </div>
            <div><L id="o-email">البريد</L><input id="o-email" dir="ltr" type="email" placeholder="owner@example.com" className={inputCls} value={f.ownerEmail} onChange={set('ownerEmail')} /></div>
            <div><L id="o-pass">كلمة مرور مؤقتة *</L><input id="o-pass" dir="ltr" type="password" autoComplete="new-password" placeholder="8 أحرف على الأقل..." className={inputCls} value={f.ownerPassword} onChange={set('ownerPassword')} /><Err k="owner.password" />
              <p className="text-[11px] text-secondary font-bold mt-1">سيُطلب من المالك تغييرها عند أول دخول.</p></div>
          </fieldset>
        </form>
      </Modal.Body>
      <Modal.Footer>
        <div className="flex gap-2">
          <button type="submit" form="tenant-form" disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? 'جارٍ إنشاء قاعدة البيانات…' : 'إنشاء المتجر'}</button>
          <button type="button" disabled={busy} onClick={onClose} className="px-5 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">إلغاء</button>
        </div>
      </Modal.Footer>
    </Modal>
  );
};

// ====================================================================== tenant detail
const TenantPage: React.FC = () => {
  const { id = '' } = useParams();
  const { addToast } = useToastStore();
  const t = useAsync(() => platformApi.tenant(id), [id]);
  const verticals = useAsync(() => platformApi.verticals(), []);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); addToast(ok, 'success'); t.reload(); } catch (e) { addToast(errText(e), 'error'); } finally { setBusy(null); }
  };

  if (t.error) {
    return (
      <div role="alert" className="space-y-3">
        <Link to="/platform/tenants" className="text-sm font-black text-secondary inline-flex items-center gap-1"><ArrowRight size={14} /> العملاء</Link>
        <p className="text-red-400 font-black">{t.error}</p><button className={btn} onClick={t.reload}>إعادة المحاولة</button>
      </div>
    );
  }
  if (!t.data) return <RefreshCw className="animate-spin text-primary" />;
  const d: TenantDetail = t.data;
  const plans = verticals.data?.find((v) => v.id === d.vertical)?.plans ?? [];
  const currentPlan = plans.find((p) => p.id === d.planId);
  const modules = MODULES.filter((m) => !m.platform && m.verticals.includes(d.vertical));
  const enabled = new Set(d.modules);
  const ownerUsername = d.ownerUsername ?? d.ownerAccount?.username ?? null;
  const ownerDisplayName = d.ownerName ?? d.ownerAccount?.displayName ?? null;
  const ownerEmail = d.ownerEmail ?? d.ownerAccount?.email ?? null;
  const loginQuery = new URLSearchParams({ store: d.slug, ...(ownerUsername ? { username: ownerUsername } : {}) }).toString();
  const loginHashPath = `/login?${loginQuery}`;
  const loginFullUrl = `${window.location.origin}${window.location.pathname}#${loginHashPath}`;

  const copyText = (value: string, label: string) => {
    void navigator.clipboard?.writeText(value).then(
      () => addToast(`تم نسخ ${label}`, 'success'),
      () => addToast('تعذر النسخ إلى الحافظة', 'error'),
    );
  };

  const copyLoginSummary = () => {
    const lines = [
      `المؤسسة: ${d.name}`,
      `رمز المتجر: ${d.slug}`,
      ...(ownerUsername ? [`اسم المستخدم: ${ownerUsername}`] : []),
      ...(ownerEmail ? [`البريد الإلكتروني: ${ownerEmail}`] : []),
      `رابط الدخول: ${loginFullUrl}`,
    ];
    copyText(lines.join('\n'), 'بيانات الدخول');
  };

  const suspend = async () => {
    const reason = await promptDialog('سبب الإيقاف (يظهر في السجل):', '');
    if (reason === null) return;
    void run('status', () => platformApi.setStatus(d.id, 'suspended', reason), 'تم إيقاف المتجر؛ لن يتمكن مستخدموه من العمل حتى إعادة التفعيل');
  };

  return (
    <div className="space-y-4">
      <Link to="/platform/tenants" className="text-sm font-black text-secondary inline-flex items-center gap-1"><ArrowRight size={14} /> العملاء</Link>
      <div className="bg-surface border border-cardAccent rounded-2xl p-5 flex flex-wrap gap-4 justify-between">
        <div>
          <h1 className="text-2xl font-black">{d.name}</h1>
          <p className="text-sm text-secondary font-bold"><span dir="ltr">{d.slug}</span> · {VLABEL[d.vertical]} · أنشئ {fmt(d.createdAt)}</p>
          <p className="text-sm text-secondary font-bold mt-1">
            المالك: {ownerDisplayName ?? '—'}
            {ownerUsername ? <> · اسم المستخدم: <span dir="ltr" className="font-mono text-textPrimary">{ownerUsername}</span></> : null}
            {ownerEmail ? <> · <span dir="ltr">{ownerEmail}</span></> : null}
          </p>
          {d.status === 'suspended' && d.suspendedReason && <p className="text-sm text-red-400 font-bold mt-1">سبب الإيقاف: {d.suspendedReason}</p>}
          {d.status === 'trial' && <p className="text-sm text-amber-500 font-bold mt-1">تنتهي التجربة: {fmt(d.trialEndsAt)}</p>}
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusBadge s={d.status} />
          <div className="flex flex-wrap gap-1.5">
            {d.status !== 'active' && d.status !== 'provisioning' && d.status !== 'failed' && (
              <button className={btn} disabled={!!busy} onClick={() => run('status', () => platformApi.setStatus(d.id, 'active'), 'تم تفعيل المتجر')}>تفعيل</button>
            )}
            {(d.status === 'active' || d.status === 'trial' || d.status === 'past_due') && <button className={btn} disabled={!!busy} onClick={suspend}>إيقاف</button>}
            {(d.status === 'failed' || d.status === 'provisioning') && (
              <button className={btn} disabled={!!busy} onClick={() => run('retry', () => platformApi.retryProvisioning(d.id), 'تمت إعادة التجهيز')}><RefreshCw size={13} /> إعادة التجهيز</button>
            )}
          </div>
          <TenantAdminActions d={d} busy={!!busy} onChanged={t.reload} />
        </div>
      </div>

      {/* Full organization & owner login details */}
      <div className="grid lg:grid-cols-2 gap-4">
        <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-black flex items-center gap-2"><Building size={16} className="text-primary" /> بيانات المؤسسة</h2>
            <span className="text-xs font-bold text-secondary">{VLABEL[d.vertical]}</span>
          </div>
          <dl className="grid sm:grid-cols-2 gap-2.5 text-sm">
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">اسم المؤسسة / المتجر</dt>
              <dd className="font-black text-textPrimary mt-0.5 break-words">{d.name}</dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">رمز المتجر (للدخول)</dt>
              <dd className="mt-0.5 flex items-center justify-between gap-2">
                <span dir="ltr" className="font-mono font-black text-primary select-all">{d.slug}</span>
                <button type="button" className="text-secondary hover:text-primary" title="نسخ رمز المتجر" onClick={() => copyText(d.slug, 'رمز المتجر')}><Copy size={14} /></button>
              </dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">رقم الهاتف</dt>
              <dd className="mt-0.5 flex items-center justify-between gap-2">
                <span dir="ltr" className="font-bold text-textPrimary">{d.phone || '—'}</span>
                {d.phone && <button type="button" className="text-secondary hover:text-primary" title="نسخ الهاتف" onClick={() => copyText(d.phone!, 'رقم الهاتف')}><Copy size={14} /></button>}
              </dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">الخطة الحالية</dt>
              <dd className="font-black text-textPrimary mt-0.5">{currentPlan?.nameAr ?? d.planId}</dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">تاريخ الإنشاء</dt>
              <dd className="font-bold text-textPrimary mt-0.5">{fmt(d.createdAt)}</dd>
            </div>
            <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">قاعدة البيانات</dt>
              <dd dir="ltr" className="font-mono text-xs font-bold text-textPrimary mt-0.5 truncate" title={d.database?.name ?? ''}>
                {d.database?.name ?? '—'}{d.database?.schemaVersion ? ` · v${d.database.schemaVersion}` : ''}
              </dd>
            </div>
            <div className="sm:col-span-2 bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
              <dt className="text-[11px] font-black text-secondary">المعرّف الفريد (Tenant ID)</dt>
              <dd className="mt-0.5 flex items-center justify-between gap-2">
                <span dir="ltr" className="font-mono text-xs font-bold text-secondary select-all truncate">{d.id}</span>
                <button type="button" className="text-secondary hover:text-primary shrink-0" title="نسخ المعرّف" onClick={() => copyText(d.id, 'معرّف المؤسسة')}><Copy size={14} /></button>
              </dd>
            </div>
          </dl>
        </section>

        <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-black flex items-center gap-2"><User size={16} className="text-primary" /> بيانات المالك والدخول</h2>
              {d.ownerAccount && (
                <span className={`px-2.5 py-0.5 rounded-lg text-xs font-black ${!d.ownerAccount.isActive || d.ownerAccount.locked ? 'bg-red-500/10 text-red-400' : 'bg-green-500/10 text-green-500'}`}>
                  {!d.ownerAccount.isActive ? 'حساب موقوف' : d.ownerAccount.locked ? 'مقفل مؤقتاً' : 'حساب نشط'}
                </span>
              )}
            </div>
            <dl className="grid sm:grid-cols-2 gap-2.5 text-sm">
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">اسم المالك</dt>
                <dd className="font-black text-textPrimary mt-0.5 break-words">{ownerDisplayName || '—'}</dd>
              </div>
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">اسم المستخدم (Username)</dt>
                <dd className="mt-0.5 flex items-center justify-between gap-2">
                  <span dir="ltr" className="font-mono font-black text-primary select-all">{ownerUsername || '—'}</span>
                  {ownerUsername && <button type="button" className="text-secondary hover:text-primary" title="نسخ اسم المستخدم" onClick={() => copyText(ownerUsername, 'اسم المستخدم')}><Copy size={14} /></button>}
                </dd>
              </div>
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">البريد الإلكتروني</dt>
                <dd className="mt-0.5 flex items-center justify-between gap-2">
                  <span dir="ltr" className="font-bold text-textPrimary truncate">{ownerEmail || '—'}</span>
                  {ownerEmail && <button type="button" className="text-secondary hover:text-primary shrink-0" title="نسخ البريد" onClick={() => copyText(ownerEmail, 'البريد الإلكتروني')}><Copy size={14} /></button>}
                </dd>
              </div>
              <div className="bg-background/50 border border-cardAccent/60 rounded-xl px-3.5 py-2.5">
                <dt className="text-[11px] font-black text-secondary">آخر دخول للمالك</dt>
                <dd className="font-bold text-textPrimary mt-0.5">
                  {d.ownerAccount?.lastLoginAt ? new Date(d.ownerAccount.lastLoginAt).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }) : 'لم يسجّل الدخول بعد'}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-secondary font-bold">
              كلمة المرور محفوظة مشفّرة ولا يمكن عرضها؛ للدخول بحساب المالك يمكنك تعيين كلمة مرور مؤقتة جديدة من زر «كلمة مرور المالك» أعلاه.
              {d.ownerAccount?.mustChangePassword ? ' (سيُطلب تغيير كلمة المرور عند الدخول القادم)' : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 pt-2 border-t border-cardAccent/60">
            <a
              href={`#${loginHashPath}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-background text-xs font-black"
            >
              <ExternalLink size={14} /> فتح صفحة الدخول للمتجر
            </a>
            <button type="button" className={btn} onClick={copyLoginSummary}>
              <Copy size={14} /> نسخ بيانات الدخول
            </button>
          </div>
        </section>
      </div>

      {d.status !== 'provisioning' && d.status !== 'failed' && <TenantUsageCard tenantId={d.id} />}
      {d.status !== 'provisioning' && d.status !== 'failed' && <TenantBackupsCard tenantId={d.id} />}

      <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
        <h2 className="font-black">الخطة</h2>
        <div className="flex flex-wrap gap-2.5">
          {plans.map((p) => (
            <button key={p.id} disabled={!!busy || p.id === d.planId} onClick={() => run('plan', () => platformApi.setPlan(d.id, p.id), `تم التحويل إلى ${p.nameAr}`)}
              className={`px-4 py-2.5 rounded-xl border text-sm font-black ${p.id === d.planId ? 'bg-primary text-background border-primary' : 'border-cardAccent text-secondary'}`}>
              {p.nameAr}<span className="block text-[11px] font-bold opacity-80">{lim(p.limits.maxUsers)} مستخدم · {lim(p.limits.maxBranches)} فرع · {lim(p.limits.maxItems)} صنف</span>
            </button>
          ))}
          {verticals.loading && !plans.length && <span className="text-secondary text-sm">…</span>}
        </div>
      </section>

      <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
        <h2 className="font-black">الموديولات</h2>
        <p className="text-xs text-secondary font-bold">تشغيل أو إيقاف أي موديول لهذا المتجر يطبَّق فوراً على صلاحيات كل مستخدميه. «افتراضي» يعيده لإعداد الخطة.</p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {modules.map((m) => {
            const on = enabled.has(m.id);
            const override = d.moduleOverrides?.enable?.includes(m.id) ? true : d.moduleOverrides?.disable?.includes(m.id) ? false : undefined;
            const locked = !!m.core || m.status === 'planned';
            return (
              <div key={m.id} className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border ${on ? 'border-primary/40 bg-primary/5' : 'border-cardAccent'}`}>
                <div className="min-w-0">
                  <p className="font-black text-sm truncate">{m.labelAr}</p>
                  <p className="text-[11px] text-secondary font-bold">{m.core ? 'أساسي دائماً' : m.status === 'planned' ? 'قريباً' : override === undefined ? 'حسب الخطة' : 'مخصص'}</p>
                </div>
                <div className="flex items-center gap-1">
                  {override !== undefined && !locked && (
                    <button className="text-[11px] font-black text-secondary underline" disabled={!!busy} onClick={() => run('mod', () => platformApi.setModules(d.id, { [m.id]: null }), 'أُعيد للإعداد الافتراضي')}>افتراضي</button>
                  )}
                  <input type="checkbox" role="switch" aria-label={m.labelAr} className="w-5 h-5 accent-primary" checked={on} disabled={locked || !!busy}
                    onChange={(e) => run('mod', () => platformApi.setModules(d.id, { [m.id]: e.target.checked }), e.target.checked ? `تم تشغيل ${m.labelAr}` : `تم إيقاف ${m.labelAr}`)} />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

// ====================================================================== audit
const PlatformAudit: React.FC = () => {
  const a = useAsync(() => platformApi.audit(), []);
  const columns: Column<PlatformAuditRow>[] = [
    { key: 'at', label: 'الوقت', render: (r) => new Date(r.at).toLocaleString('ar-SA', { dateStyle: 'short', timeStyle: 'medium' }) },
    { key: 'admin', label: 'المشرف', render: (r) => r.admin_name ?? '—' },
    { key: 'action', label: 'العملية', render: (r) => <span className="font-black">{AUDIT_ACTIONS[r.action] ?? r.action}</span> },
    { key: 'entity', label: 'الكيان', render: (r) => <span className="text-xs" dir="ltr">{r.entity ?? '—'} {r.entity_id ? String(r.entity_id).slice(0, 8) : ''}</span> },
    { key: 'meta', label: 'التفاصيل', render: (r) => <span dir="ltr" className="text-xs text-secondary font-mono break-all">{r.meta ? JSON.stringify(r.meta).slice(0, 140) : '—'}</span> },
    { key: 'ip', label: 'IP', render: (r) => <span dir="ltr" className="text-xs">{r.ip ?? '—'}</span> },
  ];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-black">سجل المنصة</h1>
      <DataTable columns={columns} rows={a.data} rowKey={(r) => String(r.id)} loading={a.loading} error={a.error} onRetry={a.reload} emptyTitle="لا عمليات بعد" />
    </div>
  );
};

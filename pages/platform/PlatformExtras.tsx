// Super Admin: store profile / owner password / trial / usage, platform admins and own password.
import React, { useState } from 'react';
import { Database, HardDriveDownload, KeyRound, Pencil, Plus, ShieldCheck, Smartphone, UserCheck, Users, UserX } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from '../../components/ui/Modal';
import { DataTable, type Column } from '../../components/dynamic/DataTable';
import { useAsync } from '../../components/dynamic/useAsync';
import { useToastStore } from '../../store/toastStore';
import { ApiError } from '../../services/web/apiClient';
import { platformApi, type PlatformAdmin, type TenantDetail } from '../../services/web/platformApi';
import { confirmDialog } from '../../store/dialogStore';
import { Select } from '../../components/ui/fields';
import { useLanguage } from '../../context/LanguageContext';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

export const inputCls = 'w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold';
export const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border border-cardAccent text-secondary hover:text-textPrimary disabled:opacity-50';
const errText = (e: unknown, ar: boolean) => (e instanceof Error ? e.message : (ar ? 'حدث خطأ غير متوقع' : 'Unexpected error'));
const fieldErrors = (e: unknown, ar: boolean): Record<string, string> => (e instanceof ApiError && e.fields ? e.fields : { _: errText(e, ar) });
const fmtDT = (iso: string | null, ar: boolean) => (iso ? new Date(iso).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

export const AUDIT_ACTIONS: Record<string, { labelAr: string; labelEn: string }> = {
  'auth.login': { labelAr: 'دخول مشرف', labelEn: 'Admin Login' },
  'tenant.create': { labelAr: 'إنشاء متجر', labelEn: 'Create Store' },
  'tenant.active': { labelAr: 'تفعيل متجر', labelEn: 'Activate Store' },
  'tenant.suspended': { labelAr: 'إيقاف متجر', labelEn: 'Suspend Store' },
  'tenant.cancelled': { labelAr: 'إلغاء متجر', labelEn: 'Cancel Store' },
  'tenant.modules': { labelAr: 'تعديل الموديولات', labelEn: 'Update Modules' },
  'tenant.features': { labelAr: 'تعديل الأقسام والصفحات', labelEn: 'Update Features' },
  'tenant.plan': { labelAr: 'تغيير الخطة', labelEn: 'Change Plan' },
  'tenant.profile': { labelAr: 'تعديل بيانات متجر', labelEn: 'Update Store Profile' },
  'tenant.owner_password': { labelAr: 'كلمة مرور مؤقتة للمالك', labelEn: 'Reset Owner Password' },
  'tenant.backup': { labelAr: 'نسخة احتياطية لمتجر', labelEn: 'Store Backup' },
  'admin.create': { labelAr: 'إضافة مشرف', labelEn: 'Add Admin' },
  'admin.disable': { labelAr: 'إيقاف مشرف', labelEn: 'Disable Admin' },
  'admin.activate': { labelAr: 'تفعيل مشرف', labelEn: 'Activate Admin' },
  'admin.password': { labelAr: 'تغيير كلمة مرور مشرف', labelEn: 'Change Admin Password' },
  'admin.2fa_enabled': { labelAr: 'تفعيل التحقق بخطوتين', labelEn: '2FA Enabled' },
  'admin.2fa_disabled': { labelAr: 'إلغاء التحقق بخطوتين', labelEn: '2FA Disabled' },
  'admin.2fa_reset': { labelAr: 'إعادة ضبط التحقق بخطوتين لمشرف', labelEn: 'Reset Admin 2FA' },
};

const Err: React.FC<{ e: Record<string, string>; k: string }> = ({ e, k }) => (e[k] ? <p className="text-xs font-bold text-red-400 mt-1">{e[k]}</p> : null);
const FormError: React.FC<{ e: Record<string, string> }> = ({ e }) =>
  e._ ? <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{e._}</p> : null;
const Footer: React.FC<{ form: string; busy: boolean; label: string; onClose: () => void }> = ({ form, busy, label, onClose }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  return (
    <Modal.Footer>
      <div className="flex gap-2">
        <button type="submit" form={form} disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? '...' : label}</button>
        <button type="button" disabled={busy} onClick={onClose} className="px-5 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">{ar ? 'إلغاء' : 'Cancel'}</button>
      </div>
    </Modal.Footer>
  );
};

// ---------------------------------------------------------------- store usage
const fmtBytes = (n: number | null) => (n == null ? '—' : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export const TenantUsageCard: React.FC<{ tenantId: string }> = ({ tenantId }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const u = useAsync(() => platformApi.usage(tenantId), [tenantId]);
  const items = u.data ? [
    { label: ar ? 'مستخدمون نشطون' : 'Active Users', v: u.data.users },
    { label: ar ? 'فروع' : 'Branches', v: u.data.branches },
    { label: ar ? 'فواتير' : 'Orders', v: u.data.records.orders },
    { label: ar ? 'أصناف' : 'Menu Items', v: u.data.records.menuItems },
    { label: ar ? 'عملاء' : 'Customers', v: u.data.records.customers },
    { label: ar ? 'موردون' : 'Suppliers', v: u.data.records.suppliers ?? 0 },
    { label: ar ? 'حجم القاعدة' : 'DB Size', v: fmtBytes(u.data.databaseBytes) },
  ] : [];
  return (
    <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
      <h2 className="font-black flex items-center gap-2"><Database size={16} className="text-primary" /> {ar ? 'الاستخدام' : 'Usage'}</h2>
      {u.error ? (
        <p role="alert" className="text-sm text-red-400 font-bold">{u.error} <button className={btn} onClick={u.reload}>{ar ? 'إعادة المحاولة' : 'Retry'}</button></p>
      ) : !u.data ? <p className="text-secondary text-sm">…</p> : (
        <>
          <div className="grid grid-cols-3 md:grid-cols-6 gap-2.5">
            {items.map((x) => (
              <div key={x.label} className="bg-background/50 rounded-xl p-3 text-center">
                <p className="text-lg font-black">{x.v}</p><p className="text-[11px] text-secondary font-bold">{x.label}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-secondary font-bold">{ar ? `آخر نشاط: ${fmtDT(u.data.lastActivityAt, ar)} · الأرقام تُقرأ من قاعدة المتجر نفسها ولا تُنسخ بياناته إلى المنصة.` : `Last activity: ${fmtDT(u.data.lastActivityAt, ar)} · Metrics are read directly from the store database without copying store data to the platform.`}</p>
        </>
      )}
    </section>
  );
};

// ---------------------------------------------------------------- store backups
export const TenantBackupsCard: React.FC<{ tenantId: string }> = ({ tenantId }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const b = useAsync(() => platformApi.backups(tenantId), [tenantId]);
  const [busy, setBusy] = useState(false);
  const now = async () => {
    setBusy(true);
    try { const r = await platformApi.backupNow(tenantId); addToast(ar ? `تم أخذ نسخة احتياطية (${fmtBytes(r.bytes)})` : `Backup created (${fmtBytes(r.bytes)})`, 'success'); b.reload(); }
    catch (e) { addToast(errText(e, ar), 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
      <div className="flex justify-between items-center gap-2">
        <h2 className="font-black flex items-center gap-2"><HardDriveDownload size={16} className="text-primary" /> {ar ? 'النسخ الاحتياطي' : 'Backups'}</h2>
        {b.data?.enabled && <button className={btn} disabled={busy} onClick={now}>{busy ? '...' : (ar ? 'نسخة الآن' : 'Backup Now')}</button>}
      </div>
      {b.error ? <p role="alert" className="text-sm text-red-400 font-bold">{b.error}</p>
        : !b.data ? <p className="text-secondary text-sm">…</p>
        : !b.data.enabled ? <p className="text-sm text-amber-500 font-bold">{ar ? 'النسخ الاحتياطي غير مفعّل على الخادم. اضبط BACKUP_DIR (راجع دليل النسخ الاحتياطي).' : 'Backups are not enabled on the server. Set BACKUP_DIR (see backup guide).'}</p>
        : !b.data.runs.length ? <p className="text-sm text-secondary font-bold">{ar ? 'لا توجد نسخ لهذا المتجر بعد؛ النسخ التلقائية تشمل كل المتاجر حسب الجدول.' : 'No backups for this store yet; scheduled backups cover all stores automatically.'}</p>
        : (
          <ul className="text-sm divide-y divide-cardAccent">
            {b.data.runs.slice(0, 10).map((r) => (
              <li key={r.run} className="py-1.5 flex justify-between gap-2">
                <span className="font-bold">{fmtDT(r.at, ar)}{r.run.endsWith('-manual') ? (ar ? ' · يدوية' : ' · Manual') : ''}</span>
                <span className="text-secondary text-xs" dir="ltr">{fmtBytes(r.bytes)} · {r.sha256.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
};

// ---------------------------------------------------------------- store actions
export const TenantAdminActions: React.FC<{ d: TenantDetail; busy: boolean; onChanged: () => void }> = ({ d, busy, onChanged }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const [dialog, setDialog] = useState<'edit' | 'password' | 'trial' | null>(null);
  const { addToast } = useToastStore();
  const cancel = async () => {
    if (!(await confirmDialog(ar ? `إلغاء اشتراك «${d.name}»؟ لن يتمكن مستخدموه من الدخول. تبقى بياناته محفوظة ويمكن إعادة التفعيل لاحقاً.` : `Cancel subscription for "${d.name}"? Users will not be able to sign in. Data is preserved and can be reactivated later.`))) return;
    try { await platformApi.setStatus(d.id, 'cancelled', ar ? 'إلغاء من مدير المنصة' : 'Cancelled by platform admin'); addToast(ar ? 'تم إلغاء الاشتراك' : 'Subscription cancelled', 'success'); onChanged(); } catch (e) { addToast(errText(e, ar), 'error'); }
  };
  return (
    <>
      <div className="flex flex-wrap gap-1">
        <button className={btn} disabled={busy} onClick={() => setDialog('edit')}><Pencil size={13} /> {ar ? 'تعديل البيانات' : 'Edit Profile'}</button>
        <button className={btn} disabled={busy || d.status === 'provisioning' || d.status === 'failed'} onClick={() => setDialog('password')}><KeyRound size={13} /> {ar ? 'كلمة مرور المالك' : 'Owner Password'}</button>
        {d.status === 'trial' && <button className={btn} disabled={busy} onClick={() => setDialog('trial')}>{ar ? 'تمديد التجربة' : 'Extend Trial'}</button>}
        {d.status !== 'cancelled' && d.status !== 'provisioning' && d.status !== 'failed' && <button className={`${btn} text-red-400`} disabled={busy} onClick={cancel}>{ar ? 'إلغاء الاشتراك' : 'Cancel Subscription'}</button>}
      </div>
      {dialog === 'edit' && <EditTenantDialog d={d} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); onChanged(); }} />}
      {dialog === 'password' && <OwnerPasswordDialog d={d} onClose={() => setDialog(null)} />}
      {dialog === 'trial' && <ExtendTrialDialog d={d} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); onChanged(); }} />}
    </>
  );
};

const EditTenantDialog: React.FC<{ d: TenantDetail; onClose: () => void; onSaved: () => void }> = ({ d, onClose, onSaved }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const initialOwnerUsername = d.ownerUsername ?? d.ownerAccount?.username ?? '';
  const [f, setF] = useState({
    name: d.name,
    phone: d.phone ?? '',
    ownerName: d.ownerName ?? '',
    ownerEmail: d.ownerEmail ?? '',
    ownerUsername: initialOwnerUsername,
  });
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const errs: Record<string, string> = {};
    if (f.name.trim().length < 2) errs.name = ar ? 'اسم المتجر مطلوب' : 'Store name is required';
    const nextUser = f.ownerUsername.trim().toLowerCase();
    if (nextUser && !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(nextUser)) {
      errs.ownerUsername = ar ? 'اسم المستخدم: 3-32 حرفاً إنجليزياً صغيراً أو أرقاماً (. _ -)' : 'Username: 3-32 lowercase letters, numbers, or . _ -';
    }
    if (Object.keys(errs).length) { setE(errs); return; }
    setBusy(true);
    try {
      await platformApi.updateTenant(d.id, {
        name: f.name.trim(),
        phone: f.phone.trim() || null,
        ownerName: f.ownerName.trim() || null,
        ownerEmail: f.ownerEmail.trim() || null,
        ...(nextUser && nextUser !== initialOwnerUsername ? { ownerUsername: nextUser } : {}),
      });
      addToast(ar ? 'تم حفظ بيانات المتجر' : 'Store profile saved', 'success'); onSaved();
    } catch (err) { setE(fieldErrors(err, ar)); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title={ar ? 'تعديل بيانات المتجر' : 'Edit Store Profile'} subtitle={ar ? `الرمز ${d.slug} لا يتغير` : `Code ${d.slug} cannot be changed`} />
      <Modal.Body>
        <form id="tenant-edit" onSubmit={submit} noValidate className="space-y-3">
          <FormError e={e} />
          <div><label htmlFor="te-name" className="text-xs font-black text-secondary">{ar ? 'اسم المتجر *' : 'Store Name *'}</label><input id="te-name" placeholder={ar ? 'أدخل اسم المتجر...' : 'Enter store name...'} className={inputCls} value={f.name} onChange={set('name')} /><Err e={e} k="name" /></div>
          <div><label htmlFor="te-phone" className="text-xs font-black text-secondary">{ar ? 'الهاتف' : 'Phone'}</label><input id="te-phone" dir="ltr" placeholder="05xxxxxxxx" className={inputCls} value={f.phone} onChange={set('phone')} /><Err e={e} k="phone" /></div>
          <div><label htmlFor="te-on" className="text-xs font-black text-secondary">{ar ? 'اسم المالك' : 'Owner Name'}</label><input id="te-on" placeholder={ar ? 'أدخل اسم المالك...' : 'Enter owner name...'} className={inputCls} value={f.ownerName} onChange={set('ownerName')} /></div>
          <div><label htmlFor="te-ou" className="text-xs font-black text-secondary">{ar ? 'اسم مستخدم المالك (للدخول)' : 'Owner Username (Login)'}</label><input id="te-ou" dir="ltr" className={inputCls} placeholder={ar ? 'مثال: owner' : 'owner'} value={f.ownerUsername} onChange={set('ownerUsername')} /><Err e={e} k="ownerUsername" /></div>
          <div><label htmlFor="te-oe" className="text-xs font-black text-secondary">{ar ? 'بريد المالك' : 'Owner Email'}</label><input id="te-oe" dir="ltr" type="email" placeholder={ar ? 'مثال: owner@example.com' : 'owner@example.com'} className={inputCls} value={f.ownerEmail} onChange={set('ownerEmail')} /><Err e={e} k="ownerEmail" /></div>
        </form>
      </Modal.Body>
      <Footer form="tenant-edit" busy={busy} label={ar ? 'حفظ' : 'Save'} onClose={onClose} />
    </Modal>
  );
};

const OwnerPasswordDialog: React.FC<{ d: TenantDetail; onClose: () => void }> = ({ d, onClose }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const [pw, setPw] = useState('');
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (pw.length < 8) { setE({ password: ar ? 'كلمة المرور 8 أحرف على الأقل' : 'Password must be at least 8 characters' }); return; }
    setBusy(true);
    try {
      const r = await platformApi.resetOwnerPassword(d.id, pw);
      addToast(ar ? `تم تعيين كلمة مرور مؤقتة للمستخدم ${r.username}؛ سيُطلب منه تغييرها، وانتهت جلساته الحالية` : `Temporary password set for ${r.username}; user must change it on login and active sessions were ended`, 'success');
      onClose();
    } catch (err) { setE(fieldErrors(err, ar)); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title={ar ? 'كلمة مرور مؤقتة للمالك' : 'Temporary Owner Password'} subtitle={ar ? 'للمالك الذي نسي كلمة المرور. أبلغه بها بطريقة آمنة.' : 'For an owner who forgot their password. Share it securely.'} />
      <Modal.Body>
        <form id="owner-pw" onSubmit={submit} noValidate className="space-y-2">
          <FormError e={e} />
          <label htmlFor="op-pw" className="text-xs font-black text-secondary">{ar ? 'كلمة المرور المؤقتة' : 'Temporary Password'}</label>
          <input id="op-pw" type="password" dir="ltr" autoComplete="new-password" placeholder={ar ? '8 أحرف على الأقل...' : 'At least 8 characters...'} className={inputCls} value={pw} onChange={(ev) => setPw(ev.target.value)} />
          <Err e={e} k="password" />
        </form>
      </Modal.Body>
      <Footer form="owner-pw" busy={busy} label={ar ? 'تعيين' : 'Set Password'} onClose={onClose} />
    </Modal>
  );
};

const ExtendTrialDialog: React.FC<{ d: TenantDetail; onClose: () => void; onSaved: () => void }> = ({ d, onClose, onSaved }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const [days, setDays] = useState('7');
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    try {
      const r = await platformApi.extendTrial(d.id, Number(days));
      addToast(ar ? `تنتهي التجربة الآن في ${new Date(r.trialEndsAt).toLocaleDateString(ar ? AR_GREGORIAN_LOCALE : 'en-US')}` : `Trial now ends on ${new Date(r.trialEndsAt).toLocaleDateString(ar ? AR_GREGORIAN_LOCALE : 'en-US')}`, 'success'); onSaved();
    } catch (err) { setE(fieldErrors(err, ar)); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title={ar ? 'تمديد فترة التجربة' : 'Extend Trial Period'} subtitle={ar ? `تنتهي حالياً: ${d.trialEndsAt ? new Date(d.trialEndsAt).toLocaleDateString(ar ? AR_GREGORIAN_LOCALE : 'en-US') : '—'}` : `Currently ends: ${d.trialEndsAt ? new Date(d.trialEndsAt).toLocaleDateString(ar ? AR_GREGORIAN_LOCALE : 'en-US') : '—'}`} />
      <Modal.Body>
        <form id="trial-ext" onSubmit={submit} noValidate className="space-y-2">
          <FormError e={e} />
          <label htmlFor="tr-days" className="text-xs font-black text-secondary">{ar ? 'عدد الأيام' : 'Number of Days'}</label>
          <Select id="tr-days" placeholder={ar ? 'اختر المدة...' : 'Select duration...'} className={inputCls} value={days} onChange={(ev) => setDays(ev.target.value)}>
            {[3, 7, 14, 30, 60, 90].map((n) => <option key={n} value={n}>{n} {ar ? 'يوم' : 'days'}</option>)}
          </Select>
          <Err e={e} k="days" />
        </form>
      </Modal.Body>
      <Footer form="trial-ext" busy={busy} label={ar ? 'تمديد' : 'Extend'} onClose={onClose} />
    </Modal>
  );
};

// ---------------------------------------------------------------- platform admins
export const PlatformAdminsPage: React.FC<{ myEmail: string }> = ({ myEmail }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const admins = useAsync(() => platformApi.admins(), []);
  const [adding, setAdding] = useState(false);
  const toggle = async (a: PlatformAdmin) => {
    if (a.isActive && !(await confirmDialog(ar ? `إيقاف ${a.name}؟ ستنتهي جلساته فوراً.` : `Disable ${a.name}? Active sessions will end immediately.`))) return;
    try { await platformApi.setAdminActive(a.id, !a.isActive); admins.reload(); } catch (e) { addToast(errText(e, ar), 'error'); }
  };
  const reset2fa = async (a: PlatformAdmin) => {
    if (!(await confirmDialog(ar ? `إلغاء التحقق بخطوتين لـ ${a.name}؟ استخدمه فقط إذا فقد هاتفه ورموز الاسترداد. ستنتهي جلساته، ويدخل بكلمة المرور ثم يفعّله من جديد.` : `Reset 2FA for ${a.name}? Use only if they lost their phone and recovery codes. Sessions will end and they will sign in with password to re-enable it.`))) return;
    try { await platformApi.resetAdminTwoFactor(a.id); addToast(ar ? 'تم إلغاء التحقق بخطوتين للمشرف' : 'Admin 2FA disabled', 'success'); admins.reload(); } catch (e) { addToast(errText(e, ar), 'error'); }
  };
  const columns: Column<PlatformAdmin>[] = [
    { key: 'name', label: ar ? 'الاسم' : 'Name', render: (a) => <div><p className="font-black">{a.name}</p><p className="text-xs text-secondary" dir="ltr">{a.email}</p></div> },
    { key: 'state', label: ar ? 'الحالة' : 'Status', render: (a) => (
      <span className={`px-2 py-0.5 rounded-lg text-xs font-black ${a.isActive ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-400'}`}>{a.isActive ? (ar ? 'نشط' : 'Active') : (ar ? 'موقوف' : 'Inactive')}{a.locked ? (ar ? ' · مقفل مؤقتاً' : ' · Locked') : ''}</span>
    ) },
    { key: 'twoFactor', label: ar ? 'التحقق بخطوتين' : '2FA', render: (a) => a.twoFactor
      ? <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-green-500/10 text-green-500">{ar ? 'مفعّل' : 'Enabled'}</span>
      : <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-amber-500/10 text-amber-500">{ar ? 'غير مفعّل' : 'Disabled'}</span> },
    { key: 'lastLoginAt', label: ar ? 'آخر دخول' : 'Last Login', render: (a) => fmtDT(a.lastLoginAt, ar) },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <div>
          <h1 className="text-2xl font-black flex items-center gap-2"><ShieldCheck className="text-primary" /> {ar ? 'مشرفو المنصة' : 'Platform Admins'}</h1>
          <p className="text-sm text-secondary font-bold">{ar ? 'لهم صلاحية كاملة على كل المتاجر؛ أضف فقط من تثق به. لا يمكن إيقاف آخر مشرف نشط ولا إيقاف نفسك.' : 'Full access across all stores; add only trusted users. You cannot disable yourself or the last active admin.'}</p>
        </div>
        <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm"><Plus size={16} /> {ar ? 'مشرف جديد' : 'New Admin'}</button>
      </div>
      <DataTable columns={columns} rows={admins.data} rowKey={(a) => a.id} loading={admins.loading} error={admins.error} onRetry={admins.reload}
        actions={(a) => a.email === myEmail ? <span className="text-xs text-secondary font-bold">{ar ? 'أنت' : 'You'}</span> : (
          <div className="flex gap-1 justify-end">
            {a.twoFactor && <button className={btn} onClick={() => reset2fa(a)}><Smartphone size={13} /> {ar ? 'إلغاء التحقق بخطوتين' : 'Reset 2FA'}</button>}
            <button className={btn} onClick={() => toggle(a)}>{a.isActive ? <><UserX size={13} /> {ar ? 'إيقاف' : 'Disable'}</> : <><UserCheck size={13} /> {ar ? 'تفعيل' : 'Enable'}</>}</button>
          </div>
        )} />
      {adding && <AddAdminDialog onClose={() => setAdding(false)} onSaved={() => { setAdding(false); admins.reload(); }} />}
    </div>
  );
};

const AddAdminDialog: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const [f, setF] = useState({ email: '', name: '', password: '' });
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const errs: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errs.email = ar ? 'بريد إلكتروني غير صالح' : 'Invalid email address';
    if (f.name.trim().length < 2) errs.name = ar ? 'الاسم مطلوب' : 'Name is required';
    if (f.password.length < 8) errs.password = ar ? 'كلمة المرور 8 أحرف على الأقل' : 'Password must be at least 8 characters';
    setE(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try { await platformApi.addAdmin({ email: f.email.trim(), name: f.name.trim(), password: f.password }); addToast(ar ? 'تمت إضافة المشرف' : 'Admin added', 'success'); onSaved(); }
    catch (err) { setE(fieldErrors(err, ar)); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title={ar ? 'مشرف منصة جديد' : 'New Platform Admin'} />
      <Modal.Body>
        <form id="add-admin" onSubmit={submit} noValidate className="space-y-3">
          <FormError e={e} />
          <div><label htmlFor="aa-name" className="text-xs font-black text-secondary">{ar ? 'الاسم *' : 'Name *'}</label><input id="aa-name" placeholder={ar ? 'أدخل اسم المشرف...' : 'Enter admin name...'} className={inputCls} value={f.name} onChange={set('name')} /><Err e={e} k="name" /></div>
          <div><label htmlFor="aa-email" className="text-xs font-black text-secondary">{ar ? 'البريد *' : 'Email *'}</label><input id="aa-email" dir="ltr" type="email" placeholder={ar ? 'مثال: admin@example.com' : 'admin@example.com'} className={inputCls} value={f.email} onChange={set('email')} /><Err e={e} k="email" /></div>
          <div><label htmlFor="aa-pw" className="text-xs font-black text-secondary">{ar ? 'كلمة المرور *' : 'Password *'}</label><input id="aa-pw" dir="ltr" type="password" autoComplete="new-password" placeholder={ar ? '8 أحرف على الأقل...' : 'At least 8 characters...'} className={inputCls} value={f.password} onChange={set('password')} /><Err e={e} k="password" /></div>
        </form>
      </Modal.Body>
      <Footer form="add-admin" busy={busy} label={ar ? 'إضافة' : 'Add'} onClose={onClose} />
    </Modal>
  );
};

export const ChangeMyPasswordDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const [f, setF] = useState({ old: '', next: '', confirm: '' });
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (f.next.length < 8) { setE({ newPassword: ar ? 'كلمة المرور 8 أحرف على الأقل' : 'Password must be at least 8 characters' }); return; }
    if (f.next !== f.confirm) { setE({ confirm: ar ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match' }); return; }
    setBusy(true);
    try { await platformApi.changePassword(f.old, f.next); addToast(ar ? 'تم تغيير كلمة المرور وإنهاء جلساتك الأخرى' : 'Password changed and other sessions ended', 'success'); onClose(); }
    catch (err) { setE(fieldErrors(err, ar)); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title={ar ? 'تغيير كلمة مروري' : 'Change My Password'} />
      <Modal.Body>
        <form id="my-pw" onSubmit={submit} noValidate className="space-y-3">
          <FormError e={e} />
          <div><label htmlFor="mp-old" className="text-xs font-black text-secondary">{ar ? 'الحالية' : 'Current'}</label><input id="mp-old" type="password" dir="ltr" autoComplete="current-password" placeholder={ar ? 'كلمة المرور الحالية...' : 'Current password...'} className={inputCls} value={f.old} onChange={set('old')} /><Err e={e} k="oldPassword" /></div>
          <div><label htmlFor="mp-new" className="text-xs font-black text-secondary">{ar ? 'الجديدة' : 'New'}</label><input id="mp-new" type="password" dir="ltr" autoComplete="new-password" placeholder={ar ? '8 أحرف على الأقل...' : 'At least 8 characters...'} className={inputCls} value={f.next} onChange={set('next')} /><Err e={e} k="newPassword" /></div>
          <div><label htmlFor="mp-c" className="text-xs font-black text-secondary">{ar ? 'تأكيد الجديدة' : 'Confirm New'}</label><input id="mp-c" type="password" dir="ltr" autoComplete="new-password" placeholder={ar ? 'أعد كتابة كلمة المرور الجديدة...' : 'Re-enter new password...'} className={inputCls} value={f.confirm} onChange={set('confirm')} /><Err e={e} k="confirm" /></div>
        </form>
      </Modal.Body>
      <Footer form="my-pw" busy={busy} label={ar ? 'تغيير' : 'Change'} onClose={onClose} />
    </Modal>
  );
};

export const AdminsNavIcon = Users;

// ---------------------------------------------------------------- my two-step sign-in
export const TwoFactorDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();
  const status = useAsync(() => platformApi.twoFactor(), []);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [f, setF] = useState({ code: '', password: '' });
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setE({}); try { await fn(); } catch (err) { setE(fieldErrors(err, ar)); } finally { setBusy(false); } };
  const start = () => run(async () => { setSetup(await platformApi.twoFactorSetup()); setF({ code: '', password: '' }); });
  const enable = (ev: React.FormEvent) => { ev.preventDefault(); if (!/^\d{6}$/.test(f.code.trim())) { setE({ code: ar ? 'أدخل الرمز المكوّن من 6 أرقام' : 'Enter the 6-digit code' }); return; }
    run(async () => { const r = await platformApi.twoFactorEnable(f.code.trim()); setCodes(r.recoveryCodes); setSetup(null); status.reload(); addToast(ar ? 'تم تفعيل التحقق بخطوتين' : '2FA enabled', 'success'); }); };
  const disable = (ev: React.FormEvent) => { ev.preventDefault(); if (!f.password || !f.code.trim()) { setE({ code: ar ? 'أدخل كلمة المرور والرمز' : 'Enter password and code' }); return; }
    run(async () => { await platformApi.twoFactorDisable(f.password, f.code.trim()); setF({ code: '', password: '' }); status.reload(); addToast(ar ? 'تم إلغاء التحقق بخطوتين' : '2FA disabled', 'success'); }); };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  const codeInput = (label: string) => (
    <div><label htmlFor="tf-code" className="text-xs font-black text-secondary">{label}</label>
      <input id="tf-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={11} placeholder="000000" className={inputCls + ' tracking-widest text-center'} value={f.code} onChange={set('code')} /><Err e={e} k="code" /></div>
  );
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title={ar ? 'التحقق بخطوتين' : 'Two-Factor Authentication'} />
      <Modal.Body>
        <div className="space-y-3 text-sm font-bold">
          <FormError e={e} />
          {status.loading && !status.data ? <p className="text-secondary">...</p> : codes ? (
            <div className="space-y-2">
              <p>{ar ? 'احفظ رموز الاسترداد هذه في مكان آمن (تُعرض مرة واحدة فقط). كل رمز يُستخدم مرة واحدة بدل رمز التطبيق إذا فقدت هاتفك.' : 'Save these recovery codes in a safe place (shown once only). Each code can be used once instead of the app code if you lose your phone.'}</p>
              <div dir="ltr" className="grid grid-cols-2 gap-2 font-mono text-center bg-background border border-cardAccent rounded-2xl p-4">{codes.map((c) => <span key={c}>{c}</span>)}</div>
              <button type="button" className={btn} onClick={() => { void navigator.clipboard?.writeText(codes.join('\n')); addToast(ar ? 'تم النسخ' : 'Copied', 'success'); }}>{ar ? 'نسخ الرموز' : 'Copy Codes'}</button>
            </div>
          ) : setup ? (
            <form id="tf-enable" onSubmit={enable} noValidate className="space-y-3">
              <p>{ar ? '1. امسح الرمز بتطبيق مصادقة (Google Authenticator أو Microsoft Authenticator أو غيرهما).' : '1. Scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, etc.).'}</p>
              <div className="flex justify-center"><div className="bg-white p-4 rounded-2xl"><QRCodeSVG value={setup.otpauthUrl} size={176} /></div></div>
              <p className="text-xs text-secondary">{ar ? 'أو أدخل المفتاح يدوياً:' : 'Or enter key manually:'} <span dir="ltr" className="font-mono select-all break-all">{setup.secret}</span></p>
              {codeInput(ar ? '2. أدخل الرمز الظاهر في التطبيق' : '2. Enter the code shown in the app')}
            </form>
          ) : status.data?.enabled ? (
            <form id="tf-disable" onSubmit={disable} noValidate className="space-y-3">
              <p className="text-green-500">{ar ? `التحقق بخطوتين مفعّل على حسابك. رموز الاسترداد المتبقية: ${status.data.recoveryCodesLeft}` : `2FA is enabled on your account. Remaining recovery codes: ${status.data.recoveryCodesLeft}`}</p>
              <p className="text-secondary text-xs">{ar ? 'لإلغائه أدخل كلمة مرورك ورمزاً من التطبيق (أو رمز استرداد).' : 'To disable, enter your password and an app code (or recovery code).'}</p>
              <div><label htmlFor="tf-pw" className="text-xs font-black text-secondary">{ar ? 'كلمة المرور' : 'Password'}</label>
                <input id="tf-pw" type="password" dir="ltr" autoComplete="current-password" placeholder="••••••••" className={inputCls} value={f.password} onChange={set('password')} /><Err e={e} k="password" /></div>
              {codeInput(ar ? 'رمز التحقق' : 'Verification Code')}
            </form>
          ) : (
            <div className="space-y-3">
              <p>{ar ? 'بعد التفعيل يطلب الدخول كلمة المرور ثم رمزاً من تطبيق على هاتفك، فلا تكفي كلمة المرور وحدها لمن يسرقها. ننصح بتفعيله لكل مشرفي المنصة.' : 'Once enabled, signing in requires both your password and a code from your phone app. Recommended for all platform admins.'}</p>
              <button type="button" disabled={busy} onClick={start} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm disabled:opacity-60"><Smartphone size={16} /> {ar ? 'ابدأ التفعيل' : 'Start Setup'}</button>
            </div>
          )}
        </div>
      </Modal.Body>
      {setup && !codes ? <Footer form="tf-enable" busy={busy} label={ar ? 'تفعيل' : 'Enable'} onClose={onClose} />
        : status.data?.enabled && !codes ? <Footer form="tf-disable" busy={busy} label={ar ? 'إلغاء التحقق بخطوتين' : 'Disable 2FA'} onClose={onClose} />
        : <Modal.Footer><button type="button" onClick={onClose} className={btn}>{ar ? 'إغلاق' : 'Close'}</button></Modal.Footer>}
    </Modal>
  );
};

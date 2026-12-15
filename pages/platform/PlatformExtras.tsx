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

export const inputCls = 'w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold';
export const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border border-cardAccent text-secondary hover:text-textPrimary disabled:opacity-50';
const errText = (e: unknown) => (e instanceof Error ? e.message : 'حدث خطأ غير متوقع');
const fieldErrors = (e: unknown): Record<string, string> => (e instanceof ApiError && e.fields ? e.fields : { _: errText(e) });
const fmtDT = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

export const AUDIT_ACTIONS: Record<string, string> = {
  'auth.login': 'دخول مشرف', 'tenant.create': 'إنشاء متجر', 'tenant.active': 'تفعيل متجر', 'tenant.suspended': 'إيقاف متجر', 'tenant.cancelled': 'إلغاء متجر',
  'tenant.modules': 'تعديل الموديولات', 'tenant.features': 'تعديل الأقسام والصفحات', 'tenant.plan': 'تغيير الخطة', 'tenant.profile': 'تعديل بيانات متجر', 'tenant.owner_password': 'كلمة مرور مؤقتة للمالك',
  'tenant.backup': 'نسخة احتياطية لمتجر', 'admin.create': 'إضافة مشرف', 'admin.disable': 'إيقاف مشرف', 'admin.activate': 'تفعيل مشرف', 'admin.password': 'تغيير كلمة مرور مشرف',
  'admin.2fa_enabled': 'تفعيل التحقق بخطوتين', 'admin.2fa_disabled': 'إلغاء التحقق بخطوتين', 'admin.2fa_reset': 'إعادة ضبط التحقق بخطوتين لمشرف',
};

const Err: React.FC<{ e: Record<string, string>; k: string }> = ({ e, k }) => (e[k] ? <p className="text-xs font-bold text-red-400 mt-1">{e[k]}</p> : null);
const FormError: React.FC<{ e: Record<string, string> }> = ({ e }) =>
  e._ ? <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{e._}</p> : null;
const Footer: React.FC<{ form: string; busy: boolean; label: string; onClose: () => void }> = ({ form, busy, label, onClose }) => (
  <Modal.Footer>
    <div className="flex gap-2">
      <button type="submit" form={form} disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? '...' : label}</button>
      <button type="button" disabled={busy} onClick={onClose} className="px-5 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">إلغاء</button>
    </div>
  </Modal.Footer>
);

// ---------------------------------------------------------------- store usage
const fmtBytes = (n: number | null) => (n == null ? '—' : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export const TenantUsageCard: React.FC<{ tenantId: string }> = ({ tenantId }) => {
  const u = useAsync(() => platformApi.usage(tenantId), [tenantId]);
  const items = u.data ? [
    { label: 'مستخدمون نشطون', v: u.data.users }, { label: 'فروع', v: u.data.branches }, { label: 'فواتير', v: u.data.records.orders },
    { label: 'أصناف', v: u.data.records.menuItems }, { label: 'عملاء', v: u.data.records.customers }, { label: 'موردون', v: u.data.records.suppliers ?? 0 }, { label: 'حجم القاعدة', v: fmtBytes(u.data.databaseBytes) },
  ] : [];
  return (
    <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
      <h2 className="font-black flex items-center gap-2"><Database size={16} className="text-primary" /> الاستخدام</h2>
      {u.error ? (
        <p role="alert" className="text-sm text-red-400 font-bold">{u.error} <button className={btn} onClick={u.reload}>إعادة المحاولة</button></p>
      ) : !u.data ? <p className="text-secondary text-sm">…</p> : (
        <>
          <div className="grid grid-cols-3 md:grid-cols-6 gap-2.5">
            {items.map((x) => (
              <div key={x.label} className="bg-background/50 rounded-xl p-3 text-center">
                <p className="text-lg font-black">{x.v}</p><p className="text-[11px] text-secondary font-bold">{x.label}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-secondary font-bold">آخر نشاط: {fmtDT(u.data.lastActivityAt)} · الأرقام تُقرأ من قاعدة المتجر نفسها ولا تُنسخ بياناته إلى المنصة.</p>
        </>
      )}
    </section>
  );
};

// ---------------------------------------------------------------- store backups
export const TenantBackupsCard: React.FC<{ tenantId: string }> = ({ tenantId }) => {
  const { addToast } = useToastStore();
  const b = useAsync(() => platformApi.backups(tenantId), [tenantId]);
  const [busy, setBusy] = useState(false);
  const now = async () => {
    setBusy(true);
    try { const r = await platformApi.backupNow(tenantId); addToast(`تم أخذ نسخة احتياطية (${fmtBytes(r.bytes)})`, 'success'); b.reload(); }
    catch (e) { addToast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
      <div className="flex justify-between items-center gap-2">
        <h2 className="font-black flex items-center gap-2"><HardDriveDownload size={16} className="text-primary" /> النسخ الاحتياطي</h2>
        {b.data?.enabled && <button className={btn} disabled={busy} onClick={now}>{busy ? '...' : 'نسخة الآن'}</button>}
      </div>
      {b.error ? <p role="alert" className="text-sm text-red-400 font-bold">{b.error}</p>
        : !b.data ? <p className="text-secondary text-sm">…</p>
        : !b.data.enabled ? <p className="text-sm text-amber-500 font-bold">النسخ الاحتياطي غير مفعّل على الخادم. اضبط BACKUP_DIR (راجع دليل النسخ الاحتياطي).</p>
        : !b.data.runs.length ? <p className="text-sm text-secondary font-bold">لا توجد نسخ لهذا المتجر بعد؛ النسخ التلقائية تشمل كل المتاجر حسب الجدول.</p>
        : (
          <ul className="text-sm divide-y divide-cardAccent">
            {b.data.runs.slice(0, 10).map((r) => (
              <li key={r.run} className="py-1.5 flex justify-between gap-2">
                <span className="font-bold">{fmtDT(r.at)}{r.run.endsWith('-manual') ? ' · يدوية' : ''}</span>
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
  const [dialog, setDialog] = useState<'edit' | 'password' | 'trial' | null>(null);
  const { addToast } = useToastStore();
  const cancel = async () => {
    if (!(await confirmDialog(`إلغاء اشتراك «${d.name}»؟ لن يتمكن مستخدموه من الدخول. تبقى بياناته محفوظة ويمكن إعادة التفعيل لاحقاً.`))) return;
    try { await platformApi.setStatus(d.id, 'cancelled', 'إلغاء من مدير المنصة'); addToast('تم إلغاء الاشتراك', 'success'); onChanged(); } catch (e) { addToast(errText(e), 'error'); }
  };
  return (
    <>
      <div className="flex flex-wrap gap-1">
        <button className={btn} disabled={busy} onClick={() => setDialog('edit')}><Pencil size={13} /> تعديل البيانات</button>
        <button className={btn} disabled={busy || d.status === 'provisioning' || d.status === 'failed'} onClick={() => setDialog('password')}><KeyRound size={13} /> كلمة مرور المالك</button>
        {d.status === 'trial' && <button className={btn} disabled={busy} onClick={() => setDialog('trial')}>تمديد التجربة</button>}
        {d.status !== 'cancelled' && d.status !== 'provisioning' && d.status !== 'failed' && <button className={`${btn} text-red-400`} disabled={busy} onClick={cancel}>إلغاء الاشتراك</button>}
      </div>
      {dialog === 'edit' && <EditTenantDialog d={d} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); onChanged(); }} />}
      {dialog === 'password' && <OwnerPasswordDialog d={d} onClose={() => setDialog(null)} />}
      {dialog === 'trial' && <ExtendTrialDialog d={d} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); onChanged(); }} />}
    </>
  );
};

const EditTenantDialog: React.FC<{ d: TenantDetail; onClose: () => void; onSaved: () => void }> = ({ d, onClose, onSaved }) => {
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
    if (f.name.trim().length < 2) errs.name = 'اسم المتجر مطلوب';
    const nextUser = f.ownerUsername.trim().toLowerCase();
    if (nextUser && !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(nextUser)) {
      errs.ownerUsername = 'اسم المستخدم: 3-32 حرفاً إنجليزياً صغيراً أو أرقاماً (. _ -)';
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
      addToast('تم حفظ بيانات المتجر', 'success'); onSaved();
    } catch (err) { setE(fieldErrors(err)); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title="تعديل بيانات المتجر" subtitle={`الرمز ${d.slug} لا يتغير`} />
      <Modal.Body>
        <form id="tenant-edit" onSubmit={submit} noValidate className="space-y-3">
          <FormError e={e} />
          <div><label htmlFor="te-name" className="text-xs font-black text-secondary">اسم المتجر *</label><input id="te-name" placeholder="أدخل اسم المتجر..." className={inputCls} value={f.name} onChange={set('name')} /><Err e={e} k="name" /></div>
          <div><label htmlFor="te-phone" className="text-xs font-black text-secondary">الهاتف</label><input id="te-phone" dir="ltr" placeholder="05xxxxxxxx" className={inputCls} value={f.phone} onChange={set('phone')} /><Err e={e} k="phone" /></div>
          <div><label htmlFor="te-on" className="text-xs font-black text-secondary">اسم المالك</label><input id="te-on" placeholder="أدخل اسم المالك..." className={inputCls} value={f.ownerName} onChange={set('ownerName')} /></div>
          <div><label htmlFor="te-ou" className="text-xs font-black text-secondary">اسم مستخدم المالك (للدخول)</label><input id="te-ou" dir="ltr" className={inputCls} placeholder="owner" value={f.ownerUsername} onChange={set('ownerUsername')} /><Err e={e} k="ownerUsername" /></div>
          <div><label htmlFor="te-oe" className="text-xs font-black text-secondary">بريد المالك</label><input id="te-oe" dir="ltr" type="email" placeholder="owner@example.com" className={inputCls} value={f.ownerEmail} onChange={set('ownerEmail')} /><Err e={e} k="ownerEmail" /></div>
        </form>
      </Modal.Body>
      <Footer form="tenant-edit" busy={busy} label="حفظ" onClose={onClose} />
    </Modal>
  );
};

const OwnerPasswordDialog: React.FC<{ d: TenantDetail; onClose: () => void }> = ({ d, onClose }) => {
  const { addToast } = useToastStore();
  const [pw, setPw] = useState('');
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (pw.length < 8) { setE({ password: 'كلمة المرور 8 أحرف على الأقل' }); return; }
    setBusy(true);
    try {
      const r = await platformApi.resetOwnerPassword(d.id, pw);
      addToast(`تم تعيين كلمة مرور مؤقتة للمستخدم ${r.username}؛ سيُطلب منه تغييرها، وانتهت جلساته الحالية`, 'success');
      onClose();
    } catch (err) { setE(fieldErrors(err)); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title="كلمة مرور مؤقتة للمالك" subtitle="للمالك الذي نسي كلمة المرور. أبلغه بها بطريقة آمنة." />
      <Modal.Body>
        <form id="owner-pw" onSubmit={submit} noValidate className="space-y-2">
          <FormError e={e} />
          <label htmlFor="op-pw" className="text-xs font-black text-secondary">كلمة المرور المؤقتة</label>
          <input id="op-pw" type="password" dir="ltr" autoComplete="new-password" placeholder="8 أحرف على الأقل..." className={inputCls} value={pw} onChange={(ev) => setPw(ev.target.value)} />
          <Err e={e} k="password" />
        </form>
      </Modal.Body>
      <Footer form="owner-pw" busy={busy} label="تعيين" onClose={onClose} />
    </Modal>
  );
};

const ExtendTrialDialog: React.FC<{ d: TenantDetail; onClose: () => void; onSaved: () => void }> = ({ d, onClose, onSaved }) => {
  const { addToast } = useToastStore();
  const [days, setDays] = useState('7');
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    try {
      const r = await platformApi.extendTrial(d.id, Number(days));
      addToast(`تنتهي التجربة الآن في ${new Date(r.trialEndsAt).toLocaleDateString('ar-SA')}`, 'success'); onSaved();
    } catch (err) { setE(fieldErrors(err)); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title="تمديد فترة التجربة" subtitle={`تنتهي حالياً: ${d.trialEndsAt ? new Date(d.trialEndsAt).toLocaleDateString('ar-SA') : '—'}`} />
      <Modal.Body>
        <form id="trial-ext" onSubmit={submit} noValidate className="space-y-2">
          <FormError e={e} />
          <label htmlFor="tr-days" className="text-xs font-black text-secondary">عدد الأيام</label>
          <Select id="tr-days" placeholder="اختر المدة..." className={inputCls} value={days} onChange={(ev) => setDays(ev.target.value)}>
            {[3, 7, 14, 30, 60, 90].map((n) => <option key={n} value={n}>{n} يوم</option>)}
          </Select>
          <Err e={e} k="days" />
        </form>
      </Modal.Body>
      <Footer form="trial-ext" busy={busy} label="تمديد" onClose={onClose} />
    </Modal>
  );
};

// ---------------------------------------------------------------- platform admins
export const PlatformAdminsPage: React.FC<{ myEmail: string }> = ({ myEmail }) => {
  const { addToast } = useToastStore();
  const admins = useAsync(() => platformApi.admins(), []);
  const [adding, setAdding] = useState(false);
  const toggle = async (a: PlatformAdmin) => {
    if (a.isActive && !(await confirmDialog(`إيقاف ${a.name}؟ ستنتهي جلساته فوراً.`))) return;
    try { await platformApi.setAdminActive(a.id, !a.isActive); admins.reload(); } catch (e) { addToast(errText(e), 'error'); }
  };
  const reset2fa = async (a: PlatformAdmin) => {
    if (!(await confirmDialog(`إلغاء التحقق بخطوتين لـ ${a.name}؟ استخدمه فقط إذا فقد هاتفه ورموز الاسترداد. ستنتهي جلساته، ويدخل بكلمة المرور ثم يفعّله من جديد.`))) return;
    try { await platformApi.resetAdminTwoFactor(a.id); addToast('تم إلغاء التحقق بخطوتين للمشرف', 'success'); admins.reload(); } catch (e) { addToast(errText(e), 'error'); }
  };
  const columns: Column<PlatformAdmin>[] = [
    { key: 'name', label: 'الاسم', render: (a) => <div><p className="font-black">{a.name}</p><p className="text-xs text-secondary" dir="ltr">{a.email}</p></div> },
    { key: 'state', label: 'الحالة', render: (a) => (
      <span className={`px-2 py-0.5 rounded-lg text-xs font-black ${a.isActive ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-400'}`}>{a.isActive ? 'نشط' : 'موقوف'}{a.locked ? ' · مقفل مؤقتاً' : ''}</span>
    ) },
    { key: 'twoFactor', label: 'التحقق بخطوتين', render: (a) => a.twoFactor
      ? <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-green-500/10 text-green-500">مفعّل</span>
      : <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-amber-500/10 text-amber-500">غير مفعّل</span> },
    { key: 'lastLoginAt', label: 'آخر دخول', render: (a) => fmtDT(a.lastLoginAt) },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <div>
          <h1 className="text-2xl font-black flex items-center gap-2"><ShieldCheck className="text-primary" /> مشرفو المنصة</h1>
          <p className="text-sm text-secondary font-bold">لهم صلاحية كاملة على كل المتاجر؛ أضف فقط من تثق به. لا يمكن إيقاف آخر مشرف نشط ولا إيقاف نفسك.</p>
        </div>
        <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm"><Plus size={16} /> مشرف جديد</button>
      </div>
      <DataTable columns={columns} rows={admins.data} rowKey={(a) => a.id} loading={admins.loading} error={admins.error} onRetry={admins.reload}
        actions={(a) => a.email === myEmail ? <span className="text-xs text-secondary font-bold">أنت</span> : (
          <div className="flex gap-1 justify-end">
            {a.twoFactor && <button className={btn} onClick={() => reset2fa(a)}><Smartphone size={13} /> إلغاء التحقق بخطوتين</button>}
            <button className={btn} onClick={() => toggle(a)}>{a.isActive ? <><UserX size={13} /> إيقاف</> : <><UserCheck size={13} /> تفعيل</>}</button>
          </div>
        )} />
      {adding && <AddAdminDialog onClose={() => setAdding(false)} onSaved={() => { setAdding(false); admins.reload(); }} />}
    </div>
  );
};

const AddAdminDialog: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const { addToast } = useToastStore();
  const [f, setF] = useState({ email: '', name: '', password: '' });
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const errs: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errs.email = 'بريد إلكتروني غير صالح';
    if (f.name.trim().length < 2) errs.name = 'الاسم مطلوب';
    if (f.password.length < 8) errs.password = 'كلمة المرور 8 أحرف على الأقل';
    setE(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try { await platformApi.addAdmin({ email: f.email.trim(), name: f.name.trim(), password: f.password }); addToast('تمت إضافة المشرف', 'success'); onSaved(); }
    catch (err) { setE(fieldErrors(err)); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title="مشرف منصة جديد" />
      <Modal.Body>
        <form id="add-admin" onSubmit={submit} noValidate className="space-y-3">
          <FormError e={e} />
          <div><label htmlFor="aa-name" className="text-xs font-black text-secondary">الاسم *</label><input id="aa-name" placeholder="أدخل اسم المشرف..." className={inputCls} value={f.name} onChange={set('name')} /><Err e={e} k="name" /></div>
          <div><label htmlFor="aa-email" className="text-xs font-black text-secondary">البريد *</label><input id="aa-email" dir="ltr" type="email" placeholder="admin@example.com" className={inputCls} value={f.email} onChange={set('email')} /><Err e={e} k="email" /></div>
          <div><label htmlFor="aa-pw" className="text-xs font-black text-secondary">كلمة المرور *</label><input id="aa-pw" dir="ltr" type="password" autoComplete="new-password" placeholder="8 أحرف على الأقل..." className={inputCls} value={f.password} onChange={set('password')} /><Err e={e} k="password" /></div>
        </form>
      </Modal.Body>
      <Footer form="add-admin" busy={busy} label="إضافة" onClose={onClose} />
    </Modal>
  );
};

export const ChangeMyPasswordDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { addToast } = useToastStore();
  const [f, setF] = useState({ old: '', next: '', confirm: '' });
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (f.next.length < 8) { setE({ newPassword: 'كلمة المرور 8 أحرف على الأقل' }); return; }
    if (f.next !== f.confirm) { setE({ confirm: 'كلمتا المرور غير متطابقتين' }); return; }
    setBusy(true);
    try { await platformApi.changePassword(f.old, f.next); addToast('تم تغيير كلمة المرور وإنهاء جلساتك الأخرى', 'success'); onClose(); }
    catch (err) { setE(fieldErrors(err)); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title="تغيير كلمة مروري" />
      <Modal.Body>
        <form id="my-pw" onSubmit={submit} noValidate className="space-y-3">
          <FormError e={e} />
          <div><label htmlFor="mp-old" className="text-xs font-black text-secondary">الحالية</label><input id="mp-old" type="password" dir="ltr" autoComplete="current-password" placeholder="كلمة المرور الحالية..." className={inputCls} value={f.old} onChange={set('old')} /><Err e={e} k="oldPassword" /></div>
          <div><label htmlFor="mp-new" className="text-xs font-black text-secondary">الجديدة</label><input id="mp-new" type="password" dir="ltr" autoComplete="new-password" placeholder="8 أحرف على الأقل..." className={inputCls} value={f.next} onChange={set('next')} /><Err e={e} k="newPassword" /></div>
          <div><label htmlFor="mp-c" className="text-xs font-black text-secondary">تأكيد الجديدة</label><input id="mp-c" type="password" dir="ltr" autoComplete="new-password" placeholder="أعد كتابة كلمة المرور الجديدة..." className={inputCls} value={f.confirm} onChange={set('confirm')} /><Err e={e} k="confirm" /></div>
        </form>
      </Modal.Body>
      <Footer form="my-pw" busy={busy} label="تغيير" onClose={onClose} />
    </Modal>
  );
};

export const AdminsNavIcon = Users;

// ---------------------------------------------------------------- my two-step sign-in
export const TwoFactorDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { addToast } = useToastStore();
  const status = useAsync(() => platformApi.twoFactor(), []);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [f, setF] = useState({ code: '', password: '' });
  const [e, setE] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setE({}); try { await fn(); } catch (err) { setE(fieldErrors(err)); } finally { setBusy(false); } };
  const start = () => run(async () => { setSetup(await platformApi.twoFactorSetup()); setF({ code: '', password: '' }); });
  const enable = (ev: React.FormEvent) => { ev.preventDefault(); if (!/^\d{6}$/.test(f.code.trim())) { setE({ code: 'أدخل الرمز المكوّن من 6 أرقام' }); return; }
    run(async () => { const r = await platformApi.twoFactorEnable(f.code.trim()); setCodes(r.recoveryCodes); setSetup(null); status.reload(); addToast('تم تفعيل التحقق بخطوتين', 'success'); }); };
  const disable = (ev: React.FormEvent) => { ev.preventDefault(); if (!f.password || !f.code.trim()) { setE({ code: 'أدخل كلمة المرور والرمز' }); return; }
    run(async () => { await platformApi.twoFactorDisable(f.password, f.code.trim()); setF({ code: '', password: '' }); status.reload(); addToast('تم إلغاء التحقق بخطوتين', 'success'); }); };
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value });
  const codeInput = (label: string) => (
    <div><label htmlFor="tf-code" className="text-xs font-black text-secondary">{label}</label>
      <input id="tf-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={11} placeholder="000000" className={inputCls + ' tracking-widest text-center'} value={f.code} onChange={set('code')} /><Err e={e} k="code" /></div>
  );
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title="التحقق بخطوتين" />
      <Modal.Body>
        <div className="space-y-3 text-sm font-bold">
          <FormError e={e} />
          {status.loading && !status.data ? <p className="text-secondary">...</p> : codes ? (
            <div className="space-y-2">
              <p>احفظ رموز الاسترداد هذه في مكان آمن (تُعرض مرة واحدة فقط). كل رمز يُستخدم مرة واحدة بدل رمز التطبيق إذا فقدت هاتفك.</p>
              <div dir="ltr" className="grid grid-cols-2 gap-2 font-mono text-center bg-background border border-cardAccent rounded-2xl p-4">{codes.map((c) => <span key={c}>{c}</span>)}</div>
              <button type="button" className={btn} onClick={() => { void navigator.clipboard?.writeText(codes.join('\n')); addToast('تم النسخ', 'success'); }}>نسخ الرموز</button>
            </div>
          ) : setup ? (
            <form id="tf-enable" onSubmit={enable} noValidate className="space-y-3">
              <p>1. امسح الرمز بتطبيق مصادقة (Google Authenticator أو Microsoft Authenticator أو غيرهما).</p>
              <div className="flex justify-center"><div className="bg-white p-4 rounded-2xl"><QRCodeSVG value={setup.otpauthUrl} size={176} /></div></div>
              <p className="text-xs text-secondary">أو أدخل المفتاح يدوياً: <span dir="ltr" className="font-mono select-all break-all">{setup.secret}</span></p>
              {codeInput('2. أدخل الرمز الظاهر في التطبيق')}
            </form>
          ) : status.data?.enabled ? (
            <form id="tf-disable" onSubmit={disable} noValidate className="space-y-3">
              <p className="text-green-500">التحقق بخطوتين مفعّل على حسابك. رموز الاسترداد المتبقية: {status.data.recoveryCodesLeft}</p>
              <p className="text-secondary text-xs">لإلغائه أدخل كلمة مرورك ورمزاً من التطبيق (أو رمز استرداد).</p>
              <div><label htmlFor="tf-pw" className="text-xs font-black text-secondary">كلمة المرور</label>
                <input id="tf-pw" type="password" dir="ltr" autoComplete="current-password" placeholder="••••••••" className={inputCls} value={f.password} onChange={set('password')} /><Err e={e} k="password" /></div>
              {codeInput('رمز التحقق')}
            </form>
          ) : (
            <div className="space-y-3">
              <p>بعد التفعيل يطلب الدخول كلمة المرور ثم رمزاً من تطبيق على هاتفك، فلا تكفي كلمة المرور وحدها لمن يسرقها. ننصح بتفعيله لكل مشرفي المنصة.</p>
              <button type="button" disabled={busy} onClick={start} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm disabled:opacity-60"><Smartphone size={16} /> ابدأ التفعيل</button>
            </div>
          )}
        </div>
      </Modal.Body>
      {setup && !codes ? <Footer form="tf-enable" busy={busy} label="تفعيل" onClose={onClose} />
        : status.data?.enabled && !codes ? <Footer form="tf-disable" busy={busy} label="إلغاء التحقق بخطوتين" onClose={onClose} />
        : <Modal.Footer><button type="button" onClick={onClose} className={btn}>إغلاق</button></Modal.Footer>}
    </Modal>
  );
};

// Web: users, roles (permission matrix incl. scope + field rules) and branches of the current tenant.
// Everything goes through /api/admin/*, which enforces permissions, plan limits and anti-escalation; the UI only
// hides what the signed-in user may not do and shows server errors next to the right field.
import React, { useMemo, useState } from 'react';
import { Building2, KeyRound, Pencil, Plus, ShieldCheck, Trash2, UserCheck, UserX, Users } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { DataTable, type Column } from '../../components/dynamic/DataTable';
import { EntityForm } from '../../components/dynamic/EntityForm';
import { useAsync } from '../../components/dynamic/useAsync';
import { usePermissions } from '../../security/usePermissions';
import { useAuth } from '../../context/AuthContext';
import { useToastStore } from '../../store/toastStore';
import { ApiError } from '../../services/web/apiClient';
import { adminApi, type AdminBranch, type AdminRole, type AdminUser, type CatalogModule, type RoleFieldRule, type RoleGrant } from '../../services/web/adminApi';
import type { EntityDef } from '../../core/forms/schema';
import type { Action, FieldAccess, Scope } from '../../core/permissions/engine';
import {
  ACTION_LABELS, FIELD_ACCESS_LABELS, SCOPE_LABELS, fieldRuleOf, hasGrant, pruneToCatalog, scopeOf, setAllActions, setFieldRule, setScope, slugify, toggleGrant,
} from '../../services/web/roleMatrix';
import { confirmDialog } from '../../store/dialogStore';
import { Select } from '../../components/ui/fields';

type Tab = 'users' | 'roles' | 'branches';
const inputCls = 'w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold';
const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border border-cardAccent text-secondary hover:text-textPrimary disabled:opacity-50';
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'حدث خطأ غير متوقع');
const fieldsOf = (e: unknown) => (e instanceof ApiError && e.fields ? e.fields : undefined);

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// ====================================================================== page
const AccessControl: React.FC = () => {
  const perms = usePermissions();
  const canAny = perms.can('users') || perms.can('roles') || perms.can('branches');
  const tabs = ([
    { id: 'users', label: 'المستخدمون', icon: Users, show: perms.can('users') },
    { id: 'roles', label: 'الأدوار والصلاحيات', icon: ShieldCheck, show: perms.can('roles') },
    { id: 'branches', label: 'الفروع', icon: Building2, show: perms.can('branches') },
  ] as const).filter((t) => t.show);
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? 'users');
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  return (
    <div className="p-4 md:p-6 space-y-4" dir="rtl">
      <div>
        <h1 className="text-2xl font-black text-textPrimary">المستخدمون والصلاحيات</h1>
        <p className="text-sm text-secondary font-bold">أنشئ حسابات الموظفين، وحدّد لكل دور ما يراه ويعدّله ويحذفه، وعلى أي فرع.</p>
      </div>
      <div role="tablist" className="flex gap-2 flex-wrap">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={activeTab === t.id} onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-2xl font-black text-sm border ${activeTab === t.id ? 'bg-primary text-background border-primary' : 'border-cardAccent text-secondary bg-surface'}`}>
            <t.icon size={16} /> {t.label}
          </button>
        ))}
      </div>
      {(!canAny || tabs.length === 0) && <p className="text-secondary font-bold">ليست لديك صلاحية على هذه الصفحة.</p>}
      {activeTab === 'users' && perms.can('users') && <UsersTab />}
      {activeTab === 'roles' && perms.can('roles') && <RolesTab />}
      {activeTab === 'branches' && perms.can('branches') && <BranchesTab />}
    </div>
  );
};
export default AccessControl;

// ====================================================================== users
const UsersTab: React.FC = () => {
  const perms = usePermissions();
  const { addToast } = useToastStore();
  const users = useAsync(() => adminApi.users(), []);
  const roles = useAsync(() => (perms.can('roles') ? adminApi.roles() : Promise.resolve([] as AdminRole[])), []);
  const branches = useAsync(() => adminApi.branches(), []);
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(null);
  const [resetFor, setResetFor] = useState<AdminUser | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const roleName = (slug: string) => roles.data?.find((r) => r.slug === slug)?.nameAr ?? slug;

  const toggleActive = async (u: AdminUser) => {
    setBusyId(u.id);
    try {
      await adminApi.updateUser(u.id, { isActive: !u.isActive });
      addToast(u.isActive ? `تم إيقاف ${u.displayName}` : `تم تفعيل ${u.displayName}`, 'success');
      users.reload();
    } catch (e) { addToast(errText(e), 'error'); } finally { setBusyId(null); }
  };

  const columns: Column<AdminUser>[] = [
    { key: 'displayName', label: 'الاسم', render: (u) => <div><p className="font-black">{u.displayName}</p><p className="text-xs text-secondary" dir="ltr">{u.username}</p></div> },
    { key: 'roles', label: 'الأدوار', render: (u) => (u.isOwner ? <span className="text-primary font-black">المالك</span> : u.roles.map(roleName).join('، ') || '—') },
    { key: 'branches', label: 'الفروع', render: (u) => u.branchIds.map((id) => branches.data?.find((b) => b.id === id)?.name ?? '…').join('، ') || '—' },
    { key: 'state', label: 'الحالة', render: (u) => (
      <div className="flex flex-wrap gap-1">
        <span className={`px-2 py-0.5 rounded-lg text-xs font-black ${u.isActive ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-400'}`}>{u.isActive ? 'نشط' : 'موقوف'}</span>
        {u.locked && <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-amber-500/10 text-amber-500">مقفل مؤقتاً</span>}
        {u.mustChangePassword && <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-blue-500/10 text-blue-400">يغيّر كلمة المرور</span>}
      </div>
    ) },
    { key: 'lastLoginAt', label: 'آخر دخول', render: (u) => fmtDate(u.lastLoginAt) },
  ];

  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center">
        <p className="text-sm text-secondary font-bold">{users.data ? `${users.data.length} مستخدم` : ''}</p>
        {perms.can('users', 'create') && (
          <button onClick={() => setEditing('new')} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm"><Plus size={16} /> مستخدم جديد</button>
        )}
      </div>
      <DataTable columns={columns} rows={users.data} rowKey={(u) => u.id} loading={users.loading} error={users.error} onRetry={users.reload}
        emptyTitle="لا يوجد مستخدمون" emptyHint="أضف أول موظف واختر له دوراً وفرعاً."
        actions={(u) => (
          <div className="flex gap-1 justify-end">
            {perms.can('users', 'update') && !u.isOwner && (
              <>
                <button className={btn} onClick={() => setEditing(u)} aria-label={`تعديل ${u.displayName}`}><Pencil size={13} /> تعديل</button>
                <button className={btn} onClick={() => setResetFor(u)} aria-label={`كلمة مرور ${u.displayName}`}><KeyRound size={13} /> كلمة المرور</button>
                <button className={btn} disabled={busyId === u.id} onClick={() => toggleActive(u)}>
                  {u.isActive ? <><UserX size={13} /> إيقاف</> : <><UserCheck size={13} /> تفعيل</>}
                </button>
              </>
            )}
          </div>
        )}
      />
      {editing && (
        <UserDialog user={editing === 'new' ? null : editing} roles={roles.data ?? []} branches={(branches.data ?? []).filter((b) => b.isActive)}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); users.reload(); }} />
      )}
      {resetFor && <ResetPasswordDialog user={resetFor} onClose={() => setResetFor(null)} />}
    </div>
  );
};

const UserDialog: React.FC<{ user: AdminUser | null; roles: AdminRole[]; branches: AdminBranch[]; onClose: () => void; onSaved: () => void }> = ({ user, roles, branches, onClose, onSaved }) => {
  const { addToast } = useToastStore();
  const isNew = !user;
  const [f, setF] = useState({
    username: user?.username ?? '', displayName: user?.displayName ?? '', email: user?.email ?? '', password: '',
    roles: user?.roles ?? [] as string[], branchIds: user?.branchIds ?? (branches.length === 1 ? [branches[0].id] : []) as string[], mustChangePassword: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const assignable = roles.filter((r) => !r.superuser);
  const toggle = (key: 'roles' | 'branchIds', v: string) => setF((s) => ({ ...s, [key]: s[key].includes(v) ? s[key].filter((x) => x !== v) : [...s[key], v] }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (isNew && !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(f.username.trim().toLowerCase())) errs.username = 'اسم المستخدم: 3-32 حرفاً إنجليزياً صغيراً أو أرقام أو . _ -';
    if (f.displayName.trim().length < 2) errs.displayName = 'الاسم مطلوب (حرفان على الأقل)';
    if (isNew && f.password.length < 8) errs.password = 'كلمة المرور 8 أحرف على الأقل';
    if (!f.roles.length) errs.roles = 'اختر دوراً واحداً على الأقل';
    if (!f.branchIds.length) errs.branchIds = 'اختر فرعاً واحداً على الأقل';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      if (isNew) {
        await adminApi.createUser({ username: f.username.trim().toLowerCase(), displayName: f.displayName.trim(), email: f.email.trim() || null, password: f.password,
          roles: f.roles, branchIds: f.branchIds, mustChangePassword: f.mustChangePassword });
        addToast('تم إنشاء المستخدم', 'success');
      } else {
        await adminApi.updateUser(user.id, { displayName: f.displayName.trim(), email: f.email.trim() || null, roles: f.roles, branchIds: f.branchIds });
        addToast('تم حفظ التغييرات', 'success');
      }
      onSaved();
    } catch (err) {
      const fe = fieldsOf(err);
      if (fe) setErrors(fe); else setErrors({ _: errText(err) });
    } finally { setBusy(false); }
  };

  const Err = ({ k }: { k: string }) => (errors[k] ? <p className="text-xs font-bold text-red-400 mt-1">{errors[k]}</p> : null);
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title={isNew ? 'مستخدم جديد' : `تعديل ${user.displayName}`} subtitle={isNew ? 'سيُطلب منه تغيير كلمة المرور عند أول دخول' : user.username} />
      <Modal.Body>
        <form id="user-form" onSubmit={submit} noValidate className="space-y-3">
          {errors._ && <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{errors._}</p>}
          {isNew && (
            <div><label htmlFor="u-username" className="text-xs font-black text-secondary">اسم الدخول *</label>
              <input id="u-username" dir="ltr" autoComplete="off" placeholder="username" className={inputCls} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /><Err k="username" /></div>
          )}
          <div><label htmlFor="u-name" className="text-xs font-black text-secondary">الاسم الظاهر *</label>
            <input id="u-name" placeholder="أدخل الاسم الظاهر..." className={inputCls} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /><Err k="displayName" /></div>
          <div><label htmlFor="u-email" className="text-xs font-black text-secondary">البريد الإلكتروني</label>
            <input id="u-email" dir="ltr" type="email" placeholder="user@example.com" className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /><Err k="email" /></div>
          {isNew && (
            <div><label htmlFor="u-pass" className="text-xs font-black text-secondary">كلمة مرور مؤقتة *</label>
              <input id="u-pass" dir="ltr" type="password" autoComplete="new-password" placeholder="••••••••" className={inputCls} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><Err k="password" />
              <label className="flex items-center gap-2 mt-2 text-xs font-bold text-secondary">
                <input type="checkbox" checked={f.mustChangePassword} onChange={(e) => setF({ ...f, mustChangePassword: e.target.checked })} className="accent-primary" /> يغيّرها عند أول دخول (موصى به)
              </label></div>
          )}
          <fieldset><legend className="text-xs font-black text-secondary mb-1">الأدوار *</legend>
            {assignable.length === 0 ? <p className="text-xs text-secondary">لا توجد أدوار متاحة.</p> : (
              <div className="grid grid-cols-2 gap-1">
                {assignable.map((r) => (
                  <label key={r.slug} className="flex items-center gap-2 text-sm font-bold text-textPrimary">
                    <input type="checkbox" className="accent-primary" checked={f.roles.includes(r.slug)} onChange={() => toggle('roles', r.slug)} /> {r.nameAr}
                  </label>
                ))}
              </div>
            )}<Err k="roles" /></fieldset>
          <fieldset><legend className="text-xs font-black text-secondary mb-1">الفروع *</legend>
            <div className="grid grid-cols-2 gap-1">
              {branches.map((b) => (
                <label key={b.id} className="flex items-center gap-2 text-sm font-bold text-textPrimary">
                  <input type="checkbox" className="accent-primary" checked={f.branchIds.includes(b.id)} onChange={() => toggle('branchIds', b.id)} /> {b.name}
                </label>
              ))}
            </div><Err k="branchIds" /></fieldset>
        </form>
      </Modal.Body>
      <Modal.Footer>
        <div className="flex gap-2">
        <button type="submit" form="user-form" disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? '...' : isNew ? 'إنشاء' : 'حفظ'}</button>
        <button type="button" onClick={onClose} className="px-5 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">إلغاء</button>
        </div>
      </Modal.Footer>
    </Modal>
  );
};

const ResetPasswordDialog: React.FC<{ user: AdminUser; onClose: () => void }> = ({ user, onClose }) => {
  const { addToast } = useToastStore();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 8) { setErr('كلمة المرور 8 أحرف على الأقل'); return; }
    setBusy(true);
    try {
      await adminApi.resetPassword(user.id, pw);
      addToast('تم تعيين كلمة مرور مؤقتة؛ سيُطلب تغييرها عند الدخول وتم إنهاء جلساته', 'success');
      onClose();
    } catch (e2) { setErr(fieldsOf(e2)?.password ?? errText(e2)); } finally { setBusy(false); }
  };
  return (
    <Modal isOpen onClose={onClose}>
      <Modal.Header title="تعيين كلمة مرور مؤقتة" subtitle={user.displayName} />
      <Modal.Body>
        <form id="reset-form" onSubmit={submit} noValidate>
          <label htmlFor="r-pass" className="text-xs font-black text-secondary">كلمة المرور الجديدة</label>
          <input id="r-pass" dir="ltr" type="password" autoComplete="new-password" placeholder="8 أحرف على الأقل..." className={inputCls} value={pw} onChange={(e) => setPw(e.target.value)} />
          {err && <p className="text-xs font-bold text-red-400 mt-1">{err}</p>}
        </form>
      </Modal.Body>
      <Modal.Footer>
        <div className="flex gap-2">
        <button type="submit" form="reset-form" disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? '...' : 'تعيين'}</button>
        <button type="button" onClick={onClose} className="px-5 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">إلغاء</button>
        </div>
      </Modal.Footer>
    </Modal>
  );
};

// ====================================================================== roles
const RolesTab: React.FC = () => {
  const perms = usePermissions();
  const { access } = useAuth();
  const { addToast } = useToastStore();
  const roles = useAsync(() => adminApi.roles(), []);
  const catalog = useAsync(() => adminApi.catalog(), []);
  const [editing, setEditing] = useState<AdminRole | 'new' | null>(null);
  const myRoles = new Set<string>(access?.roles ?? []);

  const remove = async (r: AdminRole) => {
    if (!(await confirmDialog(`حذف الدور «${r.nameAr}»؟`))) return;
    try { await adminApi.deleteRole(r.id); addToast('تم حذف الدور', 'success'); roles.reload(); } catch (e) { addToast(errText(e), 'error'); }
  };

  if (editing && catalog.data) {
    return <RoleEditor role={editing === 'new' ? null : editing} catalog={catalog.data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); roles.reload(); }} />;
  }
  const columns: Column<AdminRole>[] = [
    { key: 'nameAr', label: 'الدور', render: (r) => <div><p className="font-black">{r.nameAr}</p><p className="text-xs text-secondary" dir="ltr">{r.slug}</p></div> },
    { key: 'type', label: 'النوع', render: (r) => (r.superuser ? 'صلاحيات كاملة' : r.isSystem ? 'أساسي' : 'مخصص') },
    { key: 'grants', label: 'الصلاحيات', render: (r) => (r.superuser ? 'الكل' : `${r.grants.length} صلاحية${r.fieldRules.length ? ` + ${r.fieldRules.length} قاعدة حقل` : ''}`) },
    { key: 'users', label: 'المستخدمون', render: (r) => String(r.users) },
  ];
  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center">
        <p className="text-sm text-secondary font-bold">لا يمكنك منح صلاحية لا تملكها، ولا تعديل دور مُسند إليك.</p>
        {perms.can('roles', 'create') && (
          <button disabled={!catalog.data} onClick={() => setEditing('new')} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm disabled:opacity-50"><Plus size={16} /> دور جديد</button>
        )}
      </div>
      {catalog.error && <p role="alert" className="text-sm text-red-400 font-bold">{catalog.error}</p>}
      <DataTable columns={columns} rows={roles.data} rowKey={(r) => r.id} loading={roles.loading} error={roles.error} onRetry={roles.reload}
        actions={(r) => (
          <div className="flex gap-1 justify-end">
            {perms.can('roles', 'update') && !r.superuser && !myRoles.has(r.slug) && (
              <button className={btn} disabled={!catalog.data} onClick={() => setEditing(r)}><Pencil size={13} /> الصلاحيات</button>
            )}
            {perms.can('roles', 'delete') && !r.isSystem && (
              <button className={btn} onClick={() => remove(r)} aria-label={`حذف ${r.nameAr}`}><Trash2 size={13} /> حذف</button>
            )}
          </div>
        )}
      />
    </div>
  );
};

const RoleEditor: React.FC<{ role: AdminRole | null; catalog: CatalogModule[]; onClose: () => void; onSaved: () => void }> = ({ role, catalog, onClose, onSaved }) => {
  const { addToast } = useToastStore();
  const known = useMemo(() => new Set(catalog.flatMap((m) => m.resources.map((r) => r.id))), [catalog]);
  const [nameAr, setNameAr] = useState(role?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(role?.nameEn ?? '');
  const [grants, setGrants] = useState<RoleGrant[]>(() => pruneToCatalog(role?.grants ?? [], known));
  const [rules, setRules] = useState<RoleFieldRule[]>(() => pruneToCatalog(role?.fieldRules ?? [], known));
  const [openFields, setOpenFields] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const errs: Record<string, string> = {};
    if (nameAr.trim().length < 2) errs.nameAr = 'الاسم العربي مطلوب';
    if (nameEn.trim().length < 2) errs.nameEn = 'الاسم الإنجليزي مطلوب';
    if (!grants.length) errs.grants = 'اختر صلاحية واحدة على الأقل';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      if (role) await adminApi.updateRole(role.id, { nameAr: nameAr.trim(), nameEn: nameEn.trim(), grants, fieldRules: rules });
      else await adminApi.createRole({ slug: slugify(nameEn), nameAr: nameAr.trim(), nameEn: nameEn.trim(), grants, fieldRules: rules });
      addToast(role ? 'تم حفظ صلاحيات الدور' : 'تم إنشاء الدور', 'success');
      onSaved();
    } catch (e) {
      const fe = fieldsOf(e);
      setErrors(fe ? { ...fe, _: fe.slug ? `المعرّف: ${fe.slug}` : '' } : { _: errText(e) });
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="bg-surface rounded-3xl border border-cardAccent p-4 grid md:grid-cols-2 gap-3">
        <div><label htmlFor="role-ar" className="text-xs font-black text-secondary">اسم الدور (عربي) *</label>
          <input id="role-ar" placeholder="مثال: مشرف المبيعات" className={inputCls} value={nameAr} onChange={(e) => setNameAr(e.target.value)} />{errors.nameAr && <p className="text-xs text-red-400 font-bold">{errors.nameAr}</p>}</div>
        <div><label htmlFor="role-en" className="text-xs font-black text-secondary">اسم الدور (إنجليزي) *</label>
          <input id="role-en" dir="ltr" placeholder="e.g. Sales Supervisor" className={inputCls} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />{errors.nameEn && <p className="text-xs text-red-400 font-bold">{errors.nameEn}</p>}</div>
      </div>
      {(errors._ || errors.grants || errors.fieldRules) && (
        <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{errors._ || errors.grants || errors.fieldRules}</p>
      )}
      {catalog.map((m) => (
        <section key={m.id} className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
          <h3 className="px-4 py-2 bg-background/50 border-b border-cardAccent font-black text-textPrimary text-sm">{m.labelAr} <span className="text-xs text-secondary">· {m.groupLabelAr}</span></h3>
          <div className="divide-y divide-cardAccent/50">
            {m.resources.map((res) => {
              const any = grants.some((g) => g.resource === res.id);
              const all = res.actions.every((a) => hasGrant(grants, res.id, a));
              return (
                <div key={res.id} className="p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 min-w-[180px] font-black text-sm text-textPrimary">
                      <input type="checkbox" className="accent-primary w-4 h-4" checked={all} ref={(el) => { if (el) el.indeterminate = any && !all; }}
                        onChange={(e) => setGrants(setAllActions(grants, res.id, res.actions, e.target.checked))} /> {res.labelAr}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {res.actions.map((a: Action) => (
                        <label key={a} className={`flex items-center gap-1 px-2 py-1 rounded-xl border text-xs font-bold cursor-pointer ${hasGrant(grants, res.id, a) ? 'border-primary/60 text-primary bg-primary/5' : 'border-cardAccent text-secondary'}`}>
                          <input type="checkbox" className="accent-primary" checked={hasGrant(grants, res.id, a)} onChange={(e) => setGrants(toggleGrant(grants, res.id, a, e.target.checked, res.actions))} />
                          {ACTION_LABELS[a] ?? a}
                        </label>
                      ))}
                    </div>
                    {any && (
                      <Select aria-label={`نطاق ${res.labelAr}`} placeholder="اختر النطاق..." value={scopeOf(grants, res.id)} onChange={(e) => setGrants(setScope(grants, res.id, e.target.value as Scope))}
                        className="px-2 py-1 rounded-xl bg-background border border-cardAccent text-xs font-bold text-textPrimary">
                        {(Object.keys(SCOPE_LABELS) as Scope[]).map((s) => <option key={s} value={s}>النطاق: {SCOPE_LABELS[s]}</option>)}
                      </Select>
                    )}
                    {any && res.fields.length > 0 && (
                      <button type="button" className={btn} aria-expanded={openFields === res.id} onClick={() => setOpenFields(openFields === res.id ? null : res.id)}>
                        الحقول ({rules.filter((r) => r.resource === res.id).length})
                      </button>
                    )}
                  </div>
                  {any && openFields === res.id && (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 pr-6">
                      {res.fields.map((fd) => (
                        <label key={fd.name} className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-background/50 text-xs font-bold text-textPrimary">
                          {fd.labelAr}
                          <Select placeholder="اختر الصلاحية..." value={fieldRuleOf(rules, res.id, fd.name)} onChange={(e) => setRules(setFieldRule(rules, res.id, fd.name, e.target.value as FieldAccess))}
                            className="px-2 py-0.5 rounded-lg bg-surface border border-cardAccent">
                            {(Object.keys(FIELD_ACCESS_LABELS) as FieldAccess[]).map((fa) => <option key={fa} value={fa}>{FIELD_ACCESS_LABELS[fa]}</option>)}
                          </Select>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <div className="flex gap-2 sticky bottom-0 bg-background/90 py-3">
        <button onClick={save} disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">{busy ? '...' : role ? 'حفظ الصلاحيات' : 'إنشاء الدور'}</button>
        <button onClick={onClose} className="px-6 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">رجوع</button>
      </div>
    </div>
  );
};

// ====================================================================== branches
const BRANCH_ENTITY: EntityDef = {
  resource: 'branches', labelAr: 'فرع', labelEn: 'Branch',
  fields: [
    { name: 'code', type: 'text', labelAr: 'الكود', labelEn: 'Code', required: true, maxLength: 16, pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$', patternMessageAr: 'الكود: حروف إنجليزية وأرقام (حتى 16)' },
    { name: 'name', type: 'text', labelAr: 'اسم الفرع', labelEn: 'Name', required: true, minLength: 2, maxLength: 80 },
  ],
};

const BranchesTab: React.FC = () => {
  const perms = usePermissions();
  const { addToast } = useToastStore();
  const branches = useAsync(() => adminApi.branches(), []);
  const [editing, setEditing] = useState<AdminBranch | 'new' | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>();
  const [busy, setBusy] = useState(false);

  const save = async (v: Record<string, unknown>) => {
    setBusy(true);
    try {
      if (editing === 'new') await adminApi.createBranch({ code: String(v.code), name: String(v.name) });
      else if (editing) await adminApi.updateBranch(editing.id, { name: v.name === undefined ? undefined : String(v.name) });
      addToast('تم حفظ الفرع', 'success');
      setEditing(null); setServerErrors(undefined); branches.reload();
    } catch (e) { setServerErrors(fieldsOf(e) ?? { _form: errText(e) }); } finally { setBusy(false); }
  };
  const toggle = async (b: AdminBranch) => {
    try { await adminApi.updateBranch(b.id, { isActive: !b.isActive }); branches.reload(); } catch (e) { addToast(errText(e), 'error'); }
  };
  const columns: Column<AdminBranch>[] = [
    { key: 'code', label: 'الكود', render: (b) => <span dir="ltr" className="font-mono">{b.code}</span> },
    { key: 'name', label: 'الاسم' },
    { key: 'isActive', label: 'الحالة', render: (b) => <span className={b.isActive ? 'text-green-500 font-black' : 'text-red-400 font-black'}>{b.isActive ? 'نشط' : 'موقوف'}</span> },
  ];
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        {perms.can('branches', 'create') && (
          <button onClick={() => { setServerErrors(undefined); setEditing('new'); }} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm"><Plus size={16} /> فرع جديد</button>
        )}
      </div>
      <DataTable columns={columns} rows={branches.data} rowKey={(b) => b.id} loading={branches.loading} error={branches.error} onRetry={branches.reload}
        actions={(b) => perms.can('branches', 'update') ? (
          <div className="flex gap-1 justify-end">
            <button className={btn} onClick={() => { setServerErrors(undefined); setEditing(b); }}><Pencil size={13} /> تعديل</button>
            <button className={btn} onClick={() => toggle(b)}>{b.isActive ? 'إيقاف' : 'تفعيل'}</button>
          </div>
        ) : null}
      />
      {editing && (
        <Modal isOpen onClose={() => setEditing(null)}>
          <Modal.Header title={editing === 'new' ? 'فرع جديد' : `تعديل ${editing.name}`} />
          <Modal.Body>
            <EntityForm entity={BRANCH_ENTITY} mode={editing === 'new' ? 'create' : 'update'} initial={editing === 'new' ? {} : { ...editing }}
              access={editing === 'new' ? undefined : (f) => (f === 'code' ? 'read' : 'write')}
              serverErrors={serverErrors} busy={busy} onSubmit={save} onCancel={() => setEditing(null)} />
          </Modal.Body>
        </Modal>
      )}
    </div>
  );
};

// Web: the tenant's real audit log (/api/admin/audit), newest first, paged with "load more".
import React, { useState } from 'react';
import { DataTable, type Column } from '../../components/dynamic/DataTable';
import { useAsync } from '../../components/dynamic/useAsync';
import { adminApi, type AuditEntry } from '../../services/web/adminApi';
import { useLanguage } from '../../context/LanguageContext';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

const ACTIONS: Record<string, { labelAr: string; labelEn: string }> = {
  create: { labelAr: 'إضافة', labelEn: 'Create' },
  update: { labelAr: 'تعديل', labelEn: 'Update' },
  delete: { labelAr: 'حذف', labelEn: 'Delete' },
  login: { labelAr: 'تسجيل دخول', labelEn: 'Login' },
  login_failed: { labelAr: 'دخول فاشل', labelEn: 'Failed Login' },
  logout: { labelAr: 'خروج', labelEn: 'Logout' },
  reset_password: { labelAr: 'إعادة تعيين كلمة مرور', labelEn: 'Reset Password' },
  change_password: { labelAr: 'تغيير كلمة المرور', labelEn: 'Change Password' },
  sync: { labelAr: 'مزامنة', labelEn: 'Sync' },
  bridge_sync: { labelAr: 'مزامنة بيانات', labelEn: 'Bridge Sync' },
};

const summary = (c: unknown) => {
  if (!c || typeof c !== 'object') return '—';
  const s = JSON.stringify(c);
  return s.length > 140 ? `${s.slice(0, 140)}…` : s;
};

const WebAuditLog: React.FC = () => {
  const { language, dir } = useLanguage();
  const ar = language === 'ar';
  const first = useAsync(() => adminApi.audit(), []);
  const [more, setMore] = useState<AuditEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [end, setEnd] = useState(false);
  const [moreErr, setMoreErr] = useState('');
  const rows = first.data ? [...first.data, ...more] : undefined;

  const loadMore = async () => {
    if (!rows?.length) return;
    setBusy(true); setMoreErr('');
    try {
      const next = await adminApi.audit(rows[rows.length - 1].id);
      setMore((m) => [...m, ...next]);
      if (next.length < 50) setEnd(true);
    } catch (e: any) { setMoreErr(e?.message ?? (ar ? 'تعذر التحميل' : 'Failed to load')); } finally { setBusy(false); }
  };

  const columns: Column<AuditEntry>[] = [
    { key: 'at', label: ar ? 'الوقت' : 'Time', render: (r) => new Date(r.at).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'short', timeStyle: 'medium' }) },
    { key: 'user', label: ar ? 'المستخدم' : 'User', render: (r) => r.display_name ?? '—' },
    { key: 'action', label: ar ? 'العملية' : 'Action', render: (r) => <span className="font-black">{ACTIONS[r.action] ? (ar ? ACTIONS[r.action].labelAr : ACTIONS[r.action].labelEn) : r.action}</span> },
    { key: 'resource', label: ar ? 'المورد' : 'Resource', render: (r) => r.resource ?? '—' },
    { key: 'changes', label: ar ? 'التفاصيل' : 'Details', render: (r) => <span dir="ltr" className="text-xs text-secondary font-mono break-all">{summary(r.changes)}</span> },
    { key: 'ip', label: 'IP', render: (r) => <span dir="ltr" className="text-xs">{r.ip ?? '—'}</span> },
  ];
  return (
    <div className="p-4 md:p-6 space-y-4" dir={dir}>
      <div>
        <h1 className="text-2xl font-black text-textPrimary">{ar ? 'سجل المراقبة' : 'Audit Log'}</h1>
        <p className="text-sm text-secondary font-bold">{ar ? 'كل عملية حساسة (دخول، صلاحيات، حذف، إعدادات) تُسجَّل هنا ولا يمكن تعديلها.' : 'Every sensitive action (login, permissions, deletion, settings) is recorded here and cannot be modified.'}</p>
      </div>
      <DataTable columns={columns} rows={rows} rowKey={(r) => String(r.id)} loading={first.loading} error={first.error} onRetry={first.reload} emptyTitle={ar ? 'لا توجد عمليات مسجلة بعد' : 'No audit entries yet'} />
      {rows && rows.length >= 50 && !end && (
        <div className="text-center">
          <button onClick={loadMore} disabled={busy} className="px-5 py-2 rounded-2xl border border-cardAccent font-black text-secondary disabled:opacity-50">{busy ? '...' : (ar ? 'تحميل المزيد' : 'Load More')}</button>
          {moreErr && <p className="text-xs text-red-400 font-bold mt-1">{moreErr}</p>}
        </div>
      )}
    </div>
  );
};
export default WebAuditLog;

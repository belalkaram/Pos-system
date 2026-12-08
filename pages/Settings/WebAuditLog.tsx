// Web: the tenant's real audit log (/api/admin/audit), newest first, paged with "load more".
import React, { useState } from 'react';
import { DataTable, type Column } from '../../components/dynamic/DataTable';
import { useAsync } from '../../components/dynamic/useAsync';
import { adminApi, type AuditEntry } from '../../services/web/adminApi';

const ACTIONS: Record<string, string> = {
  create: 'إضافة', update: 'تعديل', delete: 'حذف', login: 'تسجيل دخول', login_failed: 'دخول فاشل', logout: 'خروج',
  reset_password: 'إعادة تعيين كلمة مرور', change_password: 'تغيير كلمة المرور', sync: 'مزامنة', bridge_sync: 'مزامنة بيانات',
};

const summary = (c: unknown) => {
  if (!c || typeof c !== 'object') return '—';
  const s = JSON.stringify(c);
  return s.length > 140 ? `${s.slice(0, 140)}…` : s;
};

const WebAuditLog: React.FC = () => {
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
    } catch (e: any) { setMoreErr(e?.message ?? 'تعذر التحميل'); } finally { setBusy(false); }
  };

  const columns: Column<AuditEntry>[] = [
    { key: 'at', label: 'الوقت', render: (r) => new Date(r.at).toLocaleString('ar-SA', { dateStyle: 'short', timeStyle: 'medium' }) },
    { key: 'user', label: 'المستخدم', render: (r) => r.display_name ?? '—' },
    { key: 'action', label: 'العملية', render: (r) => <span className="font-black">{ACTIONS[r.action] ?? r.action}</span> },
    { key: 'resource', label: 'المورد', render: (r) => r.resource ?? '—' },
    { key: 'changes', label: 'التفاصيل', render: (r) => <span dir="ltr" className="text-xs text-secondary font-mono break-all">{summary(r.changes)}</span> },
    { key: 'ip', label: 'IP', render: (r) => <span dir="ltr" className="text-xs">{r.ip ?? '—'}</span> },
  ];
  return (
    <div className="p-4 md:p-6 space-y-4" dir="rtl">
      <div>
        <h1 className="text-2xl font-black text-textPrimary">سجل المراقبة</h1>
        <p className="text-sm text-secondary font-bold">كل عملية حساسة (دخول، صلاحيات، حذف، إعدادات) تُسجَّل هنا ولا يمكن تعديلها.</p>
      </div>
      <DataTable columns={columns} rows={rows} rowKey={(r) => String(r.id)} loading={first.loading} error={first.error} onRetry={first.reload} emptyTitle="لا توجد عمليات مسجلة بعد" />
      {rows && rows.length >= 50 && !end && (
        <div className="text-center">
          <button onClick={loadMore} disabled={busy} className="px-5 py-2 rounded-2xl border border-cardAccent font-black text-secondary disabled:opacity-50">{busy ? '...' : 'تحميل المزيد'}</button>
          {moreErr && <p className="text-xs text-red-400 font-bold mt-1">{moreErr}</p>}
        </div>
      )}
    </div>
  );
};
export default WebAuditLog;

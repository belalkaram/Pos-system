// A complete screen for one typed resource: search, paging, sort, create / edit / delete through /api/data.
// What the user may do comes from their permissions (the server enforces the same rules): buttons for actions
// they lack are not shown, hidden fields are neither listed nor in the form, read-only fields are disabled.
import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { DataTable, type Column } from './DataTable';
import { EntityForm } from './EntityForm';
import { useAsync } from './useAsync';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToastStore } from '../../store/toastStore';
import { ApiError } from '../../services/web/apiClient';
import { dataApi } from '../../services/web/dataApi';
import { can, fieldAccess, type FieldAccess } from '../../core/permissions/engine';
import type { EntityDef, FieldDef } from '../../core/forms/schema';
import { ENTITIES } from '../../core/forms/entities';
import { confirmDialog } from '../../store/dialogStore';
import { Select } from '../ui/fields';

type Row = Record<string, unknown> & { id: string; version?: number };
const PAGE = 25;
const btn = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-black border border-cardAccent text-secondary hover:text-textPrimary disabled:opacity-50';

type Options = Record<string, { value: string; label: string }[]>;

function display(f: FieldDef, v: unknown, rel?: Options): React.ReactNode {
  if (v === null || v === undefined || v === '') return <span className="text-secondary">—</span>;
  if (f.type === 'relation') return rel?.[f.name]?.find((o) => o.value === v)?.label ?? '—';
  if (f.type === 'money') return <span dir="ltr">{Number(v).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>;
  if (f.type === 'boolean') return v ? 'نعم' : 'لا';
  if (f.type === 'select') return f.options?.find((o) => o.value === v)?.labelAr ?? String(v);
  if (f.type === 'phone' || f.type === 'email') return <span dir="ltr">{String(v)}</span>;
  return String(v);
}

export const EntityPage: React.FC<{ entity: EntityDef; title?: string; subtitle?: string; note?: React.ReactNode }> = ({ entity, title, subtitle, note }) => {
  const { access } = useAuth();
  const { dir } = useLanguage();
  const { addToast } = useToastStore();
  const r = entity.resource;
  const perms = access?.permissions;
  const allowed = (a: 'create' | 'update' | 'delete') => !!perms && can(perms, r, a);
  const fieldRule = useMemo(() => (perms ? (f: string): FieldAccess => fieldAccess(perms, r, f) : undefined), [perms, r]);

  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<{ field?: string; dir: 'asc' | 'desc' }>({ dir: 'asc' });
  const list = useAsync(() => dataApi.list<Row>(r, { q: query, limit: PAGE, offset, sort: sort.field, dir: sort.dir }), [r, query, offset, sort.field, sort.dir]);
  // relation fields: the target's first listed text field is the label (one page of up to 200 is enough for lookups)
  const relFields = entity.fields.filter((f) => f.type === 'relation' && f.relation && (!fieldRule || fieldRule(f.name) !== 'hidden'));
  const rel = useAsync(async () => {
    const out: Options = {};
    for (const f of relFields) {
      const target = ENTITIES[f.relation!];
      const labelField = target?.fields.find((x) => x.showInTable && x.type === 'text')?.name ?? 'id';
      try {
        const res = await dataApi.list<Row>(f.relation!, { limit: 1000 });
        out[f.name] = res.data.map((x) => ({ value: x.id, label: String(x[labelField] ?? x.id) }));
      } catch { /* no read access to the target: plain text field */ }
    }
    return out;
  }, [r, relFields.length]);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  const tableFields = entity.fields.filter((f) => f.showInTable && (!fieldRule || fieldRule(f.name) !== 'hidden'));
  const columns: Column<Row>[] = tableFields.map((f) => ({
    key: f.name,
    label: f.labelAr,
    render: (row) => display(f, row[f.name], rel.data),
  }));

  const onSearch = (e: React.FormEvent) => { e.preventDefault(); setOffset(0); setQuery(q.trim()); };
  const close = () => { setEditing(null); setServerErrors({}); };

  const save = async (value: Record<string, unknown>) => {
    setBusy(true); setServerErrors({});
    try {
      if (editing === 'new') await dataApi.create(r, value);
      else if (editing) await dataApi.update(r, editing.id, { ...value, version: editing.version });
      addToast(editing === 'new' ? 'تمت الإضافة' : 'تم الحفظ', 'success');
      close(); list.reload();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setServerErrors(e.fields);
      else setServerErrors({ _form: e instanceof Error ? e.message : 'حدث خطأ غير متوقع' });
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') list.reload();
    } finally { setBusy(false); }
  };

  const remove = async (row: Row) => {
    const name = String(row[entity.fields.find((f) => f.showInTable)?.name ?? 'id'] ?? '');
    if (!(await confirmDialog(`حذف «${name}»؟`))) return;
    try { await dataApi.remove(r, row.id); addToast('تم الحذف', 'success'); list.reload(); }
    catch (e) { addToast(e instanceof Error ? e.message : 'تعذر الحذف', 'error'); }
  };

  const total = list.data?.total ?? 0;
  const canEdit = allowed('update');
  const canDelete = allowed('delete');
  const sortable = tableFields.filter((f) => f.type !== 'textarea');

  return (
    <div className="space-y-4 p-4 md:p-6" dir={dir}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-textPrimary">{title ?? entity.labelAr}</h1>
          {subtitle && <p className="text-sm text-secondary font-bold">{subtitle}</p>}
        </div>
        {allowed('create') && (
          <button onClick={() => setEditing('new')} className="inline-flex items-center gap-2 bg-primary text-background px-4 py-2 rounded-2xl font-black text-sm">
            <Plus size={16} /> إضافة
          </button>
        )}
      </div>
      {note}
      <div className="flex flex-wrap gap-2 items-center">
        <form onSubmit={onSearch} className="flex-1 min-w-[220px] flex gap-2" role="search">
          <label htmlFor={`${r}-q`} className="sr-only">بحث</label>
          <input id={`${r}-q`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث..."
            className="flex-1 px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" />
          <button type="submit" className={btn}><Search size={14} /> بحث</button>
        </form>
        <label className="text-xs font-black text-secondary flex items-center gap-1">
          ترتيب
          <Select className="px-2 py-1.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold" value={`${sort.field ?? ''}:${sort.dir}`}
            onChange={(e) => { const [field, dir] = e.target.value.split(':'); setOffset(0); setSort({ field: field || undefined, dir: dir as 'asc' | 'desc' }); }}>
            <option value=":asc">الافتراضي</option>
            {sortable.flatMap((f) => [
              <option key={`${f.name}a`} value={`${f.name}:asc`}>{f.labelAr} ↑</option>,
              <option key={`${f.name}d`} value={`${f.name}:desc`}>{f.labelAr} ↓</option>,
            ])}
          </Select>
        </label>
      </div>
      <DataTable columns={columns} rows={list.data?.data} rowKey={(x) => x.id} loading={list.loading} error={list.error} onRetry={list.reload}
        emptyTitle={query ? 'لا نتائج مطابقة' : 'لا توجد سجلات بعد'} emptyHint={query ? undefined : (allowed('create') ? 'ابدأ بزر «إضافة»' : undefined)}
        actions={canEdit || canDelete ? (row) => (
          <div className="flex gap-1 justify-end">
            {canEdit && <button className={btn} onClick={() => setEditing(row)} aria-label="تعديل"><Pencil size={13} /></button>}
            {canDelete && <button className={`${btn} text-red-400`} onClick={() => remove(row)} aria-label="حذف"><Trash2 size={13} /></button>}
          </div>
        ) : undefined} />
      {total > PAGE && (
        <div className="flex items-center justify-between text-sm font-bold text-secondary">
          <span>{offset + 1}–{Math.min(offset + PAGE, total)} من {total}</span>
          <div className="flex gap-2">
            <button className={btn} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>السابق</button>
            <button className={btn} disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>التالي</button>
          </div>
        </div>
      )}
      {editing && (
        <Modal isOpen onClose={close}>
          <Modal.Header title={editing === 'new' ? `إضافة — ${entity.labelAr}` : `تعديل — ${entity.labelAr}`} />
          <Modal.Body>
            <EntityForm key={editing === 'new' ? 'new' : editing.id} entity={entity} mode={editing === 'new' ? 'create' : 'update'}
              initial={editing === 'new' ? {} : editing} access={fieldRule} serverErrors={serverErrors} busy={busy}
              submitLabel={editing === 'new' ? 'إضافة' : 'حفظ'} onSubmit={save} onCancel={close} relationOptions={rel.data} />
          </Modal.Body>
        </Modal>
      )}
    </div>
  );
};

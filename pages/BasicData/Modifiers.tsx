// Modifier groups (G2): "milk: pick one", "extras: up to three". Options may add to the price and consume stock.
// Web only (server tables); groups are linked to items from the item form.
import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, ListPlus, Plus, Trash2 } from 'lucide-react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { usePermissions } from '../../security/usePermissions';
import { api } from '../../services/web/apiClient';
import { recipeUnits } from '../../services/inventory';
import { useToastStore } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { Modal } from '../../components/ui/Modal';
import { Button, EmptyState } from '../../components/ui/Atoms';
import { NumberInput, Select } from '../../components/ui/fields';
import type { AdminModifierGroup } from '../../server/pos/modifiers';

type Option = AdminModifierGroup['options'][number];
type Draft = Omit<AdminModifierGroup, 'id'> & { id?: string };

const newOption = (): Option => ({ id: `new-${Math.random().toString(36).slice(2)}`, nameAr: '', nameEn: '', price: 0, active: true, inventoryItemId: null, inventoryQty: null, inventoryUnit: null });
const field = 'px-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-bold text-textPrimary';

const Modifiers: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { inventory, settings } = useData();
  const { can } = usePermissions();
  const { addToast } = useToastStore();
  const currency = ar ? settings.currencyAr : settings.currencyEn;
  const [groups, setGroups] = useState<AdminModifierGroup[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => api<{ data: { groups: AdminModifierGroup[] } }>('GET', '/api/pos/modifiers/admin')
    .then(({ data }) => { setGroups(data.groups); setError(''); })
    .catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const body = { ...draft, id: undefined, options: draft.options.map((o) => ({ ...o, id: o.id.startsWith('new-') ? undefined : o.id })) };
      if (draft.id) await api('PUT', `/api/pos/modifiers/groups/${draft.id}`, body);
      else await api('POST', '/api/pos/modifiers/groups', body);
      setDraft(null);
      addToast(ar ? 'تم الحفظ' : 'Saved', 'success');
      await load();
    } catch (e) {
      addToast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (g: AdminModifierGroup) => {
    const question = ar ? `حذف مجموعة «${g.nameAr}»؟ لن تتغير الفواتير السابقة.` : `Delete "${g.nameEn}"? Past invoices do not change.`;
    if (!(await confirmDialog(question, { title: ar ? 'حذف مجموعة' : 'Delete group', danger: true }))) return;
    try { await api('DELETE', `/api/pos/modifiers/groups/${g.id}`); await load(); } catch (e) { addToast((e as Error).message, 'error'); }
  };

  const setOption = (i: number, patch: Partial<Option>) => setDraft((d) => d && ({ ...d, options: d.options.map((o, k) => (k === i ? { ...o, ...patch } : o)) }));
  const edit = (g?: AdminModifierGroup) => setDraft(g
    ? { ...g, options: g.options.map((o) => ({ ...o })) }
    : { nameAr: '', nameEn: '', min: 0, max: 1, sort: (groups?.length ?? 0) + 1, active: true, options: [newOption()] });

  return (
    <div className="space-y-4 font-cairo">
      <div className="flex justify-between items-center gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-black text-textPrimary">{ar ? 'مجموعات الإضافات' : 'Modifier Groups'}</h2>
          <p className="text-xs font-bold text-secondary">{ar ? 'أنشئ المجموعة هنا ثم اربطها بالصنف من نموذج الصنف' : 'Create a group here, then link it from the item form'}</p>
        </div>
        {can('modifiers', 'create') && <Button onClick={() => edit()} className="shrink-0 px-4 py-2 gap-1.5 text-sm"><Plus size={16} /> {ar ? 'مجموعة' : 'Group'}</Button>}
      </div>

      {error && <p role="alert" className="text-sm font-black text-red-500">{error}</p>}
      {groups && !groups.length && <EmptyState icon={ListPlus} title={ar ? 'لا توجد مجموعات' : 'No groups yet'} description={ar ? 'مثال: الحليب (اختر واحداً)، الإضافات (حتى 3)' : 'For example: Milk (pick one), Extras (up to 3)'} />}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {groups?.map((g) => (
          <div key={g.id} className="bg-surface border border-cardAccent rounded-2xl p-4 space-y-2">
            <div className="flex justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-black text-textPrimary truncate">{ar ? g.nameAr : g.nameEn}</h3>
                <p className="text-xs font-bold text-secondary">
                  {ar ? `الاختيار من ${g.min} إلى ${g.max}` : `Choose ${g.min} to ${g.max}`}{g.active ? '' : (ar ? ' · موقوفة' : ' · inactive')}
                </p>
              </div>
              <div className="flex gap-1 shrink-0">
                {can('modifiers', 'update') && <button type="button" onClick={() => edit(g)} aria-label={ar ? 'تعديل' : 'Edit'} className="p-2 text-secondary hover:text-primary"><Edit3 size={16} /></button>}
                {can('modifiers', 'delete') && <button type="button" onClick={() => void remove(g)} aria-label={ar ? 'حذف' : 'Delete'} className="p-2 text-red-500"><Trash2 size={16} /></button>}
              </div>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {g.options.map((o) => (
                <li key={o.id} className={`text-xs font-bold px-2 py-1 rounded-lg bg-background border border-cardAccent text-textPrimary ${o.active ? '' : 'opacity-50'}`}>
                  {ar ? o.nameAr : o.nameEn}{o.price > 0 ? ` +${o.price.toFixed(2)} ${currency}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {draft && (
        <Modal isOpen onClose={() => setDraft(null)} size="lg">
          <Modal.Header title={draft.id ? (ar ? 'تعديل مجموعة' : 'Edit group') : (ar ? 'مجموعة جديدة' : 'New group')} />
          <div className="p-4 overflow-y-auto space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="text-xs font-black text-secondary space-y-1">{ar ? 'الاسم بالعربية' : 'Arabic name'}
                <input className={`w-full ${field}`} value={draft.nameAr} onChange={(e) => setDraft({ ...draft, nameAr: e.target.value })} /></label>
              <label className="text-xs font-black text-secondary space-y-1">{ar ? 'الاسم بالإنجليزية' : 'English name'}
                <input className={`w-full ${field}`} value={draft.nameEn} onChange={(e) => setDraft({ ...draft, nameEn: e.target.value })} /></label>
              <label className="text-xs font-black text-secondary space-y-1">{ar ? 'أقل عدد يُختار (0 = اختياري)' : 'Minimum picks (0 = optional)'}
                <NumberInput min={0} step={1} className={`w-full ${field}`} value={draft.min} onChange={(e) => setDraft({ ...draft, min: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></label>
              <label className="text-xs font-black text-secondary space-y-1">{ar ? 'أكبر عدد يُختار' : 'Maximum picks'}
                <NumberInput min={1} step={1} className={`w-full ${field}`} value={draft.max} onChange={(e) => setDraft({ ...draft, max: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></label>
            </div>
            <label className="flex items-center gap-2 text-sm font-black text-textPrimary">
              <input type="checkbox" className="w-5 h-5 accent-primary" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
              {ar ? 'تظهر في الكاشير' : 'Shown on the sales screen'}
            </label>

            <div className="space-y-3">
              <h4 className="text-xs font-black text-primary">{ar ? 'الخيارات' : 'Options'}</h4>
              {draft.options.map((o, i) => {
                const stockUnit = inventory.find((x) => x.id === o.inventoryItemId)?.unit;
                const units = recipeUnits(stockUnit);
                return (
                  <div key={o.id} className="rounded-2xl border border-cardAccent p-3 space-y-2">
                    <div className="flex flex-wrap gap-2">
                      <input className={`flex-1 min-w-[8rem] ${field}`} placeholder={ar ? 'اسم الخيار' : 'Option name'} aria-label={ar ? 'اسم الخيار' : 'Option name'} value={o.nameAr} onChange={(e) => setOption(i, { nameAr: e.target.value })} />
                      <input className={`flex-1 min-w-[8rem] ${field}`} placeholder={ar ? 'بالإنجليزية (اختياري)' : 'English (optional)'} aria-label={ar ? 'اسم الخيار بالإنجليزية' : 'Option English name'} value={o.nameEn} onChange={(e) => setOption(i, { nameEn: e.target.value })} />
                      <NumberInput min={0} step="any" className={`w-24 ${field}`} placeholder={ar ? 'السعر' : 'Price'} aria-label={ar ? 'سعر إضافي' : 'Extra price'} value={o.price} onChange={(e) => setOption(i, { price: Math.max(0, Number(e.target.value) || 0) })} />
                      <button type="button" disabled={draft.options.length === 1} onClick={() => setDraft({ ...draft, options: draft.options.filter((_, k) => k !== i) })} aria-label={ar ? 'حذف الخيار' : 'Delete option'} className="p-2 text-red-500 disabled:opacity-30"><Trash2 size={16} /></button>
                    </div>
                    <div className="flex flex-wrap gap-2 items-center">
                      <Select aria-label={ar ? 'خامة تُخصم من المخزون' : 'Stock item consumed'} className={`flex-1 min-w-[10rem] ${field}`} value={o.inventoryItemId ?? ''}
                        onChange={(e) => setOption(i, { inventoryItemId: e.target.value || null, inventoryQty: null, inventoryUnit: null })}>
                        <option value="">{ar ? 'لا تخصم من المخزون' : 'No stock deduction'}</option>
                        {inventory.map((x) => <option key={x.id} value={x.id}>{ar ? x.nameAr : x.nameEn} ({x.unit})</option>)}
                      </Select>
                      {o.inventoryItemId && (
                        <>
                          <NumberInput min={0} step="any" className={`w-24 ${field}`} placeholder={ar ? 'الكمية' : 'Qty'} aria-label={ar ? 'الكمية المستهلكة' : 'Quantity consumed'} value={o.inventoryQty ?? 0} onChange={(e) => setOption(i, { inventoryQty: Number(e.target.value) || 0 })} />
                          {units.length > 0
                            ? <Select aria-label={ar ? 'الوحدة' : 'Unit'} className={`w-20 ${field}`} value={o.inventoryUnit ?? stockUnit} onChange={(e) => setOption(i, { inventoryUnit: e.target.value === stockUnit ? null : e.target.value })}>
                                {units.map((u) => <option key={u} value={u}>{u}</option>)}
                              </Select>
                            : <span className="text-xs font-bold text-secondary">{stockUnit}</span>}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
              <button type="button" onClick={() => setDraft({ ...draft, options: [...draft.options, newOption()] })} className="w-full py-2 border border-dashed border-cardAccent rounded-xl text-xs font-black text-secondary hover:text-textPrimary">
                + {ar ? 'خيار' : 'Option'}
              </button>
            </div>
          </div>
          <div className="p-4 border-t border-cardAccent">
            <Button fullWidth disabled={busy} onClick={() => void save()} className="py-2.5">{ar ? 'حفظ' : 'Save'}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default Modifiers;

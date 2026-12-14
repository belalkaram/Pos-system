// Web: items, categories and suppliers through the typed API (/api/data) - field and record permissions enforced
// by the server. Same tables the legacy screens use through the bridge (migration 0005), so the POS, purchases
// and reports see every change.
import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { BATCH_ENTITY, CATEGORY_ENTITY, ITEM_ENTITY, PROMOTION_ENTITY, SUPPLIER_ENTITY } from '../../core/forms/entities';
import { useAsync } from '../../components/dynamic/useAsync';
import { dataApi } from '../../services/web/dataApi';
import { localToday } from '../../services/pos/promotions';

const hint = (t: string) => <p className="text-xs text-secondary font-bold">{t}</p>;

export const ItemsWeb: React.FC = () => (
  <EntityPage entity={ITEM_ENTITY} title="الأصناف" subtitle="الباركود، كود الميزان، السعر والتكلفة والضريبة"
    note={hint('الرصيد يتغير من المشتريات والمبيعات وحركات المخزون فقط. الأصناف بالوزن: السعر للكيلو، وكود الميزان هو الرقم المطبوع في ملصق الميزان.')} />
);

export const CategoriesWeb: React.FC = () => (
  <EntityPage entity={CATEGORY_ENTITY} title="فئات الأصناف" subtitle="تظهر كأقسام في شاشة البيع" />
);

export const SuppliersWeb: React.FC = () => (
  <EntityPage entity={SUPPLIER_ENTITY} title="الموردون" subtitle="بيانات الموردين الأساسية"
    note={hint('الرصيد يتغير فقط من فواتير المشتريات ومدفوعات الموردين، ولا يُعدَّل يدوياً من هنا.')} />
);

export const PromotionsWeb: React.FC = () => (
  <EntityPage entity={PROMOTION_ENTITY} title="العروض والخصومات" subtitle="تُطبَّق تلقائياً في شاشة البيع خلال فترة العرض"
    note={hint('نسبة %: خصم على سعر الصنف. مبلغ: خصم ثابت لكل وحدة (لكل كيلو في أصناف الوزن). اشترِ X واحصل على Y: وحدات مجانية من نفس الصنف. اختر صنفاً أو فئة، أو اتركهما فارغين ليشمل العرض كل الأصناف. كل سطر في الفاتورة يأخذ أفضل عرض واحد فقط.')} />
);

/** Expired and soon-to-expire stock at a glance, above the batches list. */
const ExpirySummary: React.FC = () => {
  const today = localToday();
  const soon = localToday(new Date(Date.now() + 30 * 86_400_000));
  const s = useAsync(async () => {
    const [items, batches] = await Promise.all([
      dataApi.list<Record<string, any>>('items', { limit: 1000 }),
      dataApi.list<Record<string, any>>('batches', { limit: 1000, sort: 'expiresOn', dir: 'asc' }),
    ]);
    const names = new Map(items.data.map((i) => [i.id, i.nameAr]));
    const live = batches.data.filter((b) => Number(b.quantity) > 0);
    return {
      expired: live.filter((b) => b.expiresOn < today).map((b) => ({ ...b, name: names.get(b.itemId) ?? '—' })),
      soon: live.filter((b) => b.expiresOn >= today && b.expiresOn <= soon).map((b) => ({ ...b, name: names.get(b.itemId) ?? '—' })),
      truncated: items.total > 1000 || batches.total > 1000,
    };
  }, [today]);
  if (!s.data) return null;
  const chip = (cls: string, title: string, rows: Record<string, any>[]) => (
    <div className={`rounded-2xl border p-3 ${cls}`}>
      <p className="font-black text-sm">{title}: {rows.length}</p>
      {rows.slice(0, 5).map((b) => <p key={b.id} className="text-xs font-bold">{b.name} — {b.expiresOn} — الكمية {Number(b.quantity)}</p>)}
    </div>
  );
  return (
    <div className="space-y-2" role="status">
      <div className="grid gap-3 md:grid-cols-2">
        {chip('border-red-500/30 bg-red-500/10 text-red-300', 'منتهية الصلاحية (لا تُباع)', s.data.expired)}
        {chip('border-amber-500/30 bg-amber-500/10 text-amber-200', 'تنتهي خلال 30 يوماً', s.data.soon)}
      </div>
      {s.data.truncated && (
        <p className="text-xs font-bold text-amber-400">
          تنبيه: يوجد أكثر من 1000 سجل؛ قد لا يشمل هذا الملخص جميع الدفعات أو الأصناف.
        </p>
      )}
    </div>
  );
};

export const ExpiryWeb: React.FC = () => (
  <EntityPage entity={BATCH_ENTITY} title="تواريخ الصلاحية" subtitle="دفعات الأصناف وتواريخ انتهائها"
    note={<div className="space-y-2"><ExpirySummary />{hint('سجّل كل دفعة عند الاستلام بتاريخ انتهائها وكميتها، وصفّر الكمية عند بيعها أو إتلافها.')}</div>} />
);

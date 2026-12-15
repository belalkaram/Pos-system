// Web: items, categories and suppliers through the typed API (/api/data) - field and record permissions enforced
// by the server. Same tables the legacy screens use through the bridge (migration 0005), so the POS, purchases
// and reports see every change.
import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { BATCH_ENTITY, CATEGORY_ENTITY, ITEM_ENTITY, PROMOTION_ENTITY, SUPPLIER_ENTITY } from '../../core/forms/entities';
import { useAsync } from '../../components/dynamic/useAsync';
import { dataApi } from '../../services/web/dataApi';
import { localToday } from '../../services/pos/promotions';
import { useLanguage } from '../../context/LanguageContext';

const hint = (t: string) => <p className="text-xs text-secondary font-bold">{t}</p>;

export const ItemsWeb: React.FC = () => {
  const { language } = useLanguage();
  return (
    <EntityPage
      entity={ITEM_ENTITY}
      title={language === 'ar' ? 'الأصناف' : 'Items'}
      subtitle={language === 'ar' ? 'الباركود، كود الميزان، السعر والتكلفة والضريبة' : 'Barcode, scale code, price, cost, and tax'}
      note={hint(language === 'ar'
        ? 'الرصيد يتغير من المشتريات والمبيعات وحركات المخزون فقط. الأصناف بالوزن: السعر للكيلو، وكود الميزان هو الرقم المطبوع في ملصق الميزان.'
        : 'Stock changes only via purchases, sales, and inventory movements. Weighted items: price is per kg, and scale code is the number printed on the scale label.')}
    />
  );
};

export const CategoriesWeb: React.FC = () => {
  const { language } = useLanguage();
  return (
    <EntityPage
      entity={CATEGORY_ENTITY}
      title={language === 'ar' ? 'فئات الأصناف' : 'Item Categories'}
      subtitle={language === 'ar' ? 'تظهر كأقسام في شاشة البيع' : 'Displayed as sections on the POS screen'}
    />
  );
};

export const SuppliersWeb: React.FC = () => {
  const { language } = useLanguage();
  return (
    <EntityPage
      entity={SUPPLIER_ENTITY}
      title={language === 'ar' ? 'الموردون' : 'Suppliers'}
      subtitle={language === 'ar' ? 'بيانات الموردين الأساسية' : 'Supplier master data'}
      note={hint(language === 'ar'
        ? 'الرصيد يتغير فقط من فواتير المشتريات ومدفوعات الموردين، ولا يُعدَّل يدوياً من هنا.'
        : 'Balance changes only via purchase invoices and supplier payments; it cannot be edited manually here.')}
    />
  );
};

export const PromotionsWeb: React.FC = () => {
  const { language } = useLanguage();
  return (
    <EntityPage
      entity={PROMOTION_ENTITY}
      title={language === 'ar' ? 'العروض والخصومات' : 'Promotions & Discounts'}
      subtitle={language === 'ar' ? 'تُطبَّق تلقائياً في شاشة البيع خلال فترة العرض' : 'Applied automatically at POS during the promotion period'}
      note={hint(language === 'ar'
        ? 'نسبة %: خصم على سعر الصنف. مبلغ: خصم ثابت لكل وحدة (لكل كيلو في أصناف الوزن). اشترِ X واحصل على Y: وحدات مجانية من نفس الصنف. اختر صنفاً أو فئة، أو اتركهما فارغين ليشمل العرض كل الأصناف. كل سطر في الفاتورة يأخذ أفضل عرض واحد فقط.'
        : 'Percentage %: discount on item price. Fixed amount: flat discount per unit (per kg for weighted items). Buy X Get Y: free units of the same item. Pick an item or category, or leave both blank for all items. Each invoice line gets only the single best offer.')}
    />
  );
};

/** Expired and soon-to-expire stock at a glance, above the batches list. */
const ExpirySummary: React.FC = () => {
  const { language } = useLanguage();
  const today = localToday();
  const soon = localToday(new Date(Date.now() + 30 * 86_400_000));
  const s = useAsync(async () => {
    const [items, batches] = await Promise.all([
      dataApi.list<Record<string, any>>('items', { limit: 1000 }),
      dataApi.list<Record<string, any>>('batches', { limit: 1000, sort: 'expiresOn', dir: 'asc' }),
    ]);
    const names = new Map(items.data.map((i) => [i.id, language === 'ar' ? i.nameAr : (i.nameEn || i.nameAr)]));
    const live = batches.data.filter((b) => Number(b.quantity) > 0);
    return {
      expired: live.filter((b) => b.expiresOn < today).map((b) => ({ ...b, name: names.get(b.itemId) ?? '—' })),
      soon: live.filter((b) => b.expiresOn >= today && b.expiresOn <= soon).map((b) => ({ ...b, name: names.get(b.itemId) ?? '—' })),
      truncated: items.total > 1000 || batches.total > 1000,
    };
  }, [today, language]);
  if (!s.data) return null;
  const chip = (cls: string, title: string, rows: Record<string, any>[]) => (
    <div className={`rounded-2xl border p-3 ${cls}`}>
      <p className="font-black text-sm">{title}: {rows.length}</p>
      {rows.slice(0, 5).map((b) => (
        <p key={b.id} className="text-xs font-bold">
          {b.name} — {b.expiresOn} — {language === 'ar' ? 'الكمية' : 'Qty'} {Number(b.quantity)}
        </p>
      ))}
    </div>
  );
  return (
    <div className="space-y-2" role="status">
      <div className="grid gap-3 md:grid-cols-2">
        {chip('border-red-500/30 bg-red-500/10 text-red-300', language === 'ar' ? 'منتهية الصلاحية (لا تُباع)' : 'Expired (not for sale)', s.data.expired)}
        {chip('border-amber-500/30 bg-amber-500/10 text-amber-200', language === 'ar' ? 'تنتهي خلال 30 يوماً' : 'Expiring within 30 days', s.data.soon)}
      </div>
      {s.data.truncated && (
        <p className="text-xs font-bold text-amber-400">
          {language === 'ar'
            ? 'تنبيه: يوجد أكثر من 1000 سجل؛ قد لا يشمل هذا الملخص جميع الدفعات أو الأصناف.'
            : 'Warning: more than 1,000 records exist; this summary may not include all batches or items.'}
        </p>
      )}
    </div>
  );
};

export const ExpiryWeb: React.FC = () => {
  const { language } = useLanguage();
  return (
    <EntityPage
      entity={BATCH_ENTITY}
      title={language === 'ar' ? 'تواريخ الصلاحية' : 'Expiry Dates'}
      subtitle={language === 'ar' ? 'دفعات الأصناف وتواريخ انتهائها' : 'Item batches and expiration dates'}
      note={
        <div className="space-y-2">
          <ExpirySummary />
          {hint(language === 'ar'
            ? 'سجّل كل دفعة عند الاستلام بتاريخ انتهائها وكميتها، وصفّر الكمية عند بيعها أو إتلافها.'
            : 'Record each batch on receipt with its expiry date and quantity, and zero out the quantity when sold or disposed.')}
        </div>
      }
    />
  );
};

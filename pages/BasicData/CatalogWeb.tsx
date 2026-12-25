// Web: items, categories and suppliers through the typed API (/api/data) - field and record permissions enforced
// by the server. Same tables the legacy screens use through the bridge (migration 0005), so the POS, purchases
// and reports see every change.
import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { BATCH_ENTITY, CATEGORY_ENTITY, ITEM_ENTITY, PROMOTION_ENTITY, SUPPLIER_ENTITY } from '../../core/forms/entities';
import { useLanguage } from '../../context/LanguageContext';
import { ExpirySummary } from '../../components/expiry/ExpirySummary';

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
            ? 'سجّل كل دفعة عند الاستلام بتاريخ انتهائها وكميتها. البيع يخصم تلقائياً من الأقرب انتهاءً، والمنتهي لا يُخصم: صفّر كميته بعد إتلافه أو إرجاعه للمورد (وسوِّ المخزون من شاشة الجرد).'
            : 'Record each batch on receipt with its expiry date and quantity. Sales consume the soonest-expiring batch automatically; expired ones are never consumed: zero them after disposal or return (and adjust stock in Stock Count).')}
        </div>
      }
    />
  );
};

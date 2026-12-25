// Customer and address inputs on the till for a delivery order.
import React from 'react';
import { Select } from '../../components/ui/fields';
import { useLanguage } from '../../context/LanguageContext';
import type { OrderDelivery } from '../../services/delivery';
import type { DeliveryOptions } from './useDeliveryOptions';

export const EMPTY_DELIVERY: OrderDelivery = { name: '', phone: '', address: '', note: '', zoneId: '' };

export const DeliveryFields: React.FC<{ value: OrderDelivery; onChange: (v: OrderDelivery) => void; zones: DeliveryOptions['zones']; currency: string }> = ({ value, onChange, zones, currency }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const set = (patch: Partial<OrderDelivery>) => onChange({ ...value, ...patch });
  const input = (key: 'name' | 'phone' | 'address' | 'note', labelAr: string, labelEn: string) => (
    <input aria-label={ar ? labelAr : labelEn} placeholder={ar ? labelAr : labelEn} className="pos-field min-w-0" maxLength={key === 'address' || key === 'note' ? 500 : 120}
      inputMode={key === 'phone' ? 'tel' : undefined} value={value[key] ?? ''} onChange={(e) => set({ [key]: e.target.value })} />
  );
  return (
    <>
      <div className="pos-row">
        {input('name', 'اسم المستلم', 'Recipient name')}
        {input('phone', 'الجوال', 'Phone')}
      </div>
      <div className="pos-row">{input('address', 'العنوان', 'Address')}</div>
      <div className="pos-row">
        {zones.length > 0 && (
          <Select aria-label={ar ? 'منطقة التوصيل' : 'Delivery zone'} className="pos-field" value={value.zoneId ?? ''} onChange={(e) => set({ zoneId: e.target.value })}>
            <option value="">{ar ? 'بدون منطقة (بدون رسوم)' : 'No zone (no fee)'}</option>
            {zones.map((z) => <option key={z.id} value={z.id}>{`${z.name} · ${z.fee.toFixed(2)} ${currency}`}</option>)}
          </Select>
        )}
        {input('note', 'ملاحظة للسائق', 'Note for driver')}
      </div>
    </>
  );
};

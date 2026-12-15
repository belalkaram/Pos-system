// Web: customers through the typed API (/api/data/customers) - field and record permissions enforced by the
// server. Same table as the legacy screens use through the bridge, so POS and invoices see every change.
import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { CUSTOMER_ENTITY } from '../../core/forms/entities';
import { useLanguage } from '../../context/LanguageContext';

const CustomersWeb: React.FC = () => {
  const { language } = useLanguage();
  return (
    <EntityPage
      entity={CUSTOMER_ENTITY}
      title={language === 'ar' ? 'العملاء' : 'Customers'}
      subtitle={language === 'ar' ? 'بيانات العملاء الأساسية' : 'Customer master data'}
      note={
        <p className="text-xs text-secondary font-bold">
          {language === 'ar'
            ? 'الرصيد يتغير فقط من الفواتير وسندات القبض وحسابات العملاء، ولا يُعدَّل يدوياً من هنا.'
            : 'Balance is updated only by invoices, receipt vouchers, and customer accounts; it cannot be edited manually here.'}
        </p>
      }
    />
  );
};
export default CustomersWeb;

// Web: customers through the typed API (/api/data/customers) - field and record permissions enforced by the
// server. Same table as the legacy screens use through the bridge, so POS and invoices see every change.
import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { CUSTOMER_ENTITY } from '../../core/forms/entities';

const CustomersWeb: React.FC = () => (
  <EntityPage entity={CUSTOMER_ENTITY} title="العملاء" subtitle="بيانات العملاء الأساسية"
    note={<p className="text-xs text-secondary font-bold">الرصيد يتغير فقط من الفواتير وسندات القبض وحسابات العملاء، ولا يُعدَّل يدوياً من هنا.</p>} />
);
export default CustomersWeb;

// Web: items, categories and suppliers through the typed API (/api/data) - field and record permissions enforced
// by the server. Same tables the legacy screens use through the bridge (migration 0005), so the POS, purchases
// and reports see every change.
import React from 'react';
import { EntityPage } from '../../components/dynamic/EntityPage';
import { CATEGORY_ENTITY, ITEM_ENTITY, SUPPLIER_ENTITY } from '../../core/forms/entities';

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

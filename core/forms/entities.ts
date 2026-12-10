// Entity definitions (first batch). More are added as pages migrate to the dynamic UI kit (R6).
import type { EntityDef } from './schema';

export const CUSTOMER_ENTITY: EntityDef = {
  resource: 'customers', labelAr: 'العملاء', labelEn: 'Customers',
  fields: [
    { name: 'id', type: 'text', labelAr: 'المعرّف', labelEn: 'ID', readOnly: true },
    { name: 'name', type: 'text', labelAr: 'اسم العميل', labelEn: 'Name', required: true, minLength: 2, maxLength: 120, showInTable: true },
    { name: 'phone', type: 'phone', labelAr: 'الجوال', labelEn: 'Phone', showInTable: true },
    { name: 'email', type: 'email', labelAr: 'البريد الإلكتروني', labelEn: 'Email' },
    { name: 'address', type: 'text', labelAr: 'العنوان', labelEn: 'Address', maxLength: 300 },
    { name: 'vatNumber', type: 'vatNumber', labelAr: 'الرقم الضريبي', labelEn: 'VAT Number' },
    { name: 'crNumber', type: 'crNumber', labelAr: 'السجل التجاري', labelEn: 'CR Number' },
    { name: 'creditLimit', type: 'money', labelAr: 'حد الائتمان', labelEn: 'Credit Limit', defaultValue: 0, max: 100_000_000 },
    {
      name: 'type', type: 'select', labelAr: 'نوع العميل', labelEn: 'Type', defaultValue: 'individual', showInTable: true,
      options: [
        { value: 'individual', labelAr: 'فرد', labelEn: 'Individual' },
        { value: 'business', labelAr: 'منشأة', labelEn: 'Business' },
      ],
    },
    { name: 'notes', type: 'textarea', labelAr: 'ملاحظات', labelEn: 'Notes', maxLength: 1000 },
    { name: 'balance', type: 'money', labelAr: 'الرصيد', labelEn: 'Balance', readOnly: true, showInTable: true },
  ],
};

export const ITEM_ENTITY: EntityDef = {
  resource: 'items', labelAr: 'الأصناف', labelEn: 'Items',
  fields: [
    { name: 'id', type: 'text', labelAr: 'المعرّف', labelEn: 'ID', readOnly: true },
    { name: 'nameAr', type: 'text', labelAr: 'اسم الصنف', labelEn: 'Arabic name', required: true, maxLength: 150, showInTable: true },
    { name: 'nameEn', type: 'text', labelAr: 'الاسم بالإنجليزية', labelEn: 'English name', maxLength: 150 },
    { name: 'barcode', type: 'barcode', labelAr: 'الباركود', labelEn: 'Barcode', showInTable: true },
    { name: 'categoryId', type: 'relation', relation: 'categories', labelAr: 'الفئة', labelEn: 'Category' },
    { name: 'price', type: 'money', labelAr: 'سعر البيع', labelEn: 'Sale price', required: true, showInTable: true },
    { name: 'costPrice', type: 'money', labelAr: 'سعر التكلفة', labelEn: 'Cost price', defaultValue: 0 },
    { name: 'taxRate', type: 'percent', labelAr: 'نسبة الضريبة', labelEn: 'VAT %', defaultValue: 15 },
    { name: 'plu', type: 'text', labelAr: 'كود الميزان (PLU)', labelEn: 'Scale PLU', maxLength: 6, pattern: '^[0-9]{1,6}$', patternMessageAr: 'كود الميزان: أرقام فقط (حتى 6)' },
    { name: 'isWeighted', type: 'boolean', labelAr: 'يباع بالوزن', labelEn: 'Sold by weight', defaultValue: false },
    { name: 'minStock', type: 'number', labelAr: 'حد الطلب', labelEn: 'Reorder level', min: 0, defaultValue: 0 },
    { name: 'stock', type: 'number', labelAr: 'الرصيد', labelEn: 'Stock', readOnly: true, showInTable: true },
  ],
};

export const CATEGORY_ENTITY: EntityDef = {
  resource: 'categories', labelAr: 'فئات الأصناف', labelEn: 'Categories',
  fields: [
    { name: 'id', type: 'text', labelAr: 'المعرّف', labelEn: 'ID', readOnly: true },
    { name: 'nameAr', type: 'text', labelAr: 'اسم الفئة', labelEn: 'Arabic name', required: true, maxLength: 100, showInTable: true },
    { name: 'nameEn', type: 'text', labelAr: 'الاسم بالإنجليزية', labelEn: 'English name', maxLength: 100, showInTable: true },
    { name: 'sortOrder', type: 'integer', labelAr: 'الترتيب', labelEn: 'Sort order', min: 0, max: 100000, defaultValue: 0 },
  ],
};

export const SUPPLIER_ENTITY: EntityDef = {
  resource: 'suppliers', labelAr: 'الموردون', labelEn: 'Suppliers',
  fields: [
    { name: 'id', type: 'text', labelAr: 'المعرّف', labelEn: 'ID', readOnly: true },
    { name: 'name', type: 'text', labelAr: 'اسم المورد', labelEn: 'Name', required: true, minLength: 2, maxLength: 120, showInTable: true },
    { name: 'companyName', type: 'text', labelAr: 'اسم الشركة', labelEn: 'Company', maxLength: 150, showInTable: true },
    { name: 'phone', type: 'phone', labelAr: 'الجوال', labelEn: 'Phone', showInTable: true },
    { name: 'address', type: 'text', labelAr: 'العنوان', labelEn: 'Address', maxLength: 300 },
    { name: 'vatNumber', type: 'vatNumber', labelAr: 'الرقم الضريبي', labelEn: 'VAT Number' },
    { name: 'crNumber', type: 'crNumber', labelAr: 'السجل التجاري', labelEn: 'CR Number' },
    { name: 'notes', type: 'textarea', labelAr: 'ملاحظات', labelEn: 'Notes', maxLength: 1000 },
    { name: 'balance', type: 'money', labelAr: 'الرصيد', labelEn: 'Balance', readOnly: true, showInTable: true },
  ],
};

export const ENTITIES: Record<string, EntityDef> = {
  [CUSTOMER_ENTITY.resource]: CUSTOMER_ENTITY,
  [SUPPLIER_ENTITY.resource]: SUPPLIER_ENTITY,
  [ITEM_ENTITY.resource]: ITEM_ENTITY,
  [CATEGORY_ENTITY.resource]: CATEGORY_ENTITY,
};

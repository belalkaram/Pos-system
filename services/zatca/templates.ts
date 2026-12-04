// Invoice type definitions for KSA e-invoicing (data only, no UI).
export type InvoiceKind = 'simplified' | 'standard' | 'credit_note' | 'debit_note';
export type InvoiceSubtype = 'simplified' | 'standard';

export interface InvoiceTemplate {
  kind: InvoiceKind;
  subtype: InvoiceSubtype;
  /** UBL InvoiceTypeCode value: 388 tax invoice, 381 credit note, 383 debit note */
  typeCode: '388' | '381' | '383';
  /** InvoiceTypeCode@name: NNPNESB (01 standard / 02 simplified, then 5 flags) */
  typeName: string;
  nameAr: string;
  nameEn: string;
  /** Mandatory buyer data */
  buyerRequired: { name: boolean; vatNumber: boolean; address: boolean };
  qrRequired: boolean;
  requiresBillingReference: boolean;
  requiresReason: boolean;
  /** Reporting (within 24h, simplified) vs clearance (standard, before issuing to buyer) in phase 2 */
  phase2Mode: 'reporting' | 'clearance';
}

export const INVOICE_TEMPLATES: Record<InvoiceKind, InvoiceTemplate> = {
  simplified: {
    kind: 'simplified', subtype: 'simplified', typeCode: '388', typeName: '0200000',
    nameAr: 'فاتورة ضريبية مبسطة', nameEn: 'Simplified Tax Invoice',
    buyerRequired: { name: false, vatNumber: false, address: false }, qrRequired: true,
    requiresBillingReference: false, requiresReason: false, phase2Mode: 'reporting',
  },
  standard: {
    kind: 'standard', subtype: 'standard', typeCode: '388', typeName: '0100000',
    nameAr: 'فاتورة ضريبية', nameEn: 'Tax Invoice',
    buyerRequired: { name: true, vatNumber: true, address: true }, qrRequired: true,
    requiresBillingReference: false, requiresReason: false, phase2Mode: 'clearance',
  },
  credit_note: {
    kind: 'credit_note', subtype: 'simplified', typeCode: '381', typeName: '0200000',
    nameAr: 'إشعار دائن', nameEn: 'Credit Note',
    buyerRequired: { name: false, vatNumber: false, address: false }, qrRequired: true,
    requiresBillingReference: true, requiresReason: true, phase2Mode: 'reporting',
  },
  debit_note: {
    kind: 'debit_note', subtype: 'simplified', typeCode: '383', typeName: '0200000',
    nameAr: 'إشعار مدين', nameEn: 'Debit Note',
    buyerRequired: { name: false, vatNumber: false, address: false }, qrRequired: true,
    requiresBillingReference: true, requiresReason: true, phase2Mode: 'reporting',
  },
};

/** Credit/debit notes for a standard invoice follow the standard subtype. */
export const templateFor = (kind: InvoiceKind, subtype: InvoiceSubtype = 'simplified'): InvoiceTemplate => {
  const t = INVOICE_TEMPLATES[kind];
  if ((kind === 'credit_note' || kind === 'debit_note') && subtype === 'standard') {
    return { ...t, subtype: 'standard', typeName: '0100000', buyerRequired: INVOICE_TEMPLATES.standard.buyerRequired, phase2Mode: 'clearance' };
  }
  return t;
};

export interface Party {
  name: string;
  vatNumber?: string;
  crNumber?: string;
  address?: { street?: string; buildingNumber?: string; district?: string; city?: string; postalCode?: string; additionalNumber?: string; country?: string };
}

/** Seller profile stored with settings (kept outside AppSettings type to avoid touching shared types). */
export interface SellerProfile extends Party { nameEn?: string }

export const validateInvoiceInput = (
  t: InvoiceTemplate, d: { seller: Party; buyer?: Party; billingReference?: string; reason?: string },
): string[] => {
  const errs: string[] = [];
  if (!d.seller.name) errs.push('seller.name');
  if (!d.seller.vatNumber) errs.push('seller.vatNumber');
  if (t.buyerRequired.name && !d.buyer?.name) errs.push('buyer.name');
  if (t.buyerRequired.vatNumber && !d.buyer?.vatNumber) errs.push('buyer.vatNumber');
  if (t.buyerRequired.address && !(d.buyer?.address?.street && d.buyer.address.city)) errs.push('buyer.address');
  if (t.requiresBillingReference && !d.billingReference) errs.push('billingReference');
  if (t.requiresReason && !d.reason) errs.push('reason');
  return errs;
};

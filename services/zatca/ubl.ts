// UBL 2.1 XML for ZATCA simplified / standard invoices, credit and debit notes (unsigned).
// Pure: no I/O. NOT signed, NOT canonicalised, NOT validated against ZATCA's schematron (see docs/ZATCA_STATUS.md).
import { fromMinor, mulBp, toBp, toMinor } from '../money';
import { zatcaTimestamp } from './tlv';
import { InvoiceTemplate, Party } from './templates';

export interface UblLine {
  name: string;
  quantity: number;
  /** Unit price EXCLUDING VAT */
  unitPriceNet: number;
  /** Per-line discount amount excluding VAT (optional) */
  discountNet?: number;
  vatRate: number; // 0.15
  /** Tax category: S standard, Z zero, E exempt, O out of scope. Default S */
  vatCategory?: 'S' | 'Z' | 'E' | 'O';
}

export interface UblInvoiceInput {
  template: InvoiceTemplate;
  uuid: string;
  /** Invoice number (BT-1) */
  id: string;
  issueDateTime: string | Date;
  currency?: string; // default SAR
  seller: Party;
  buyer?: Party;
  lines: UblLine[];
  paymentMeans?: 'cash' | 'card' | 'credit';
  icv: number;
  pih: string;
  /** Base64 QR (phase-1 QR or phase-2 QR once signed) */
  qrBase64?: string;
  billingReference?: string;
  reason?: string;
  /** Document-level discount excluding VAT (AllowanceCharge ChargeIndicator=false) */
  discount?: number;
  /** Document-level taxable service charge excluding VAT (AllowanceCharge ChargeIndicator=true) */
  serviceCharge?: number;
}

export const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const f2 = (minor: number) => fromMinor(minor).toFixed(2);

export interface UblTotals { lineExtension: number; taxExclusive: number; vat: number; taxInclusive: number; payable: number }

interface CalcLine { net: number; vat: number; rateBp: number; cat: string; unitNet: number }

export const computeUblTotals = (
  lines: UblLine[],
  opts?: { discount?: number; serviceCharge?: number },
): { lines: CalcLine[]; totals: UblTotals; groups: { cat: string; rateBp: number; taxable: number; vat: number }[] } => {
  const calc = lines.map(l => {
    const unitNet = toMinor(l.unitPriceNet);
    const gross = Math.round(unitNet * l.quantity);
    const net = gross - toMinor(l.discountNet ?? 0);
    const rateBp = (l.vatCategory ?? 'S') === 'S' ? toBp(l.vatRate) : 0;
    return { net, vat: mulBp(net, rateBp), rateBp, cat: l.vatCategory ?? 'S', unitNet };
  });
  const lineExtension = calc.reduce((s, c) => s + c.net, 0);
  const discountMinor = Math.max(0, toMinor(opts?.discount ?? 0));
  const serviceMinor = Math.max(0, toMinor(opts?.serviceCharge ?? 0));

  const groupMap = new Map<string, { cat: string; rateBp: number; taxable: number; vat: number }>();
  calc.forEach(c => {
    const k = `${c.cat}-${c.rateBp}`;
    const g = groupMap.get(k) ?? { cat: c.cat, rateBp: c.rateBp, taxable: 0, vat: 0 };
    g.taxable += c.net;
    g.vat += c.vat;
    groupMap.set(k, g);
  });
  const groups = [...groupMap.values()];

  if (discountMinor > 0 || serviceMinor > 0) {
    // Apply document-level allowance/charge to the primary taxable group (prefer standard-rated 'S')
    const target = groups.find(g => g.cat === 'S') ?? groups[0];
    if (target) {
      target.taxable = Math.max(0, target.taxable - discountMinor + serviceMinor);
      target.vat = mulBp(target.taxable, target.rateBp);
    }
  }

  const taxExclusive = Math.max(0, lineExtension - discountMinor + serviceMinor);
  const vat = groups.reduce((s, g) => s + g.vat, 0);
  const taxInclusive = taxExclusive + vat;
  return {
    lines: calc,
    groups,
    totals: { lineExtension, taxExclusive, vat, taxInclusive, payable: taxInclusive },
  };
};

const PAYMENT_CODE = { cash: '10', card: '48', credit: '30' } as const;

const partyXml = (p: Party | undefined, role: 'AccountingSupplierParty' | 'AccountingCustomerParty'): string => {
  const a = p?.address ?? {};
  const el = (n: string, v?: string) => (v ? `<cbc:${n}>${xmlEscape(v)}</cbc:${n}>` : '');
  return `<cac:${role}><cac:Party>` +
    (p?.crNumber ? `<cac:PartyIdentification><cbc:ID schemeID="CRN">${xmlEscape(p.crNumber)}</cbc:ID></cac:PartyIdentification>` : '') +
    `<cac:PostalAddress>${el('StreetName', a.street)}${el('BuildingNumber', a.buildingNumber)}${el('PlotIdentification', a.additionalNumber)}${el('CitySubdivisionName', a.district)}${el('CityName', a.city)}${el('PostalZone', a.postalCode)}<cac:Country><cbc:IdentificationCode>${xmlEscape(a.country ?? 'SA')}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>` +
    (p?.vatNumber ? `<cac:PartyTaxScheme><cbc:CompanyID>${xmlEscape(p.vatNumber)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : '') +
    `<cac:PartyLegalEntity><cbc:RegistrationName>${xmlEscape(p?.name ?? '')}</cbc:RegistrationName></cac:PartyLegalEntity>` +
    `</cac:Party></cac:${role}>`;
};

export const buildUblInvoice = (i: UblInvoiceInput): string => {
  const cur = i.currency ?? 'SAR';
  const ts = zatcaTimestamp(i.issueDateTime); // 2026-03-01T10:00:00Z
  const [date, timeZ] = ts.split('T');
  const { lines, totals, groups } = computeUblTotals(i.lines, { discount: i.discount, serviceCharge: i.serviceCharge });
  const t = i.template;
  const amt = (n: string, v: number) => `<cbc:${n} currencyID="${cur}">${f2(v)}</cbc:${n}>`;
  const discountMinor = Math.max(0, toMinor(i.discount ?? 0));
  const serviceMinor = Math.max(0, toMinor(i.serviceCharge ?? 0));
  const isCreditOrDebit = t.typeCode === '381' || t.typeCode === '383';

  const lineXml = i.lines.map((l, idx) => {
    const c = lines[idx];
    return `<cac:InvoiceLine><cbc:ID>${idx + 1}</cbc:ID>` +
      `<cbc:InvoicedQuantity unitCode="PCE">${l.quantity.toFixed(6)}</cbc:InvoicedQuantity>` +
      amt('LineExtensionAmount', c.net) +
      `<cac:TaxTotal>${amt('TaxAmount', c.vat)}${amt('RoundingAmount', c.net + c.vat)}</cac:TaxTotal>` +
      `<cac:Item><cbc:Name>${xmlEscape(l.name)}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>${c.cat}</cbc:ID><cbc:Percent>${(c.rateBp / 100).toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>` +
      `<cac:Price>${amt('PriceAmount', c.unitNet)}</cac:Price></cac:InvoiceLine>`;
  }).join('');

  const subtotals = groups.map(g =>
    `<cac:TaxSubtotal>${amt('TaxableAmount', g.taxable)}${amt('TaxAmount', g.vat)}<cac:TaxCategory><cbc:ID>${g.cat}</cbc:ID><cbc:Percent>${(g.rateBp / 100).toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`).join('');

  const docTaxGroup = groups.find(g => g.cat === 'S') ?? groups[0] ?? { cat: 'S', rateBp: 1500 };
  const allowanceChargeXml =
    (discountMinor > 0
      ? `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReason>discount</cbc:AllowanceChargeReason>${amt('Amount', discountMinor)}<cac:TaxCategory><cbc:ID>${docTaxGroup.cat}</cbc:ID><cbc:Percent>${(docTaxGroup.rateBp / 100).toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:AllowanceCharge>`
      : '') +
    (serviceMinor > 0
      ? `<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator><cbc:AllowanceChargeReason>service charge</cbc:AllowanceChargeReason>${amt('Amount', serviceMinor)}<cac:TaxCategory><cbc:ID>${docTaxGroup.cat}</cbc:ID><cbc:Percent>${(docTaxGroup.rateBp / 100).toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:AllowanceCharge>`
      : '');

  const paymentCode = i.paymentMeans ? PAYMENT_CODE[i.paymentMeans] : '10';
  const paymentMeansXml = isCreditOrDebit
    ? `<cac:PaymentMeans><cbc:PaymentMeansCode>${paymentCode}</cbc:PaymentMeansCode><cbc:InstructionNote>${xmlEscape(i.reason || 'مرتجع / إشعار')}</cbc:InstructionNote></cac:PaymentMeans>`
    : (i.paymentMeans ? `<cac:PaymentMeans><cbc:PaymentMeansCode>${paymentCode}</cbc:PaymentMeansCode></cac:PaymentMeans>` : '');

  return `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">` +
    `<cbc:ProfileID>reporting:1.0</cbc:ProfileID>` +
    `<cbc:ID>${xmlEscape(i.id)}</cbc:ID>` +
    `<cbc:UUID>${xmlEscape(i.uuid)}</cbc:UUID>` +
    `<cbc:IssueDate>${date}</cbc:IssueDate><cbc:IssueTime>${timeZ}</cbc:IssueTime>` +
    `<cbc:InvoiceTypeCode name="${t.typeName}">${t.typeCode}</cbc:InvoiceTypeCode>` +
    (i.reason ? `<cbc:Note>${xmlEscape(i.reason)}</cbc:Note>` : '') +
    `<cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode><cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>` +
    (i.billingReference ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${xmlEscape(i.billingReference)}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>` : '') +
    `<cac:AdditionalDocumentReference><cbc:ID>ICV</cbc:ID><cbc:UUID>${i.icv}</cbc:UUID></cac:AdditionalDocumentReference>` +
    `<cac:AdditionalDocumentReference><cbc:ID>PIH</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${xmlEscape(i.pih)}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>` +
    (i.qrBase64 ? `<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${xmlEscape(i.qrBase64)}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>` : '') +
    partyXml(i.seller, 'AccountingSupplierParty') + partyXml(i.buyer, 'AccountingCustomerParty') +
    paymentMeansXml +
    allowanceChargeXml +
    `<cac:TaxTotal>${amt('TaxAmount', totals.vat)}</cac:TaxTotal>` +
    `<cac:TaxTotal>${amt('TaxAmount', totals.vat)}${subtotals}</cac:TaxTotal>` +
    `<cac:LegalMonetaryTotal>${amt('LineExtensionAmount', totals.lineExtension)}${amt('TaxExclusiveAmount', totals.taxExclusive)}${amt('TaxInclusiveAmount', totals.taxInclusive)}${amt('AllowanceTotalAmount', discountMinor)}${serviceMinor > 0 ? amt('ChargeTotalAmount', serviceMinor) : ''}${amt('PrepaidAmount', 0)}${amt('PayableAmount', totals.payable)}</cac:LegalMonetaryTotal>` +
    lineXml + `</Invoice>`;
};

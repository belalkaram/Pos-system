import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { buildQrBase64, parseTlv, tlv, zatcaTimestamp, amount2, fromBase64 } from './tlv';
import { generateZatcaBase64 } from '../../utils/zatca';
import { checkVatNumber, isValidVatNumber, isValidCrNumber, isLegacyEgyptSettings } from './vat';
import { sha256, toHex } from './sha256';
import { FIRST_PIH, hashInvoiceXml, initialChain, nextLink, advance, verifyChain } from './chain';
import { INVOICE_TEMPLATES, templateFor, validateInvoiceInput } from './templates';
import { buildUblInvoice, computeUblTotals, xmlEscape } from './ubl';
import { INITIAL_SETTINGS } from '../../constants';

const dec = new TextDecoder();

describe('QR TLV', () => {
  // Hand-assembled expected bytes (tag,len,value), independent of the encoder:
  //  01 0C "Bobs Records" | 02 0F "310122393500003" | 03 14 "2022-04-25T15:30:00Z" | 04 07 "1000.00" | 05 06 "150.00"
  const KNOWN = 'AQxCb2JzIFJlY29yZHMCDzMxMDEyMjM5MzUwMDAwMwMUMjAyMi0wNC0yNVQxNTozMDowMFoEBzEwMDAuMDAFBjE1MC4wMA==';
  it('matches the known ZATCA sample vector', () => {
    const b64 = buildQrBase64({ sellerName: 'Bobs Records', vatNumber: '310122393500003', timestamp: '2022-04-25T15:30:00Z', total: '1000.00', vatAmount: '150.00' });
    expect(b64).toBe(KNOWN);
    expect(generateZatcaBase64('Bobs Records', '310122393500003', '2022-04-25T15:30:00Z', '1000.00', '150.00')).toBe(KNOWN);
  });
  it('uses UTF-8 byte lengths for Arabic names', () => {
    const name = 'شركة الأمل'; // 10 chars but 19 bytes (incl. space)
    const m = parseTlv(fromBase64(buildQrBase64({ sellerName: name, vatNumber: '300000000000003', timestamp: '2026-01-01T10:00:00Z', total: 115, vatAmount: 15 })));
    expect(dec.decode(m.get(1))).toBe(name);
    expect(m.get(1)!.length).toBe(new TextEncoder().encode(name).length);
    expect(m.get(1)!.length).toBeGreaterThan(name.length);
  });
  it('normalises timestamp and amounts', () => {
    expect(zatcaTimestamp('2026-03-01T13:00:00.123+03:00')).toBe('2026-03-01T10:00:00Z');
    expect(amount2(115)).toBe('115.00');
    expect(amount2('1,234.5')).toBe('1234.50');
    expect(amount2(0.1 + 0.2)).toBe('0.30');
    expect(() => zatcaTimestamp('nope')).toThrow();
    expect(() => amount2('abc')).toThrow();
  });
  it('rejects values over 255 bytes instead of silently truncating the length byte', () => {
    expect(() => tlv(1, 'x'.repeat(256))).toThrow(/255/);
    expect(tlv(1, 'x'.repeat(255))[1]).toBe(255); // values >127 bytes are valid (single unsigned length byte)
    expect(tlv(1, 'x'.repeat(200))[1]).toBe(200);
  });
  it('adds phase-2 tags 6-9 when provided and round-trips binary values', () => {
    const sig = Uint8Array.from({ length: 70 }, (_, i) => i + 128);
    const pk = Uint8Array.from({ length: 88 }, (_, i) => 255 - i);
    const m = parseTlv(fromBase64(buildQrBase64({ sellerName: 'S', vatNumber: '300000000000003', timestamp: new Date('2026-01-01T00:00:00Z'), total: 1, vatAmount: 0.13, invoiceHash: 'aGFzaA==', signature: sig, publicKey: pk, certificateSignature: sig })));
    expect([...m.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(dec.decode(m.get(6))).toBe('aGFzaA==');
    expect([...m.get(7)!]).toEqual([...sig]);
    expect([...m.get(8)!]).toEqual([...pk]);
  });
});

describe('VAT number', () => {
  it('validates 15 digits starting and ending with 3', () => {
    expect(isValidVatNumber('300000000000003')).toBe(true);
    expect(isValidVatNumber('3000 0000 0000 003')).toBe(true);
    expect(checkVatNumber('')).toEqual({ valid: false, reason: 'empty' });
    expect(checkVatNumber('30000000000003')).toEqual({ valid: false, reason: 'length' });
    expect(checkVatNumber('30000000000000a')).toEqual({ valid: false, reason: 'digits' });
    expect(checkVatNumber('100000000000003')).toEqual({ valid: false, reason: 'prefix_suffix' });
    expect(checkVatNumber('123-456-789')).toMatchObject({ valid: false });
    expect(isValidCrNumber('1010123456')).toBe(true);
    expect(isValidCrNumber('12345')).toBe(false);
  });
});

describe('Saudi defaults', () => {
  it('constants no longer carry Egyptian values', () => {
    expect(INITIAL_SETTINGS).toMatchObject({ taxRate: 0.15, currencyEn: 'SAR', currencyAr: 'ر.س' });
    expect(INITIAL_SETTINGS.taxId).toBe(''); // no sample VAT number: must be entered in Settings
    expect(isValidVatNumber('300000000000003')).toBe(true);
    expect(isLegacyEgyptSettings({ taxRate: 0.14, currencyEn: 'EGP' })).toBe(true);
    expect(isLegacyEgyptSettings(INITIAL_SETTINGS)).toBe(false);
  });
});

describe('sha256 / hash chain', () => {
  it('matches node crypto on various lengths', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 1000]) {
      const data = Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255);
      expect(toHex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'));
    }
  });
  it('first PIH equals the published ZATCA constant', () => {
    expect(FIRST_PIH).toBe('NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==');
  });
  it('chains ICV/PIH and detects tampering or gaps', () => {
    let s = initialChain();
    const docs: { icv: number; pih: string; hash: string }[] = [];
    for (let i = 0; i < 3; i++) {
      const link = nextLink(s);
      const hash = hashInvoiceXml(`<Invoice>${i}</Invoice>`);
      docs.push({ ...link, hash });
      s = advance(s, link, hash);
    }
    expect(docs.map(d => d.icv)).toEqual([1, 2, 3]);
    expect(docs[0].pih).toBe(FIRST_PIH);
    expect(docs[1].pih).toBe(docs[0].hash);
    expect(verifyChain(docs)).toEqual({ ok: true });
    expect(verifyChain([docs[0], docs[2]])).toEqual({ ok: false, brokenAt: 2 });
    expect(verifyChain([docs[0], { ...docs[1], pih: 'x' }, docs[2]])).toEqual({ ok: false, brokenAt: 2 });
    expect(() => advance(s, { icv: 9, pih: '' }, 'h')).toThrow(/sequence/);
  });
});

describe('templates', () => {
  it('has correct UBL codes', () => {
    expect(INVOICE_TEMPLATES.simplified).toMatchObject({ typeCode: '388', typeName: '0200000', phase2Mode: 'reporting' });
    expect(INVOICE_TEMPLATES.standard).toMatchObject({ typeCode: '388', typeName: '0100000', phase2Mode: 'clearance' });
    expect(INVOICE_TEMPLATES.credit_note.typeCode).toBe('381');
    expect(INVOICE_TEMPLATES.debit_note.typeCode).toBe('383');
    expect(templateFor('credit_note', 'standard')).toMatchObject({ typeName: '0100000', typeCode: '381' });
  });
  it('validates required fields per type', () => {
    const seller = { name: 'S', vatNumber: '300000000000003' };
    expect(validateInvoiceInput(INVOICE_TEMPLATES.simplified, { seller })).toEqual([]);
    expect(validateInvoiceInput(INVOICE_TEMPLATES.standard, { seller })).toEqual(['buyer.name', 'buyer.vatNumber', 'buyer.address']);
    expect(validateInvoiceInput(INVOICE_TEMPLATES.credit_note, { seller })).toEqual(['billingReference', 'reason']);
    expect(validateInvoiceInput(INVOICE_TEMPLATES.simplified, { seller: { name: '' } })).toEqual(['seller.name', 'seller.vatNumber']);
  });
});

describe('UBL 2.1 simplified invoice', () => {
  const seller = { name: 'مطعم <سمارت> & شركاه', vatNumber: '300000000000003', crNumber: '1010123456', address: { street: 'شارع الملك فهد', buildingNumber: '1234', city: 'الرياض', postalCode: '12345', district: 'العليا' } };
  const base = {
    template: INVOICE_TEMPLATES.simplified, uuid: '8e6000cf-1a98-4174-b3e7-b5d5954bc10d', id: 'INV-000001', issueDateTime: '2026-03-01T10:00:00Z',
    seller, lines: [{ name: 'برجر', quantity: 2, unitPriceNet: 20, vatRate: 0.15 }, { name: 'قهوة', quantity: 1, unitPriceNet: 10, vatRate: 0.15 }],
    paymentMeans: 'cash' as const, icv: 1, pih: FIRST_PIH, qrBase64: 'QR==',
  };
  it('computes totals in halalas', () => {
    const { totals } = computeUblTotals(base.lines);
    expect(totals).toEqual({ lineExtension: 5000, taxExclusive: 5000, vat: 750, taxInclusive: 5750, payable: 5750 });
    expect(computeUblTotals([{ name: 'x', quantity: 3, unitPriceNet: 0.33, vatRate: 0.15 }]).totals.vat).toBe(15); // 0.99*0.15=0.1485
  });
  it('emits required elements with escaped text and consistent amounts', () => {
    const xml = buildUblInvoice(base);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Invoice ')).toBe(true);
    expect(xml).toContain('<cbc:InvoiceTypeCode name="0200000">388</cbc:InvoiceTypeCode>');
    expect(xml).toContain('<cbc:IssueDate>2026-03-01</cbc:IssueDate><cbc:IssueTime>10:00:00Z</cbc:IssueTime>');
    expect(xml).toContain('<cbc:ID>ICV</cbc:ID><cbc:UUID>1</cbc:UUID>');
    expect(xml).toContain(FIRST_PIH);
    expect(xml).toContain('مطعم &lt;سمارت&gt; &amp; شركاه');
    expect(xml).not.toContain('<سمارت>');
    expect(xml).toContain('<cbc:TaxInclusiveAmount currencyID="SAR">57.50</cbc:TaxInclusiveAmount>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">57.50</cbc:PayableAmount>');
    expect(xml).toContain('<cbc:TaxAmount currencyID="SAR">7.50</cbc:TaxAmount>');
    expect(xml).toContain('<cbc:PaymentMeansCode>10</cbc:PaymentMeansCode>');
    expect(xml).toContain('<cbc:Percent>15.00</cbc:Percent>');
    expect((xml.match(/<cac:InvoiceLine>/g) ?? []).length).toBe(2);
    expect(xml.endsWith('</Invoice>')).toBe(true);
  });
  it('is well-formed (tags balance) and deterministic', () => {
    const xml = buildUblInvoice(base);
    const stack: string[] = [];
    for (const m of xml.matchAll(/<(\/?)([A-Za-z:]+)([^>]*?)(\/?)>/g)) {
      if (m[4] === '/') continue;
      if (m[1]) expect(stack.pop()).toBe(m[2]); else stack.push(m[2]);
    }
    expect(stack).toEqual([]);
    expect(buildUblInvoice(base)).toBe(xml);
    expect(hashInvoiceXml(xml)).toBe(hashInvoiceXml(buildUblInvoice(base)));
  });
  it('credit note carries type 381, billing reference, reason, and BR-KSA-17 InstructionNote', () => {
    const xml = buildUblInvoice({ ...base, template: INVOICE_TEMPLATES.credit_note, id: 'CN-000001', billingReference: 'INV-000001', reason: 'مرتجع' });
    expect(xml).toContain('name="0200000">381<');
    expect(xml).toContain('<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-000001</cbc:ID>');
    expect(xml).toContain('<cbc:Note>مرتجع</cbc:Note>');
    expect(xml).toContain('<cac:PaymentMeans><cbc:PaymentMeansCode>10</cbc:PaymentMeansCode><cbc:InstructionNote>مرتجع</cbc:InstructionNote></cac:PaymentMeans>');

    // Even when paymentMeans is omitted, credit/debit notes must emit PaymentMeans with InstructionNote (BR-KSA-17)
    const debitNoMeans = buildUblInvoice({ ...base, paymentMeans: undefined, template: INVOICE_TEMPLATES.debit_note, id: 'DN-000001', billingReference: 'INV-000001', reason: 'تصحيح سعر' });
    expect(debitNoMeans).toContain('<cac:PaymentMeans><cbc:PaymentMeansCode>10</cbc:PaymentMeansCode><cbc:InstructionNote>تصحيح سعر</cbc:InstructionNote></cac:PaymentMeans>');
  });
  it('supports document-level discount and serviceCharge AllowanceCharge aligned with totals', () => {
    const { totals } = computeUblTotals(base.lines, { discount: 10, serviceCharge: 4.8 });
    // lines = 50.00, discount = 10.00 -> net 40.00 + service 4.80 = 44.80; VAT 15% of 44.80 = 6.72; total = 51.52
    expect(totals).toEqual({ lineExtension: 5000, taxExclusive: 4480, vat: 672, taxInclusive: 5152, payable: 5152 });

    const xml = buildUblInvoice({ ...base, discount: 10, serviceCharge: 4.8 });
    expect(xml).toContain('<cbc:ChargeIndicator>false</cbc:ChargeIndicator>');
    expect(xml).toContain('<cbc:Amount currencyID="SAR">10.00</cbc:Amount>');
    expect(xml).toContain('<cbc:ChargeIndicator>true</cbc:ChargeIndicator>');
    expect(xml).toContain('<cbc:Amount currencyID="SAR">4.80</cbc:Amount>');
    expect(xml).toContain('<cbc:LineExtensionAmount currencyID="SAR">50.00</cbc:LineExtensionAmount>');
    expect(xml).toContain('<cbc:AllowanceTotalAmount currencyID="SAR">10.00</cbc:AllowanceTotalAmount>');
    expect(xml).toContain('<cbc:ChargeTotalAmount currencyID="SAR">4.80</cbc:ChargeTotalAmount>');
    expect(xml).toContain('<cbc:TaxExclusiveAmount currencyID="SAR">44.80</cbc:TaxExclusiveAmount>');
    expect(xml).toContain('<cbc:TaxAmount currencyID="SAR">6.72</cbc:TaxAmount>');
    expect(xml).toContain('<cbc:TaxInclusiveAmount currencyID="SAR">51.52</cbc:TaxInclusiveAmount>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">51.52</cbc:PayableAmount>');

    // Verify XML tags still balance
    const stack: string[] = [];
    for (const m of xml.matchAll(/<(\/?)([A-Za-z:]+)([^>]*?)(\/?)>/g)) {
      if (m[4] === '/') continue;
      if (m[1]) expect(stack.pop()).toBe(m[2]); else stack.push(m[2]);
    }
    expect(stack).toEqual([]);
  });
  it('zero-rated lines get category Z with 0% and no VAT', () => {
    const { totals } = computeUblTotals([{ name: 'x', quantity: 1, unitPriceNet: 10, vatRate: 0.15, vatCategory: 'Z' }]);
    expect(totals.vat).toBe(0);
    expect(xmlEscape(`a&b"c'<>`)).toBe('a&amp;b&quot;c&apos;&lt;&gt;');
  });
});

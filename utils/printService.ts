// خدمة الطباعة الشاملة
// Print Service - يوفر وظائف طباعة متنوعة لجميع أنواع التقارير والمستندات

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import { AppSettings, Order, Shift } from '../types';
import { escapeHtml as esc } from '../security/escapeHtml';
import { presentDocument } from './documentViewer';
import { lineTotal } from '../services/totals';
import { orderDisplayLabel } from '../services/numbering';
import { formatDate, formatTime, formatDateTime } from './dateFormat';

function bi(arText: string, enText: string, bilingual: boolean): string {
  return bilingual ? `${arText} / ${enText}` : arText;
}

function formatBilingualName(arName: string | undefined, enName: string | undefined, bilingual: boolean): string {
  const arVal = (arName || '').trim();
  const enVal = (enName || '').trim();
  if (bilingual && enVal && enVal !== arVal) {
    return arVal ? `${arVal} / ${enVal}` : enVal;
  }
  return arVal || enVal;
}

function renderQrSvg(qrValue: string, size: number): string {
  if (!qrValue || !qrValue.trim()) return '';
  try {
    return renderToStaticMarkup(React.createElement(QRCodeSVG, { value: qrValue, size, level: 'M' }));
  } catch {
    return '';
  }
}

function paymentMethodLabel(order: Order, ar = true): string {
  const method = order.paymentMethod as string;
  if (method === 'cash') return ar ? 'نقداً' : 'Cash';
  if (method === 'card') return ar ? 'بطاقة' : 'Card';
  if (method === 'credit') return ar ? 'آجل' : 'Credit';
  if (method === 'split') {
    const sp = (order as any).splitPayment as { cash?: number; card?: number } | undefined;
    const cash = sp?.cash ?? (order as any).cashAmount;
    const card = sp?.card ?? (order as any).cardAmount;
    if (cash !== undefined || card !== undefined) {
      return ar
        ? `نقدي + بطاقة (نقدي: ${Number(cash ?? 0).toFixed(2)} | بطاقة: ${Number(card ?? 0).toFixed(2)})`
        : `Cash + Card (Cash: ${Number(cash ?? 0).toFixed(2)} | Card: ${Number(card ?? 0).toFixed(2)})`;
    }
    return ar ? 'نقدي + بطاقة' : 'Cash + Card';
  }
  return esc(method || '-');
}

// أنماط الطباعة المضغوطة (للطباعة في صفحة واحدة)
const compactPrintStyles = `
  @media print {
    @page {
      size: A4;
      margin: 8mm;
    }
  }
  
  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }
  
  body {
    font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif;
    direction: rtl;
    text-align: right;
    color: #333;
    background: white;
    font-size: 11px;
    line-height: 1.3;
  }
  
  .print-header {
    text-align: center;
    margin-bottom: 10px;
    padding-bottom: 8px;
    border-bottom: 2px solid #333;
  }
  
  .print-header h1 {
    font-size: 18px;
    margin: 0 0 3px 0;
    color: #000;
  }
  
  .print-header h2 {
    font-size: 12px;
    margin: 0 0 3px 0;
    color: #333;
  }
  
  .print-header p {
    font-size: 9px;
    margin: 1px 0;
    color: #666;
  }
  
  .print-info {
    display: flex;
    justify-content: space-between;
    margin-bottom: 8px;
    padding: 5px 8px;
    background: #f5f5f5;
    border-radius: 3px;
    font-size: 10px;
  }
  
  .print-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 8px;
  }
  
  .print-table th {
    background: #333;
    color: white;
    padding: 5px 4px;
    font-size: 9px;
    text-align: right;
  }
  
  .print-table td {
    padding: 4px;
    border-bottom: 1px solid #eee;
    font-size: 10px;
  }
  
  .print-table tr:nth-child(even) {
    background: #fafafa;
  }
  
  .print-summary {
    background: #f0f0f0;
    padding: 8px;
    border-radius: 4px;
    margin-top: 8px;
  }
  
  .print-summary h3 {
    margin: 0 0 5px 0;
    font-size: 11px;
    border-bottom: 1px solid #ccc;
    padding-bottom: 4px;
  }
  
  .print-summary-row {
    display: flex;
    justify-content: space-between;
    margin: 3px 0;
    font-size: 10px;
  }
  
  .print-summary-total {
    font-size: 13px;
    font-weight: bold;
    border-top: 1px solid #333;
    padding-top: 5px;
    margin-top: 5px;
  }
  
  .print-footer {
    text-align: center;
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid #ddd;
    font-size: 8px;
    color: #999;
  }
  
  .signature-area {
    display: flex;
    justify-content: space-around;
    margin-top: 20px;
    padding-top: 10px;
  }
  
  .signature-box {
    text-align: center;
    width: 120px;
    font-size: 9px;
  }
  
  .signature-line {
    border-top: 1px solid #333;
    margin-top: 25px;
    padding-top: 3px;
  }
  
  .voucher-box {
    border: 1px solid #333;
    padding: 12px;
    margin: 8px 0;
  }
  
  .voucher-title {
    text-align: center;
    font-size: 16px;
    font-weight: bold;
    margin-bottom: 10px;
  }
  
  .voucher-row {
    display: flex;
    justify-content: space-between;
    margin: 5px 0;
    font-size: 11px;
  }
  
  .voucher-amount {
    text-align: center;
    font-size: 22px;
    font-weight: bold;
    margin: 10px 0;
  }
  
  .voucher-party {
    padding: 8px;
    background: #f5f5f5;
    border-radius: 4px;
    margin: 8px 0;
  }
`;

// أنماط طباعة الإيصال الحراري
const thermalReceiptStyles = `
  @media print {
    @page {
      size: 80mm auto;
      margin: 2mm;
    }
  }
  
  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }
  
  body {
    font-family: 'Courier New', monospace;
    direction: rtl;
    text-align: right;
    color: #000;
    background: white;
    font-size: 11px;
    width: 76mm;
    line-height: 1.2;
  }
  
  .receipt {
    padding: 3mm;
  }
  
  .receipt-header {
    text-align: center;
    border-bottom: 1px dashed #000;
    padding-bottom: 5px;
    margin-bottom: 5px;
  }
  
  .receipt-header h1 {
    font-size: 14px;
    margin: 0 0 2px 0;
  }
  
  .receipt-header p {
    font-size: 9px;
    margin: 1px 0;
  }
  
  .receipt-info {
    border-bottom: 1px dashed #000;
    padding: 5px 0;
    margin-bottom: 5px;
  }
  
  .receipt-info-row {
    display: flex;
    justify-content: space-between;
    font-size: 9px;
    margin: 2px 0;
  }
  
  .receipt-items {
    border-bottom: 1px dashed #000;
    padding-bottom: 5px;
    margin-bottom: 5px;
  }
  
  .receipt-item {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    margin: 3px 0;
  }
  
  .receipt-totals {
    margin: 5px 0;
  }
  
  .receipt-total-row {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    margin: 2px 0;
  }
  
  .receipt-grand-total {
    border-top: 1px dashed #000;
    padding-top: 5px;
    margin-top: 5px;
    font-size: 14px;
    font-weight: bold;
    text-align: center;
  }
  
  .receipt-qr {
    text-align: center;
    margin: 8px 0;
  }
  
  .receipt-footer {
    text-align: center;
    font-size: 9px;
    margin-top: 8px;
    border-top: 1px dashed #000;
    padding-top: 5px;
  }
`;

// أنماط طباعة A4 للفواتير
const a4InvoiceStyles = `
  @media print {
    @page {
      size: A4;
      margin: 15mm;
    }
  }
  
  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }
  
  body {
    font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif;
    direction: rtl;
    text-align: right;
    color: #333;
    background: white;
    font-size: 12px;
    line-height: 1.4;
  }
  
  .invoice-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 3px double #333;
    padding-bottom: 15px;
    margin-bottom: 20px;
  }
  
  .invoice-logo {
    text-align: center;
  }
  
  .invoice-logo h1 {
    font-size: 28px;
    margin: 0;
  }
  
  .invoice-logo p {
    font-size: 11px;
    color: #666;
    margin: 2px 0;
  }
  
  .invoice-title {
    font-size: 24px;
    font-weight: bold;
    color: #333;
    background: #f5f5f5;
    padding: 10px 20px;
    border-radius: 5px;
  }
  
  .invoice-info {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 20px;
    margin-bottom: 20px;
    padding: 15px;
    background: #fafafa;
    border-radius: 8px;
  }
  
  .invoice-info-group h4 {
    font-size: 11px;
    color: #666;
    margin-bottom: 5px;
    text-transform: uppercase;
  }
  
  .invoice-info-group p {
    font-size: 13px;
    font-weight: bold;
    margin: 3px 0;
  }
  
  .invoice-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 20px;
  }
  
  .invoice-table th {
    background: #333;
    color: white;
    padding: 12px 10px;
    font-size: 11px;
    text-align: right;
  }
  
  .invoice-table td {
    padding: 10px;
    border-bottom: 1px solid #ddd;
    font-size: 12px;
  }
  
  .invoice-table tr:nth-child(even) {
    background: #f9f9f9;
  }
  
  .invoice-totals {
    width: 300px;
    margin-right: auto;
    background: #f5f5f5;
    padding: 15px;
    border-radius: 8px;
  }
  
  .invoice-total-row {
    display: flex;
    justify-content: space-between;
    margin: 8px 0;
    font-size: 12px;
  }
  
  .invoice-grand-total {
    border-top: 2px solid #333;
    padding-top: 10px;
    margin-top: 10px;
    font-size: 18px;
    font-weight: bold;
  }
  
  .invoice-footer {
    margin-top: 30px;
    padding-top: 15px;
    border-top: 1px solid #ddd;
  }
  
  .invoice-qr {
    text-align: center;
    margin: 15px 0;
  }
  
  .invoice-thanks {
    text-align: center;
    font-size: 14px;
    font-weight: bold;
    margin-top: 20px;
  }
  
  .invoice-powered {
    text-align: center;
    font-size: 9px;
    color: #999;
    margin-top: 10px;
  }
`;

interface PrintOptions {
  title: string;
  subtitle?: string;
  settings: AppSettings;
  content: string;
  showSignature?: boolean;
  footerNote?: string;
  language?: string;
}

// دالة الطباعة الرئيسية (مضغوطة)
export function printDocument(options: PrintOptions) {
  const { title, subtitle, settings, content, showSignature = false, footerNote, language = 'ar' } = options;
  const ar = language !== 'en';
  const dir = ar ? 'rtl' : 'ltr';
  const now = new Date();
  const dirCss = `body { direction: ${dir}; text-align: ${ar ? 'right' : 'left'}; } .print-table th { text-align: ${ar ? 'right' : 'left'}; }`;

  const html = `
    <!DOCTYPE html>
    <html lang="${ar ? 'ar' : 'en'}" dir="${dir}">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${esc(title)}</title>
      <style>${compactPrintStyles} ${dirCss}</style>
    </head>
    <body>
      <div class="print-container">
        <div class="print-header">
          <h1>${ar ? `${esc(settings.restaurantNameAr)}` : `${esc(settings.restaurantNameEn || settings.restaurantNameAr)}`}</h1>
          <h2>${esc(settings.branchNameAr)}</h2>
          <p>${ar ? 'الرقم الضريبي:' : 'VAT ID:'} ${esc(settings.taxId)} | ${ar ? 'هاتف:' : 'Phone:'} ${esc(settings.phone)}</p>
          <p>${esc(settings.addressAr)}</p>
        </div>
        
        <div class="print-info">
          <span><strong>${esc(title)}</strong>${subtitle ? ` - ${esc(subtitle)}` : ''}</span>
          <span>${ar ? 'تاريخ الطباعة:' : 'Printed:'} ${formatDate(now, language)} ${formatTime(now, language, { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        
        ${content}
        
        ${showSignature ? `
          <div class="signature-area">
            <div class="signature-box"><div class="signature-line">${ar ? 'المدير' : 'Manager'}</div></div>
            <div class="signature-box"><div class="signature-line">${ar ? 'المحاسب' : 'Accountant'}</div></div>
            <div class="signature-box"><div class="signature-line">${ar ? 'المستلم' : 'Recipient'}</div></div>
          </div>
        ` : ''}
        
        <div class="print-footer">
          <p>${esc(footerNote || settings.receiptFooter || (ar ? settings.restaurantNameAr : (settings.restaurantNameEn || settings.restaurantNameAr)))} © ${new Date().getFullYear()}</p>
        </div>
      </div>
      
    </body>
    </html>
  `;

  presentDocument(html, title, 'a4');
}

// طباعة سند قبض/صرف (مضغوط)
export function printVoucher(options: {
  type: 'receipt' | 'payment';
  voucherNumber: string;
  date: string;
  partyName: string;
  amount: number;
  description: string;
  currency: string;
  settings: AppSettings;
  language?: string;
}) {
  const { type, voucherNumber, date, partyName, amount, description, currency, settings, language = 'ar' } = options;
  const ar = language !== 'en';
  const title = type === 'receipt' ? (ar ? 'سند قبض' : 'Receipt Voucher') : (ar ? 'سند صرف' : 'Payment Voucher');

  const content = `
    <div class="voucher-box">
      <div class="voucher-title">${title}</div>
      
      <div class="voucher-row">
        <span><strong>${ar ? 'رقم السند:' : 'Voucher #:'}</strong> ${esc(voucherNumber)}</span>
        <span><strong>${ar ? 'التاريخ:' : 'Date:'}</strong> ${esc(date)}</span>
      </div>
      
      <div class="voucher-party">
        ${type === 'receipt' ? (ar ? 'استلمنا من:' : 'Received From:') : (ar ? 'صرفنا إلى:' : 'Paid To:')}
        <strong style="font-size: 14px; margin-right: 8px;">${esc(partyName)}</strong>
      </div>
      
      <div class="voucher-amount" style="color: ${type === 'receipt' ? '#22c55e' : '#ef4444'};">
        ${amount.toLocaleString()} ${esc(currency)}
      </div>
      ${ar ? `<div style="text-align: center; font-size: 10px; color: #666;">
        (${numberToArabicWords(amount, ar)} ${esc(currency)} فقط لا غير)
      </div>` : ''}
      
      <div style="margin-top: 8px;">
        <strong>${ar ? 'البيان:' : 'Description:'}</strong> ${esc(description)}
      </div>
    </div>
  `;

  printDocument({
    title,
    subtitle: voucherNumber,
    settings,
    content,
    showSignature: true,
    language,
  });
}

// طباعة فاتورة شراء (مضغوطة)
export function printPurchaseInvoice(options: {
  invoiceNumber: string;
  date: string;
  supplierName: string;
  supplierVatNumber?: string;
  items: { name: string; quantity: number; price: number; total: number }[];
  totalAmount: number;
  vat?: number;
  subtotal?: number;
  paymentMethod: string;
  currency: string;
  settings: AppSettings;
  notes?: string;
  language?: string;
}) {
  const {
    invoiceNumber, date, supplierName, supplierVatNumber, items, totalAmount,
    vat, subtotal, paymentMethod, currency, settings, notes, language = 'ar',
  } = options;
  const ar = language !== 'en';
  const inputVat = Number(vat ?? (options as any).purchase?.vat ?? 0);
  const itemsSum = items.reduce((s, item) => s + Number(item.total || 0), 0);
  const computedSubtotal = subtotal ?? (inputVat > 0 && totalAmount >= inputVat ? Number((totalAmount - inputVat).toFixed(2)) : itemsSum);

  const content = `
    <div style="display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; background: #f5f5f5; padding: 8px; border-radius: 4px; margin-bottom: 8px; font-size: 10px;">
      <span><strong>${ar ? 'فاتورة:' : 'Invoice:'}</strong> ${esc(invoiceNumber)}</span>
      <span><strong>${ar ? 'التاريخ:' : 'Date:'}</strong> ${esc(date)}</span>
      <span><strong>${ar ? 'المورد:' : 'Supplier:'}</strong> ${esc(supplierName)}</span>
      ${supplierVatNumber ? `<span><strong>${ar ? 'الرقم الضريبي للمورد:' : 'Supplier VAT ID:'}</strong> ${esc(supplierVatNumber)}</span>` : ''}
    </div>
    
    <table class="print-table">
      <thead>
        <tr>
          <th>#</th>
          <th>${ar ? 'الصنف' : 'Item'}</th>
          <th>${ar ? 'الكمية' : 'Qty'}</th>
          <th>${ar ? 'السعر' : 'Price'}</th>
          <th>${ar ? 'الإجمالي' : 'Total'}</th>
        </tr>
      </thead>
      <tbody>
        ${items.map((item, i) => `
          <tr>
            <td>${i + 1}</td>
            <td>${esc(item.name)}</td>
            <td>${esc(item.quantity)}</td>
            <td>${esc(item.price.toLocaleString())}</td>
            <td>${esc(item.total.toLocaleString())}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    
    <div class="print-summary">
      <div class="print-summary-row">
        <span>${ar ? 'المجموع قبل الضريبة' : 'Subtotal (Excl. VAT)'}</span>
        <span>${computedSubtotal.toLocaleString()} ${esc(currency)}</span>
      </div>
      <div class="print-summary-row">
        <span>${ar ? 'ضريبة القيمة المضافة (المدخلات)' : 'Input VAT'}</span>
        <span>${inputVat.toLocaleString()} ${esc(currency)}</span>
      </div>
      <div class="print-summary-row print-summary-total">
        <span>${ar ? 'الإجمالي النهائي' : 'Grand Total'}</span>
        <span>${totalAmount.toLocaleString()} ${esc(currency)}</span>
      </div>
      <div class="print-summary-row">
        <span>${ar ? 'طريقة الدفع' : 'Payment Method'}</span>
        <span>${paymentMethod === 'cash' ? (ar ? 'نقداً' : 'Cash') : paymentMethod === 'credit' ? (ar ? 'آجل' : 'Credit') : (ar ? 'تحويل' : 'Transfer')}</span>
      </div>
      ${notes ? `<div style="font-size: 9px; margin-top: 5px;"><strong>${ar ? 'ملاحظات:' : 'Notes:'}</strong> ${esc(notes)}</div>` : ''}
    </div>
  `;

  printDocument({
    title: ar ? 'فاتورة شراء' : 'Purchase Invoice',
    subtitle: invoiceNumber,
    settings,
    content,
    showSignature: true,
    language,
  });
}

// طباعة جدول بيانات
export function printTable(options: {
  title: string;
  subtitle?: string;
  settings: AppSettings;
  headers: string[];
  rows: (string | number)[][];
  summary?: { label: string; value: string | number }[];
  showSignature?: boolean;
  language?: string;
}) {
  const { headers, rows, summary, language = 'ar' } = options;
  const ar = language !== 'en';

  const tableHtml = `
    <table class="print-table">
      <thead>
        <tr>
          ${headers.map(h => `<th>${esc(h)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${rows.map(row => `
          <tr>
            ${row.map(cell => `<td>${esc(cell)}</td>`).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>
    
    ${summary ? `
      <div class="print-summary">
        ${summary.map(s => `
          <div class="print-summary-row ${(ar ? s.label.includes('إجمالي') : s.label.toLowerCase().includes('total')) ? 'print-summary-total' : ''}">
            <span>${esc(s.label)}</span>
            <span>${esc(s.value)}</span>
          </div>
        `).join('')}
      </div>
    ` : ''}
  `;

  printDocument({
    ...options,
    content: tableHtml,
    language,
  });
}

// ===================== طباعة الفاتورة الضريبية =====================

export interface TaxInvoiceA4Options {
  order: Order;
  settings: AppSettings;
  currency: string;
  language: string;
  qrValue: string;
  customer?: { name?: string; vatNumber?: string; address?: string };
}

export function buildTaxInvoiceA4Html(options: TaxInvoiceA4Options): string {
  const { order, settings, currency, language = 'ar', qrValue, customer } = options;
  const bilingual = language === 'en';
  const invoiceNo = (order as any).invoiceNumber || order.id;
  const isTaxInvoice = Boolean(customer?.vatNumber?.trim());
  const invoiceTitle = isTaxInvoice
    ? bi('فاتورة ضريبية', 'Tax Invoice', bilingual)
    : bi('فاتورة ضريبية مبسطة', 'Simplified Tax Invoice', bilingual);
  const created = new Date(order.createdAt);
  const qrSvg = renderQrSvg(qrValue, 110);
  const showEnSeller =
    bilingual &&
    Boolean(settings.restaurantNameEn?.trim()) &&
    settings.restaurantNameEn.trim() !== settings.restaurantNameAr.trim();
  const footerText =
    settings.receiptFooter ||
    formatBilingualName(settings.restaurantNameAr, settings.restaurantNameEn, bilingual);
  const dirCss = `body { direction: rtl; text-align: right; } .invoice-table th { text-align: right; }`;
  const orderTypeAr =
    order.type === 'dine-in' ? 'داخل المطعم' : order.type === 'takeaway' ? 'تيك أواي' : 'توصيل';
  const orderTypeEn =
    order.type === 'dine-in' ? 'Dine-in' : order.type === 'takeaway' ? 'Takeaway' : 'Delivery';
  const paymentText = bilingual
    ? `${paymentMethodLabel(order, true)} / ${paymentMethodLabel(order, false)}`
    : paymentMethodLabel(order, true);

  return `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>${esc(invoiceTitle)} ${((order as any).invoiceNumber ? esc((order as any).invoiceNumber) : `#${esc(order.id)}`)}</title>
      <style>${a4InvoiceStyles} ${dirCss} .invoice-qr svg { display: inline-block; }</style>
    </head>
    <body>
      <div class="invoice-header">
        <div class="invoice-logo">
          <h1>${esc(settings.restaurantNameAr)}</h1>
          ${showEnSeller ? `<p style="font-weight: bold;">${esc(settings.restaurantNameEn)}</p>` : ''}
          <p>${esc(settings.branchNameAr)}</p>
          <p>${bi('الرقم الضريبي', 'VAT ID', bilingual)}: ${esc(settings.taxId)}</p>
          <p>${esc(settings.addressAr)}</p>
          <p>${bi('هاتف', 'Phone', bilingual)}: ${esc(settings.phone)}</p>
        </div>
        <div class="invoice-title">${esc(invoiceTitle)}</div>
      </div>
      
      <div class="invoice-info">
        <div class="invoice-info-group">
          <h4>${bi('معلومات الفاتورة', 'Invoice Details', bilingual)}</h4>
          <p>${bi('رقم الفاتورة', 'Invoice #', bilingual)}: ${((order as any).invoiceNumber ? esc((order as any).invoiceNumber) : `#${esc(order.id)}`)}</p>
          ${order.orderNumber ? `<p>${bi('رقم الطلب', 'Order #', bilingual)}: ${esc(orderDisplayLabel(order))}</p>` : ''}
          <p>${bi('التاريخ', 'Date', bilingual)}: ${formatDate(created, 'ar')}</p>
          <p>${bi('الوقت', 'Time', bilingual)}: ${formatTime(created, 'ar')}</p>
        </div>
        <div class="invoice-info-group">
          <h4>${bi('معلومات إضافية', 'Additional Info', bilingual)}</h4>
          <p>${bi('نوع الخدمة', 'Order Type', bilingual)}: ${bi(orderTypeAr, orderTypeEn, bilingual)}</p>
          <p>${bi('طريقة الدفع', 'Payment', bilingual)}: ${paymentText}</p>
          <p>${bi('الموظف', 'Cashier', bilingual)}: ${esc(order.performedBy?.name || bi('غير محدد', 'Unspecified', bilingual))}</p>
        </div>
        ${(isTaxInvoice || customer?.name) ? `
          <div class="invoice-info-group" style="grid-column: 1 / -1; border-top: 1px solid #e5e5e5; padding-top: 10px;">
            <h4>${bi('بيانات المشتري', 'Buyer Details', bilingual)}</h4>
            ${customer?.name ? `<p>${bi('الاسم', 'Name', bilingual)}: ${esc(customer.name)}</p>` : ''}
            ${customer?.vatNumber ? `<p>${bi('الرقم الضريبي للمشتري', 'Buyer VAT ID', bilingual)}: ${esc(customer.vatNumber)}</p>` : ''}
            ${customer?.address ? `<p>${bi('العنوان', 'Address', bilingual)}: ${esc(customer.address)}</p>` : ''}
          </div>
        ` : ''}
      </div>
      
      <table class="invoice-table">
        <thead>
          <tr>
            <th>#</th>
            <th>${bi('الصنف', 'Item', bilingual)}</th>
            <th>${bi('الكمية', 'Qty', bilingual)}</th>
            <th>${bi('السعر', 'Price', bilingual)}</th>
            <th>${bi('الإجمالي', 'Total', bilingual)}</th>
          </tr>
        </thead>
        <tbody>
          ${order.items.map((item: any, i: number) => `
            <tr>
              <td>${i + 1}</td>
              <td>${esc(formatBilingualName(item.nameAr, item.nameEn, bilingual))}${item.selectedVariant ? ` (${esc(formatBilingualName(item.selectedVariant.nameAr, item.selectedVariant.nameEn, bilingual))})` : ''}${item.selectedAddons?.length ? ` + ${esc(item.selectedAddons.map((a: any) => formatBilingualName(a.nameAr, a.nameEn, bilingual)).join('، '))}` : ''}</td>
              <td>${esc(item.quantity)}</td>
              <td>${item.totalItemPrice.toFixed(2)}</td>
              <td>${lineTotal(item.totalItemPrice, item.quantity).toFixed(2)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      
      <div class="invoice-totals">
        <div class="invoice-total-row">
          <span>${bi('المجموع الفرعي', 'Subtotal', bilingual)}:</span>
          <span>${order.subtotal.toFixed(2)} ${esc(currency)}</span>
        </div>
        ${order.serviceCharge > 0 ? `
          <div class="invoice-total-row">
            <span>${bi('رسوم الخدمة', 'Service Charge', bilingual)}:</span>
            <span>${order.serviceCharge.toFixed(2)} ${esc(currency)}</span>
          </div>
        ` : ''}
        <div class="invoice-total-row">
          <span>${bi('ضريبة القيمة المضافة', 'VAT', bilingual)} (${Number((settings.taxRate * 100).toFixed(2))}%):</span>
          <span>${order.tax.toFixed(2)} ${esc(currency)}</span>
        </div>
        ${order.discount > 0 ? `
          <div class="invoice-total-row">
            <span>${bi('الخصم', 'Discount', bilingual)}:</span>
            <span>-${order.discount.toFixed(2)} ${esc(currency)}</span>
          </div>
        ` : ''}
        <div class="invoice-total-row invoice-grand-total">
          <span>${bi('الإجمالي النهائي', 'Grand Total', bilingual)}:</span>
          <span>${order.total.toFixed(2)} ${esc(currency)}</span>
        </div>
      </div>
      
      <div class="invoice-footer">
        ${qrSvg ? `<div class="invoice-qr">${qrSvg}</div>` : ''}
        <div class="invoice-thanks">${bi('شكراً لزيارتكم ✨', 'Thank you for visiting ✨', bilingual)}</div>
        <div class="invoice-powered">${esc(footerText)} © ${new Date().getFullYear()}</div>
      </div>
      
    </body>
    </html>
  `;
}

// طباعة فاتورة ضريبية A4
export function printTaxInvoiceA4(options: TaxInvoiceA4Options) {
  const bilingual = (options.language || 'ar') === 'en';
  const invoiceNo = (options.order as any).invoiceNumber || options.order.id;
  const isTaxInvoice = Boolean(options.customer?.vatNumber?.trim());
  const invoiceTitle = isTaxInvoice
    ? bi('فاتورة ضريبية', 'Tax Invoice', bilingual)
    : bi('فاتورة ضريبية مبسطة', 'Simplified Tax Invoice', bilingual);
  const html = buildTaxInvoiceA4Html(options);
  presentDocument(html, `${invoiceTitle} #${esc(invoiceNo)}`, 'a4');
}

export interface ThermalReceiptOptions {
  order: Order;
  settings: AppSettings;
  currency: string;
  language: string;
  qrValue: string;
  customer?: { name?: string; vatNumber?: string; address?: string };
}

export function buildThermalReceiptHtml(options: ThermalReceiptOptions): string {
  const { order, settings, currency, language = 'ar', qrValue, customer } = options;
  const bilingual = language === 'en';
  const invoiceNo = (order as any).invoiceNumber || order.id;
  const isTaxInvoice = Boolean(customer?.vatNumber?.trim());
  const invoiceTitle = isTaxInvoice
    ? bi('فاتورة ضريبية', 'Tax Invoice', bilingual)
    : bi('فاتورة ضريبية مبسطة', 'Simplified Tax Invoice', bilingual);
  const created = new Date(order.createdAt);
  const qrSvg = renderQrSvg(qrValue, 110);
  const showEnSeller =
    bilingual &&
    Boolean(settings.restaurantNameEn?.trim()) &&
    settings.restaurantNameEn.trim() !== settings.restaurantNameAr.trim();
  const footerText =
    settings.receiptFooter ||
    formatBilingualName(settings.restaurantNameAr, settings.restaurantNameEn, bilingual);
  const dirCss = `body { direction: rtl; text-align: right; }`;
  const paymentText = bilingual
    ? `${paymentMethodLabel(order, true)} / ${paymentMethodLabel(order, false)}`
    : paymentMethodLabel(order, true);

  return `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>${esc(invoiceTitle)} ${((order as any).invoiceNumber ? esc((order as any).invoiceNumber) : `#${esc(order.id)}`)}</title>
      <style>${thermalReceiptStyles} ${dirCss} .receipt-qr svg { display: inline-block; }</style>
    </head>
    <body>
      <div class="receipt">
        <div class="receipt-header">
          <h1>${esc(settings.restaurantNameAr)}</h1>
          ${showEnSeller ? `<p style="font-weight: bold;">${esc(settings.restaurantNameEn)}</p>` : ''}
          <p>${esc(settings.branchNameAr)}</p>
          <p style="font-weight: bold; margin-top: 2px;">${esc(invoiceTitle)}</p>
          <p>${bi('الرقم الضريبي', 'VAT ID', bilingual)}: ${esc(settings.taxId)}</p>
          <p>${esc(settings.phone)}</p>
        </div>
        
        <div class="receipt-info">
          <div class="receipt-info-row">
            <span>${bi('رقم الفاتورة', 'Invoice #', bilingual)}:</span>
            <span style="font-weight: bold; font-size: 12px;">${((order as any).invoiceNumber ? esc((order as any).invoiceNumber) : `#${esc(order.id)}`)}</span>
          </div>
          <div class="receipt-info-row">
            <span>${bi('التاريخ', 'Date', bilingual)}:</span>
            <span>${formatDate(created, 'ar')}</span>
          </div>
          <div class="receipt-info-row">
            <span>${bi('الوقت', 'Time', bilingual)}:</span>
            <span>${formatTime(created, 'ar', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div class="receipt-info-row">
            <span>${bi('طريقة الدفع', 'Payment', bilingual)}:</span>
            <span>${paymentText}</span>
          </div>
          <div class="receipt-info-row">
            <span>${bi('الكاشير', 'Cashier', bilingual)}:</span>
            <span>${esc(order.performedBy?.name || '-')}</span>
          </div>
        </div>
        
        <div class="receipt-items">
          ${order.items.map((item: any) => `
            <div class="receipt-item">
              <span>${esc(formatBilingualName(item.nameAr, item.nameEn, bilingual))}${item.selectedVariant ? ` (${esc(formatBilingualName(item.selectedVariant.nameAr, item.selectedVariant.nameEn, bilingual))})` : ''}${item.selectedAddons?.length ? ` + ${esc(item.selectedAddons.map((a: any) => formatBilingualName(a.nameAr, a.nameEn, bilingual)).join('، '))}` : ''} x${esc(item.quantity)}</span>
              <span>${lineTotal(item.totalItemPrice, item.quantity).toFixed(2)}</span>
            </div>
          `).join('')}
        </div>
        
        <div class="receipt-totals">
          ${order.discount > 0 ? `
            <div class="receipt-total-row">
              <span>${bi('الخصم', 'Discount', bilingual)}${order.promotions?.length ? ` (${order.promotions.map((p) => esc(p.name)).join('، ')})` : ''}:</span>
              <span>-${order.discount.toFixed(2)}</span>
            </div>
          ` : ''}
          <div class="receipt-total-row">
            <span>${bi('المجموع الفرعي', 'Subtotal', bilingual)}:</span>
            <span>${order.subtotal.toFixed(2)}</span>
          </div>
          ${order.serviceCharge > 0 ? `
            <div class="receipt-total-row">
              <span>${bi('رسوم الخدمة', 'Service', bilingual)}:</span>
              <span>${order.serviceCharge.toFixed(2)}</span>
            </div>
          ` : ''}
          <div class="receipt-total-row">
            <span>${bi('ضريبة القيمة المضافة', 'VAT', bilingual)}:</span>
            <span>${order.tax.toFixed(2)}</span>
          </div>
        </div>
        
        <div class="receipt-grand-total">
          ${bi('الإجمالي النهائي', 'Grand Total', bilingual)}: ${order.total.toFixed(2)} ${esc(currency)}
        </div>

        ${qrSvg ? `<div class="receipt-qr">${qrSvg}</div>` : ''}
        
        <div class="receipt-footer">
          <p>${bi('شكراً لزيارتكم', 'Thank you for visiting', bilingual)}</p>
          <p>${esc(footerText)}</p>
        </div>
      </div>
      
    </body>
    </html>
  `;
}

// طباعة فاتورة حرارية (80mm)
export function printThermalReceipt(options: ThermalReceiptOptions) {
  const bilingual = (options.language || 'ar') === 'en';
  const invoiceNo = (options.order as any).invoiceNumber || options.order.id;
  const isTaxInvoice = Boolean(options.customer?.vatNumber?.trim());
  const invoiceTitle = isTaxInvoice
    ? bi('فاتورة ضريبية', 'Tax Invoice', bilingual)
    : bi('فاتورة ضريبية مبسطة', 'Simplified Tax Invoice', bilingual);
  const html = buildThermalReceiptHtml(options);
  presentDocument(html, `${invoiceTitle} #${esc(invoiceNo)}`, 'thermal');
}

// طباعة تقرير إغلاق الوردية (80mm Z-Report)
export function printShiftZReport(options: {
  shift: Shift;
  settings: AppSettings;
  currency: string;
  language: string;
}) {
  const { shift, settings, currency, language = 'ar' } = options;
  const ar = language !== 'en';
  const dir = ar ? 'rtl' : 'ltr';
  const expectedCash = shift.expectedBalance ?? (
    (shift.startBalance ?? 0) +
    (shift.cashSales ?? 0) +
    (shift.cashReceipts ?? 0) -
    (shift.cashRefunds ?? 0) -
    (shift.cashExpenses ?? 0)
  );
  const actualCounted = shift.endBalance;
  const variance = shift.variance ?? (actualCounted !== undefined ? actualCounted - expectedCash : undefined);
  const footerText = settings.receiptFooter || (ar ? settings.restaurantNameAr : (settings.restaurantNameEn || settings.restaurantNameAr));
  const dirCss = `body { direction: ${dir}; text-align: ${ar ? 'right' : 'left'}; }`;

  const html = `
    <!DOCTYPE html>
    <html lang="${ar ? 'ar' : 'en'}" dir="${dir}">
    <head>
      <meta charset="UTF-8">
      <title>${ar ? 'تقرير إغلاق الوردية' : 'Shift Z-Report'} #${esc(shift.id)}</title>
      <style>${thermalReceiptStyles} ${dirCss}</style>
    </head>
    <body>
      <div class="receipt">
        <div class="receipt-header">
          <h1>${ar ? `${esc(settings.restaurantNameAr)}` : `${esc(settings.restaurantNameEn || settings.restaurantNameAr)}`}</h1>
          <p>${esc(settings.branchNameAr)}</p>
          <p style="font-weight: bold; font-size: 11px; margin-top: 3px;">${ar ? 'تقرير إغلاق الوردية (Z-Report)' : 'Shift Closing Report (Z-Report)'}</p>
        </div>

        <div class="receipt-info">
          <div class="receipt-info-row">
            <span>${ar ? 'رقم الوردية:' : 'Shift #:'}</span>
            <span>#${esc(shift.id)}</span>
          </div>
          <div class="receipt-info-row">
            <span>${ar ? 'الكاشير:' : 'Cashier:'}</span>
            <span>${esc(shift.userName)}</span>
          </div>
          <div class="receipt-info-row">
            <span>${ar ? 'وقت الفتح:' : 'Opened:'}</span>
            <span>${formatDateTime(shift.startTime, language)}</span>
          </div>
          <div class="receipt-info-row">
            <span>${ar ? 'وقت الإغلاق:' : 'Closed:'}</span>
            <span>${shift.endTime ? formatDateTime(shift.endTime, language) : (ar ? 'مفتوحة' : 'Open')}</span>
          </div>
        </div>

        <div class="receipt-totals">
          <div class="receipt-total-row">
            <span>${ar ? 'العهدة الافتتاحية:' : 'Opening Balance:'}</span>
            <span>${(shift.startBalance ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>${ar ? 'مبيعات نقدية:' : 'Cash Sales:'}</span>
            <span>${(shift.cashSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>${ar ? 'مبيعات بطاقة:' : 'Card Sales:'}</span>
            <span>${(shift.cardSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>${ar ? 'مبيعات آجلة:' : 'Credit Sales:'}</span>
            <span>${(shift.creditSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row" style="font-weight: bold; border-top: 1px dashed #000; padding-top: 3px;">
            <span>${ar ? 'إجمالي المبيعات:' : 'Total Sales:'}</span>
            <span>${(shift.totalSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>${ar ? 'مرتجعات نقدية:' : 'Cash Refunds:'}</span>
            <span>-${(shift.cashRefunds ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>${ar ? 'مقبوضات نقدية:' : 'Cash Receipts:'}</span>
            <span>+${(shift.cashReceipts ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>${ar ? 'مصروفات نقدية:' : 'Cash Expenses:'}</span>
            <span>-${(shift.cashExpenses ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
        </div>

        <div class="receipt-totals" style="border-top: 1px dashed #000; padding-top: 5px;">
          <div class="receipt-total-row" style="font-weight: bold;">
            <span>${ar ? 'النقد المتوقع:' : 'Expected Cash:'}</span>
            <span>${expectedCash.toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>${ar ? 'النقد المعدود فعلياً:' : 'Actual Counted:'}</span>
            <span>${actualCounted !== undefined ? `${actualCounted.toFixed(2)} ${esc(currency)}` : '-'}</span>
          </div>
          <div class="receipt-total-row" style="font-weight: bold;">
            <span>${ar ? 'الفرق (العجز / الزيادة):' : 'Variance:'}</span>
            <span>${variance !== undefined ? `${variance.toFixed(2)} ${esc(currency)}` : '-'}</span>
          </div>
        </div>

        <div class="receipt-footer">
          <p>${esc(footerText)}</p>
        </div>
      </div>
    </body>
    </html>
  `;

  presentDocument(html, `${ar ? 'تقرير وردية' : 'Shift Report'} #${esc(shift.id)}`, 'thermal');
}

// طباعة تقرير مخزون
export function printInventoryReport(options: {
  items: { name: string; quantity: number; unit: string; value: number }[];
  totalValue: number;
  currency: string;
  settings: AppSettings;
  language?: string;
}) {
  const { items, totalValue, currency, settings, language = 'ar' } = options;
  const ar = language !== 'en';

  printTable({
    title: ar ? 'تقرير جرد المخزون' : 'Inventory Valuation Report',
    subtitle: formatDate(new Date(), language),
    settings,
    headers: ['#', ar ? 'الصنف' : 'Item', ar ? 'الكمية' : 'Qty', ar ? 'الوحدة' : 'Unit', ar ? 'القيمة' : 'Value'],
    rows: items.map((item, i) => [
      i + 1,
      item.name,
      item.quantity,
      item.unit,
      `${item.value.toLocaleString()} ${esc(currency)}`
    ]),
    summary: [
      { label: ar ? 'عدد الأصناف' : 'Items Count', value: items.length },
      { label: ar ? 'إجمالي قيمة المخزون' : 'Total Inventory Value', value: `${totalValue.toLocaleString()} ${esc(currency)}` }
    ],
    showSignature: true,
    language,
  });
}

// طباعة تقرير مالي
export function printFinancialReport(options: {
  title: string;
  dateFrom: string;
  dateTo: string;
  income: { label: string; value: number }[];
  expenses: { label: string; value: number }[];
  currency: string;
  settings: AppSettings;
  language?: string;
}) {
  const { title, dateFrom, dateTo, income, expenses, currency, settings, language = 'ar' } = options;
  const ar = language !== 'en';

  const totalIncome = income.reduce((sum, i) => sum + i.value, 0);
  const totalExpenses = expenses.reduce((sum, e) => sum + e.value, 0);
  const netProfit = totalIncome - totalExpenses;

  const content = `
    <div style="text-align: center; padding: 6px; background: #f5f5f5; border-radius: 4px; margin-bottom: 8px; font-size: 10px;">
      <strong>${ar ? 'الفترة:' : 'Period:'} ${esc(dateFrom)} - ${esc(dateTo)}</strong>
    </div>
    
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px;">
      <div>
        <h4 style="color: #22c55e; border-bottom: 1px solid #22c55e; padding-bottom: 4px; font-size: 11px;">${ar ? 'الإيرادات' : 'Revenue'}</h4>
        ${income.map(i => `
          <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 10px; border-bottom: 1px solid #eee;">
            <span>${esc(i.label)}</span>
            <span style="color: #22c55e; font-weight: bold;">${i.value.toLocaleString()}</span>
          </div>
        `).join('')}
        <div style="display: flex; justify-content: space-between; padding: 6px 0; border-top: 1px solid #22c55e; margin-top: 4px; font-weight: bold; font-size: 11px;">
          <span>${ar ? 'الإجمالي' : 'Total'}</span>
          <span style="color: #22c55e;">${totalIncome.toLocaleString()}</span>
        </div>
      </div>
      
      <div>
        <h4 style="color: #ef4444; border-bottom: 1px solid #ef4444; padding-bottom: 4px; font-size: 11px;">${ar ? 'المصروفات' : 'Expenses'}</h4>
        ${expenses.map(e => `
          <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 10px; border-bottom: 1px solid #eee;">
            <span>${esc(e.label)}</span>
            <span style="color: #ef4444; font-weight: bold;">${e.value.toLocaleString()}</span>
          </div>
        `).join('')}
        <div style="display: flex; justify-content: space-between; padding: 6px 0; border-top: 1px solid #ef4444; margin-top: 4px; font-weight: bold; font-size: 11px;">
          <span>${ar ? 'الإجمالي' : 'Total'}</span>
          <span style="color: #ef4444;">${totalExpenses.toLocaleString()}</span>
        </div>
      </div>
    </div>
    
    <div class="print-summary" style="margin-top: 12px; text-align: center;">
      <h3 style="margin: 0; font-size: 14px; color: ${netProfit >= 0 ? '#22c55e' : '#ef4444'};">
        ${ar ? `صافي ${netProfit >= 0 ? 'الربح' : 'الخسارة'}:` : `Net ${netProfit >= 0 ? 'Profit' : 'Loss'}:`} ${Math.abs(netProfit).toLocaleString()} ${esc(currency)}
      </h3>
    </div>
  `;

  printDocument({
    title,
    settings,
    content,
    showSignature: true,
    language,
  });
}

// طباعة كشف حساب
export function printAccountStatement(options: {
  accountName: string;
  accountType: 'customer' | 'supplier';
  dateFrom: string;
  dateTo: string;
  openingBalance: number;
  transactions: { date: string; description: string; debit: number; credit: number; balance: number }[];
  closingBalance: number;
  currency: string;
  settings: AppSettings;
  language?: string;
}) {
  const { accountName, accountType, dateFrom, dateTo, openingBalance, transactions, closingBalance, currency, settings, language = 'ar' } = options;
  const ar = language !== 'en';

  const content = `
    <div style="background: #f5f5f5; padding: 8px; border-radius: 4px; margin-bottom: 8px; font-size: 10px;">
      <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
        <span><strong>${accountType === 'customer' ? (ar ? 'العميل' : 'Customer') : (ar ? 'المورد' : 'Supplier')}:</strong> ${esc(accountName)}</span>
        <span><strong>${ar ? 'الفترة:' : 'Period:'}</strong> ${esc(dateFrom)} - ${esc(dateTo)}</span>
      </div>
      <div><strong>${ar ? 'الرصيد الافتتاحي:' : 'Opening Balance:'}</strong> ${openingBalance.toLocaleString()} ${esc(currency)}</div>
    </div>
    
    <table class="print-table">
      <thead>
        <tr>
          <th>${ar ? 'التاريخ' : 'Date'}</th>
          <th>${ar ? 'البيان' : 'Description'}</th>
          <th>${ar ? 'مدين' : 'Debit'}</th>
          <th>${ar ? 'دائن' : 'Credit'}</th>
          <th>${ar ? 'الرصيد' : 'Balance'}</th>
        </tr>
      </thead>
      <tbody>
        ${transactions.map(t => `
          <tr>
            <td>${esc(t.date)}</td>
            <td>${esc(t.description)}</td>
            <td style="color: #ef4444;">${t.debit > 0 ? t.debit.toLocaleString() : '-'}</td>
            <td style="color: #22c55e;">${t.credit > 0 ? t.credit.toLocaleString() : '-'}</td>
            <td style="font-weight: bold;">${t.balance.toLocaleString()}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    
    <div class="print-summary">
      <div class="print-summary-row print-summary-total">
        <span>${ar ? 'الرصيد الختامي' : 'Closing Balance'}</span>
        <span style="color: ${closingBalance >= 0 ? '#22c55e' : '#ef4444'};">${closingBalance.toLocaleString()} ${esc(currency)}</span>
      </div>
    </div>
  `;

  printDocument({
    title: ar ? `كشف حساب ${accountType === 'customer' ? 'عميل' : 'مورد'}` : `${accountType === 'customer' ? 'Customer' : 'Supplier'} Statement`,
    subtitle: accountName,
    settings,
    content,
    showSignature: true,
    language,
  });
}

// تحويل الأرقام إلى كلمات عربية (تفقيط يدعم المئات والآلاف والملايين والهللات)
function chunkToArabic(n: number, ar = true): string {
  const ones = ar ? ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'] : [];
  const tens = ar ? ['', 'عشرة', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'] : [];
  const hundreds = ar ? ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'] : [];

  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) parts.push(hundreds[h]);
  if (rem > 0) {
    if (rem < 20) {
      parts.push(ones[rem]);
    } else {
      const u = rem % 10;
      const t = Math.floor(rem / 10);
      if (u > 0) parts.push(ar ? `${ones[u]} و${tens[t]}` : '');
      else parts.push(tens[t]);
    }
  }
  return parts.join(ar ? ' و' : ' ');
}

function integerToArabicWords(whole: number, ar = true): string {
  if (whole === 0) return ar ? 'صفر' : '0';
  const parts: string[] = [];

  const millions = Math.floor(whole / 1_000_000);
  const thousands = Math.floor((whole % 1_000_000) / 1_000);
  const rest = whole % 1_000;

  if (millions > 0) {
    if (millions === 1) parts.push(ar ? 'مليون' : '');
    else if (millions === 2) parts.push(ar ? 'مليونان' : '');
    else if (millions <= 10) parts.push(ar ? `${chunkToArabic(millions, ar)} ملايين` : '');
    else parts.push(ar ? `${chunkToArabic(millions, ar)} مليوناً` : '');
  }

  if (thousands > 0) {
    if (thousands === 1) parts.push(ar ? 'ألف' : '');
    else if (thousands === 2) parts.push(ar ? 'ألفان' : '');
    else if (thousands <= 10) parts.push(ar ? `${chunkToArabic(thousands, ar)} آلاف` : '');
    else parts.push(ar ? `${chunkToArabic(thousands, ar)} ألفاً` : '');
  }

  if (rest > 0) {
    parts.push(chunkToArabic(rest, ar));
  }

  return parts.join(ar ? ' و' : ' ');
}

function numberToArabicWords(num: number, ar = true): string {
  if (!Number.isFinite(num)) return ar ? 'صفر' : '0';
  const negative = num < 0;
  const abs = Math.abs(num);
  let whole = Math.floor(abs);
  let halalas = Math.round((abs - whole) * 100);
  if (halalas >= 100) {
    whole += 1;
    halalas = 0;
  }

  const wholeWords = integerToArabicWords(whole, ar);
  let result = wholeWords;
  if (halalas > 0) {
    const halalaWords =
      halalas === 1 ? (ar ? 'هللة واحدة' : '') :
      halalas === 2 ? (ar ? 'هللتان' : '') :
      halalas <= 10 ? (ar ? `${chunkToArabic(halalas, ar)} هللات` : '') :
      (ar ? `${chunkToArabic(halalas, ar)} هللة` : '');
    result = whole > 0 ? (ar ? `${wholeWords} و${halalaWords}` : '') : halalaWords;
  }
  return negative && (whole > 0 || halalas > 0) ? (ar ? `سالب ${result}` : '') : result;
}

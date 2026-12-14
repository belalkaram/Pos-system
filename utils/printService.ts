// خدمة الطباعة الشاملة
// Print Service - يوفر وظائف طباعة متنوعة لجميع أنواع التقارير والمستندات

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import { AppSettings, Order, Shift } from '../types';
import { escapeHtml as esc } from '../security/escapeHtml';
import { presentDocument } from './documentViewer';
import { lineTotal } from '../services/totals';

function renderQrSvg(qrValue: string, size: number): string {
  if (!qrValue || !qrValue.trim()) return '';
  try {
    return renderToStaticMarkup(React.createElement(QRCodeSVG, { value: qrValue, size, level: 'M' }));
  } catch {
    return '';
  }
}

function paymentMethodLabel(order: Order): string {
  const method = order.paymentMethod as string;
  if (method === 'cash') return 'نقداً';
  if (method === 'card') return 'بطاقة';
  if (method === 'credit') return 'آجل';
  if (method === 'split') {
    const sp = (order as any).splitPayment as { cash?: number; card?: number } | undefined;
    const cash = sp?.cash ?? (order as any).cashAmount;
    const card = sp?.card ?? (order as any).cardAmount;
    if (cash !== undefined || card !== undefined) {
      return `نقدي + بطاقة (نقدي: ${Number(cash ?? 0).toFixed(2)} | بطاقة: ${Number(card ?? 0).toFixed(2)})`;
    }
    return 'نقدي + بطاقة';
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
}

// دالة الطباعة الرئيسية (مضغوطة)
export function printDocument(options: PrintOptions) {
  const { title, subtitle, settings, content, showSignature = false, footerNote } = options;

  const html = `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${esc(title)}</title>
      <style>${compactPrintStyles}</style>
    </head>
    <body>
      <div class="print-container">
        <div class="print-header">
          <h1>${esc(settings.restaurantNameAr)}</h1>
          <h2>${esc(settings.branchNameAr)}</h2>
          <p>الرقم الضريبي: ${esc(settings.taxId)} | هاتف: ${esc(settings.phone)}</p>
          <p>${esc(settings.addressAr)}</p>
        </div>
        
        <div class="print-info">
          <span><strong>${esc(title)}</strong>${subtitle ? ` - ${esc(subtitle)}` : ''}</span>
          <span>تاريخ الطباعة: ${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        
        ${content}
        
        ${showSignature ? `
          <div class="signature-area">
            <div class="signature-box"><div class="signature-line">المدير</div></div>
            <div class="signature-box"><div class="signature-line">المحاسب</div></div>
            <div class="signature-box"><div class="signature-line">المستلم</div></div>
          </div>
        ` : ''}
        
        <div class="print-footer">
          <p>${esc(footerNote || settings.receiptFooter || settings.restaurantNameAr)} © ${new Date().getFullYear()}</p>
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
}) {
  const { type, voucherNumber, date, partyName, amount, description, currency, settings } = options;

  const content = `
    <div class="voucher-box">
      <div class="voucher-title">${type === 'receipt' ? 'سند قبض' : 'سند صرف'}</div>
      
      <div class="voucher-row">
        <span><strong>رقم السند:</strong> ${esc(voucherNumber)}</span>
        <span><strong>التاريخ:</strong> ${esc(date)}</span>
      </div>
      
      <div class="voucher-party">
        ${type === 'receipt' ? 'استلمنا من:' : 'صرفنا إلى:'}
        <strong style="font-size: 14px; margin-right: 8px;">${esc(partyName)}</strong>
      </div>
      
      <div class="voucher-amount" style="color: ${type === 'receipt' ? '#22c55e' : '#ef4444'};">
        ${amount.toLocaleString()} ${esc(currency)}
      </div>
      <div style="text-align: center; font-size: 10px; color: #666;">
        (${numberToArabicWords(amount)} ${esc(currency)} فقط لا غير)
      </div>
      
      <div style="margin-top: 8px;">
        <strong>البيان:</strong> ${esc(description)}
      </div>
    </div>
  `;

  printDocument({
    title: type === 'receipt' ? 'سند قبض' : 'سند صرف',
    subtitle: voucherNumber,
    settings,
    content,
    showSignature: true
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
}) {
  const {
    invoiceNumber, date, supplierName, supplierVatNumber, items, totalAmount,
    vat, subtotal, paymentMethod, currency, settings, notes,
  } = options;
  const inputVat = Number(vat ?? (options as any).purchase?.vat ?? 0);
  const itemsSum = items.reduce((s, item) => s + Number(item.total || 0), 0);
  const computedSubtotal = subtotal ?? (inputVat > 0 && totalAmount >= inputVat ? Number((totalAmount - inputVat).toFixed(2)) : itemsSum);

  const content = `
    <div style="display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; background: #f5f5f5; padding: 8px; border-radius: 4px; margin-bottom: 8px; font-size: 10px;">
      <span><strong>فاتورة:</strong> ${esc(invoiceNumber)}</span>
      <span><strong>التاريخ:</strong> ${esc(date)}</span>
      <span><strong>المورد:</strong> ${esc(supplierName)}</span>
      ${supplierVatNumber ? `<span><strong>الرقم الضريبي للمورد:</strong> ${esc(supplierVatNumber)}</span>` : ''}
    </div>
    
    <table class="print-table">
      <thead>
        <tr>
          <th>#</th>
          <th>الصنف</th>
          <th>الكمية</th>
          <th>السعر</th>
          <th>الإجمالي</th>
        </tr>
      </thead>
      <tbody>
        ${items.map((item, i) => `
          <tr>
            <td>${i + 1}</td>
            <td>${esc(item.name)}</td>
            <td>${item.quantity}</td>
            <td>${item.price.toLocaleString()}</td>
            <td>${item.total.toLocaleString()}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    
    <div class="print-summary">
      <div class="print-summary-row">
        <span>المجموع قبل الضريبة</span>
        <span>${computedSubtotal.toLocaleString()} ${esc(currency)}</span>
      </div>
      <div class="print-summary-row">
        <span>ضريبة القيمة المضافة (المدخلات)</span>
        <span>${inputVat.toLocaleString()} ${esc(currency)}</span>
      </div>
      <div class="print-summary-row print-summary-total">
        <span>الإجمالي النهائي</span>
        <span>${totalAmount.toLocaleString()} ${esc(currency)}</span>
      </div>
      <div class="print-summary-row">
        <span>طريقة الدفع</span>
        <span>${paymentMethod === 'cash' ? 'نقداً' : paymentMethod === 'credit' ? 'آجل' : 'تحويل'}</span>
      </div>
      ${notes ? `<div style="font-size: 9px; margin-top: 5px;"><strong>ملاحظات:</strong> ${esc(notes)}</div>` : ''}
    </div>
  `;

  printDocument({
    title: 'فاتورة شراء',
    subtitle: invoiceNumber,
    settings,
    content,
    showSignature: true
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
}) {
  const { headers, rows, summary } = options;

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
          <div class="print-summary-row ${s.label.includes('إجمالي') ? 'print-summary-total' : ''}">
            <span>${esc(s.label)}</span>
            <span>${esc(s.value)}</span>
          </div>
        `).join('')}
      </div>
    ` : ''}
  `;

  printDocument({
    ...options,
    content: tableHtml
  });
}

// ===================== طباعة الفاتورة الضريبية =====================

// طباعة فاتورة ضريبية A4
export function printTaxInvoiceA4(options: {
  order: Order;
  settings: AppSettings;
  currency: string;
  language: string;
  qrValue: string;
  customer?: { name?: string; vatNumber?: string; address?: string };
}) {
  const { order, settings, currency, language, qrValue, customer } = options;
  const invoiceNo = (order as any).invoiceNumber || order.id;
  const isTaxInvoice = Boolean(customer?.vatNumber?.trim());
  const invoiceTitle = isTaxInvoice ? 'فاتورة ضريبية' : 'فاتورة ضريبية مبسطة';
  const locale = language === 'ar' ? 'ar-SA' : 'en-US';
  const created = new Date(order.createdAt);
  const qrSvg = renderQrSvg(qrValue, 110);
  const footerText = settings.receiptFooter || settings.restaurantNameAr;

  const html = `
    <!DOCTYPE html>
    <html lang="${language === 'en' ? 'en' : 'ar'}" dir="${language === 'en' ? 'ltr' : 'rtl'}">
    <head>
      <meta charset="UTF-8">
      <title>${esc(invoiceTitle)} #${esc(invoiceNo)}</title>
      <style>${a4InvoiceStyles} .invoice-qr svg { display: inline-block; }</style>
    </head>
    <body>
      <div class="invoice-header">
        <div class="invoice-logo">
          <h1>${esc(settings.restaurantNameAr)}</h1>
          <p>${esc(settings.branchNameAr)}</p>
          <p>الرقم الضريبي: ${esc(settings.taxId)}</p>
          <p>${esc(settings.addressAr)}</p>
          <p>هاتف: ${esc(settings.phone)}</p>
        </div>
        <div class="invoice-title">${esc(invoiceTitle)}</div>
      </div>
      
      <div class="invoice-info">
        <div class="invoice-info-group">
          <h4>معلومات الفاتورة</h4>
          <p>رقم الفاتورة: #${esc(invoiceNo)}</p>
          ${invoiceNo !== order.id ? `<p>رقم الطلب: #${esc(order.id)}</p>` : ''}
          <p>التاريخ: ${created.toLocaleDateString(locale)}</p>
          <p>الوقت: ${created.toLocaleTimeString(locale)}</p>
        </div>
        <div class="invoice-info-group">
          <h4>معلومات إضافية</h4>
          <p>نوع الخدمة: ${order.type === 'dine-in' ? 'داخل المطعم' : order.type === 'takeaway' ? 'تيك أواي' : 'توصيل'}</p>
          <p>طريقة الدفع: ${paymentMethodLabel(order)}</p>
          <p>الموظف: ${esc(order.performedBy?.name || 'غير محدد')}</p>
        </div>
        ${(isTaxInvoice || customer?.name) ? `
          <div class="invoice-info-group" style="grid-column: 1 / -1; border-top: 1px solid #e5e5e5; padding-top: 10px;">
            <h4>بيانات المشتري</h4>
            ${customer?.name ? `<p>الاسم: ${esc(customer.name)}</p>` : ''}
            ${customer?.vatNumber ? `<p>الرقم الضريبي للمشتري: ${esc(customer.vatNumber)}</p>` : ''}
            ${customer?.address ? `<p>العنوان: ${esc(customer.address)}</p>` : ''}
          </div>
        ` : ''}
      </div>
      
      <table class="invoice-table">
        <thead>
          <tr>
            <th>#</th>
            <th>الصنف</th>
            <th>الكمية</th>
            <th>السعر</th>
            <th>الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${order.items.map((item: any, i: number) => `
            <tr>
              <td>${i + 1}</td>
              <td>${esc(language === 'ar' ? item.nameAr : item.nameEn)}${item.selectedVariant ? ` (${esc(item.selectedVariant.nameAr)})` : ''}</td>
              <td>${item.quantity}</td>
              <td>${item.totalItemPrice.toFixed(2)}</td>
              <td>${lineTotal(item.totalItemPrice, item.quantity).toFixed(2)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      
      <div class="invoice-totals">
        <div class="invoice-total-row">
          <span>المجموع الفرعي:</span>
          <span>${order.subtotal.toFixed(2)} ${esc(currency)}</span>
        </div>
        ${order.serviceCharge > 0 ? `
          <div class="invoice-total-row">
            <span>رسوم الخدمة:</span>
            <span>${order.serviceCharge.toFixed(2)} ${esc(currency)}</span>
          </div>
        ` : ''}
        <div class="invoice-total-row">
          <span>ضريبة القيمة المضافة (${Number((settings.taxRate * 100).toFixed(2))}%):</span>
          <span>${order.tax.toFixed(2)} ${esc(currency)}</span>
        </div>
        ${order.discount > 0 ? `
          <div class="invoice-total-row">
            <span>الخصم:</span>
            <span>-${order.discount.toFixed(2)} ${esc(currency)}</span>
          </div>
        ` : ''}
        <div class="invoice-total-row invoice-grand-total">
          <span>الإجمالي النهائي:</span>
          <span>${order.total.toFixed(2)} ${esc(currency)}</span>
        </div>
      </div>
      
      <div class="invoice-footer">
        ${qrSvg ? `<div class="invoice-qr">${qrSvg}</div>` : ''}
        <div class="invoice-thanks">شكراً لزيارتكم ✨</div>
        <div class="invoice-powered">${esc(footerText)} © ${new Date().getFullYear()}</div>
      </div>
      
    </body>
    </html>
  `;

  presentDocument(html, `${invoiceTitle} #${esc(invoiceNo)}`, 'a4');
}

// طباعة فاتورة حرارية (80mm)
export function printThermalReceipt(options: {
  order: Order;
  settings: AppSettings;
  currency: string;
  language: string;
  qrValue: string;
}) {
  const { order, settings, currency, language, qrValue } = options;
  const invoiceNo = (order as any).invoiceNumber || order.id;
  const locale = language === 'ar' ? 'ar-SA' : 'en-US';
  const created = new Date(order.createdAt);
  const qrSvg = renderQrSvg(qrValue, 110);
  const footerText = settings.receiptFooter || settings.restaurantNameAr;

  const html = `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>إيصال #${esc(invoiceNo)}</title>
      <style>${thermalReceiptStyles} .receipt-qr svg { display: inline-block; }</style>
    </head>
    <body>
      <div class="receipt">
        <div class="receipt-header">
          <h1>${esc(settings.restaurantNameAr)}</h1>
          <p>${esc(settings.branchNameAr)}</p>
          <p>ض.ر: ${esc(settings.taxId)}</p>
          <p>${esc(settings.phone)}</p>
        </div>
        
        <div class="receipt-info">
          <div class="receipt-info-row">
            <span>رقم الفاتورة:</span>
            <span style="font-weight: bold; font-size: 12px;">#${esc(invoiceNo)}</span>
          </div>
          <div class="receipt-info-row">
            <span>التاريخ:</span>
            <span>${created.toLocaleDateString(locale)}</span>
          </div>
          <div class="receipt-info-row">
            <span>الوقت:</span>
            <span>${created.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div class="receipt-info-row">
            <span>طريقة الدفع:</span>
            <span>${paymentMethodLabel(order)}</span>
          </div>
          <div class="receipt-info-row">
            <span>الكاشير:</span>
            <span>${esc(order.performedBy?.name || '-')}</span>
          </div>
        </div>
        
        <div class="receipt-items">
          ${order.items.map((item: any) => `
            <div class="receipt-item">
              <span>${esc(language === 'ar' ? item.nameAr : item.nameEn)} x${item.quantity}</span>
              <span>${lineTotal(item.totalItemPrice, item.quantity).toFixed(2)}</span>
            </div>
          `).join('')}
        </div>
        
        <div class="receipt-totals">
          ${order.discount > 0 ? `
            <div class="receipt-total-row">
              <span>الخصم${order.promotions?.length ? ` (${order.promotions.map((p) => esc(p.name)).join('، ')})` : ''}:</span>
              <span>-${order.discount.toFixed(2)}</span>
            </div>
          ` : ''}
          <div class="receipt-total-row">
            <span>المجموع:</span>
            <span>${order.subtotal.toFixed(2)}</span>
          </div>
          ${order.serviceCharge > 0 ? `
            <div class="receipt-total-row">
              <span>الخدمة:</span>
              <span>${order.serviceCharge.toFixed(2)}</span>
            </div>
          ` : ''}
          <div class="receipt-total-row">
            <span>الضريبة:</span>
            <span>${order.tax.toFixed(2)}</span>
          </div>
        </div>
        
        <div class="receipt-grand-total">
          ${order.total.toFixed(2)} ${esc(currency)}
        </div>

        ${qrSvg ? `<div class="receipt-qr">${qrSvg}</div>` : ''}
        
        <div class="receipt-footer">
          <p>شكراً لزيارتكم</p>
          <p>${esc(footerText)}</p>
        </div>
      </div>
      
    </body>
    </html>
  `;

  presentDocument(html, `إيصال #${esc(invoiceNo)}`, 'thermal');
}

// طباعة تقرير إغلاق الوردية (80mm Z-Report)
export function printShiftZReport(options: {
  shift: Shift;
  settings: AppSettings;
  currency: string;
  language: string;
}) {
  const { shift, settings, currency, language } = options;
  const locale = language === 'ar' ? 'ar-SA' : 'en-US';
  const expectedCash = shift.expectedBalance ?? (
    (shift.startBalance ?? 0) +
    (shift.cashSales ?? 0) +
    (shift.cashReceipts ?? 0) -
    (shift.cashRefunds ?? 0) -
    (shift.cashExpenses ?? 0)
  );
  const actualCounted = shift.endBalance;
  const variance = shift.variance ?? (actualCounted !== undefined ? actualCounted - expectedCash : undefined);
  const footerText = settings.receiptFooter || settings.restaurantNameAr;

  const html = `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>تقرير إغلاق الوردية #${esc(shift.id)}</title>
      <style>${thermalReceiptStyles}</style>
    </head>
    <body>
      <div class="receipt">
        <div class="receipt-header">
          <h1>${esc(settings.restaurantNameAr)}</h1>
          <p>${esc(settings.branchNameAr)}</p>
          <p style="font-weight: bold; font-size: 11px; margin-top: 3px;">تقرير إغلاق الوردية (Z-Report)</p>
        </div>

        <div class="receipt-info">
          <div class="receipt-info-row">
            <span>رقم الوردية:</span>
            <span>#${esc(shift.id)}</span>
          </div>
          <div class="receipt-info-row">
            <span>الكاشير:</span>
            <span>${esc(shift.userName)}</span>
          </div>
          <div class="receipt-info-row">
            <span>وقت الفتح:</span>
            <span>${new Date(shift.startTime).toLocaleString(locale)}</span>
          </div>
          <div class="receipt-info-row">
            <span>وقت الإغلاق:</span>
            <span>${shift.endTime ? new Date(shift.endTime).toLocaleString(locale) : 'مفتوحة'}</span>
          </div>
        </div>

        <div class="receipt-totals">
          <div class="receipt-total-row">
            <span>العهدة الافتتاحية:</span>
            <span>${(shift.startBalance ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>مبيعات نقدية:</span>
            <span>${(shift.cashSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>مبيعات بطاقة:</span>
            <span>${(shift.cardSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>مبيعات آجلة:</span>
            <span>${(shift.creditSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row" style="font-weight: bold; border-top: 1px dashed #000; padding-top: 3px;">
            <span>إجمالي المبيعات:</span>
            <span>${(shift.totalSales ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>مرتجعات نقدية:</span>
            <span>-${(shift.cashRefunds ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>مقبوضات نقدية:</span>
            <span>+${(shift.cashReceipts ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>مصروفات نقدية:</span>
            <span>-${(shift.cashExpenses ?? 0).toFixed(2)} ${esc(currency)}</span>
          </div>
        </div>

        <div class="receipt-totals" style="border-top: 1px dashed #000; padding-top: 5px;">
          <div class="receipt-total-row" style="font-weight: bold;">
            <span>النقد المتوقع:</span>
            <span>${expectedCash.toFixed(2)} ${esc(currency)}</span>
          </div>
          <div class="receipt-total-row">
            <span>النقد المعدود فعلياً:</span>
            <span>${actualCounted !== undefined ? `${actualCounted.toFixed(2)} ${esc(currency)}` : '-'}</span>
          </div>
          <div class="receipt-total-row" style="font-weight: bold;">
            <span>الفرق (العجز / الزيادة):</span>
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

  presentDocument(html, `تقرير وردية #${esc(shift.id)}`, 'thermal');
}

// طباعة تقرير مخزون
export function printInventoryReport(options: {
  items: { name: string; quantity: number; unit: string; value: number }[];
  totalValue: number;
  currency: string;
  settings: AppSettings;
}) {
  const { items, totalValue, currency, settings } = options;

  printTable({
    title: 'تقرير جرد المخزون',
    subtitle: new Date().toLocaleDateString('ar-EG'),
    settings,
    headers: ['#', 'الصنف', 'الكمية', 'الوحدة', 'القيمة'],
    rows: items.map((item, i) => [
      i + 1,
      item.name,
      item.quantity,
      item.unit,
      `${item.value.toLocaleString()} ${esc(currency)}`
    ]),
    summary: [
      { label: 'عدد الأصناف', value: items.length },
      { label: 'إجمالي قيمة المخزون', value: `${totalValue.toLocaleString()} ${esc(currency)}` }
    ],
    showSignature: true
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
}) {
  const { title, dateFrom, dateTo, income, expenses, currency, settings } = options;

  const totalIncome = income.reduce((sum, i) => sum + i.value, 0);
  const totalExpenses = expenses.reduce((sum, e) => sum + e.value, 0);
  const netProfit = totalIncome - totalExpenses;

  const content = `
    <div style="text-align: center; padding: 6px; background: #f5f5f5; border-radius: 4px; margin-bottom: 8px; font-size: 10px;">
      <strong>الفترة: ${esc(dateFrom)} - ${esc(dateTo)}</strong>
    </div>
    
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px;">
      <div>
        <h4 style="color: #22c55e; border-bottom: 1px solid #22c55e; padding-bottom: 4px; font-size: 11px;">الإيرادات</h4>
        ${income.map(i => `
          <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 10px; border-bottom: 1px solid #eee;">
            <span>${esc(i.label)}</span>
            <span style="color: #22c55e; font-weight: bold;">${i.value.toLocaleString()}</span>
          </div>
        `).join('')}
        <div style="display: flex; justify-content: space-between; padding: 6px 0; border-top: 1px solid #22c55e; margin-top: 4px; font-weight: bold; font-size: 11px;">
          <span>الإجمالي</span>
          <span style="color: #22c55e;">${totalIncome.toLocaleString()}</span>
        </div>
      </div>
      
      <div>
        <h4 style="color: #ef4444; border-bottom: 1px solid #ef4444; padding-bottom: 4px; font-size: 11px;">المصروفات</h4>
        ${expenses.map(e => `
          <div style="display: flex; justify-content: space-between; padding: 3px 0; font-size: 10px; border-bottom: 1px solid #eee;">
            <span>${esc(e.label)}</span>
            <span style="color: #ef4444; font-weight: bold;">${e.value.toLocaleString()}</span>
          </div>
        `).join('')}
        <div style="display: flex; justify-content: space-between; padding: 6px 0; border-top: 1px solid #ef4444; margin-top: 4px; font-weight: bold; font-size: 11px;">
          <span>الإجمالي</span>
          <span style="color: #ef4444;">${totalExpenses.toLocaleString()}</span>
        </div>
      </div>
    </div>
    
    <div class="print-summary" style="margin-top: 12px; text-align: center;">
      <h3 style="margin: 0; font-size: 14px; color: ${netProfit >= 0 ? '#22c55e' : '#ef4444'};">
        صافي ${netProfit >= 0 ? 'الربح' : 'الخسارة'}: ${Math.abs(netProfit).toLocaleString()} ${esc(currency)}
      </h3>
    </div>
  `;

  printDocument({
    title,
    settings,
    content,
    showSignature: true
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
}) {
  const { accountName, accountType, dateFrom, dateTo, openingBalance, transactions, closingBalance, currency, settings } = options;

  const content = `
    <div style="background: #f5f5f5; padding: 8px; border-radius: 4px; margin-bottom: 8px; font-size: 10px;">
      <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
        <span><strong>${accountType === 'customer' ? 'العميل' : 'المورد'}:</strong> ${esc(accountName)}</span>
        <span><strong>الفترة:</strong> ${esc(dateFrom)} - ${esc(dateTo)}</span>
      </div>
      <div><strong>الرصيد الافتتاحي:</strong> ${openingBalance.toLocaleString()} ${esc(currency)}</div>
    </div>
    
    <table class="print-table">
      <thead>
        <tr>
          <th>التاريخ</th>
          <th>البيان</th>
          <th>مدين</th>
          <th>دائن</th>
          <th>الرصيد</th>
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
        <span>الرصيد الختامي</span>
        <span style="color: ${closingBalance >= 0 ? '#22c55e' : '#ef4444'};">${closingBalance.toLocaleString()} ${esc(currency)}</span>
      </div>
    </div>
  `;

  printDocument({
    title: `كشف حساب ${accountType === 'customer' ? 'عميل' : 'مورد'}`,
    subtitle: accountName,
    settings,
    content,
    showSignature: true
  });
}

// تحويل الأرقام إلى كلمات عربية (تفقيط يدعم المئات والآلاف والملايين والهللات)
function chunkToArabic(n: number): string {
  const ones = [
    '', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة',
    'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر',
  ];
  const tens = ['', 'عشرة', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const hundreds = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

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
      if (u > 0) parts.push(`${ones[u]} و${tens[t]}`);
      else parts.push(tens[t]);
    }
  }
  return parts.join(' و');
}

function integerToArabicWords(whole: number): string {
  if (whole === 0) return 'صفر';
  const parts: string[] = [];

  const millions = Math.floor(whole / 1_000_000);
  const thousands = Math.floor((whole % 1_000_000) / 1_000);
  const rest = whole % 1_000;

  if (millions > 0) {
    if (millions === 1) parts.push('مليون');
    else if (millions === 2) parts.push('مليونان');
    else if (millions <= 10) parts.push(`${chunkToArabic(millions)} ملايين`);
    else parts.push(`${chunkToArabic(millions)} مليوناً`);
  }

  if (thousands > 0) {
    if (thousands === 1) parts.push('ألف');
    else if (thousands === 2) parts.push('ألفان');
    else if (thousands <= 10) parts.push(`${chunkToArabic(thousands)} آلاف`);
    else parts.push(`${chunkToArabic(thousands)} ألفاً`);
  }

  if (rest > 0) {
    parts.push(chunkToArabic(rest));
  }

  return parts.join(' و');
}

function numberToArabicWords(num: number): string {
  if (!Number.isFinite(num)) return 'صفر';
  const negative = num < 0;
  const abs = Math.abs(num);
  let whole = Math.floor(abs);
  let halalas = Math.round((abs - whole) * 100);
  if (halalas >= 100) {
    whole += 1;
    halalas = 0;
  }

  const wholeWords = integerToArabicWords(whole);
  let result = wholeWords;
  if (halalas > 0) {
    const halalaWords =
      halalas === 1 ? 'هللة واحدة' :
      halalas === 2 ? 'هللتان' :
      halalas <= 10 ? `${chunkToArabic(halalas)} هللات` :
      `${chunkToArabic(halalas)} هللة`;
    result = whole > 0 ? `${wholeWords} و${halalaWords}` : halalaWords;
  }
  return negative && (whole > 0 || halalas > 0) ? `سالب ${result}` : result;
}

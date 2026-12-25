
import React from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { generateZatcaBase64 } from '../utils/zatca';
import { Order, AppSettings } from '../types';
import { lineTotal } from '../services/totals';
import { orderDisplayLabel } from '../services/numbering';
import { isValidSaudiVat } from '../services/zatca/vat';
import { useLanguageCode } from '../context/LanguageContext';
import { formatDate, formatTime } from '../utils/dateFormat';

interface ReceiptTemplateProps {
  order: Order;
  settings: AppSettings;
  currency: string;
  language: string;
  t: (key: any) => string;
}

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

function formatOrderType(type: string, bilingual: boolean): string {
  if (type === 'dine-in') return bi('داخل المطعم', 'Dine-in', bilingual);
  if (type === 'takeaway') return bi('تيك أواي', 'Takeaway', bilingual);
  if (type === 'delivery') return bi('توصيل', 'Delivery', bilingual);
  return type;
}

function formatPaymentMethod(method: string, bilingual: boolean): string {
  if (method === 'cash') return bi('نقداً', 'Cash', bilingual);
  if (method === 'card') return bi('بطاقة', 'Card', bilingual);
  if (method === 'credit') return bi('آجل', 'Credit', bilingual);
  if (method === 'split') return bi('نقدي + بطاقة', 'Cash + Card', bilingual);
  return method;
}

export const ReceiptTemplate: React.FC<ReceiptTemplateProps> = ({ order, settings, currency, language, t }) => {
    const ctxLang = useLanguageCode();
    const effectiveLang = language || ctxLang || 'ar';
    const bilingual = effectiveLang === 'en';
    const showEnSeller =
      bilingual &&
      Boolean(settings.restaurantNameEn?.trim()) &&
      settings.restaurantNameEn.trim() !== settings.restaurantNameAr.trim();
    const vatValid = isValidSaudiVat(settings.taxId);
    const qrValue = vatValid
        ? generateZatcaBase64(
            settings.restaurantNameAr,
            settings.taxId,
            order.createdAt,
            order.total.toString(),
            order.tax.toString()
        )
        : '';

    return (
        <div className="receipt-template font-sans !text-black bg-white text-right p-4 w-full max-w-[400px] mx-auto border border-gray-100" dir="rtl">
            {/* Header */}
            <div className="text-center space-y-1 mb-6 border-b-2 border-dashed border-black pb-4">
                <h1 className="text-lg font-black !text-black mb-1">{settings.restaurantNameAr}</h1>
                {showEnSeller && <p className="text-sm font-bold !text-black">{settings.restaurantNameEn}</p>}
                <p className="text-sm font-black !text-gray-700 bg-gray-100 py-1 rounded-md">{settings.branchNameAr}</p>
                <p className="text-xs font-black !text-black pt-1">{bi('فاتورة ضريبية مبسطة', 'Simplified Tax Invoice', bilingual)}</p>
                
                <div className="flex flex-col text-xs !text-black font-bold pt-2 space-y-0.5">
                    {settings.taxId && <span className="flex justify-center gap-1"><span>{bi('الرقم الضريبي', 'VAT ID', bilingual)}:</span> <span className="font-black">{settings.taxId}</span></span>}
                    {settings.addressAr && <span className="flex justify-center gap-1"><span>{bi('الموقع', 'Address', bilingual)}:</span> <span className="font-black">{settings.addressAr}</span></span>}
                    {settings.phone && <span className="flex justify-center gap-1"><span>{bi('للتواصل', 'Phone', bilingual)}:</span> <span className="font-black">{settings.phone}</span></span>}
                </div>
            </div>

            {/* Order Info */}
            <div className="space-y-1.5 text-xs mb-4 border-b border-gray-200 pb-3">
                <div className="flex justify-between items-center py-1">
                    <span className="text-sm font-black !text-black">{bi('رقم الفاتورة', 'Invoice #', bilingual)}:</span>
                    <span className="text-lg font-black !text-black">{(order as any).invoiceNumber || `#${order.id}`}</span>
                </div>
                {order.orderNumber && (
                    <div className="flex justify-between">
                        <span className="!text-gray-600">{bi('رقم الطلب', 'Order #', bilingual)}:</span>
                        <span className="font-bold !text-black">{orderDisplayLabel(order)}</span>
                    </div>
                )}
                <div className="flex justify-between">
                    <span className="!text-gray-600">{bi('الموظف المسؤول', 'Cashier', bilingual)}:</span>
                    <span className="font-bold !text-black">{order.performedBy?.name || bi('مدير النظام', 'System Admin', bilingual)}</span>
                </div>
                <div className="flex justify-between"><span className="!text-gray-600">{bi('تاريخ العملية', 'Date', bilingual)}:</span><span className="!text-black font-bold">{formatDate(order.createdAt, 'ar')} {formatTime(order.createdAt, 'ar')}</span></div>
                <div className="flex justify-between"><span className="!text-gray-600">{bi('نوع الخدمة', 'Order Type', bilingual)}:</span><span className="font-bold !text-black">{formatOrderType(order.type, bilingual)}</span></div>
                <div className="flex justify-between"><span className="!text-gray-600">{bi('طريقة السداد', 'Payment Method', bilingual)}:</span><span className="font-bold !text-black">{formatPaymentMethod(String(order.paymentMethod), bilingual)}</span></div>
            </div>

            {/* Items Table */}
            <table className="w-full text-xs mb-4">
                <thead>
                    <tr className="border-b-2 border-black">
                        <th className="py-2 text-right !text-black font-black">{bi('الصنف (شامل)', 'Item (Incl. VAT)', bilingual)}</th>
                        <th className="py-2 text-center !text-black font-black">{bi('ك', 'Qty', bilingual)}</th>
                        <th className="py-2 text-left !text-black font-black">{bi('الإجمالي', 'Total', bilingual)}</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                    {order.items.map((item: any, idx: number) => (
                        <tr key={idx} className="align-top">
                            <td className="py-2">
                                <div className="font-black !text-black">{formatBilingualName(item.nameAr, item.nameEn, bilingual)}</div>
                                {item.selectedVariant && <div className="text-xs !text-gray-500 font-bold">({formatBilingualName(item.selectedVariant.nameAr, item.selectedVariant.nameEn, bilingual)})</div>}
                                {item.selectedAddons?.length > 0 && <div className="text-xs !text-gray-500 font-bold">+ {item.selectedAddons.map((a: any) => formatBilingualName(a.nameAr, a.nameEn, bilingual)).join('، ')}</div>}
                            </td>
                            <td className="py-2 text-center !text-black font-bold">{item.quantity}</td>
                            <td className="py-2 text-left font-black !text-black">{lineTotal(item.totalItemPrice, item.quantity).toFixed(2)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>

            {/* Totals - Modified for Inclusive Tax */}
            <div className="space-y-1.5 text-sm mb-6 border-t-2 border-dashed border-black pt-4">
                {order.discount > 0 && <div className="flex justify-between"><span className="!text-gray-600 text-xs">{bi('الخصم', 'Discount', bilingual)}{order.promotions?.length ? ` (${order.promotions.map((p) => p.name).join('، ')})` : ''}:</span><span className="!text-black">-{order.discount.toFixed(2)}</span></div>}
                <div className="flex justify-between font-bold"><span className="!text-gray-600 text-xs">{bi('المجموع قبل الضريبة', 'Subtotal (Excl. VAT)', bilingual)}:</span><span className="!text-black">{order.subtotal.toFixed(2)}</span></div>
                {order.serviceCharge > 0 && <div className="flex justify-between"><span className="!text-gray-600 text-xs">{bi(`رسوم الخدمة (${Math.round((settings.serviceRate || 0) * 100)}%)`, `Service Charge (${Math.round((settings.serviceRate || 0) * 100)}%)`, bilingual)}:</span><span className="!text-black">{order.serviceCharge.toFixed(2)}</span></div>}
                <div className="flex justify-between font-bold"><span className="!text-gray-600 text-xs">{bi('ضريبة القيمة المضافة (شاملة)', 'VAT (Included)', bilingual)}:</span><span className="!text-black">{order.tax.toFixed(2)}</span></div>
                
                <div className="flex justify-between text-lg font-black pt-3 border-t-2 border-black mt-2">
                    <span className="!text-black">{bi('الصافي النهائي', 'Grand Total', bilingual)}:</span>
                    <span className="!text-black">{order.total.toFixed(2)} <span className="text-xs">{currency}</span></span>
                </div>
                <p className="text-xs text-center !text-gray-500 font-bold">{bi(`* جميع الأسعار تشمل ضريبة القيمة المضافة ${(settings.taxRate * 100)}%`, `* All prices include ${(settings.taxRate * 100)}% VAT`, bilingual)}</p>
            </div>

            {/* QR Code Section */}
            <div className="flex justify-center mb-6">
                {vatValid ? (
                    <QRCodeCanvas value={qrValue} size={110} level="M" includeMargin={false} />
                ) : (
                    <p className="text-xs text-center text-red-600 font-bold border border-red-200 bg-red-50 px-3 py-2 rounded">
                        {bi('تنبيه: الرقم الضريبي غير صالح أو غير مضبوط — تعذّر إنشاء رمز ZATCA QR', 'Warning: Invalid or missing VAT ID — could not generate ZATCA QR code', bilingual)}
                    </p>
                )}
            </div>
            
            {/* Footer */}
            <div className="text-center mt-6 space-y-1 border-t border-gray-100 pt-4 italic">
                <p className="text-sm font-black !text-black">{t('thankYou')}</p>
                <p className="text-xs !text-gray-400 font-bold uppercase tracking-widest">{bi('مدعوم من Smart Gourmet Systems', 'Powered by Smart Gourmet Systems', bilingual)}</p>
            </div>
        </div>
    );
};


import React from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { generateZatcaBase64 } from '../utils/zatca';
import { Order, AppSettings } from '../types';
import { lineTotal } from '../services/totals';
import { isValidSaudiVat } from '../services/zatca/vat';
import { useLanguageCode } from '../context/LanguageContext';

interface ReceiptTemplateProps {
  order: Order;
  settings: AppSettings;
  currency: string;
  language: string;
  t: (key: any) => string;
}

export const ReceiptTemplate: React.FC<ReceiptTemplateProps> = ({ order, settings, currency, language, t }) => {
    const ctxLang = useLanguageCode();
    const ar = (language || ctxLang) === 'ar';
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
        <div className={`receipt-template font-sans !text-black bg-white ${ar ? 'text-right' : 'text-left'} p-4 w-full max-w-[400px] mx-auto border border-gray-100`} dir={ar ? 'rtl' : 'ltr'}>
            {/* Header */}
            <div className="text-center space-y-1 mb-6 border-b-2 border-dashed border-black pb-4">
                <h1 className="text-lg font-black !text-black mb-1">{ar ? settings.restaurantNameAr : (settings.restaurantNameEn || settings.restaurantNameAr)}</h1>
                <p className="text-sm font-black !text-gray-700 bg-gray-100 py-1 rounded-md">{settings.branchNameAr}</p>
                
                <div className="flex flex-col text-xs !text-black font-bold pt-2 space-y-0.5">
                    {settings.taxId && <span className="flex justify-center gap-1"><span>{ar ? 'الرقم الضريبي:' : 'VAT ID:'}</span> <span className="font-black">{settings.taxId}</span></span>}
                    {settings.addressAr && <span className="flex justify-center gap-1"><span>{ar ? 'الموقع:' : 'Address:'}</span> <span className="font-black">{settings.addressAr}</span></span>}
                    {settings.phone && <span className="flex justify-center gap-1"><span>{ar ? 'للتواصل:' : 'Phone:'}</span> <span className="font-black">{settings.phone}</span></span>}
                </div>
            </div>

            {/* Order Info */}
            <div className="space-y-1.5 text-xs mb-4 border-b border-gray-200 pb-3">
                <div className="flex justify-between items-center py-1">
                    <span className="text-sm font-black !text-black">{ar ? 'رقم الفاتورة:' : 'Invoice #:'}</span>
                    <span className="text-lg font-black !text-black">#{order.id}</span>
                </div>
                <div className="flex justify-between">
                    <span className="!text-gray-600">{ar ? 'الموظف المسؤول:' : 'Cashier:'}</span>
                    <span className="font-bold !text-black">{order.performedBy?.name || (ar ? 'مدير النظام' : 'System Admin')}</span>
                </div>
                <div className="flex justify-between"><span className="!text-gray-600">{ar ? 'تاريخ العملية:' : 'Date:'}</span><span className="!text-black font-bold">{new Date(order.createdAt).toLocaleDateString(language === 'ar' ? 'ar-SA' : 'en-US')} {new Date(order.createdAt).toLocaleTimeString(language === 'ar' ? 'ar-SA' : 'en-US')}</span></div>
                <div className="flex justify-between"><span className="!text-gray-600">{ar ? 'نوع الخدمة:' : 'Order Type:'}</span><span className="font-bold !text-black">{t(order.type)}</span></div>
                <div className="flex justify-between"><span className="!text-gray-600">{ar ? 'طريقة السداد:' : 'Payment Method:'}</span><span className="font-bold !text-black">{t(order.paymentMethod as any)}</span></div>
            </div>

            {/* Items Table */}
            <table className="w-full text-xs mb-4">
                <thead>
                    <tr className="border-b-2 border-black">
                        <th className={`py-2 ${ar ? 'text-right' : 'text-left'} !text-black font-black`}>{ar ? 'الصنف (شامل)' : 'Item (Incl. VAT)'}</th>
                        <th className="py-2 text-center !text-black font-black">{ar ? 'ك' : 'Qty'}</th>
                        <th className={`py-2 ${ar ? 'text-left' : 'text-right'} !text-black font-black`}>{ar ? 'الإجمالي' : 'Total'}</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                    {order.items.map((item: any, idx: number) => (
                        <tr key={idx} className="align-top">
                            <td className="py-2">
                                <div className="font-black !text-black">{ar ? item.nameAr : (item.nameEn || item.nameAr)}</div>
                                {item.selectedVariant && <div className="text-xs !text-gray-500 font-bold">({ar ? item.selectedVariant.nameAr : (item.selectedVariant.nameEn || item.selectedVariant.nameAr)})</div>}
                            </td>
                            <td className="py-2 text-center !text-black font-bold">{item.quantity}</td>
                            <td className={`py-2 ${ar ? 'text-left' : 'text-right'} font-black !text-black`}>{lineTotal(item.totalItemPrice, item.quantity).toFixed(2)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>

            {/* Totals - Modified for Inclusive Tax */}
            <div className="space-y-1.5 text-sm mb-6 border-t-2 border-dashed border-black pt-4">
                {order.discount > 0 && <div className="flex justify-between"><span className="!text-gray-600 text-xs">{ar ? 'الخصم' : 'Discount'}{order.promotions?.length ? ` (${order.promotions.map((p) => p.name).join(ar ? '، ' : ', ')})` : ''}:</span><span className="!text-black">-{order.discount.toFixed(2)}</span></div>}
                <div className="flex justify-between font-bold"><span className="!text-gray-600 text-xs">{ar ? 'المجموع قبل الضريبة:' : 'Subtotal (Excl. VAT):'}</span><span className="!text-black">{order.subtotal.toFixed(2)}</span></div>
                {order.serviceCharge > 0 && <div className="flex justify-between"><span className="!text-gray-600 text-xs">{ar ? `رسوم الخدمة (${Math.round((settings.serviceRate || 0) * 100)}%):` : `Service Charge (${Math.round((settings.serviceRate || 0) * 100)}%):`}</span><span className="!text-black">{order.serviceCharge.toFixed(2)}</span></div>}
                <div className="flex justify-between font-bold"><span className="!text-gray-600 text-xs">{ar ? 'ضريبة القيمة المضافة (شاملة):' : 'VAT (Included):'}</span><span className="!text-black">{order.tax.toFixed(2)}</span></div>
                
                <div className="flex justify-between text-lg font-black pt-3 border-t-2 border-black mt-2">
                    <span className="!text-black">{ar ? 'الصافي النهائي:' : 'Grand Total:'}</span>
                    <span className="!text-black">{order.total.toFixed(2)} <span className="text-xs">{currency}</span></span>
                </div>
                <p className="text-xs text-center !text-gray-500 font-bold">{ar ? `* جميع الأسعار تشمل ضريبة القيمة المضافة ${(settings.taxRate * 100)}%` : `* All prices include ${(settings.taxRate * 100)}% VAT`}</p>
            </div>

            {/* QR Code Section */}
            <div className="flex justify-center mb-6">
                {vatValid ? (
                    <QRCodeCanvas value={qrValue} size={110} level="M" includeMargin={false} />
                ) : (
                    <p className="text-xs text-center text-red-600 font-bold border border-red-200 bg-red-50 px-3 py-2 rounded">
                        {ar ? 'تنبيه: الرقم الضريبي غير صالح أو غير مضبوط — تعذّر إنشاء رمز ZATCA QR' : 'Warning: Invalid or missing VAT ID — could not generate ZATCA QR code'}
                    </p>
                )}
            </div>
            
            {/* Footer */}
            <div className="text-center mt-6 space-y-1 border-t border-gray-100 pt-4 italic">
                <p className="text-sm font-black !text-black">{t('thankYou')}</p>
                <p className="text-xs !text-gray-400 font-bold uppercase tracking-widest">{ar ? 'مدعوم من Smart Gourmet Systems' : 'Powered by Smart Gourmet Systems'}</p>
            </div>
        </div>
    );
};

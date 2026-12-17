// الفواتير - تقارير الفواتير
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { RangeFilter, useRangeBounds } from '../../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../../services/dashboard/range';
import type { PurchaseDoc, SaleOrder } from '../../services/business';
import { fromMinor, toMinor } from '../../services/money';

const readList = (key: string): any[] => {
    try {
        const parsed = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const InvoiceReports: React.FC = () => {
    const { settings, orders, purchases } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('thisMonth'));
    const { range: dateRange } = useRangeBounds(rangeSpec);

    const data = useMemo(() => {
        const filteredSales = (orders as SaleOrder[]).filter(o => {
            if (o.status === 'cancelled') return false;
            return inRangeValue(o.createdAt, dateRange);
        });
        const filteredPurchases = (purchases as PurchaseDoc[]).filter(p => {
            if (p.status === 'cancelled') return false;
            return inRangeValue(p.date, dateRange);
        });

        const lsSalesReturns = readList('sales_returns').filter((r: any) => inRangeValue(r.date, dateRange));
        const lsPurchaseReturns = readList('purchase_returns').filter((r: any) => inRangeValue(r.date, dateRange));

        const grossSalesMinor = filteredSales.reduce((s, o) => s + toMinor(o.total), 0);
        const orderRefundedMinor = filteredSales.reduce((s, o) => s + toMinor(o.refunded?.total ?? 0), 0);
        const lsSalesReturnsMinor = lsSalesReturns.reduce((s, r: any) => s + toMinor(r.total || 0), 0);
        const salesReturnsMinor = Math.max(orderRefundedMinor, lsSalesReturnsMinor);
        const salesReturnsCount = Math.max(
            lsSalesReturns.length,
            filteredSales.filter(o => (o.refunded?.total ?? 0) > 0).length
        );

        const grossPurchasesMinor = filteredPurchases.reduce((s, p) => s + toMinor(p.totalAmount), 0);
        const purchaseRefundedMinor = filteredPurchases.reduce((s, p) => s + toMinor(p.refunded ?? 0), 0);
        const lsPurchaseReturnsMinor = lsPurchaseReturns.reduce((s, r: any) => s + toMinor(r.total || 0), 0);
        const purchaseReturnsMinor = Math.max(purchaseRefundedMinor, lsPurchaseReturnsMinor);
        const purchaseReturnsCount = Math.max(
            lsPurchaseReturns.length,
            filteredPurchases.filter(p => (p.refunded ?? 0) > 0).length
        );

        return {
            salesCount: filteredSales.length,
            salesTotal: fromMinor(grossSalesMinor),
            purchasesCount: filteredPurchases.length,
            purchasesTotal: fromMinor(grossPurchasesMinor),
            salesReturnsCount,
            salesReturnsTotal: fromMinor(salesReturnsMinor),
            purchaseReturnsCount,
            purchaseReturnsTotal: fromMinor(purchaseReturnsMinor),
            netSales: fromMinor(Math.max(0, grossSalesMinor - salesReturnsMinor)),
            netPurchases: fromMinor(Math.max(0, grossPurchasesMinor - purchaseReturnsMinor)),
        };
    }, [dateRange, orders, purchases]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'تقارير الفواتير' : 'Invoice Reports'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'ملخص إحصائي لفواتير المبيعات والمشتريات والضرائب خلال فترة محددة' : 'Summary report of sales, purchases, and taxes for a date range'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <RangeFilter value={rangeSpec} onChange={setRangeSpec} language={language} label={language === 'ar' ? 'فلتر تقارير الفواتير' : 'Invoice reports filter'} />
                </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><div className="flex items-center gap-4"><div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center"><TrendingUp className="text-accentGreen" size={24} /></div><div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'فواتير البيع' : 'Sales'}</p><p className="text-xl font-black text-accentGreen">{data.salesTotal.toLocaleString()}</p><p className="text-secondary text-xs">{data.salesCount} {language === 'ar' ? 'فاتورة' : 'invoices'}</p></div></div></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><div className="flex items-center gap-4"><div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center"><TrendingDown className="text-red-500" size={24} /></div><div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'فواتير الشراء' : 'Purchases'}</p><p className="text-xl font-black text-red-500">{data.purchasesTotal.toLocaleString()}</p><p className="text-secondary text-xs">{data.purchasesCount} {language === 'ar' ? 'فاتورة' : 'invoices'}</p></div></div></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><div className="flex items-center gap-4"><div className="w-11 h-11 bg-yellow-500/10 rounded-2xl flex items-center justify-center"><TrendingDown className="text-yellow-500" size={24} /></div><div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مرتجعات البيع' : 'Sales Returns'}</p><p className="text-xl font-black text-yellow-500">{data.salesReturnsTotal.toLocaleString()}</p><p className="text-secondary text-xs">{data.salesReturnsCount} {language === 'ar' ? 'مرتجع' : 'returns'}</p></div></div></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><div className="flex items-center gap-4"><div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center"><TrendingUp className="text-accentBlue" size={24} /></div><div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مرتجعات الشراء' : 'Purchase Returns'}</p><p className="text-xl font-black text-accentBlue">{data.purchaseReturnsTotal.toLocaleString()}</p><p className="text-secondary text-xs">{data.purchaseReturnsCount} {language === 'ar' ? 'مرتجع' : 'returns'}</p></div></div></div>
            </div>

            <div className="grid grid-cols-2 gap-3">
                <div className="bg-accentGreen/5 p-3 sm:p-5 rounded-3xl border border-accentGreen/20 text-center"><p className="text-secondary text-sm mb-2">{language === 'ar' ? 'صافي المبيعات' : 'Net Sales'}</p><p className="text-2xl font-black text-accentGreen">{data.netSales.toLocaleString()} {currency}</p></div>
                <div className="bg-red-500/5 p-3 sm:p-5 rounded-3xl border border-red-500/20 text-center"><p className="text-secondary text-sm mb-2">{language === 'ar' ? 'صافي المشتريات' : 'Net Purchases'}</p><p className="text-2xl font-black text-red-500">{data.netPurchases.toLocaleString()} {currency}</p></div>
            </div>
        </div>
    );
};

export default InvoiceReports;

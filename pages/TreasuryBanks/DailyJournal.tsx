// الخزينة والبنوك - اليومية
// Daily Journal

import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useLedger } from '../../services/useLedger';
import { dateOnly } from '../../services/accounting/journal';
import { fromMinor, toMinor } from '../../services/money';
import {
    FileText, Calendar, Wallet,
    TrendingUp, TrendingDown, DollarSign
} from 'lucide-react';
import { DateInput } from '../../components/ui/fields';

const DailyJournal: React.FC = () => {
    const { orders, customers, suppliers, treasury, settings } = useData();
    const { language } = useLanguage();
    const ledger = useLedger();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);

    // جمع كل العمليات لليوم المحدد من المصادر الحقيقية (الطلبات، الخزينة، دفتر الأستاذ)
    const dailyData = useMemo(() => {
        const customerIds = new Set(customers.map(c => c.id));
        const supplierIds = new Set(suppliers.map(s => s.id));

        const todayOrders = (orders || []).filter(
            o => o.status !== 'cancelled' && dateOnly(o.createdAt || '') === selectedDate
        );

        const netOrderAmount = (o: typeof todayOrders[number]) => {
            const refundedTotal = (o as typeof o & { refunded?: { total?: number } }).refunded?.total ?? 0;
            return fromMinor(Math.max(0, toMinor(o.total || 0) - toMinor(refundedTotal)));
        };

        const todayTreasury = (treasury || []).filter(t => dateOnly(t.date || '') === selectedDate);

        const receipts = todayTreasury.filter(
            t => t.type === 'income' && (t.category === 'debt_payment' || (t.referenceId ? customerIds.has(t.referenceId) : false))
        );
        const receiptIds = new Set(receipts.map(r => r.id));

        const payments = todayTreasury.filter(
            t => t.type === 'expense' && (t.category === 'debt_payment' || t.category === 'purchases' || (t.referenceId ? supplierIds.has(t.referenceId) : false))
        );
        const paymentIds = new Set(payments.map(p => p.id));

        const cashIn = todayTreasury.filter(
            t => t.type === 'income' && !t.id.startsWith('TX-S-') && !receiptIds.has(t.id)
        );
        const cashOut = todayTreasury.filter(
            t => t.type === 'expense' && !t.id.startsWith('TX-R-') && !paymentIds.has(t.id)
        );

        const postedEntries = ledger.entries.filter(
            e => e.status === 'posted' && dateOnly(e.date) === selectedDate
        );

        const totalSales = fromMinor(todayOrders.reduce((sum, s) => sum + toMinor(netOrderAmount(s)), 0));
        const totalCashIn = fromMinor(cashIn.reduce((sum, t) => sum + toMinor(t.amount), 0));
        const totalCashOut = fromMinor(cashOut.reduce((sum, t) => sum + toMinor(t.amount), 0));
        const totalReceipts = fromMinor(receipts.reduce((sum, r) => sum + toMinor(r.amount), 0));
        const totalPayments = fromMinor(payments.reduce((sum, p) => sum + toMinor(p.amount), 0));

        return {
            sales: todayOrders.map(o => ({ ...o, netTotal: netOrderAmount(o) })),
            cashIn,
            cashOut,
            receipts,
            payments,
            postedEntries,
            totalSales,
            totalCashIn,
            totalCashOut,
            totalReceipts,
            totalPayments,
        };
    }, [orders, customers, suppliers, treasury, ledger.entries, selectedDate]);

    const netFlow = fromMinor(
        toMinor(dailyData.totalSales)
        + toMinor(dailyData.totalCashIn)
        + toMinor(dailyData.totalReceipts)
        - toMinor(dailyData.totalCashOut)
        - toMinor(dailyData.totalPayments)
    );

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'اليومية' : 'Daily Journal'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'ملخص العمليات اليومية' : 'Daily operations summary'}
                    </p>
                </div>

                <div className="flex items-center gap-3">
                    <Calendar className="text-secondary" size={20} />
                    <DateInput
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    />
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'المبيعات' : 'Sales'}</p>
                            <p className="text-xl font-black text-primary">{dailyData.totalSales.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'وارد نقدي' : 'Cash In'}</p>
                            <p className="text-xl font-black text-accentGreen">{dailyData.totalCashIn.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <Wallet className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'تحصيلات' : 'Receipts'}</p>
                            <p className="text-xl font-black text-accentBlue">{dailyData.totalReceipts.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <TrendingDown className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مصروفات' : 'Payments'}</p>
                            <p className="text-xl font-black text-red-500">{fromMinor(toMinor(dailyData.totalCashOut) + toMinor(dailyData.totalPayments)).toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className={`p-4 rounded-3xl border ${netFlow >= 0 ? 'bg-accentGreen/5 border-accentGreen/20' : 'bg-red-500/5 border-red-500/20'}`}>
                    <div className="text-center">
                        <p className="text-secondary text-xs font-bold mb-2">{language === 'ar' ? 'صافي اليوم' : 'Net Flow'}</p>
                        <p className={`text-2xl font-black ${netFlow >= 0 ? 'text-accentGreen' : 'text-red-500'}`}>
                            {netFlow >= 0 ? '+' : ''}{netFlow.toLocaleString()} {currency}
                        </p>
                    </div>
                </div>
            </div>

            {/* Sections */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* Sales */}
                <div className="bg-surface rounded-3xl border border-cardAccent p-4">
                    <h3 className="font-black text-textPrimary text-lg mb-4 flex items-center gap-2">
                        <DollarSign size={20} className="text-primary" />
                        {language === 'ar' ? 'المبيعات' : 'Sales'} ({dailyData.sales.length})
                    </h3>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                        {dailyData.sales.length === 0 ? (
                            <p className="text-secondary text-center py-8">{language === 'ar' ? 'لا توجد مبيعات' : 'No sales'}</p>
                        ) : (
                            dailyData.sales.map(s => (
                                <div key={s.id} className="flex justify-between items-center p-3 bg-background rounded-xl">
                                    <span className="text-textPrimary font-bold">{customers.find(c => c.id === s.customerId)?.name || (language === 'ar' ? 'نقدي' : 'Cash')}</span>
                                    <span className="font-black text-primary">{s.netTotal.toLocaleString()} {currency}</span>
                                </div>
                            ))
                        )}
                    </div>
                </div>

                {/* Cash Transactions */}
                <div className="bg-surface rounded-3xl border border-cardAccent p-4">
                    <h3 className="font-black text-textPrimary text-lg mb-4 flex items-center gap-2">
                        <Wallet size={20} className="text-accentGreen" />
                        {language === 'ar' ? 'حركة الصندوق' : 'Cash Flow'} ({dailyData.cashIn.length + dailyData.cashOut.length})
                    </h3>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                        {dailyData.cashIn.length + dailyData.cashOut.length === 0 ? (
                            <p className="text-secondary text-center py-8">{language === 'ar' ? 'لا توجد حركات' : 'No transactions'}</p>
                        ) : (
                            <>
                                {dailyData.cashIn.map(t => (
                                    <div key={t.id} className="flex justify-between items-center p-3 bg-background rounded-xl">
                                        <span className="text-textPrimary">{t.description}</span>
                                        <span className="font-black text-accentGreen">+{t.amount.toLocaleString()}</span>
                                    </div>
                                ))}
                                {dailyData.cashOut.map(t => (
                                    <div key={t.id} className="flex justify-between items-center p-3 bg-background rounded-xl">
                                        <span className="text-textPrimary">{t.description}</span>
                                        <span className="font-black text-red-500">-{t.amount.toLocaleString()}</span>
                                    </div>
                                ))}
                            </>
                        )}
                    </div>
                </div>

                {/* Customer Receipts */}
                <div className="bg-surface rounded-3xl border border-cardAccent p-4">
                    <h3 className="font-black text-textPrimary text-lg mb-4 flex items-center gap-2">
                        <TrendingUp size={20} className="text-accentBlue" />
                        {language === 'ar' ? 'تحصيلات العملاء' : 'Customer Receipts'} ({dailyData.receipts.length})
                    </h3>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                        {dailyData.receipts.length === 0 ? (
                            <p className="text-secondary text-center py-8">{language === 'ar' ? 'لا توجد تحصيلات' : 'No receipts'}</p>
                        ) : (
                            dailyData.receipts.map(r => (
                                <div key={r.id} className="flex justify-between items-center p-3 bg-background rounded-xl">
                                    <span className="text-textPrimary">{customers.find(c => c.id === r.referenceId)?.name || r.description}</span>
                                    <span className="font-black text-accentBlue">+{r.amount.toLocaleString()}</span>
                                </div>
                            ))
                        )}
                    </div>
                </div>

                {/* Supplier Payments */}
                <div className="bg-surface rounded-3xl border border-cardAccent p-4">
                    <h3 className="font-black text-textPrimary text-lg mb-4 flex items-center gap-2">
                        <TrendingDown size={20} className="text-red-500" />
                        {language === 'ar' ? 'مدفوعات الموردين' : 'Supplier Payments'} ({dailyData.payments.length})
                    </h3>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                        {dailyData.payments.length === 0 ? (
                            <p className="text-secondary text-center py-8">{language === 'ar' ? 'لا توجد مدفوعات' : 'No payments'}</p>
                        ) : (
                            dailyData.payments.map(p => (
                                <div key={p.id} className="flex justify-between items-center p-3 bg-background rounded-xl">
                                    <span className="text-textPrimary">{suppliers.find(s => s.id === p.referenceId)?.name || p.description}</span>
                                    <span className="font-black text-red-500">-{p.amount.toLocaleString()}</span>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>

            {/* Posted Ledger Entries for the Day */}
            <div className="bg-surface rounded-3xl border border-cardAccent p-4">
                <h3 className="font-black text-textPrimary text-lg mb-4 flex items-center gap-2">
                    <FileText size={20} className="text-primary" />
                    {language === 'ar' ? 'القيود المحاسبية المرحّلة' : 'Posted Ledger Entries'} ({dailyData.postedEntries.length})
                </h3>
                <div className="space-y-2 max-h-60 overflow-y-auto">
                    {dailyData.postedEntries.length === 0 ? (
                        <p className="text-secondary text-center py-6">{language === 'ar' ? 'لا توجد قيود مرحّلة في هذا اليوم' : 'No posted ledger entries on this date'}</p>
                    ) : (
                        dailyData.postedEntries.map(je => {
                            const totalDebit = fromMinor(je.lines.reduce((s, l) => s + toMinor(l.debit), 0));
                            return (
                                <div key={je.id} className="flex justify-between items-center p-3 bg-background rounded-xl">
                                    <div>
                                        <span className="font-black text-primary mr-2">{je.entryNumber}</span>
                                        <span className="text-textPrimary font-bold">{je.description}</span>
                                    </div>
                                    <span className="font-black text-textPrimary">{totalDebit.toLocaleString()} {currency}</span>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
};

export default DailyJournal;

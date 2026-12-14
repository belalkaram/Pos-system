// المحاسبة - قائمة الدخل
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { TrendingUp, TrendingDown, Calendar } from 'lucide-react';
import { EmptyState } from '../../components/ui/Atoms';
import { useLedger } from '../../services/useLedger';
import { incomeStatement } from '../../services/accounting/reports';
import { ACC } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import { DateInput } from '../../components/ui/fields';

const IncomeStatement: React.FC = () => {
    const { settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [dateRange, setDateRange] = useState({
        from: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0],
        to: new Date().toISOString().split('T')[0]
    });

    // قائمة الدخل من القيود المرحّلة فقط
    const ledger = useLedger();
    const incomeData = useMemo(() => {
        const r = incomeStatement(ledger.accounts, ledger.entries, dateRange);
        const salesRevenue = r.totalRevenue;
        const costOfSales = fromMinor(r.expenses.filter(l => l.code === ACC.COGS).reduce((s, l) => s + toMinor(l.amount), 0));
        const grossProfit = r.grossProfit;
        const operatingExpenses = fromMinor(toMinor(r.totalExpenses) - toMinor(costOfSales));
        const netProfit = r.netIncome;
        return {
            revenueLines: r.revenue,
            salesRevenue, costOfSales, grossProfit, grossMargin: salesRevenue > 0 ? (grossProfit / salesRevenue) * 100 : 0,
            expenseLines: r.expenses.filter(l => l.code !== ACC.COGS), operatingExpenses, netProfit, netMargin: salesRevenue > 0 ? (netProfit / salesRevenue) * 100 : 0,
        };
    }, [ledger, dateRange]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'قائمة الدخل' : 'Income Statement'}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'الإيرادات والمصروفات' : 'Revenue and expenses'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Calendar size={18} className="text-secondary" />
                    <DateInput value={dateRange.from} onChange={e => setDateRange({ ...dateRange, from: e.target.value })} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" />
                    <span className="text-secondary">{language === 'ar' ? 'إلى' : 'to'}</span>
                    <DateInput value={dateRange.to} onChange={e => setDateRange({ ...dateRange, to: e.target.value })} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" />
                </div>
            </div>

            {ledger.entries.length === 0 ? (
                <div className="bg-surface rounded-3xl border border-cardAccent">
                    <EmptyState
                        icon={TrendingUp}
                        title={language === 'ar' ? 'لا توجد قيود مرحّلة بعد' : 'No posted entries yet'}
                        description={language === 'ar' ? 'ستظهر الإيرادات والمصروفات وصافي الربح فور تسجيل وترحيل العمليات المالية' : 'Revenue, expenses, and net profit will appear once entries are posted'}
                    />
                </div>
            ) : (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'الإيرادات' : 'Revenue'}</p><p className="text-xl font-black text-accentGreen">{incomeData.salesRevenue.toLocaleString()}</p></div>
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'تكلفة المبيعات' : 'COGS'}</p><p className="text-xl font-black text-red-500">{incomeData.costOfSales.toLocaleString()}</p></div>
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الربح' : 'Gross Profit'}</p><p className="text-xl font-black text-accentBlue">{incomeData.grossProfit.toLocaleString()}</p></div>
                        <div className={`p-4 rounded-3xl border ${incomeData.netProfit >= 0 ? 'bg-accentGreen/5 border-accentGreen/20' : 'bg-red-500/5 border-red-500/20'}`}><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'صافي الربح' : 'Net Profit'}</p><p className={`text-xl font-black ${incomeData.netProfit >= 0 ? 'text-accentGreen' : 'text-red-500'}`}>{incomeData.netProfit.toLocaleString()}</p></div>
                    </div>

                    <div className="bg-surface rounded-3xl border border-cardAccent p-3 sm:p-5 max-w-3xl mx-auto">
                        <h3 className="text-xl font-black text-center text-textPrimary mb-4">{language === 'ar' ? 'قائمة الدخل' : 'Income Statement'}</h3>

                        <div className="space-y-4">
                            {/* الإيرادات */}
                            <div className="bg-background rounded-2xl p-4 border border-cardAccent">
                                <h4 className="font-black text-accentGreen mb-4 flex items-center gap-2"><TrendingUp size={18} />{language === 'ar' ? 'الإيرادات' : 'Revenue'}</h4>
                                <div className="space-y-2 mb-3">
                                    {incomeData.revenueLines.length === 0 ? (
                                        <p className="text-sm text-secondary">{language === 'ar' ? 'لا توجد إيرادات في الفترة' : 'No revenue in period'}</p>
                                    ) : (
                                        incomeData.revenueLines.map(l => (
                                            <div key={l.code} className="flex justify-between text-sm">
                                                <span className="text-textPrimary font-bold">
                                                    <span className="font-mono text-secondary mr-1 ml-1">{l.code}</span>
                                                    {language === 'ar' ? l.nameAr : l.nameEn}
                                                </span>
                                                <span className={`font-bold ${l.amount < 0 ? 'text-red-500' : 'text-accentGreen'}`}>
                                                    {l.amount < 0 ? `(${Math.abs(l.amount).toLocaleString()})` : l.amount.toLocaleString()}
                                                </span>
                                            </div>
                                        ))
                                    )}
                                </div>
                                <div className="border-t border-cardAccent pt-3 flex justify-between font-black"><span>{language === 'ar' ? 'إجمالي الإيرادات' : 'Total Revenue'}</span><span className="text-accentGreen">{incomeData.salesRevenue.toLocaleString()} {currency}</span></div>
                            </div>

                            {/* تكلفة المبيعات */}
                            <div className="bg-background rounded-2xl p-4 border border-cardAccent">
                                <h4 className="font-black text-red-500 mb-4 flex items-center gap-2"><TrendingDown size={18} />{language === 'ar' ? 'تكلفة المبيعات' : 'Cost of Sales'}</h4>
                                <div className="flex justify-between"><span className="text-textPrimary">{language === 'ar' ? 'تكلفة البضاعة المباعة' : 'COGS'}</span><span className="font-bold text-red-500">({incomeData.costOfSales.toLocaleString()})</span></div>
                            </div>

                            {/* إجمالي الربح */}
                            <div className="bg-accentBlue/10 rounded-2xl p-4 border border-accentBlue/20">
                                <div className="flex justify-between font-black text-lg"><span className="text-accentBlue">{language === 'ar' ? 'إجمالي الربح' : 'Gross Profit'}</span><span className="text-accentBlue">{incomeData.grossProfit.toLocaleString()} {currency}</span></div>
                                <p className="text-secondary text-sm mt-1">{language === 'ar' ? 'هامش الربح:' : 'Margin:'} {incomeData.grossMargin.toFixed(1)}%</p>
                            </div>

                            {/* المصروفات */}
                            <div className="bg-background rounded-2xl p-4 border border-cardAccent">
                                <h4 className="font-black text-red-500 mb-4">{language === 'ar' ? 'المصروفات التشغيلية' : 'Operating Expenses'}</h4>
                                <div className="space-y-2 mb-3">
                                    {incomeData.expenseLines.map(l => (
                                        <div key={l.code} className="flex justify-between text-sm"><span className="text-secondary">{language === 'ar' ? l.nameAr : l.nameEn}</span><span className="font-bold text-textPrimary">({l.amount.toLocaleString()})</span></div>
                                    ))}
                                </div>
                                <div className="flex justify-between border-t border-cardAccent pt-3"><span className="text-textPrimary">{language === 'ar' ? 'إجمالي المصروفات' : 'Total Expenses'}</span><span className="font-bold text-red-500">({incomeData.operatingExpenses.toLocaleString()})</span></div>
                            </div>

                            {/* صافي الربح */}
                            <div className={`rounded-2xl p-4 border ${incomeData.netProfit >= 0 ? 'bg-accentGreen/10 border-accentGreen/20' : 'bg-red-500/10 border-red-500/20'}`}>
                                <div className="flex justify-between font-black text-xl">
                                    <span className={incomeData.netProfit >= 0 ? 'text-accentGreen' : 'text-red-500'}>{language === 'ar' ? 'صافي الربح' : 'Net Profit'}</span>
                                    <span className={incomeData.netProfit >= 0 ? 'text-accentGreen' : 'text-red-500'}>{incomeData.netProfit.toLocaleString()} {currency}</span>
                                </div>
                                <p className="text-secondary text-sm mt-1">{language === 'ar' ? 'هامش صافي الربح:' : 'Net Margin:'} {incomeData.netMargin.toFixed(1)}%</p>
                            </div>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};

export default IncomeStatement;

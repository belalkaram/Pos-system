// المحاسبة - قائمة الدخل والمقارنة الشهرية
import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { usePermissions } from '../../security/usePermissions';
import { TrendingUp, TrendingDown, Calendar, BarChart } from 'lucide-react';
import { EmptyState } from '../../components/ui/Atoms';
import { useLedger } from '../../services/useLedger';
import { computeIncomeStatementView, computeMonthlyProfits } from '../../services/accounting/monthlyProfits';
import { DateInput, Select } from '../../components/ui/fields';

export interface IncomeStatementProps {
    initialView?: 'statement' | 'monthly';
}

const IncomeStatement: React.FC<IncomeStatementProps> = ({ initialView = 'statement' }) => {
    const { settings } = useData();
    const { language } = useLanguage();
    const navigate = useNavigate();
    const perms = usePermissions();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const canViewStatement = perms.canAccessPath('/accounting/income-statement');
    const canViewMonthly = perms.canAccessPath('/treasury/monthly-profits');

    const resolvedInitialMode: 'statement' | 'monthly' =
        !canViewStatement && canViewMonthly
            ? 'monthly'
            : canViewStatement && !canViewMonthly
                ? 'statement'
                : initialView;

    const [viewMode, setViewMode] = useState<'statement' | 'monthly'>(resolvedInitialMode);

    useEffect(() => {
        if (!canViewStatement && canViewMonthly) {
            setViewMode('monthly');
        } else if (canViewStatement && !canViewMonthly) {
            setViewMode('statement');
        } else {
            setViewMode(initialView);
        }
    }, [initialView, canViewStatement, canViewMonthly]);

    const [dateRange, setDateRange] = useState({
        from: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0],
        to: new Date().toISOString().split('T')[0]
    });

    const currentYear = new Date().getFullYear();
    const [selectedYear, setSelectedYear] = useState(currentYear);
    const years = useMemo(
        () => [currentYear - 2, currentYear - 1, currentYear, currentYear + 1],
        [currentYear]
    );
    const months = useMemo(
        () => language === 'ar'
            ? ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
            : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
        [language]
    );

    // قائمة الدخل من القيود المرحّلة فقط
    const ledger = useLedger();
    const incomeData = useMemo(
        () => computeIncomeStatementView(ledger.accounts, ledger.entries, dateRange),
        [ledger.accounts, ledger.entries, dateRange],
    );
    const monthlySummary = useMemo(
        () => computeMonthlyProfits(ledger.accounts, ledger.entries, selectedYear, months),
        [ledger.accounts, ledger.entries, selectedYear, months],
    );

    const handleSwitchMode = (next: 'statement' | 'monthly') => {
        if (next === viewMode) return;
        setViewMode(next);
        navigate(next === 'monthly' ? '/treasury/monthly-profits' : '/accounting/income-statement');
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {viewMode === 'monthly'
                            ? (language === 'ar' ? 'الأرباح الشهرية' : 'Monthly Profits')
                            : (language === 'ar' ? 'قائمة الدخل' : 'Income Statement')}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {viewMode === 'monthly'
                            ? (language === 'ar' ? 'تقرير الأرباح الفعلي من قائمة الدخل (بدون ضريبة القيمة المضافة)' : 'Actual profit report from ledger income statements (ex-VAT)')
                            : (language === 'ar' ? 'الإيرادات والمصروفات' : 'Revenue and expenses')}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {canViewStatement && canViewMonthly && (
                        <div className="flex items-center gap-1 bg-surface p-1 rounded-2xl border border-cardAccent">
                            <button
                                type="button"
                                onClick={() => handleSwitchMode('statement')}
                                className={`px-4 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap ${viewMode === 'statement' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
                            >
                                {language === 'ar' ? 'قائمة الدخل' : 'Income Statement'}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleSwitchMode('monthly')}
                                className={`px-4 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap flex items-center gap-1.5 ${viewMode === 'monthly' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
                            >
                                <BarChart size={14} />
                                {language === 'ar' ? 'مقارنة شهرية' : 'Monthly Comparison'}
                            </button>
                        </div>
                    )}
                    {viewMode === 'monthly' ? (
                        <Select className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}>
                            {years.map(y => <option key={y} value={y}>{y}</option>)}
                        </Select>
                    ) : (
                        <>
                            <Calendar size={18} className="text-secondary" />
                            <DateInput value={dateRange.from} onChange={e => setDateRange({ ...dateRange, from: e.target.value })} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" />
                            <span className="text-secondary">{language === 'ar' ? 'إلى' : 'to'}</span>
                            <DateInput value={dateRange.to} onChange={e => setDateRange({ ...dateRange, to: e.target.value })} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" />
                        </>
                    )}
                </div>
            </div>

            {viewMode === 'monthly' ? (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الإيرادات (بدون ضريبة)' : 'Total Revenue (ex-VAT)'}</p>
                            <p className="text-xl font-black text-primary">{monthlySummary.totalRevenue.toLocaleString()} {currency}</p>
                        </div>
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'تكلفة المبيعات (COGS)' : 'COGS'}</p>
                            <p className="text-xl font-black text-red-500">{monthlySummary.totalCogs.toLocaleString()} {currency}</p>
                        </div>
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'المصاريف التشغيلية' : 'Operating Expenses'}</p>
                            <p className="text-xl font-black text-red-400">{monthlySummary.totalOperatingExpenses.toLocaleString()} {currency}</p>
                        </div>
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'صافي الربح' : 'Net Profit'}</p>
                            <p className={`text-xl font-black ${monthlySummary.totalProfit >= 0 ? 'text-accentGreen' : 'text-red-500'}`}>{monthlySummary.totalProfit.toLocaleString()} {currency}</p>
                        </div>
                    </div>

                    <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="w-full">
                                <thead>
                                    <tr className="border-b border-cardAccent bg-background/50">
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الشهر' : 'Month'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الإيرادات' : 'Revenue'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'تكلفة المبيعات' : 'COGS'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المصاريف التشغيلية' : 'Operating Expenses'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'صافي الربح' : 'Net Profit'}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {monthlySummary.monthlyData.map((m, i) => (
                                        <tr key={i} className="border-b border-cardAccent/50 hover:bg-background/30">
                                            <td className="p-3 font-black text-textPrimary">{m.month}</td>
                                            <td className="p-3 text-primary font-bold">{m.revenue.toLocaleString()}</td>
                                            <td className="p-3 text-red-500 font-bold">{m.cogs.toLocaleString()}</td>
                                            <td className="p-3 text-red-400 font-bold">{m.operatingExpenses.toLocaleString()}</td>
                                            <td className={`p-3 font-black ${m.profit >= 0 ? 'text-accentGreen' : 'text-red-500'}`}>{m.profit.toLocaleString()}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            ) : ledger.entries.length === 0 ? (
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

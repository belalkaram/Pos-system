// الخزينة - الأرباح الشهرية
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useLedger } from '../../services/useLedger';
import { incomeStatement } from '../../services/accounting/reports';
import { ACC } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import { Select } from '../../components/ui/fields';

const MonthlyProfits: React.FC = () => {
    const { settings } = useData();
    const { language } = useLanguage();
    const ledger = useLedger();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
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

    const monthlyData = useMemo(() => {
        return months.map((month, index) => {
            const monthStr = String(index + 1).padStart(2, '0');
            const lastDay = new Date(selectedYear, index + 1, 0).getDate();
            const from = `${selectedYear}-${monthStr}-01`;
            const to = `${selectedYear}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
            const stmt = incomeStatement(ledger.accounts, ledger.entries, { from, to });
            const cogsMinor = stmt.expenses
                .filter(l => l.code === ACC.COGS)
                .reduce((s, l) => s + toMinor(l.amount), 0);
            const operatingExpensesMinor = toMinor(stmt.totalExpenses) - cogsMinor;
            return {
                month,
                revenue: stmt.totalRevenue,
                cogs: fromMinor(cogsMinor),
                operatingExpenses: fromMinor(operatingExpensesMinor),
                profit: stmt.netIncome,
            };
        });
    }, [ledger.accounts, ledger.entries, selectedYear, months]);

    const totalRevenue = fromMinor(monthlyData.reduce((sum, m) => sum + toMinor(m.revenue), 0));
    const totalCogs = fromMinor(monthlyData.reduce((sum, m) => sum + toMinor(m.cogs), 0));
    const totalOperatingExpenses = fromMinor(monthlyData.reduce((sum, m) => sum + toMinor(m.operatingExpenses), 0));
    const totalProfit = fromMinor(monthlyData.reduce((sum, m) => sum + toMinor(m.profit), 0));

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-wrap gap-3 justify-between items-center">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'الأرباح الشهرية' : 'Monthly Profits'}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'تقرير الأرباح الفعلي من قائمة الدخل (بدون ضريبة القيمة المضافة)' : 'Actual profit report from ledger income statements (ex-VAT)'}</p>
                </div>
                <Select className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}>
                    {years.map(y => <option key={y} value={y}>{y}</option>)}
                </Select>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الإيرادات (بدون ضريبة)' : 'Total Revenue (ex-VAT)'}</p>
                    <p className="text-xl font-black text-primary">{totalRevenue.toLocaleString()} {currency}</p>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'تكلفة المبيعات (COGS)' : 'COGS'}</p>
                    <p className="text-xl font-black text-red-500">{totalCogs.toLocaleString()} {currency}</p>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'المصاريف التشغيلية' : 'Operating Expenses'}</p>
                    <p className="text-xl font-black text-red-400">{totalOperatingExpenses.toLocaleString()} {currency}</p>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'صافي الربح' : 'Net Profit'}</p>
                    <p className={`text-xl font-black ${totalProfit >= 0 ? 'text-accentGreen' : 'text-red-500'}`}>{totalProfit.toLocaleString()} {currency}</p>
                </div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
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
                        {monthlyData.map((m, i) => (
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
    );
};

export default MonthlyProfits;

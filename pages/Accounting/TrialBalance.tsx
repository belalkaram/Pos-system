// المحاسبة - ميزان المراجعة
import React, { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { Scale, TrendingUp, TrendingDown, Calendar } from 'lucide-react';
import { DateInput } from '../../components/ui/fields';
import { useLedger } from '../../services/useLedger';
import { trialBalance } from '../../services/accounting/reports';

const TrialBalance: React.FC = () => {
    const { settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const [from, setFrom] = useState<string>('');
    const [to, setTo] = useState<string>('');

    // ميزان المراجعة يُحسب من القيود المرحّلة فقط (وليس من حقل balance في الحسابات)
    const ledger = useLedger();
    const trialBalanceData = useMemo(() => {
        const tb = trialBalance(ledger.accounts, ledger.entries, {
            from: from || undefined,
            to: to || undefined,
        });
        return { items: tb.rows.map(r => ({ id: r.code, code: r.code, nameAr: r.nameAr, nameEn: r.nameEn, debit: r.debit, credit: r.credit })), totalDebit: tb.totalDebit, totalCredit: tb.totalCredit, isBalanced: tb.isBalanced };
    }, [ledger, from, to]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'ميزان المراجعة' : 'Trial Balance'}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'ملخص أرصدة الحسابات' : 'Summary of account balances'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Calendar size={18} className="text-secondary" />
                    <DateInput
                        value={from}
                        onChange={e => setFrom(e.target.value)}
                        placeholder={language === 'ar' ? 'من تاريخ' : 'From'}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary"
                    />
                    <span className="text-secondary">{language === 'ar' ? 'إلى' : 'to'}</span>
                    <DateInput
                        value={to}
                        onChange={e => setTo(e.target.value)}
                        placeholder={language === 'ar' ? 'إلى تاريخ' : 'To'}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary"
                    />
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center"><TrendingUp className="text-accentBlue" size={24} /></div>
                        <div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المدين' : 'Total Debit'}</p><p className="text-xl font-black text-accentBlue">{trialBalanceData.totalDebit.toLocaleString()}</p></div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center"><TrendingDown className="text-red-500" size={24} /></div>
                        <div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الدائن' : 'Total Credit'}</p><p className="text-xl font-black text-red-500">{trialBalanceData.totalCredit.toLocaleString()}</p></div>
                    </div>
                </div>
                <div className={`p-4 rounded-3xl border ${trialBalanceData.isBalanced ? 'bg-accentGreen/5 border-accentGreen/20' : 'bg-red-500/5 border-red-500/20'}`}>
                    <div className="flex items-center gap-4">
                        <div className={`w-11 h-11 rounded-2xl flex items-center justify-center ${trialBalanceData.isBalanced ? 'bg-accentGreen/10' : 'bg-red-500/10'}`}><Scale className={trialBalanceData.isBalanced ? 'text-accentGreen' : 'text-red-500'} size={24} /></div>
                        <div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'الحالة' : 'Status'}</p><p className={`text-xl font-black ${trialBalanceData.isBalanced ? 'text-accentGreen' : 'text-red-500'}`}>{trialBalanceData.isBalanced ? (language === 'ar' ? 'متوازن ✓' : 'Balanced ✓') : (language === 'ar' ? 'غير متوازن' : 'Unbalanced')}</p></div>
                    </div>
                </div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'رقم الحساب' : 'Account No.'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'اسم الحساب' : 'Account Name'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'مدين' : 'Debit'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'دائن' : 'Credit'}</th>
                    </tr></thead>
                    <tbody>
                        {trialBalanceData.items.length === 0 ? (
                            <tr><td colSpan={4} className="p-4 sm:p-6 text-center text-secondary">{language === 'ar' ? 'لا توجد حسابات' : 'No accounts'}</td></tr>
                        ) : (
                            trialBalanceData.items.map((acc: any) => (
                                <tr key={acc.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 font-mono text-primary">{acc.code || acc.id?.slice(-4)}</td>
                                    <td className="p-3 font-bold text-textPrimary">{language === 'ar' ? acc.nameAr : acc.nameEn || acc.name}</td>
                                    <td className="p-3 font-black text-accentBlue">{acc.debit > 0 ? acc.debit.toLocaleString() : '-'}</td>
                                    <td className="p-3 font-black text-red-500">{acc.credit > 0 ? acc.credit.toLocaleString() : '-'}</td>
                                </tr>
                            ))
                        )}
                    </tbody>
                    <tfoot className="bg-background/50 border-t-2 border-cardAccent">
                        <tr>
                            <td colSpan={2} className="p-3 font-black text-textPrimary">{language === 'ar' ? 'الإجمالي' : 'Total'}</td>
                            <td className="p-3 font-black text-accentBlue text-lg">{trialBalanceData.totalDebit.toLocaleString()} {currency}</td>
                            <td className="p-3 font-black text-red-500 text-lg">{trialBalanceData.totalCredit.toLocaleString()} {currency}</td>
                        </tr>
                    </tfoot>
                </table>
                </div>
            </div>
        </div>
    );
};

export default TrialBalance;

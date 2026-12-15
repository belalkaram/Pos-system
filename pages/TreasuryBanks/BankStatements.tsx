// الخزينة - كشف حساب البنك: مأخوذ من دفتر الأستاذ (حساب 1120) وليس من قائمة خاصة بالصفحة
import React, { useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { useLedger } from '../../services/useLedger';
import { ACC } from '../../services/accounting/chart';
import { toMinor, fromMinor } from '../../services/money';
import { FileText } from 'lucide-react';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

const BankStatements: React.FC = () => {
    const { language } = useLanguage();
    const { settings } = useData();
    const ledger = useLedger();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    // every posted journal line on the bank account, oldest first, with a running balance (bank is a debit-nature asset)
    const { rows, balance } = useMemo(() => {
        const list = ledger.entries
            .filter(e => e.status === 'posted')
            .flatMap(e => e.lines.filter(l => l.accountCode === ACC.BANK).map(l => ({ e, l })))
            .sort((a, b) => (a.e.date + a.e.entryNumber).localeCompare(b.e.date + b.e.entryNumber));
        let run = 0;
        const rows = list.map(({ e, l }) => {
            run += toMinor(l.debit) - toMinor(l.credit);
            return { id: `${e.id}-${l.accountCode}-${l.debit}-${l.credit}`, date: e.date, entryNumber: e.entryNumber, description: e.description, debit: l.debit, credit: l.credit, running: fromMinor(run) };
        });
        return { rows, balance: fromMinor(run) };
    }, [ledger]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div><h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'كشف حساب البنك' : 'Bank Statement'}</h2>
                <p className="text-secondary text-xs font-bold mt-1">{language === 'ar' ? 'من دفتر الأستاذ — حساب البنوك وشبكة المدفوعات (1120)' : 'From the general ledger — account 1120'}</p></div>

            <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'رصيد الحساب' : 'Account Balance'}</p>
                <p className={`text-xl font-black ${balance >= 0 ? 'text-accentGreen' : 'text-red-500'}`}>{balance.toLocaleString()} {currency}</p>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-x-auto">
                <table className="w-full min-w-[640px]">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'القيد' : 'Entry'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'البيان' : 'Description'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'وارد' : 'In'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'صادر' : 'Out'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الرصيد' : 'Balance'}</th>
                    </tr></thead>
                    <tbody>
                        {rows.length === 0 ? <tr><td colSpan={6} className="p-4 sm:p-6 text-center text-secondary"><FileText size={40} className="mx-auto text-secondary/30 mb-3" />{language === 'ar' ? 'لا توجد حركات بنكية بعد' : 'No bank movements yet'}</td></tr> :
                            [...rows].reverse().map(r => (
                                <tr key={r.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 text-secondary">{new Date(r.date).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}</td>
                                    <td className="p-3 text-secondary font-bold">{r.entryNumber}</td>
                                    <td className="p-3 text-textPrimary">{r.description}</td>
                                    <td className="p-3">{r.debit > 0 && <span className="text-accentGreen font-black">+{r.debit.toLocaleString()}</span>}</td>
                                    <td className="p-3">{r.credit > 0 && <span className="text-red-500 font-black">-{r.credit.toLocaleString()}</span>}</td>
                                    <td className="p-3 font-black text-textPrimary">{r.running.toLocaleString()}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default BankStatements;

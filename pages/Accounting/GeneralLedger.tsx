// المحاسبة - الأستاذ العام
// عرض حركة جميع الحسابات

import React, { useState, useMemo } from 'react';
import { useLedger } from '../../services/useLedger';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { generalLedger } from '../../services/accounting/reports';
import { dateOnly } from '../../services/accounting/journal';
import { isPostable } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import {
    BookOpen, Search, TrendingUp, TrendingDown, DollarSign
} from 'lucide-react';
import { Select, DateInput } from '../../components/ui/fields';

interface LedgerRowItem {
    id: string;
    date: string;
    entryNumber: string;
    accountCode: string;
    accountName: string;
    description: string;
    debit: number;
    credit: number;
    balance: number;
}

const GeneralLedger: React.FC = () => {
    const { settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const dateLocale = language === 'ar' ? 'ar-EG' : 'en-US';

    const ledgerState = useLedger();
    const accounts = ledgerState.accounts;
    const journalEntries = ledgerState.entries;

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedAccount, setSelectedAccount] = useState<string>('all');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');

    const selectableAccounts = useMemo(() => {
        const usedCodes = new Set<string>();
        for (const je of journalEntries) {
            if (je.status !== 'posted') continue;
            for (const line of je.lines || []) usedCodes.add(line.accountCode);
        }
        return accounts
            .filter(a => isPostable(a, accounts) || usedCodes.has(a.code))
            .sort((a, b) => a.code.localeCompare(b.code));
    }, [accounts, journalEntries]);

    const { openingBalance, closingBalance, filteredEntries } = useMemo(() => {
        const range = { from: dateFrom || undefined, to: dateTo || undefined };
        const q = searchQuery.trim().toLowerCase();
        const matchesQuery = (row: LedgerRowItem) =>
            !q ||
            row.description.toLowerCase().includes(q) ||
            row.accountName.toLowerCase().includes(q) ||
            row.accountCode.toLowerCase().includes(q) ||
            row.entryNumber.toLowerCase().includes(q);

        if (selectedAccount !== 'all') {
            const acc = accounts.find(a => a.code === selectedAccount);
            if (!acc) return { openingBalance: 0, closingBalance: 0, filteredEntries: [] as LedgerRowItem[] };
            const gl = generalLedger(acc, journalEntries, range);
            const accName = language === 'ar' ? acc.nameAr : acc.nameEn;
            const rows: LedgerRowItem[] = gl.rows
                .map((r, idx) => ({
                    id: `${acc.code}-${r.entryNumber}-${idx}`,
                    date: dateOnly(r.date),
                    entryNumber: r.entryNumber,
                    accountCode: acc.code,
                    accountName: accName,
                    description: r.description,
                    debit: r.debit,
                    credit: r.credit,
                    balance: r.balance,
                }))
                .filter(matchesQuery);
            return { openingBalance: gl.opening, closingBalance: gl.closing, filteredEntries: rows };
        }

        const allRows: LedgerRowItem[] = [];
        for (const acc of selectableAccounts) {
            const gl = generalLedger(acc, journalEntries, range);
            const accName = language === 'ar' ? acc.nameAr : acc.nameEn;
            gl.rows.forEach((r, idx) => {
                allRows.push({
                    id: `${acc.code}-${r.entryNumber}-${idx}`,
                    date: dateOnly(r.date),
                    entryNumber: r.entryNumber,
                    accountCode: acc.code,
                    accountName: accName,
                    description: r.description,
                    debit: r.debit,
                    credit: r.credit,
                    balance: r.balance,
                });
            });
        }
        allRows.sort((a, b) => a.date.localeCompare(b.date) || a.entryNumber.localeCompare(b.entryNumber));
        const filtered = allRows.filter(matchesQuery);
        return { openingBalance: 0, closingBalance: 0, filteredEntries: filtered };
    }, [accounts, selectableAccounts, journalEntries, selectedAccount, dateFrom, dateTo, searchQuery, language]);

    const stats = useMemo(() => {
        const debitMinor = filteredEntries.reduce((sum, e) => sum + toMinor(e.debit), 0);
        const creditMinor = filteredEntries.reduce((sum, e) => sum + toMinor(e.credit), 0);
        return {
            totalDebit: fromMinor(debitMinor),
            totalCredit: fromMinor(creditMinor),
            netDiff: fromMinor(debitMinor - creditMinor),
            entriesCount: filteredEntries.length,
            accountsCount: new Set(filteredEntries.map(e => e.accountCode)).size,
        };
    }, [filteredEntries]);

    const formatDisplayDate = (isoDay: string) =>
        new Date(dateOnly(isoDay) + 'T00:00:00').toLocaleDateString(dateLocale);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'الأستاذ العام' : 'General Ledger'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'عرض حركة جميع الحسابات' : 'View all account movements'}
                    </p>
                </div>

                <div className="toolbar-row flex items-center gap-3 flex-wrap">
                    <div className="relative toolbar-search">
                        <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                        <input
                            type="text"
                            placeholder={language === 'ar' ? 'بحث...' : 'Search...'}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary placeholder:text-secondary/50 w-48"
                        />
                    </div>

                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={selectedAccount}
                        onChange={(e) => setSelectedAccount(e.target.value)}
                    >
                        <option value="all">{language === 'ar' ? 'جميع الحسابات' : 'All Accounts'}</option>
                        {selectableAccounts.map(acc => (
                            <option key={acc.code} value={acc.code}>
                                {acc.code} - {language === 'ar' ? acc.nameAr : acc.nameEn}
                            </option>
                        ))}
                    </Select>

                    <DateInput
                        value={dateFrom}
                        onChange={(e) => setDateFrom(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    />
                    <DateInput
                        value={dateTo}
                        onChange={(e) => setDateTo(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    />
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <BookOpen className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عدد القيود' : 'Entries'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.entriesCount}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المدين' : 'Total Debit'}</p>
                            <p className="text-xl font-black text-red-500">{stats.totalDebit.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <TrendingDown className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الدائن' : 'Total Credit'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.totalCredit.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">
                                {selectedAccount !== 'all'
                                    ? (language === 'ar' ? 'الرصيد الختامي' : 'Closing Balance')
                                    : (language === 'ar' ? 'الحسابات' : 'Accounts')}
                            </p>
                            <p className="text-xl font-black text-accentBlue">
                                {selectedAccount !== 'all'
                                    ? `${closingBalance.toLocaleString()} ${currency}`
                                    : stats.accountsCount}
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Ledger Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'رقم القيد' : 'Entry #'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحساب' : 'Account'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'البيان' : 'Description'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'مدين' : 'Debit'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'دائن' : 'Credit'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الرصيد' : 'Balance'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {selectedAccount !== 'all' && (dateFrom || openingBalance !== 0) && (
                            <tr className="border-b border-cardAccent/50 bg-primary/5">
                                <td className="p-3 text-secondary font-bold">{dateFrom ? formatDisplayDate(dateFrom) : '-'}</td>
                                <td className="p-3 text-secondary font-bold">-</td>
                                <td className="p-3 font-black text-primary">
                                    {selectedAccount} - {language === 'ar' ? accounts.find(a => a.code === selectedAccount)?.nameAr : accounts.find(a => a.code === selectedAccount)?.nameEn}
                                </td>
                                <td className="p-3 font-bold text-textPrimary">{language === 'ar' ? 'الرصيد الافتتاحي' : 'Opening Balance'}</td>
                                <td className="p-3"></td>
                                <td className="p-3"></td>
                                <td className="p-3 font-black text-accentBlue">{openingBalance.toLocaleString()} {currency}</td>
                            </tr>
                        )}
                        {filteredEntries.length === 0 ? (
                            <tr>
                                <td colSpan={7} className="p-4 sm:p-6 text-center">
                                    <BookOpen size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد قيود' : 'No entries found'}</p>
                                    <p className="text-secondary/60 text-sm mt-2">{language === 'ar' ? 'أضف قيود يومية وقم بترحيلها' : 'Add and post journal entries'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredEntries.map(entry => (
                                <tr key={entry.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                    <td className="p-3"><span className="text-secondary font-bold">{formatDisplayDate(entry.date)}</span></td>
                                    <td className="p-3"><span className="text-secondary font-bold">{entry.entryNumber}</span></td>
                                    <td className="p-3"><span className="font-black text-primary">{entry.accountCode} - {entry.accountName}</span></td>
                                    <td className="p-3"><span className="text-textPrimary">{entry.description}</span></td>
                                    <td className="p-3">
                                        {entry.debit > 0 && <span className="font-black text-red-500">{entry.debit.toLocaleString()}</span>}
                                    </td>
                                    <td className="p-3">
                                        {entry.credit > 0 && <span className="font-black text-accentGreen">{entry.credit.toLocaleString()}</span>}
                                    </td>
                                    <td className="p-3">
                                        <span className={`font-black ${entry.balance >= 0 ? 'text-accentBlue' : 'text-red-500'}`}>
                                            {entry.balance.toLocaleString()} {currency}
                                        </span>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                    {(filteredEntries.length > 0 || (selectedAccount !== 'all' && openingBalance !== 0)) && (
                        <tfoot>
                            <tr className="bg-background/50 border-t-2 border-cardAccent">
                                <td colSpan={4} className="p-3 font-black text-textPrimary text-right">{language === 'ar' ? 'الإجمالي' : 'Total'}</td>
                                <td className="p-3"><span className="font-black text-red-500">{stats.totalDebit.toLocaleString()}</span></td>
                                <td className="p-3"><span className="font-black text-accentGreen">{stats.totalCredit.toLocaleString()}</span></td>
                                <td className="p-3">
                                    <span className={`font-black ${(selectedAccount !== 'all' ? closingBalance : stats.netDiff) >= 0 ? 'text-accentBlue' : 'text-red-500'}`}>
                                        {(selectedAccount !== 'all' ? closingBalance : stats.netDiff).toLocaleString()} {currency}
                                    </span>
                                </td>
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
        </div>
    );
};

export default GeneralLedger;

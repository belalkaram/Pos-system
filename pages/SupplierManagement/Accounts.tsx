// إدارة الموردين - حسابات الموردين
// كشف حساب تفصيلي للموردين

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useLedger } from '../../services/useLedger';
import { partyStatement } from '../../services/accounting/ledger';
import { fromMinor, toMinor } from '../../services/money';
import {
    FileText, User, Printer,
    TrendingUp, TrendingDown, DollarSign
} from 'lucide-react';
import { Select, DateInput } from '../../components/ui/fields';
import { printAccountStatement } from '../../utils/printService';
import { showAlert } from '../../store/toastStore';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

const SupplierAccountsPage: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { suppliers, settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [selectedSupplier, setSelectedSupplier] = useState<string>('all');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');

    // Statement rows come from the posted journal only (purchases, payments, returns, opening balance)
    const ledgerState = useLedger();
    const { withBalance, periodRows } = useMemo(() => {
        const allRowsWithBalance: any[] = [];
        const rawPeriodRows: any[] = [];
        const targetSuppliers = suppliers.filter(sp => selectedSupplier === 'all' || sp.id === selectedSupplier);

        targetSuppliers.forEach(sp => {
            const entries = partyStatement(ledgerState.entries, 'supplier', sp.id);
            const openingMinor = dateFrom
                ? entries.filter(r => r.date < dateFrom).reduce((b, r) => b + toMinor(r.debit) - toMinor(r.credit), 0)
                : 0;
            const inRange = entries.filter(t => (!dateFrom || t.date >= dateFrom) && (!dateTo || t.date <= dateTo));

            if (dateFrom && (selectedSupplier !== 'all' || openingMinor !== 0)) {
                allRowsWithBalance.push({
                    id: `open-${sp.id}`,
                    date: dateFrom,
                    supplierId: sp.id,
                    supplierName: sp.name,
                    description: language === 'ar' ? 'رصيد افتتاحي (ما قبل الفترة)' : 'Opening Balance (prior)',
                    debit: 0,
                    credit: 0,
                    balance: fromMinor(openingMinor),
                    isOpening: true,
                });
            }

            let runningMinor = openingMinor;
            inRange.forEach(r => {
                runningMinor += toMinor(r.debit) - toMinor(r.credit);
                const row = {
                    ...r,
                    supplierId: sp.id,
                    supplierName: sp.name,
                    balance: fromMinor(runningMinor),
                };
                rawPeriodRows.push(row);
                allRowsWithBalance.push(row);
            });
        });

        allRowsWithBalance.sort((x, y) => {
            const cmp = x.date.localeCompare(y.date);
            if (cmp !== 0) return cmp;
            if (x.isOpening && !y.isOpening) return -1;
            if (!x.isOpening && y.isOpening) return 1;
            return 0;
        });

        return { withBalance: allRowsWithBalance, periodRows: rawPeriodRows };
    }, [ledgerState, suppliers, selectedSupplier, dateFrom, dateTo, language]);

    // إحصائيات
    const stats = useMemo(() => {
        const totalDebit = fromMinor(periodRows.reduce((sum, t) => sum + toMinor(t.debit), 0));
        const totalCredit = fromMinor(periodRows.reduce((sum, t) => sum + toMinor(t.credit), 0));
        return {
            totalDebit,
            totalCredit,
            balance: fromMinor(toMinor(totalDebit) - toMinor(totalCredit)),
            suppliersCount: new Set(withBalance.map(t => t.supplierId)).size,
            totalPayables: fromMinor(suppliers.reduce((sum, s) => sum + toMinor(s.balance || 0), 0))
        };
    }, [periodRows, withBalance, suppliers]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'حسابات الموردين' : 'Supplier Accounts'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'كشف حساب تفصيلي للموردين' : 'Detailed supplier account statements'}
                    </p>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={selectedSupplier}
                        onChange={(e) => setSelectedSupplier(e.target.value)}
                    >
                        <option value="all">{language === 'ar' ? 'جميع الموردين' : 'All Suppliers'}</option>
                        {suppliers.map(s => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                    </Select>

                    <DateInput
                        value={dateFrom}
                        onChange={(e) => setDateFrom(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        placeholder={language === 'ar' ? 'من' : 'From'}
                    />
                    <DateInput
                        value={dateTo}
                        onChange={(e) => setDateTo(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        placeholder={language === 'ar' ? 'إلى' : 'To'}
                    />

                    {allowed('supplier_accounts', 'print') && <button
                        onClick={() => {
                            const sp = suppliers.find(s => s.id === selectedSupplier);
                            if (!sp) {
                                showAlert(language === 'ar' ? 'اختر مورداً محدداً أولاً لطباعة كشف الحساب' : 'Select a specific supplier first to print statement');
                                return;
                            }
                            const openingBal = dateFrom
                                ? fromMinor(partyStatement(ledgerState.entries, 'supplier', sp.id)
                                    .filter(r => r.date < dateFrom)
                                    .reduce((b, r) => b + toMinor(r.debit) - toMinor(r.credit), 0))
                                : 0;
                            const spRows = withBalance.filter(r => r.supplierId === sp.id && !r.isOpening);
                            const closingBal = spRows.length > 0 ? spRows[spRows.length - 1].balance : openingBal;
                            printAccountStatement({
                                accountName: sp.name,
                                accountType: 'supplier',
                                dateFrom: dateFrom || '-',
                                dateTo: dateTo || new Date().toISOString().split('T')[0],
                                openingBalance: openingBal,
                                transactions: spRows.map(r => ({
                                    date: r.date,
                                    description: r.description,
                                    // AP liability: settlements/payments/returns are Debit, purchases/increases are Credit
                                    debit: r.credit,
                                    credit: r.debit,
                                    balance: r.balance,
                                })),
                                closingBalance: closingBal,
                                currency,
                                settings,
                            });
                        }}
                        className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all font-black text-sm"
                    >
                        <Printer size={18} />
                        {language === 'ar' ? 'طباعة كشف الحساب' : 'Print Statement'}
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <User className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'الموردين' : 'Suppliers'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.suppliersCount}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المشتريات' : 'Total Purchases'}</p>
                            <p className="text-xl font-black text-red-500">{stats.totalDebit.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <TrendingDown className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المدفوعات' : 'Total Payments'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.totalCredit.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المستحق' : 'Total Payable'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.totalPayables.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Transactions Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-x-auto">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المورد' : 'Supplier'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'البيان' : 'Description'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'مدين (سداد / مرتجع)' : 'Debit (Payments)'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'دائن (مشتريات)' : 'Credit (Purchases)'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الرصيد المستحق' : 'Payable Balance'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {withBalance.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="p-4 sm:p-6 text-center">
                                    <FileText size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد حركات' : 'No transactions found'}</p>
                                </td>
                            </tr>
                        ) : (
                            withBalance.map(t => (
                                <tr key={t.id} className={`border-b border-cardAccent/50 hover:bg-background/30 transition-colors ${t.isOpening ? 'bg-background/20' : ''}`}>
                                    <td className="p-3"><span className="text-secondary font-bold">{new Date(t.date).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}</span></td>
                                    <td className="p-3">
                                        <div className="flex items-center gap-2">
                                            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-black text-sm">
                                                {t.supplierName?.charAt(0)}
                                            </div>
                                            <span className="font-bold text-textPrimary">{t.supplierName}</span>
                                        </div>
                                    </td>
                                    <td className="p-3"><span className="font-bold text-textPrimary">{t.description}</span></td>
                                    <td className="p-3">
                                        {t.credit > 0 && <span className="font-black text-accentGreen">{t.credit.toLocaleString()}</span>}
                                    </td>
                                    <td className="p-3">
                                        {t.debit > 0 && <span className="font-black text-red-500">{t.debit.toLocaleString()}</span>}
                                    </td>
                                    <td className="p-3">
                                        <span className={`font-black ${t.balance > 0 ? 'text-red-500' : 'text-accentGreen'}`}>
                                            {t.balance.toLocaleString()} {currency}
                                        </span>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default SupplierAccountsPage;

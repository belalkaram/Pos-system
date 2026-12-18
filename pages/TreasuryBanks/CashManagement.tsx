// الخزينة والبنوك - إدارة النقدية
// Cash Management

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useLedger } from '../../services/useLedger';
import { accountBalance } from '../../services/accounting/reports';
import { ACC } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import { TREASURY_PREFIX } from '../../services/treasuryPrefixes';
import { TreasuryTransaction } from '../../types';
import {
    Banknote, Search, Plus, XCircle, Wallet,
    TrendingUp, TrendingDown, Calendar
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { Select, NumberInput } from '../../components/ui/fields';
import { RangeFilter, useRangeBounds } from '../../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../../services/dashboard/range';

interface CashTransaction {
    id: string;
    date: string;
    type: 'in' | 'out';
    amount: number;
    description: string;
    category: string;
    reference?: string;
}

const CashManagement: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { settings, treasury, addTransaction } = useData();
    const { language } = useLanguage();
    const ledger = useLedger();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    // Filter cash-only rows so bank/card rows don't pollute cash movements
    const transactions = useMemo<CashTransaction[]>(() => treasury
        .filter(t => t.paymentMethod !== 'bank')
        .map(t => ({
            id: t.id,
            date: t.date.slice(0, 10),
            type: t.type === 'income' ? 'in' : 'out',
            amount: t.amount,
            description: t.description,
            category: t.category,
            reference: t.referenceId,
        })), [treasury]);

    // Authoritative Cash GL 1110 balance from the ledger
    const glCashBalance = useMemo(
        () => accountBalance(ledger.accounts, ledger.entries, ACC.CASH),
        [ledger.accounts, ledger.entries]
    );

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('all'));
    const { range: periodRange } = useRangeBounds(rangeSpec);
    const [filterType, setFilterType] = useState<string>('all');
    const [formData, setFormData] = useState({
        type: 'in' as 'in' | 'out',
        amount: 0,
        description: '',
        category: 'general' as TreasuryTransaction['category'],
        reference: ''
    });

    const categories: { value: TreasuryTransaction['category']; labelAr: string; labelEn: string }[] = [
        { value: 'general', labelAr: 'عام', labelEn: 'General' },
        { value: 'debt_payment', labelAr: 'تسوية ذمم', labelEn: 'Debt Settlement' },
        { value: 'sales', labelAr: 'مبيعات', labelEn: 'Sales' },
        { value: 'purchases', labelAr: 'مشتريات', labelEn: 'Purchases' },
        { value: 'salaries', labelAr: 'رواتب', labelEn: 'Salaries' },
        { value: 'rent', labelAr: 'إيجار', labelEn: 'Rent' },
        { value: 'maintenance', labelAr: 'صيانة', labelEn: 'Maintenance' },
        { value: 'utilities', labelAr: 'مرافق وكهرباء', labelEn: 'Utilities' },
        { value: 'other', labelAr: 'أخرى', labelEn: 'Other' },
    ];

    const filteredTransactions = transactions.filter(t => {
        const matchesSearch = t.description.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesType = filterType === 'all' || t.type === filterType;
        return matchesSearch && matchesType && inRangeValue(t.date, periodRange);
    }).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const handleAdd = () => {
        if (formData.amount <= 0 || !formData.description.trim()) {
            showAlert(language === 'ar' ? 'يرجى إدخال المبلغ والوصف' : 'Please enter amount and description');
            return;
        }

        const res = addTransaction({
            id: `${TREASURY_PREFIX.MANUAL_CASH}${Date.now()}`,
            type: formData.type === 'in' ? 'income' : 'expense',
            category: formData.category,
            paymentMethod: 'cash',
            amount: formData.amount,
            date: new Date().toISOString(),
            description: formData.description.trim(),
            referenceId: formData.reference.trim() || undefined,
        });
        if (!res.ok) {
            showAlert(res.message || (language === 'ar' ? 'تعذر تسجيل الحركة النقدية' : 'Failed to record cash transaction'));
            return;
        }
        closeModal();
    };

    const closeModal = () => {
        setShowModal(false);
        setFormData({ type: 'in', amount: 0, description: '', category: 'general', reference: '' });
    };

    const stats = useMemo(() => {
        const totalInMinor = transactions.filter(t => t.type === 'in').reduce((sum, t) => sum + toMinor(t.amount), 0);
        const totalOutMinor = transactions.filter(t => t.type === 'out').reduce((sum, t) => sum + toMinor(t.amount), 0);
        const todayStr = new Date().toISOString().split('T')[0];
        const todayTransactions = transactions.filter(t => t.date === todayStr);
        const todayInMinor = todayTransactions.filter(t => t.type === 'in').reduce((sum, t) => sum + toMinor(t.amount), 0);
        const todayOutMinor = todayTransactions.filter(t => t.type === 'out').reduce((sum, t) => sum + toMinor(t.amount), 0);
        return {
            balance: glCashBalance,
            totalIn: fromMinor(totalInMinor),
            totalOut: fromMinor(totalOutMinor),
            todayIn: fromMinor(todayInMinor),
            todayOut: fromMinor(todayOutMinor),
        };
    }, [transactions, glCashBalance]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'إدارة النقدية' : 'Cash Management'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'متابعة حركة الصندوق (حساب 1110)' : 'Track cash flow (GL 1110)'}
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

                    <RangeFilter value={rangeSpec} onChange={setRangeSpec} language={language} label={language === 'ar' ? 'فلتر الحركات' : 'Movements filter'} />

                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={filterType}
                        onChange={(e) => setFilterType(e.target.value)}
                    >
                        <option value="all">{language === 'ar' ? 'الكل' : 'All'}</option>
                        <option value="in">{language === 'ar' ? 'وارد' : 'In'}</option>
                        <option value="out">{language === 'ar' ? 'صادر' : 'Out'}</option>
                    </Select>

                    {allowed('cash', 'create') && <button aria-label={language === 'ar' ? 'حركة جديدة' : 'New Transaction'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'حركة جديدة' : 'New Transaction'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Wallet className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'رصيد الصندوق (1110)' : 'Cash Balance (1110)'}</p>
                            <p className="text-xl font-black text-primary">{stats.balance.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الوارد' : 'Total In'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.totalIn.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <TrendingDown className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الصادر' : 'Total Out'}</p>
                            <p className="text-xl font-black text-red-500">{stats.totalOut.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <Calendar className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'حركة اليوم' : 'Today'}</p>
                            <p className="text-lg font-black">
                                <span className="text-accentGreen">+{stats.todayIn.toLocaleString()}</span>
                                <span className="text-secondary mx-1">/</span>
                                <span className="text-red-500">-{stats.todayOut.toLocaleString()}</span>
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Transactions Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'النوع' : 'Type'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الوصف' : 'Description'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المرجع' : 'Reference'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredTransactions.length === 0 ? (
                            <tr>
                                <td colSpan={5} className="p-4 sm:p-6 text-center">
                                    <Banknote size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد حركات' : 'No transactions'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredTransactions.map(t => (
                                <tr key={t.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                    <td className="p-3"><span className="text-secondary font-bold">{new Date(t.date + 'T00:00:00').toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US')}</span></td>
                                    <td className="p-3 text-center">
                                        <span className={`px-3 py-1 rounded-lg text-xs font-black ${t.type === 'in' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>
                                            {t.type === 'in' ? (language === 'ar' ? 'وارد' : 'In') : (language === 'ar' ? 'صادر' : 'Out')}
                                        </span>
                                    </td>
                                    <td className="p-3"><span className="font-bold text-textPrimary">{t.description}</span></td>
                                    <td className="p-3"><span className="text-secondary">{t.reference || '-'}</span></td>
                                    <td className="p-3">
                                        <span className={`font-black text-lg ${t.type === 'in' ? 'text-accentGreen' : 'text-red-500'}`}>
                                            {t.type === 'in' ? '+' : '-'}{t.amount.toLocaleString()} {currency}
                                        </span>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {language === 'ar' ? 'حركة نقدية جديدة' : 'New Cash Transaction'}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="flex gap-4">
                                <button
                                    onClick={() => setFormData({ ...formData, type: 'in' })}
                                    className={`flex-1 py-2.5 rounded-2xl font-black text-lg transition-all ${formData.type === 'in' ? 'bg-accentGreen text-white' : 'bg-background border border-cardAccent text-secondary'}`}
                                >
                                    {language === 'ar' ? 'وارد' : 'Cash In'}
                                </button>
                                <button
                                    onClick={() => setFormData({ ...formData, type: 'out' })}
                                    className={`flex-1 py-2.5 rounded-2xl font-black text-lg transition-all ${formData.type === 'out' ? 'bg-red-500 text-white' : 'bg-background border border-cardAccent text-secondary'}`}
                                >
                                    {language === 'ar' ? 'صادر' : 'Cash Out'}
                                </button>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'التصنيف' : 'Category'}
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.category}
                                    onChange={e => setFormData({ ...formData, category: e.target.value as TreasuryTransaction['category'] })}
                                >
                                    {categories.map(c => (
                                        <option key={c.value} value={c.value}>{language === 'ar' ? c.labelAr : c.labelEn}</option>
                                    ))}
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'المبلغ' : 'Amount'} *
                                </label>
                                <NumberInput
                                    type="number"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold text-xl focus:border-primary outline-none"
                                    value={formData.amount || ''}
                                    onChange={e => setFormData({ ...formData, amount: Number(e.target.value) })}
                                    placeholder="0.00"
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الوصف' : 'Description'} *
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.description}
                                    onChange={e => setFormData({ ...formData, description: e.target.value })}
                                    placeholder={language === 'ar' ? 'أدخل وصف الحركة...' : 'Enter description...'}
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'المرجع' : 'Reference'}
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.reference}
                                    onChange={e => setFormData({ ...formData, reference: e.target.value })}
                                    placeholder={language === 'ar' ? 'رقم الفاتورة أو السند...' : 'Invoice or receipt number...'}
                                />
                            </div>

                            <button
                                onClick={handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {language === 'ar' ? 'إضافة الحركة' : 'Add Transaction'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default CashManagement;

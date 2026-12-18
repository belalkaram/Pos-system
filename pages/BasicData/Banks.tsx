// البيانات الأساسية - البنوك
// إدارة الحسابات البنكية

import { usePermissions } from '../../security/usePermissions';
import { NumberInput } from '../../components/ui/fields';
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { useLedger } from '../../services/useLedger';
import {
    Building2, Search, Plus, XCircle, Trash2, Edit3,
    CreditCard, DollarSign, Grid, List
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';

interface Bank {
    id: string;
    name: string;
    accountNumber: string;
    iban?: string;
    balance: number;
    branch?: string;
    isActive: boolean;
}

const Banks: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings, postBankOpening, undoBankOpening } = useData();
    const ledger = useLedger();
    const isJournalled = (id: string) => ledger.entries.some(e => e.sourceType === 'opening_bank'
        && (e.sourceId === id || e.sourceId?.startsWith(id + '#')) && !ledger.entries.some(r => r.reversalOf === e.id));
    const recordOpening = (bank: Bank) => {
        const r = postBankOpening({ id: bank.id, name: bank.name, amount: bank.balance });
        if (!r.ok) showAlert(r.message || (language === 'ar' ? 'تعذر تسجيل الرصيد' : 'Could not record the balance'));
        return r.ok;
    };
    const unrecorded = (bank: Bank) => bank.balance !== 0 && !isJournalled(bank.id) && (
        (allowed('banks', 'create') && <button onClick={() => recordOpening(bank)} className="px-2 py-1 bg-primary/10 text-primary rounded-lg text-xs font-black">
            {language === 'ar' ? 'سجّل في الحسابات' : 'Record'}
        </button>)
    );
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [banks, setBanks] = useState<Bank[]>(() => {
        const saved = localStorage.getItem('banks_list');
        return saved ? JSON.parse(saved) : [];
    });

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
    const [editingBank, setEditingBank] = useState<Bank | null>(null);
    const [formData, setFormData] = useState({
        name: '',
        accountNumber: '',
        iban: '',
        balance: 0,
        branch: ''
    });

    const saveBanks = (data: Bank[]) => {
        localStorage.setItem('banks_list', JSON.stringify(data));
        setBanks(data);
    };

    const filteredBanks = banks.filter(b =>
        b.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        b.accountNumber.includes(searchQuery)
    );

    const handleAdd = () => {
        if (!formData.name.trim() || !formData.accountNumber.trim()) {
            showAlert(language === 'ar' ? 'يرجى إدخال اسم البنك ورقم الحساب' : 'Please enter bank name and account number');
            return;
        }

        const newBank: Bank = {
            id: Date.now().toString(),
            name: formData.name.trim(),
            accountNumber: formData.accountNumber.trim(),
            iban: formData.iban.trim(),
            balance: Number(formData.balance) || 0,
            branch: formData.branch.trim(),
            isActive: true
        };

        if (!recordOpening(newBank)) return;
        saveBanks([...banks, newBank]);
        closeModal();
    };

    const handleEdit = () => {
        if (!editingBank) return;
        if (!formData.name.trim() || !formData.accountNumber.trim()) {
            showAlert(language === 'ar' ? 'يرجى إدخال اسم البنك ورقم الحساب' : 'Please enter bank name and account number');
            return;
        }

        saveBanks(banks.map(b => b.id === editingBank.id ? {
            ...b,
            name: formData.name.trim(),
            accountNumber: formData.accountNumber.trim(),
            iban: formData.iban.trim(),
            balance: b.balance,
            branch: formData.branch.trim()
        } : b));
        closeModal();
    };

    const toggleActive = (id: string) => {
        saveBanks(banks.map(b => b.id === id ? { ...b, isActive: !b.isActive } : b));
    };

    const openEditModal = (bank: Bank) => {
        setEditingBank(bank);
        setFormData({
            name: bank.name,
            accountNumber: bank.accountNumber,
            iban: bank.iban || '',
            balance: bank.balance,
            branch: bank.branch || ''
        });
        setShowModal(true);
    };

    const closeModal = () => {
        setShowModal(false);
        setEditingBank(null);
        setFormData({ name: '', accountNumber: '', iban: '', balance: 0, branch: '' });
    };

    const handleDelete = async (id: string) => {
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا البنك؟' : 'Delete this bank?')) {
            const r = undoBankOpening(id);
            if (!r.ok) { showAlert(r.message || ''); return; }
            saveBanks(banks.filter(b => b.id !== id));
        }
    };

    const stats = useMemo(() => ({
        total: banks.length,
        totalBalance: banks.reduce((sum, b) => sum + b.balance, 0),
        active: banks.filter(b => b.isActive).length
    }), [banks]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'البنوك' : 'Banks'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'إدارة الحسابات البنكية' : 'Manage bank accounts'}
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

                    <div className="flex bg-surface rounded-xl border border-cardAccent">
                        <button onClick={() => setViewMode('grid')} className={`p-3 rounded-xl transition-all ${viewMode === 'grid' ? 'bg-primary text-background' : 'text-secondary'}`}>
                            <Grid size={18} />
                        </button>
                        <button onClick={() => setViewMode('list')} className={`p-3 rounded-xl transition-all ${viewMode === 'list' ? 'bg-primary text-background' : 'text-secondary'}`}>
                            <List size={18} />
                        </button>
                    </div>

                    {allowed('banks', 'create') && <button aria-label={language === 'ar' ? 'إضافة بنك' : 'Add Bank'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'إضافة بنك' : 'Add Bank'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Building2 className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عدد البنوك' : 'Total Banks'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.total}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الأرصدة الافتتاحية' : 'Total Opening Balances'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.totalBalance.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <CreditCard className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'بنوك نشطة' : 'Active Banks'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.active}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Banks Grid/List */}
            {viewMode === 'grid' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {filteredBanks.map(bank => (
                        <div key={bank.id} className="bg-surface p-4 rounded-3xl border border-cardAccent hover:border-primary/40 transition-all group">
                            <div className="flex items-start justify-between mb-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                                        <Building2 className="text-primary" size={24} />
                                    </div>
                                    <div>
                                        <h3 className="font-black text-textPrimary">{bank.name}</h3>
                                        <p className="text-xs text-secondary">{bank.branch}</p>
                                    </div>
                                </div>
                                <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                    {allowed('banks', 'update') && <button onClick={() => openEditModal(bank)} className="p-2 bg-background border border-cardAccent text-primary rounded-lg hover:bg-primary hover:text-background transition-all">
                                        <Edit3 size={14} />
                                    </button>}
                                    {allowed('banks', 'delete') && <button onClick={() => handleDelete(bank.id)} className="p-2 bg-background border border-cardAccent text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all">
                                        <Trash2 size={14} />
                                    </button>}
                                </div>
                            </div>
                            <div className="bg-background rounded-xl p-4 border border-cardAccent mb-3">
                                <p className="text-xs text-secondary font-black uppercase mb-1">{language === 'ar' ? 'رقم الحساب' : 'Account #'}</p>
                                <p className="font-mono text-textPrimary font-bold">{bank.accountNumber}</p>
                            </div>
                            <div className="flex items-center justify-between">
                                <span className="text-secondary text-sm">{language === 'ar' ? 'الرصيد الافتتاحي' : 'Opening Balance'}</span>
                                {unrecorded(bank)}
                                <span className="font-black text-xl text-accentGreen">{bank.balance.toLocaleString()} {currency}</span>
                            </div>
                            <div className="mt-3 pt-3 border-t border-cardAccent flex items-center justify-between">
                                <span className="text-xs text-secondary font-bold">{language === 'ar' ? 'الحالة' : 'Status'}</span>
                                <button disabled={!allowed('banks', 'update')}
                                    onClick={() => toggleActive(bank.id)}
                                    className={`px-3 py-1 rounded-lg text-xs font-black ${bank.isActive ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}
                                >
                                    {bank.isActive ? (language === 'ar' ? 'نشط' : 'Active') : (language === 'ar' ? 'معطل' : 'Inactive')}
                                </button>
                            </div>
                        </div>
                    ))}
                    {filteredBanks.length === 0 && (
                        <div className="col-span-full text-center py-10">
                            <Building2 size={48} className="mx-auto text-secondary/30 mb-4" />
                            <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد بنوك' : 'No banks found'}</p>
                        </div>
                    )}
                </div>
            ) : (
                <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                    <table className="w-full">
                        <thead>
                            <tr className="border-b border-cardAccent bg-background/50">
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'البنك' : 'Bank'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'رقم الحساب' : 'Account #'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الفرع' : 'Branch'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الرصيد الافتتاحي' : 'Opening Balance'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredBanks.map(bank => (
                                <tr key={bank.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                    <td className="p-3"><span className="font-black text-textPrimary">{bank.name}</span></td>
                                    <td className="p-3"><span className="font-mono text-secondary">{bank.accountNumber}</span></td>
                                    <td className="p-3"><span className="text-secondary">{bank.branch}</span></td>
                                    <td className="p-3"><span className="font-black text-accentGreen">{bank.balance.toLocaleString()} {currency}</span> {unrecorded(bank)}</td>
                                    <td className="p-3 text-center">
                                        <button disabled={!allowed('banks', 'update')}
                                            onClick={() => toggleActive(bank.id)}
                                            className={`px-3 py-1 rounded-lg text-xs font-black ${bank.isActive ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}
                                        >
                                            {bank.isActive ? (language === 'ar' ? 'نشط' : 'Active') : (language === 'ar' ? 'معطل' : 'Inactive')}
                                        </button>
                                    </td>
                                    <td className="p-3">
                                        <div className="flex justify-center gap-2">
                                            {allowed('banks', 'update') && <button onClick={() => openEditModal(bank)} className="p-2 bg-primary/10 text-primary rounded-lg hover:bg-primary hover:text-white transition-all"><Edit3 size={14} /></button>}
                                            {allowed('banks', 'delete') && <button onClick={() => handleDelete(bank.id)} className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={14} /></button>}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {editingBank ? (language === 'ar' ? 'تعديل البنك' : 'Edit Bank') : (language === 'ar' ? 'بنك جديد' : 'New Bank')}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'اسم البنك' : 'Bank Name'} *
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.name}
                                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                                    placeholder={language === 'ar' ? 'مثال: مصرف الراجحي' : 'e.g. National Bank'}
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'رقم الحساب' : 'Account #'} *
                                    </label>
                                    <input
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-mono focus:border-primary outline-none"
                                        value={formData.accountNumber}
                                        onChange={e => setFormData({ ...formData, accountNumber: e.target.value })}
                                        placeholder="1234567890"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'الفرع' : 'Branch'}
                                    </label>
                                    <input
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.branch}
                                        onChange={e => setFormData({ ...formData, branch: e.target.value })}
                                        placeholder={language === 'ar' ? 'مثال: الفرع الرئيسي' : 'e.g. Main Branch'}
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        IBAN
                                    </label>
                                    <input
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-mono focus:border-primary outline-none"
                                        value={formData.iban}
                                        onChange={e => setFormData({ ...formData, iban: e.target.value })}
                                        placeholder={language === 'ar' ? 'مثال: SA0000000000000000000000' : 'e.g. SA0000000000000000000000'}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {editingBank ? (language === 'ar' ? 'الرصيد الافتتاحي (للقراءة فقط)' : 'Opening Balance (Read-only)') : (language === 'ar' ? 'الرصيد الافتتاحي' : 'Opening Balance')}
                                    </label>
                                    <NumberInput
                                        type="number"
                                        disabled={!!editingBank}
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                                        value={editingBank ? formData.balance : (formData.balance || '')}
                                        onChange={e => setFormData({ ...formData, balance: Number(e.target.value) })}
                                        placeholder="0.00"
                                    />
                                </div>
                            </div>

                            <button
                                onClick={editingBank ? handleEdit : handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {editingBank ? (language === 'ar' ? 'حفظ التعديلات' : 'Save Changes') : (language === 'ar' ? 'إضافة البنك' : 'Add Bank')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Banks;

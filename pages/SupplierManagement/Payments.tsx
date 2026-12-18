// إدارة الموردين - مدفوعات الموردين
// صفحة كاملة لتسجيل سندات الصرف للموردين

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import {
    Search, DollarSign, Truck, Calendar,
    XCircle, Plus, TrendingDown, Printer, CreditCard
} from 'lucide-react';
import { Supplier, TreasuryTransaction } from '../../types';
import { printVoucher } from '../../utils/printService';
import { showAlert } from '../../store/toastStore';
import { Select, DateInput, NumberInput } from '../../components/ui/fields';
import { RangeFilter, useRangeBounds } from '../../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../../services/dashboard/range';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

const SupplierPayments: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { suppliers, addTransaction, setCheckStatus, treasury, settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('all'));
    const { range: periodRange } = useRangeBounds(rangeSpec);
    const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
    const [formData, setFormData] = useState({
        amount: 0,
        description: '',
        date: new Date().toISOString().split('T')[0],
        paymentMethod: 'cash' as 'cash' | 'bank' | 'check',
        checkNumber: '',
        bankName: '',
        dueDate: new Date().toISOString().split('T')[0]
    });

    // فلترة سندات الصرف للموردين (استبعاد سندات الشراء النقدية المباشرة TX-P-*)
    const supplierPayments = useMemo(() => {
        return treasury.filter(t =>
            t.type === 'expense'
            && !t.id.startsWith('TX-P-')
            && (t.category === 'purchases' || (language === 'ar' ? t.description?.includes('سند صرف') : (t.description?.includes('Payment Voucher') || t.description?.includes('سند صرف'))))
        ).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }, [treasury]);

    // فلترة حسب البحث
    const filteredPayments = supplierPayments.filter(p =>
        inRangeValue(p.date, periodRange) && p.description.toLowerCase().includes(searchQuery.toLowerCase())
    );

    // الموردين الذين لديهم رصيد مستحق
    const suppliersWithBalance = suppliers.filter(s => s.balance > 0);

    // إجمالي المدفوعات لهذا الشهر
    const thisMonthPayments = useMemo(() => {
        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        return supplierPayments
            .filter(p => new Date(p.date) >= startOfMonth)
            .reduce((sum, p) => sum + p.amount, 0);
    }, [supplierPayments]);

    // تسجيل سند صرف
    const handleAddPayment = () => {
        if (!selectedSupplier || formData.amount <= 0) {
            showAlert(language === 'ar' ? 'يرجى اختيار المورد وإدخال المبلغ' : 'Please select supplier and enter amount');
            return;
        }

        if (formData.paymentMethod === 'check') {
            const checkNumber = formData.checkNumber.trim() || `CHK-${Date.now().toString().slice(-6)}`;
            const checks = JSON.parse(localStorage.getItem('checks') || '[]');
            const check = {
                    id: Date.now().toString(),
                    number: checkNumber,
                    bank: formData.bankName.trim(),
                    amount: formData.amount,
                    date: formData.date,
                    dueDate: formData.dueDate || formData.date,
                    type: 'issued',
                    status: 'pending',
                    party: selectedSupplier.name,
                    partyId: selectedSupplier.id
                };
            const posted = setCheckStatus(
                { id: check.id, number: check.number, type: 'issued', amount: check.amount, party: check.party, partyId: check.partyId, date: check.date },
                'pending'
            );
            if (!posted.ok) {
                showAlert(posted.message || (language === 'ar' ? 'تعذر تسجيل الشيك' : 'Could not record the check'));
                return;
            }
            localStorage.setItem('checks', JSON.stringify([...checks, check]));
            showAlert(
                language === 'ar'
                    ? `تم تسجيل شيك صادر معلق رقم ${checkNumber} (خُصم من رصيد المورد، ويُخصم من البنك عند الصرف من شاشة الشيكات)`
                    : `Pending issued check #${checkNumber} recorded (supplier balance updated; the bank is charged when cleared in Checks)`
            );
            closeModal();
            return;
        }

        // balance + ledger are updated by addTransaction (settlement of a customer/supplier)
        const res = addTransaction({
            id: Date.now().toString(),
            type: 'expense',
            category: 'purchases',
            paymentMethod: formData.paymentMethod,
            amount: formData.amount,
            date: formData.date,
            description: formData.description || (language === 'ar' ? `سند صرف إلى ${selectedSupplier.name}` : `Payment Voucher to ${selectedSupplier.name}`),
            referenceId: selectedSupplier.id
        });

        if (!res.ok) {
            showAlert(res.message || (language === 'ar' ? 'تعذر تسجيل سند الصرف' : 'Could not record payment'));
            return;
        }

        closeModal();
    };

    const closeModal = () => {
        setShowModal(false);
        setSelectedSupplier(null);
        setFormData({
            amount: 0,
            description: '',
            date: new Date().toISOString().split('T')[0],
            paymentMethod: 'cash',
            checkNumber: '',
            bankName: '',
            dueDate: new Date().toISOString().split('T')[0]
        });
    };

    // البحث عن اسم المورد من المعاملة
    const getSupplierName = (transaction: TreasuryTransaction) => {
        if (transaction.referenceId) {
            const supplier = suppliers.find(s => s.id === transaction.referenceId);
            return supplier?.name || '-';
        }
        return transaction.description;
    };

    // طباعة سند صرف
    const handlePrintPayment = (transaction: TreasuryTransaction) => {
        printVoucher({
            type: 'payment',
            voucherNumber: transaction.id.slice(-8).toUpperCase(),
            date: new Date(transaction.date).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US'),
            partyName: getSupplierName(transaction),
            amount: transaction.amount,
            description: transaction.description,
            currency,
            settings
        });
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'مدفوعات الموردين' : 'Supplier Payments'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'تسجيل المبالغ المدفوعة للموردين' : 'Record amounts paid to suppliers'}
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
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary placeholder:text-secondary/50 w-64"
                        />
                    </div>

                    <RangeFilter value={rangeSpec} onChange={setRangeSpec} language={language} label={language === 'ar' ? 'فلتر الدفعات' : 'Payments filter'} />

                    {allowed('supplier_payments', 'create') && <button
                        aria-label={language === 'ar' ? 'سند صرف جديد' : 'New Payment'}
                        onClick={() => setShowModal(true)}
                        className="flex items-center gap-2 bg-red-500 text-white px-6 py-2.5 rounded-2xl hover:scale-105 transition-all font-black text-sm shadow-lg"
                    >
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'سند صرف جديد' : 'New Payment'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats Cards */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <CreditCard className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'سندات الصرف' : 'Total Payments'}</p>
                            <p className="text-xl font-black text-textPrimary">{supplierPayments.length}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <TrendingDown className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مدفوعات الشهر' : 'This Month'}</p>
                            <p className="text-xl font-black text-primary">{thisMonthPayments.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المستحقات' : 'Total Payables'}</p>
                            <p className="text-xl font-black text-red-500">
                                {suppliers.reduce((sum, s) => sum + (s.balance > 0 ? s.balance : 0), 0).toLocaleString()} {currency}
                            </p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <Truck className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'موردين لديهم رصيد' : 'With Balance'}</p>
                            <p className="text-xl font-black text-accentBlue">{suppliersWithBalance.length}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* سندات الصرف */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <div className="p-4 border-b border-cardAccent bg-background/30">
                    <h3 className="font-black text-textPrimary text-lg">
                        {language === 'ar' ? 'سجل سندات الصرف' : 'Payment History'}
                    </h3>
                </div>
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المورد' : 'Supplier'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'البيان' : 'Description'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'طباعة' : 'Print'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredPayments.length === 0 ? (
                            <tr>
                                <td colSpan={5} className="p-4 sm:p-6 text-center">
                                    <CreditCard size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">
                                        {language === 'ar' ? 'لا توجد سندات صرف' : 'No payments found'}
                                    </p>
                                </td>
                            </tr>
                        ) : (
                            filteredPayments.map(p => (
                                <tr key={p.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                    <td className="p-3">
                                        <div className="flex items-center gap-3">
                                            <Calendar size={16} className="text-secondary" />
                                            <span className="text-secondary font-bold">
                                                {new Date(p.date).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}
                                            </span>
                                        </div>
                                    </td>
                                    <td className="p-3">
                                        <span className="font-black text-textPrimary">{getSupplierName(p)}</span>
                                    </td>
                                    <td className="p-3">
                                        <span className="text-secondary font-bold">{p.description}</span>
                                    </td>
                                    <td className="p-3">
                                        <span className="font-black text-red-500 text-lg">
                                            -{p.amount.toLocaleString()} {currency}
                                        </span>
                                    </td>
                                    <td className="p-3 text-center">
                                        {allowed('supplier_payments', 'print') && <button
                                            onClick={() => handlePrintPayment(p)}
                                            className="p-2.5 bg-background border border-cardAccent text-primary rounded-lg hover:bg-primary hover:text-white transition-all"
                                        >
                                            <Printer size={16} />
                                        </button>}
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>

            {/* Modal سند صرف جديد */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300 max-h-[90dvh] overflow-y-auto">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {language === 'ar' ? 'سند صرف جديد' : 'New Payment Voucher'}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-4">
                            {/* اختيار المورد */}
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'المورد' : 'Supplier'} *
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none transition-colors"
                                    value={selectedSupplier?.id || ''}
                                    placeholder={language === 'ar' ? 'اختر المورد...' : 'Select Supplier...'}
                                    onChange={(e) => {
                                        const supplier = suppliers.find(s => s.id === e.target.value);
                                        setSelectedSupplier(supplier || null);
                                    }}
                                >
                                    <option value="">{language === 'ar' ? 'اختر المورد...' : 'Select Supplier...'}</option>
                                    {suppliersWithBalance.map(s => (
                                        <option key={s.id} value={s.id}>
                                            {s.name} - {language === 'ar' ? 'المستحق:' : 'Due:'} {s.balance.toLocaleString()} {currency}
                                        </option>
                                    ))}
                                </Select>
                            </div>

                            {/* الرصيد الحالي */}
                            {selectedSupplier && (
                                <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4">
                                    <p className="text-xs text-red-400 font-black uppercase mb-1">
                                        {language === 'ar' ? 'المبلغ المستحق للمورد' : 'Amount Due'}
                                    </p>
                                    <p className="text-xl font-black text-red-500">
                                        {selectedSupplier.balance.toLocaleString()} {currency}
                                    </p>
                                </div>
                            )}

                            {/* المبلغ */}
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'المبلغ المدفوع' : 'Amount Paid'} *
                                </label>
                                <NumberInput
                                    type="number"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold text-xl focus:border-primary outline-none transition-colors"
                                    value={formData.amount || ''}
                                    onChange={e => setFormData({ ...formData, amount: Number(e.target.value) })}
                                    placeholder="0"
                                />
                            </div>

                            {/* طريقة الدفع */}
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'طريقة الدفع' : 'Payment Method'}
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none transition-colors"
                                    value={formData.paymentMethod}
                                    placeholder={language === 'ar' ? 'اختر طريقة الدفع...' : 'Select payment method...'}
                                    onChange={e => setFormData({ ...formData, paymentMethod: e.target.value as 'cash' | 'bank' | 'check' })}
                                >
                                    <option value="cash">{language === 'ar' ? 'نقداً' : 'Cash'}</option>
                                    <option value="bank">{language === 'ar' ? 'تحويل بنكي' : 'Bank Transfer'}</option>
                                    <option value="check">{language === 'ar' ? 'شيك' : 'Check'}</option>
                                </Select>
                            </div>

                            {formData.paymentMethod === 'check' && (
                                <div className="p-3 bg-background/60 border border-cardAccent rounded-2xl space-y-3">
                                    <div className="grid grid-cols-2 gap-3">
                                        <input
                                            className="w-full px-3 py-2 bg-surface border border-cardAccent rounded-xl text-textPrimary font-bold text-sm"
                                            value={formData.checkNumber}
                                            onChange={e => setFormData({ ...formData, checkNumber: e.target.value })}
                                            placeholder={language === 'ar' ? 'رقم الشيك' : 'Check #'}
                                        />
                                        <input
                                            className="w-full px-3 py-2 bg-surface border border-cardAccent rounded-xl text-textPrimary font-bold text-sm"
                                            value={formData.bankName}
                                            onChange={e => setFormData({ ...formData, bankName: e.target.value })}
                                            placeholder={language === 'ar' ? 'اسم البنك' : 'Bank'}
                                        />
                                    </div>
                                    <DateInput
                                        className="w-full px-3 py-2 bg-surface border border-cardAccent rounded-xl text-textPrimary font-bold text-sm"
                                        value={formData.dueDate}
                                        placeholder={language === 'ar' ? 'تاريخ الاستحقاق' : 'Due Date'}
                                        onChange={e => setFormData({ ...formData, dueDate: e.target.value })}
                                    />
                                </div>
                            )}

                            {/* التاريخ */}
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'التاريخ' : 'Date'}
                                </label>
                                <DateInput
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none transition-colors"
                                    value={formData.date}
                                    placeholder={language === 'ar' ? 'اختر التاريخ' : 'Pick date'}
                                    onChange={e => setFormData({ ...formData, date: e.target.value })}
                                />
                            </div>

                            {/* البيان */}
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'البيان' : 'Description'}
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none transition-colors"
                                    value={formData.description}
                                    onChange={e => setFormData({ ...formData, description: e.target.value })}
                                    placeholder={language === 'ar' ? 'سند صرف...' : 'Payment voucher...'}
                                />
                            </div>

                            <button
                                onClick={handleAddPayment}
                                className="w-full bg-red-500 text-white py-3 rounded-2xl font-black text-lg shadow-xl mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {language === 'ar' ? 'تسجيل سند الصرف' : 'Record Payment'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SupplierPayments;

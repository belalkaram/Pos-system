import React, { useState, useMemo } from 'react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useToastStore } from '../store/toastStore';
import { fromMinor, toMinor } from '../services/money';
import { TrendingUp, TrendingDown, HandCoins, Receipt, Landmark, Calculator, CheckCircle2, Lock, Banknote, User } from 'lucide-react';
import { Button, EmptyState, Input } from '../components/ui/Atoms';
import { Modal } from '../components/ui/Modal';
import { Select } from '../components/ui/fields';

/* 
 * Treasury management view for monitoring cash flow, shift closures, and financial transactions
 */
const Treasury: React.FC = () => {
    const { treasury, settings, addTransaction, orders, activeShift, closeShift } = useData();
    const { t, language } = useLanguage();
    const { user, userRole } = useAuth();
    const { addToast } = useToastStore();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const totalIncome = useMemo(
        () => fromMinor(treasury.filter(tr => tr.type === 'income').reduce((sum, tr) => sum + toMinor(tr.amount), 0)),
        [treasury]
    );
    const totalExpense = useMemo(
        () => fromMinor(treasury.filter(tr => tr.type === 'expense').reduce((sum, tr) => sum + toMinor(tr.amount), 0)),
        [treasury]
    );
    const balance = fromMinor(toMinor(totalIncome) - toMinor(totalExpense));

    // Cashier expected drawer balance matching DataContext.closeShift exactly
    const expectedDrawerBalance = useMemo(() => {
        if (!activeShift) return 0;
        const shiftOrders = orders.filter(o => o.shiftId === activeShift.id);
        const cashOrders = shiftOrders.filter(o => o.paymentMethod === 'cash');
        const cashSalesMinor = cashOrders.reduce((s, o) => s + toMinor(o.total), 0);
        const cashRefundsMinor = cashOrders.reduce((s, o) => {
            const refundedTotal = (o as typeof o & { refunded?: { total?: number } }).refunded?.total ?? 0;
            return s + toMinor(o.status === 'cancelled' ? o.total : refundedTotal);
        }, 0);
        const shiftCashTx = treasury.filter(tx =>
            !tx.id.startsWith('TX-S-')
            && !tx.id.startsWith('TX-R-')
            && tx.paymentMethod !== 'bank'
            && (tx.date || '') >= activeShift.startTime
        );
        const cashReceiptsMinor = shiftCashTx.filter(tx => tx.type === 'income').reduce((s, tx) => s + toMinor(tx.amount), 0);
        const cashExpensesMinor = shiftCashTx.filter(tx => tx.type === 'expense').reduce((s, tx) => s + toMinor(tx.amount), 0);
        return fromMinor(
            toMinor(activeShift.startBalance) + cashSalesMinor - cashRefundsMinor + cashReceiptsMinor - cashExpensesMinor
        );
    }, [activeShift, orders, treasury]);

    // Closure States
    const [showCloseModal, setShowCloseModal] = useState(false);
    const [actualBalance, setActualBalance] = useState<number>(0);

    const [showModal, setShowModal] = useState(false);
    const [transactionType, setTransactionType] = useState<'income' | 'expense'>('income');
    const [amount, setAmount] = useState<number>(0);
    const [description, setDescription] = useState('');
    const [category, setCategory] = useState('general');

    const categories = [
        { id: 'debt_payment', label: language === 'ar' ? 'تسوية ذمم' : 'Debt settlement' },
        { id: 'general', label: language === 'ar' ? 'عام' : 'General' },
        { id: 'sales', label: language === 'ar' ? 'مبيعات' : 'Sales' },
        { id: 'purchases', label: language === 'ar' ? 'مشتريات' : 'Purchases' },
        { id: 'salaries', label: language === 'ar' ? 'رواتب' : 'Salaries' },
        { id: 'rent', label: language === 'ar' ? 'إيجار' : 'Rent' },
        { id: 'maintenance', label: language === 'ar' ? 'صيانة' : 'Maintenance' },
        { id: 'utilities', label: language === 'ar' ? 'كهرباء ومياه' : 'Utilities' },
        { id: 'other', label: language === 'ar' ? 'أخرى' : 'Other' }
    ];

    const openAddModal = (type: 'income' | 'expense') => {
        setTransactionType(type);
        setAmount(0);
        setDescription('');
        setCategory('general');
        setShowModal(true);
    };

    const handleSaveTransaction = () => {
        if (amount <= 0) {
            addToast(language === 'ar' ? 'المبلغ يجب أن يكون أكبر من صفر' : 'Amount must be greater than zero', 'error');
            return;
        }
        if (!description.trim()) {
            addToast(language === 'ar' ? 'يرجى إدخال الوصف أو البيان' : 'Please enter a description', 'error');
            return;
        }

        const res = addTransaction({
            id: Date.now().toString(),
            type: transactionType,
            category: category as any,
            amount: Number(amount),
            date: new Date().toISOString(),
            description: description,
            performedBy: { name: user || 'Anonymous', role: userRole || 'Unknown' }
        });
        if (!res.ok) {
            addToast(res.message || (language === 'ar' ? 'تعذر تسجيل العملية' : 'Failed to record transaction'), 'error');
            return;
        }
        setShowModal(false);
        addToast(language === 'ar' ? 'تم تسجيل العملية بنجاح' : 'Transaction recorded successfully', 'success');
    };

    const handleCloseShiftAction = () => {
        if (actualBalance < 0) {
            addToast(language === 'ar' ? 'المبلغ الفعلي لا يمكن أن يكون سالباً' : 'Actual balance cannot be negative', 'error');
            return;
        }
        closeShift(actualBalance);
        setShowCloseModal(false);
        addToast(language === 'ar' ? 'تم إغلاق الوردية وترحيل التقرير للإدارة' : 'Shift closed and reported to management', 'success');
    };

    // واجهة الكاشير (إغلاق الوردية)
    if (userRole === 'cashier') {
        return (
            <div className="max-w-2xl mx-auto space-y-4 font-cairo animate-in fade-in duration-500 pb-20">
                <div className="text-center">
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary mb-2">{language === 'ar' ? 'محاسبة الوردية اليومية' : 'Daily Shift Accounting'}</h2>
                    <p className="text-secondary text-sm">{language === 'ar' ? `مراجعة النقدية وإغلاق الصندوق للمستخدم: ${user}` : `Cash review and drawer closing for user: ${user}`}</p>
                </div>

                {!activeShift ? (
                    <div className="bg-surface p-4 sm:p-6 rounded-3xl border border-cardAccent text-center shadow-2xl">
                        <div className="w-14 h-14 bg-accentGreen/10 rounded-2xl flex items-center justify-center mx-auto mb-4 text-accentGreen border border-accentGreen/20">
                            <CheckCircle2 size={40} />
                        </div>
                        <h3 className="text-xl font-black text-textPrimary mb-2">{language === 'ar' ? 'الوردية مغلقة حالياً' : 'Shift is Currently Closed'}</h3>
                        <p className="text-secondary font-bold text-sm">{language === 'ar' ? 'يمكنك فتح وردية جديدة من شاشة نقطة البيع (POS)' : 'You can open a new shift from the POS screen'}</p>
                    </div>
                ) : (
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent space-y-4 shadow-2xl relative overflow-hidden">
                        <div className="flex justify-between items-center relative z-10">
                            <div className="space-y-1">
                                <p className="text-xs font-black text-secondary uppercase tracking-[0.2em]">{language === 'ar' ? 'إجمالي مبيعاتك في هذه الوردية' : 'Your Total Sales in This Shift'}</p>
                                <h3 className="text-2xl font-black text-primary">{activeShift.totalSales.toLocaleString()} <span className="text-sm font-bold opacity-50">{currency}</span></h3>
                            </div>
                            <Calculator size={48} className="text-primary opacity-20" />
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="bg-background/40 p-4 rounded-3xl border border-cardAccent">
                                <p className="text-xs font-black text-secondary mb-1">{language === 'ar' ? 'رصيد البداية' : 'Opening Balance'}</p>
                                <p className="text-lg font-black text-textPrimary">{activeShift.startBalance.toLocaleString()}</p>
                            </div>
                            <div className="bg-background/40 p-4 rounded-3xl border border-cardAccent">
                                <p className="text-xs font-black text-secondary mb-1">{language === 'ar' ? 'المتوقع في الصندوق' : 'Expected in Drawer'}</p>
                                <p className="text-lg font-black text-accentGreen">{expectedDrawerBalance.toLocaleString()}</p>
                            </div>
                        </div>

                        <div className="pt-8 border-t border-cardAccent">
                            <button
                                onClick={() => setShowCloseModal(true)}
                                className="w-full flex items-center justify-center gap-3 py-3 bg-red-500 text-white rounded-2xl font-black text-xl hover:bg-red-600 transition-all shadow-xl active:scale-95"
                            >
                                <Lock size={20} /> {language === 'ar' ? 'إغلاق الوردية (التقفيل)' : 'Close Shift'}
                            </button>
                            <p className="text-center text-xs text-secondary mt-4 italic">{language === 'ar' ? 'بمجرد التأكيد، سيتم تصفير درج النقدية وترحيل المبلغ للخزينة الرئيسية' : 'Once confirmed, the cash drawer will be zeroed and transferred to the main treasury'}</p>
                        </div>
                    </div>
                )}

                {/* Close Shift Modal */}
                {showCloseModal && activeShift && (
                    <Modal isOpen={showCloseModal} onClose={() => setShowCloseModal(false)}>
                        <Modal.Header title={language === 'ar' ? 'تأكيد إغلاق الوردية' : 'Confirm Shift Closure'} subtitle={language === 'ar' ? 'أدخل المبلغ الفعلي الموجود في الدرج' : 'Enter the actual amount in the drawer'} />
                        <Modal.Body>
                            <div className="space-y-4">
                                <div className="p-4 bg-yellow-500/10 rounded-2xl border border-yellow-500/20 text-xs text-yellow-600 font-bold leading-relaxed">
                                    {language === 'ar' ? 'تنبيه: سيتم تسجيل الفرق (عجز أو زيادة) بشكل آلي بناءً على المبلغ الذي ستدخله الآن.' : 'Notice: Any difference (shortage or surplus) will be recorded automatically based on the amount you enter now.'}
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'إجمالي النقدية الفعلية (الدرج)' : 'Actual Cash in Drawer'}</label>
                                    <div className="relative">
                                        <Banknote className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={24} />
                                        <input
                                            type="number"
                                            className="w-full pr-14 p-3 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black text-2xl outline-none"
                                            value={actualBalance || ''} placeholder="0.00"
                                            onChange={e => setActualBalance(Number(e.target.value))}
                                            autoFocus
                                        />
                                    </div>
                                </div>
                            </div>
                        </Modal.Body>
                        <Modal.Footer>
                            <Button fullWidth size="lg" variant="danger" onClick={handleCloseShiftAction}>{language === 'ar' ? 'تأكيد الإغلاق النهائي' : 'Confirm Final Closure'}</Button>
                        </Modal.Footer>
                    </Modal>
                )}
            </div>
        );
    }

    return (
        <div className="space-y-4 font-cairo pb-20">
            <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{t('treasury')}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'إدارة التدفقات النقدية والعهدة المالية' : 'Manage cash flows and treasury custody'}</p>
                </div>
                <div className="flex gap-3">
                    <button onClick={() => openAddModal('income')} className="flex items-center gap-2 bg-accentGreen text-white px-6 py-3.5 rounded-2xl hover:opacity-90 transition-all font-black text-sm shadow-lg shadow-emerald-900/20"><HandCoins size={20} /> {t('receiptVoucher')}</button>
                    <button onClick={() => openAddModal('expense')} className="flex items-center gap-2 bg-red-600 text-white px-6 py-3.5 rounded-2xl hover:opacity-90 transition-all font-black text-sm shadow-lg shadow-red-900/20"><Receipt size={20} /> {t('paymentVoucher')}</button>
                </div>
            </div>

            {/* KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المقبوضات' : 'Total Income'}</p>
                            <p className="text-xl font-black text-accentGreen">{totalIncome.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <TrendingDown className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المدفوعات' : 'Total Expense'}</p>
                            <p className="text-xl font-black text-red-500">{totalExpense.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Landmark className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'رصيد الخزينة' : 'Treasury Balance'}</p>
                            <p className={`text-xl font-black ${balance >= 0 ? 'text-primary' : 'text-red-500'}`}>{balance.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden shadow-2xl">
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-right">
                        <thead className="text-xs text-secondary uppercase bg-background/30 border-b border-cardAccent">
                            <tr>
                                <th className="px-5 py-3 font-black">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                                <th className="px-5 py-3 font-black text-center">{language === 'ar' ? 'تم بواسطة' : 'Performed By'}</th>
                                <th className="px-5 py-3 font-black text-center">{t('type')}</th>
                                <th className="px-5 py-3 font-black">{language === 'ar' ? 'التصنيف' : 'Category'}</th>
                                <th className="px-5 py-3 font-black">{t('description')}</th>
                                <th className="px-5 py-3 font-black text-left">{t('amount')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-cardAccent">
                            {treasury.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="p-2">
                                        <EmptyState
                                            compact
                                            icon={Banknote}
                                            title={language === 'ar' ? 'لا توجد حركات مالية بعد' : 'No treasury transactions yet'}
                                            description={language === 'ar' ? 'ستظهر هنا سندات القبض والصرف فور تسجيلها' : 'Receipt and payment vouchers will appear here'}
                                        />
                                    </td>
                                </tr>
                            ) : treasury.map(trx => (
                                <tr key={trx.id} className="hover:bg-background/40 transition-colors group">
                                    <td className="px-5 py-3 whitespace-nowrap text-secondary font-bold">{new Date(trx.date).toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US')}</td>
                                    <td className="px-5 py-3">
                                        <div className="flex items-center justify-center gap-2 px-3 py-1.5 bg-background rounded-xl border border-cardAccent text-xs text-textPrimary">
                                            <User size={14} className="text-primary" />
                                            <span className="font-black">{trx.performedBy?.name || (language === 'ar' ? 'النظام' : 'System')}</span>
                                            {trx.performedBy?.role && <span className="opacity-40">({trx.performedBy.role})</span>}
                                        </div>
                                    </td>
                                    <td className="px-5 py-3 text-center">
                                        <span className={`px-4 py-2 rounded-xl text-xs font-black uppercase ${trx.type === 'income' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>
                                            {trx.type === 'income' ? t('receiptVoucher') : t('paymentVoucher')}
                                        </span>
                                    </td>
                                    <td className="px-5 py-3 text-textPrimary font-bold">
                                        {categories.find(c => c.id === trx.category)?.label || trx.category}
                                    </td>
                                    <td className="px-5 py-3 text-textPrimary font-bold">{trx.description}</td>
                                    <td className={`px-5 py-3 font-black text-lg text-left ${trx.type === 'income' ? 'text-accentGreen' : 'text-red-500'}`}>
                                        {trx.type === 'income' ? '+' : '-'}{trx.amount.toLocaleString()}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {showModal && (
                <Modal isOpen={showModal} onClose={() => setShowModal(false)}>
                    <Modal.Header title={transactionType === 'income' ? t('receiptVoucher') : t('paymentVoucher')} subtitle={language === 'ar' ? 'تسجيل حركة مالية جديدة في الخزينة' : 'Record a new treasury transaction'} />
                    <Modal.Body>
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('amount')}</label>
                                <Input type="number" value={amount || ''} onChange={e => setAmount(Number(e.target.value))} placeholder="0.00" className="text-lg font-black" autoFocus />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'التصنيف' : 'Category'}</label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold appearance-none"
                                    value={category} placeholder={language === 'ar' ? 'اختر التصنيف...' : 'Select category...'}
                                    onChange={e => setCategory(e.target.value)}
                                >
                                    {categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('description')}</label>
                                <Input value={description} onChange={e => setDescription(e.target.value)} placeholder={language === 'ar' ? 'مثلاً: دفعة إيجار، توريد نقدي...' : 'e.g. Rent payment, cash deposit...'} />
                            </div>
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Button fullWidth size="lg" variant={transactionType === 'income' ? 'success' : 'danger'} onClick={handleSaveTransaction}>{language === 'ar' ? 'حفظ العملية' : 'Save Transaction'}</Button>
                    </Modal.Footer>
                </Modal>
            )}
        </div>
    );
};

export default Treasury;

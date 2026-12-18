// الخزينة - إدارة التقسيط
import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToastStore } from '../../store/toastStore';
import { fromMinor, round2, toMinor } from '../../services/money';
import { Search, Plus, XCircle } from 'lucide-react';
import { Select, NumberInput } from '../../components/ui/fields';

interface Installment { id: string; customerId: string; customerName: string; totalAmount: number; paidAmount: number; monthlyAmount: number; startDate: string; months: number; status: 'active' | 'completed'; }

const Installments: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { customers, settings, addTransaction } = useData();
    const { addToast } = useToastStore();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [installments, setInstallments] = useState<Installment[]>(() => JSON.parse(localStorage.getItem('installments') || '[]'));
    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [formData, setFormData] = useState({ customerId: '', totalAmount: 0, months: 12 });

    const save = (data: Installment[]) => { localStorage.setItem('installments', JSON.stringify(data)); setInstallments(data); };

    const handleAdd = () => {
        const customer = customers.find(c => c.id === formData.customerId);
        if (!customer || formData.totalAmount <= 0 || formData.months < 1) return;
        if (toMinor(formData.totalAmount) > toMinor(customer.balance)) {
            addToast(language === 'ar' ? `مبلغ التقسيط أكبر من مديونية العميل (${customer.balance.toLocaleString()})` : `Installment amount exceeds customer balance (${customer.balance.toLocaleString()})`, 'error');
            return;
        }
        const newInst: Installment = {
            id: Date.now().toString(), customerId: formData.customerId, customerName: customer.name,
            totalAmount: formData.totalAmount, paidAmount: 0, monthlyAmount: round2(formData.totalAmount / formData.months),
            startDate: new Date().toISOString().split('T')[0], months: formData.months, status: 'active'
        };
        save([...installments, newInst]);
        setShowModal(false); setFormData({ customerId: '', totalAmount: 0, months: 12 });
    };

    const makePayment = (id: string) => {
        const inst = installments.find(i => i.id === id);
        if (!inst || inst.status === 'completed') return;
        const remainingMinor = Math.max(0, toMinor(inst.totalAmount) - toMinor(inst.paidAmount));
        const amount = fromMinor(Math.min(toMinor(inst.monthlyAmount), remainingMinor));
        if (amount <= 0) return;
        const n = Math.round(inst.paidAmount / (inst.monthlyAmount || 1)) + 1;
        // each installment is a real customer receipt: treasury + ledger + customer balance
        const res = addTransaction({
            id: `INS-${inst.id}-${n}`, type: 'income', category: 'debt_payment', amount,
            date: new Date().toISOString(), description: language === 'ar' ? `قسط ${n} من ${inst.months} - ${inst.customerName}` : `Installment ${n} of ${inst.months} - ${inst.customerName}`, referenceId: inst.customerId,
        });
        if (!res.ok) {
            addToast(res.message || (language === 'ar' ? 'تعذر تسجيل دفع القسط' : 'Failed to record installment payment'), 'error');
            return;
        }
        const newPaid = fromMinor(toMinor(inst.paidAmount) + toMinor(amount));
        save(installments.map(i => i.id !== id ? i : {
            ...i,
            paidAmount: newPaid,
            status: toMinor(newPaid) >= toMinor(inst.totalAmount) ? 'completed' : 'active'
        }));
    };

    const filtered = installments.filter(i => i.customerName.toLowerCase().includes(searchQuery.toLowerCase()));
    const stats = useMemo(() => ({
        total: installments.length,
        active: installments.filter(i => i.status === 'active').length,
        totalDue: fromMinor(installments.reduce((s, i) => s + Math.max(0, toMinor(i.totalAmount) - toMinor(i.paidAmount)), 0)),
    }), [installments]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'إدارة التقسيط' : 'Installments'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'إدارة خطط التقسيط ومتابعة الأقساط المستحقة والمدفوعة للعملاء' : 'Manage installment plans and track due and paid installments'}</p>
                </div>
                <div className="flex gap-3">
                    <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input type="text" placeholder={language === 'ar' ? 'بحث...' : 'Search...'} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary w-48" /></div>
                    {allowed('installments', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{language === 'ar' ? 'تقسيط جديد' : 'New Plan'}</button>}
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الخطط' : 'Total Plans'}</p><p className="text-xl font-black text-textPrimary">{stats.total}</p></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'خطط نشطة' : 'Active'}</p><p className="text-xl font-black text-primary">{stats.active}</p></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'المبلغ المتبقي' : 'Total Due'}</p><p className="text-xl font-black text-red-500">{stats.totalDue.toLocaleString()} {currency}</p></div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'العميل' : 'Customer'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المبلغ' : 'Total'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المدفوع' : 'Paid'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'القسط' : 'Monthly'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'دفع' : 'Pay'}</th>
                    </tr></thead>
                    <tbody>
                        {filtered.length === 0 ? <tr><td colSpan={6} className="p-4 sm:p-6 text-center text-secondary">{language === 'ar' ? 'لا توجد خطط' : 'No plans'}</td></tr> :
                            filtered.map(i => (
                                <tr key={i.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 font-black text-textPrimary">{i.customerName}</td>
                                    <td className="p-3 text-textPrimary">{i.totalAmount.toLocaleString()}</td>
                                    <td className="p-3 text-accentGreen">{i.paidAmount.toLocaleString()}</td>
                                    <td className="p-3 text-primary">{i.monthlyAmount.toLocaleString()}</td>
                                    <td className="p-3 text-center"><span className={`px-3 py-1 rounded-lg text-xs font-black ${i.status === 'active' ? 'bg-primary/10 text-primary' : 'bg-accentGreen/10 text-accentGreen'}`}>{i.status === 'active' ? (language === 'ar' ? 'نشط' : 'Active') : (language === 'ar' ? 'مكتمل' : 'Done')}</span></td>
                                    <td className="p-3 text-center">{i.status === 'active' && (allowed('installments', 'update') && <button onClick={() => makePayment(i.id)} className="px-4 py-2 bg-accentGreen text-white rounded-lg font-bold text-sm">{language === 'ar' ? 'دفع قسط' : 'Pay'}</button>)}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>

            {showModal && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5">
                    <div className="flex justify-between items-center mb-4"><h3 className="text-xl font-black text-textPrimary">{language === 'ar' ? 'خطة تقسيط جديدة' : 'New Plan'}</h3><button onClick={() => setShowModal(false)} className="text-secondary"><XCircle size={22} /></button></div>
                    <div className="space-y-5">
                        <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.customerId} placeholder={language === 'ar' ? 'اختر العميل...' : 'Select Customer...'} onChange={e => setFormData({ ...formData, customerId: e.target.value })}><option value="">{language === 'ar' ? 'اختر العميل' : 'Select Customer'}</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                        <NumberInput type="number" placeholder={language === 'ar' ? 'المبلغ الإجمالي' : 'Total Amount'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.totalAmount || ''} onChange={e => setFormData({ ...formData, totalAmount: Number(e.target.value) })} />
                        <NumberInput type="number" placeholder={language === 'ar' ? 'عدد الأقساط' : 'Months'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.months} onChange={e => setFormData({ ...formData, months: Number(e.target.value) })} />
                        <button onClick={handleAdd} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'إضافة' : 'Add'}</button>
                    </div>
                </div>
            </div>}
        </div>
    );
};

export default Installments;

// الخزينة - التحويلات الداخلية
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { ArrowLeftRight, Plus, Search, XCircle } from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { Select } from '../../components/ui/fields';

interface Transfer { id: string; date: string; fromAccount: string; toAccount: string; amount: number; notes?: string; }

const Transfers: React.FC = () => {
    const { language } = useLanguage();
    const { settings, postCashTransfer } = useData();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [transfers, setTransfers] = useState<Transfer[]>(() => JSON.parse(localStorage.getItem('internal_transfers') || '[]'));
    const [showModal, setShowModal] = useState(false);
    const [formData, setFormData] = useState({ fromAccount: '', toAccount: '', amount: 0, notes: '' });

    // the ledger has two liquid accounts: cash on hand (1110) and bank/card settlements (1120)
    const accounts = ['الصندوق', 'البنك'];
    const kindOf = (name: string): 'cash' | 'bank' => (name === 'الصندوق' ? 'cash' : 'bank');

    const save = (data: Transfer[]) => { localStorage.setItem('internal_transfers', JSON.stringify(data)); setTransfers(data); };

    const handleAdd = () => {
        if (!formData.fromAccount || !formData.toAccount || formData.amount <= 0) return;
        if (formData.fromAccount === formData.toAccount) { showAlert(language === 'ar' ? 'اختر حسابين مختلفين' : 'Choose two different accounts'); return; }
        const id = Date.now().toString();
        const res = postCashTransfer({ id, from: kindOf(formData.fromAccount), to: kindOf(formData.toAccount), amount: formData.amount, notes: formData.notes });
        if (!res.ok) { showAlert(res.message || 'تعذر تنفيذ التحويل'); return; }
        save([...transfers, { id, date: new Date().toISOString().split('T')[0], ...formData }]);
        setShowModal(false); setFormData({ fromAccount: '', toAccount: '', amount: 0, notes: '' });
    };

    const total = transfers.reduce((s, t) => s + t.amount, 0);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'التحويلات الداخلية' : 'Internal Transfers'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'تنفيذ ومتابعة التحويلات المالية الداخلية بين الخزائن والحسابات البنكية' : 'Execute and track internal transfers between safes and bank accounts'}</p>
                </div>
                <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{language === 'ar' ? 'تحويل جديد' : 'New Transfer'}</button>
            </div>

            <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي التحويلات' : 'Total Transfers'}</p>
                <p className="text-xl font-black text-primary">{total.toLocaleString()} {currency}</p>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'من' : 'From'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'إلى' : 'To'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'ملاحظات' : 'Notes'}</th>
                    </tr></thead>
                    <tbody>
                        {transfers.length === 0 ? <tr><td colSpan={5} className="p-4 sm:p-6 text-center"><ArrowLeftRight size={48} className="mx-auto text-secondary/30 mb-4" /><p className="text-secondary">{language === 'ar' ? 'لا توجد تحويلات' : 'No transfers'}</p></td></tr> :
                            transfers.map(t => (
                                <tr key={t.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 text-secondary">{new Date(t.date).toLocaleDateString('ar-EG')}</td>
                                    <td className="p-3 text-red-500 font-bold">{t.fromAccount}</td>
                                    <td className="p-3 text-accentGreen font-bold">{t.toAccount}</td>
                                    <td className="p-3 text-primary font-black">{t.amount.toLocaleString()} {currency}</td>
                                    <td className="p-3 text-secondary">{t.notes || '-'}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>

            {showModal && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5">
                    <div className="flex justify-between items-center mb-4"><h3 className="text-xl font-black text-textPrimary">{language === 'ar' ? 'تحويل جديد' : 'New Transfer'}</h3><button onClick={() => setShowModal(false)} className="text-secondary"><XCircle size={22} /></button></div>
                    <div className="space-y-5">
                        <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.fromAccount} placeholder={language === 'ar' ? 'من حساب...' : 'From...'} onChange={e => setFormData({ ...formData, fromAccount: e.target.value })}><option value="">{language === 'ar' ? 'من حساب...' : 'From...'}</option>{accounts.map(a => <option key={a} value={a}>{a}</option>)}</Select>
                        <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.toAccount} placeholder={language === 'ar' ? 'إلى حساب...' : 'To...'} onChange={e => setFormData({ ...formData, toAccount: e.target.value })}><option value="">{language === 'ar' ? 'إلى حساب...' : 'To...'}</option>{accounts.map(a => <option key={a} value={a}>{a}</option>)}</Select>
                        <input type="number" placeholder={language === 'ar' ? 'المبلغ' : 'Amount'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.amount || ''} onChange={e => setFormData({ ...formData, amount: Number(e.target.value) })} />
                        <input placeholder={language === 'ar' ? 'ملاحظات' : 'Notes'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.notes} onChange={e => setFormData({ ...formData, notes: e.target.value })} />
                        <button onClick={handleAdd} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'تحويل' : 'Transfer'}</button>
                    </div>
                </div>
            </div>}
        </div>
    );
};

export default Transfers;

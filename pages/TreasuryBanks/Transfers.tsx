// الخزينة - التحويلات الداخلية
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { fromMinor, toMinor } from '../../services/money';
import { ArrowLeftRight, Plus, XCircle } from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { Select, NumberInput } from '../../components/ui/fields';
import { usePermissions } from '../../security/usePermissions';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

interface Transfer { id: string; date: string; fromAccount: string; toAccount: string; amount: number; notes?: string; }
interface BankOption { id: string; name: string; isActive?: boolean; }

const Transfers: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings, postCashTransfer } = useData();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const dateLocale = language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US';
    const cashLabel = language === 'ar' ? 'الصندوق' : 'Cash Drawer';
    const defaultBankLabel = language === 'ar' ? 'البنك' : 'Bank';

    const [transfers, setTransfers] = useState<Transfer[]>(() => {
        try {
            return JSON.parse(localStorage.getItem('internal_transfers') || '[]');
        } catch {
            return [];
        }
    });
    const [showModal, setShowModal] = useState(false);
    const [formData, setFormData] = useState({ fromAccount: '', toAccount: '', amount: 0, notes: '' });

    const hasBanks = usePermissions().hasPage('basic-data.banks');
    const banks = useMemo<BankOption[]>(() => {
        if (!hasBanks) return [];
        try {
            const raw = localStorage.getItem('banks_list');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    }, [showModal, hasBanks]);

    // the ledger has two liquid accounts: cash on hand (1110) and bank/card settlements (1120)
    const accounts = useMemo(() => {
        const bankNames = banks.filter(b => b.isActive !== false).map(b => b.name).filter(Boolean);
        return [cashLabel, defaultBankLabel, ...bankNames.filter(n => n !== defaultBankLabel && n !== cashLabel)];
    }, [banks, cashLabel, defaultBankLabel]);

    const kindOf = (name: string): 'cash' | 'bank' => (name === cashLabel ? 'cash' : 'bank');

    const save = (data: Transfer[]) => { localStorage.setItem('internal_transfers', JSON.stringify(data)); setTransfers(data); };

    const handleAdd = () => {
        if (!formData.fromAccount || !formData.toAccount || formData.amount <= 0) return;
        const fromKind = kindOf(formData.fromAccount);
        const toKind = kindOf(formData.toAccount);
        if (formData.fromAccount === formData.toAccount || fromKind === toKind) {
            showAlert(language === 'ar' ? 'اختر حساباً نقدياً وحساباً بنكياً مختلفين' : 'Choose one cash account and one bank account');
            return;
        }
        const bankLabel = fromKind === 'bank' ? formData.fromAccount : formData.toAccount;
        const bankTag = bankLabel !== defaultBankLabel ? bankLabel : '';
        const composedNotes = [bankTag, formData.notes.trim()].filter(Boolean).join(' - ');

        const id = Date.now().toString();
        const res = postCashTransfer({
            id,
            from: fromKind,
            to: toKind,
            amount: formData.amount,
            notes: composedNotes || undefined,
        });
        if (!res.ok) { showAlert(res.message || (language === 'ar' ? 'تعذر تنفيذ التحويل' : 'Transfer failed')); return; }
        save([...transfers, {
            id,
            date: new Date().toISOString().split('T')[0],
            fromAccount: formData.fromAccount,
            toAccount: formData.toAccount,
            amount: formData.amount,
            notes: composedNotes || undefined,
        }]);
        setShowModal(false);
        setFormData({ fromAccount: '', toAccount: '', amount: 0, notes: '' });
    };

    const total = fromMinor(transfers.reduce((s, t) => s + toMinor(t.amount), 0));

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'التحويلات الداخلية' : 'Internal Transfers'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'تنفيذ ومتابعة التحويلات المالية الداخلية بين الخزائن والحسابات البنكية' : 'Execute and track internal transfers between safes and bank accounts'}</p>
                </div>
                {allowed('transfers', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{language === 'ar' ? 'تحويل جديد' : 'New Transfer'}</button>}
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
                                    <td className="p-3 text-secondary">{new Date(t.date + 'T00:00:00').toLocaleDateString(dateLocale)}</td>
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
                        <NumberInput type="number" placeholder={language === 'ar' ? 'المبلغ' : 'Amount'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.amount || ''} onChange={e => setFormData({ ...formData, amount: Number(e.target.value) })} />
                        <input placeholder={language === 'ar' ? 'ملاحظات' : 'Notes'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.notes} onChange={e => setFormData({ ...formData, notes: e.target.value })} />
                        <button onClick={handleAdd} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'تحويل' : 'Transfer'}</button>
                    </div>
                </div>
            </div>}
        </div>
    );
};

export default Transfers;

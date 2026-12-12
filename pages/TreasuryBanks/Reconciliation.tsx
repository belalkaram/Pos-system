// الخزينة - التسويات البنكية
import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { useLedger } from '../../services/useLedger';
import { accountBalance } from '../../services/accounting/reports';
import { ACC } from '../../services/accounting/chart';
import { Calculator, CheckCircle, XCircle, AlertCircle } from 'lucide-react';
import { EmptyState } from '../../components/ui/Atoms';

const BankReconciliation: React.FC = () => {
    const { language } = useLanguage();
    const { settings } = useData();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [bankBalance, setBankBalance] = useState(0);
    const ledger = useLedger();
    // book balance is the ledger balance of the bank account (not typed by hand)
    const bookBalance = accountBalance(ledger.accounts, ledger.entries, ACC.BANK);
    const [adjustments, setAdjustments] = useState<{ id: string; desc: string; amount: number }[]>([]);

    const difference = bankBalance - bookBalance - adjustments.reduce((s, a) => s + a.amount, 0);
    const isReconciled = Math.abs(difference) < 0.01;

    const addAdjustment = () => {
        setAdjustments([...adjustments, { id: Date.now().toString(), desc: '', amount: 0 }]);
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div>
                <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'التسويات البنكية' : 'Bank Reconciliation'}</h2>
                <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'مطابقة رصيد كشف الحساب البنكي مع الرصيد الدفتري وتحديد الفروقات' : 'Reconcile bank statement balance with book balance'}</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <label className="text-secondary text-xs font-bold block mb-2">{language === 'ar' ? 'رصيد البنك' : 'Bank Balance'}</label>
                    <input type="number" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black text-xl" value={bankBalance || ''} onChange={e => setBankBalance(Number(e.target.value))} />
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <label className="text-secondary text-xs font-bold block mb-2">{language === 'ar' ? 'رصيد الدفاتر' : 'Book Balance'}</label>
                    <input type="number" readOnly className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black text-xl opacity-80" value={bookBalance} />
                </div>
            </div>

            <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                <div className="flex justify-between items-center mb-4">
                    <h3 className="font-black text-textPrimary">{language === 'ar' ? 'التسويات' : 'Adjustments'}</h3>
                    <button onClick={addAdjustment} className="px-4 py-2 bg-primary text-background rounded-xl font-bold text-sm">{language === 'ar' ? '+ إضافة' : '+ Add'}</button>
                </div>
                <div className="space-y-3">
                        {
                            adjustments.length === 0 ? (
                                <EmptyState
                                    compact
                                    icon={Calculator}
                                    title={language === 'ar' ? 'لا توجد بنود تسوية مضافة' : 'No reconciliation adjustments'}
                                    description={language === 'ar' ? 'أضف بنود التسوية البنكية (مثل شيكات تحت التحصيل أو مصاريف بنكية) لمطابقة الرصيد' : 'Add bank reconciliation adjustments to match balances'}
                                    actionLabel={language === 'ar' ? '+ إضافة تسوية' : '+ Add Adjustment'}
                                    onAction={addAdjustment}
                                />
                            ) : adjustments.map((a, i) => (
                                <div key={a.id} className="flex gap-4">
                                    <input placeholder={language === 'ar' ? 'الوصف' : 'Description'} className="flex-1 px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary" value={a.desc} onChange={e => { const newAdj = [...adjustments]; newAdj[i].desc = e.target.value; setAdjustments(newAdj); }} />
                                    <input type="number" placeholder={language === 'ar' ? 'المبلغ' : 'Amount'} className="w-32 px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary" value={a.amount || ''} onChange={e => { const newAdj = [...adjustments]; newAdj[i].amount = Number(e.target.value); setAdjustments(newAdj); }} />
                                    <button onClick={() => setAdjustments(adjustments.filter((_, idx) => idx !== i))} className="p-3 text-red-500"><XCircle size={20} /></button>
                                </div>
                            ))
                        }
                </div>
            </div>

            <div className={`p-3 sm:p-5 rounded-3xl border text-center ${isReconciled ? 'bg-accentGreen/10 border-accentGreen/20' : 'bg-red-500/10 border-red-500/20'}`}>
                {isReconciled ? <CheckCircle size={48} className="mx-auto text-accentGreen mb-4" /> : <AlertCircle size={48} className="mx-auto text-red-500 mb-4" />}
                <p className="text-secondary text-sm mb-2">{language === 'ar' ? 'الفرق' : 'Difference'}</p>
                <p className={`text-2xl font-black ${isReconciled ? 'text-accentGreen' : 'text-red-500'}`}>{difference.toLocaleString()} {currency}</p>
                <p className="text-secondary mt-2">{isReconciled ? (language === 'ar' ? 'متطابق ✓' : 'Reconciled ✓') : (language === 'ar' ? 'غير متطابق' : 'Not Reconciled')}</p>
            </div>
        </div>
    );
};

export default BankReconciliation;

// الخزينة - التسويات البنكية
import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { useLedger } from '../../services/useLedger';
import { accountBalance } from '../../services/accounting/reports';
import { ACC } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import { TREASURY_PREFIX } from '../../services/treasuryPrefixes';
import { Calculator, CheckCircle, XCircle, AlertCircle, Send } from 'lucide-react';
import { EmptyState } from '../../components/ui/Atoms';
import { Select, NumberInput } from '../../components/ui/fields';
import { showAlert } from '../../store/toastStore';
import { usePermissions } from '../../security/usePermissions';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

interface AdjustmentItem {
    id: string;
    desc: string;
    amount: number;
    posted?: boolean;
}

interface BankOption {
    id: string;
    name: string;
    isActive?: boolean;
}

interface PersistedReconciliation {
    bankBalance: number;
    adjustments: AdjustmentItem[];
    clearedIds?: string[];
}

const STORAGE_KEY_PREFIX = 'bank_reconciliation_';
const LAST_BANK_KEY = 'bank_reconciliation_selected_bank';

const loadBankState = (bankId: string): PersistedReconciliation => {
    try {
        const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${bankId || 'default'}`)
            || (bankId === 'default' ? localStorage.getItem('bank_reconciliation') : null);
        if (raw) {
            const parsed = JSON.parse(raw);
            return {
                bankBalance: Number(parsed.bankBalance) || 0,
                adjustments: Array.isArray(parsed.adjustments) ? parsed.adjustments : [],
                clearedIds: Array.isArray(parsed.clearedIds) ? parsed.clearedIds : [],
            };
        }
    } catch {
        // ignore invalid storage
    }
    return { bankBalance: 0, adjustments: [], clearedIds: [] };
};

const BankReconciliation: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings, addTransaction } = useData();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [selectedBankId, setSelectedBankId] = useState<string>(() => {
        try { return localStorage.getItem(LAST_BANK_KEY) || 'default'; } catch { return 'default'; }
    });
    const [initial] = useState<PersistedReconciliation>(() => loadBankState(selectedBankId));
    const [bankBalance, setBankBalance] = useState<number>(initial.bankBalance);
    const [adjustments, setAdjustments] = useState<AdjustmentItem[]>(initial.adjustments);
    const [clearedIds, setClearedIds] = useState<string[]>(initial.clearedIds ?? []);

    const handleSelectBank = (nextBankId: string) => {
        setSelectedBankId(nextBankId);
        const loaded = loadBankState(nextBankId);
        setBankBalance(loaded.bankBalance);
        setAdjustments(loaded.adjustments);
        setClearedIds(loaded.clearedIds ?? []);
        try { localStorage.setItem(LAST_BANK_KEY, nextBankId); } catch { /* ignore */ }
    };

    const hasBanks = usePermissions().hasPage('basic-data.banks');
    const banks = useMemo<BankOption[]>(() => {
        if (!hasBanks) return [];
        try {
            const raw = localStorage.getItem('banks_list');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    }, [hasBanks]);

    useEffect(() => {
        try {
            localStorage.setItem(
                `${STORAGE_KEY_PREFIX}${selectedBankId || 'default'}`,
                JSON.stringify({ bankBalance, adjustments, clearedIds })
            );
        } catch {
            // ignore storage errors
        }
    }, [selectedBankId, bankBalance, adjustments, clearedIds]);

    const ledger = useLedger();
    // book balance is the authoritative GL 1120 balance
    const bookBalance = accountBalance(ledger.accounts, ledger.entries, ACC.BANK);

    const bankLedgerLines = useMemo(() => {
        const rows: { id: string; date: string; entryNumber: string; description: string; debit: number; credit: number }[] = [];
        for (const e of ledger.entries) {
            if (e.status !== 'posted') continue;
            e.lines.forEach((l, idx) => {
                if (l.accountCode === ACC.BANK) {
                    rows.push({
                        id: `${e.id}-${idx}`,
                        date: e.date,
                        entryNumber: e.entryNumber,
                        description: e.description,
                        debit: l.debit,
                        credit: l.credit,
                    });
                }
            });
        }
        return rows.sort((a, b) => b.date.localeCompare(a.date));
    }, [ledger.entries]);

    const clearedSet = useMemo(() => new Set(clearedIds), [clearedIds]);
    const toggleCleared = (lineId: string) => {
        setClearedIds(prev => (prev.includes(lineId) ? prev.filter(id => id !== lineId) : [...prev, lineId]));
    };

    const unpostedAdjMinor = adjustments
        .filter(a => !a.posted)
        .reduce((s, a) => s + toMinor(a.amount), 0);

    const differenceMinor = toMinor(bankBalance) - toMinor(bookBalance) - unpostedAdjMinor;
    const difference = fromMinor(differenceMinor);
    const isReconciled = differenceMinor === 0;

    const addAdjustment = () => {
        setAdjustments(prev => [...prev, { id: Date.now().toString(), desc: '', amount: 0, posted: false }]);
    };

    const updateAdjustment = (index: number, patch: Partial<AdjustmentItem>) => {
        setAdjustments(prev => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
    };

    const removeAdjustment = (index: number) => {
        setAdjustments(prev => prev.filter((_, idx) => idx !== index));
    };

    const postAdjustment = (item: AdjustmentItem) => {
        if (item.posted || toMinor(item.amount) === 0) return;
        const isCredit = item.amount > 0;
        const bankLabel = selectedBankId === 'default'
            ? (language === 'ar' ? 'البنك الرئيسي' : 'Main Bank')
            : (banks.find(b => b.id === selectedBankId)?.name || '');
        const defaultDesc = isCredit
            ? (language === 'ar' ? 'تسوية بنكية (إيداع/فوائد)' : 'Bank reconciliation (credit/interest)')
            : (language === 'ar' ? 'مصاريف/عمولات بنكية' : 'Bank fees / charges');
        const description = [item.desc.trim() || defaultDesc, bankLabel].filter(Boolean).join(' - ');

        const res = addTransaction({
            id: `${TREASURY_PREFIX.RECONCILIATION}${item.id}`,
            type: isCredit ? 'income' : 'expense',
            category: isCredit ? 'other' : 'general',
            paymentMethod: 'bank',
            amount: Math.abs(item.amount),
            date: new Date().toISOString(),
            description,
        });
        if (!res.ok) {
            showAlert(res.message || (language === 'ar' ? 'تعذر ترحيل بند التسوية' : 'Failed to post adjustment'));
            return;
        }
        setAdjustments(prev => prev.map(a => (a.id === item.id ? { ...a, posted: true } : a)));
        showAlert(language === 'ar' ? 'تم ترحيل التسوية إلى البنك (1120)' : 'Adjustment posted to Bank GL (1120)');
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'التسويات البنكية' : 'Bank Reconciliation'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'مطابقة رصيد كشف الحساب البنكي مع الرصيد الدفتري وتحديد الفروقات' : 'Reconcile bank statement balance with book balance'}</p>
                </div>
                <Select
                    className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    value={selectedBankId}
                    onChange={e => handleSelectBank(e.target.value)}
                >
                    <option value="default">{language === 'ar' ? 'البنك الرئيسي (1120)' : 'Main Bank (1120)'}</option>
                    {banks.filter(b => b.isActive !== false).map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <label className="text-secondary text-xs font-bold block mb-2">{language === 'ar' ? 'رصيد كشف البنك' : 'Bank Statement Balance'}</label>
                    <NumberInput placeholder={language === 'ar' ? "أدخل رصيد كشف البنك" : "Enter bank statement balance"} type="number" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black text-xl" value={bankBalance || ''} onChange={e => setBankBalance(Number(e.target.value))} />
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <label className="text-secondary text-xs font-bold block mb-2">{language === 'ar' ? 'رصيد الدفاتر (حساب 1120)' : 'Book Balance (GL 1120)'}</label>
                    <NumberInput placeholder={language === 'ar' ? "يُحسب تلقائياً" : "Calculated automatically"} type="number" readOnly className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black text-xl opacity-80" value={bookBalance} />
                </div>
            </div>

            <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                <div className="flex justify-between items-center mb-4">
                    <h3 className="font-black text-textPrimary">{language === 'ar' ? 'التسويات' : 'Adjustments'}</h3>
                    {allowed('reconciliation', 'create') && <button onClick={addAdjustment} className="px-4 py-2 bg-primary text-background rounded-xl font-bold text-sm">{language === 'ar' ? '+ إضافة' : '+ Add'}</button>}
                </div>
                <div className="space-y-3">
                    {adjustments.length === 0 ? (
                        <EmptyState
                            compact
                            icon={Calculator}
                            title={language === 'ar' ? 'لا توجد بنود تسوية مضافة' : 'No reconciliation adjustments'}
                            description={language === 'ar' ? 'أضف بنود التسوية البنكية (مثل شيكات تحت التحصيل أو مصاريف بنكية) لمطابقة الرصيد' : 'Add bank reconciliation adjustments to match balances'}
                            actionLabel={language === 'ar' ? '+ إضافة تسوية' : '+ Add Adjustment'}
                            onAction={addAdjustment}
                        />
                    ) : adjustments.map((a, i) => (
                        <div key={a.id} className="flex flex-wrap sm:flex-nowrap gap-3 items-center">
                            <input
                                placeholder={language === 'ar' ? 'الوصف (مثال: عمولة بنكية -50 أو فوائد +100)' : 'Description (e.g. Bank fee -50 or interest +100)'}
                                className="flex-1 px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary"
                                value={a.desc}
                                disabled={Boolean(a.posted)}
                                onChange={e => updateAdjustment(i, { desc: e.target.value })}
                            />
                            <NumberInput
                                type="number"
                                placeholder={language === 'ar' ? 'المبلغ' : 'Amount'}
                                className="w-32 px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary"
                                value={a.amount || ''}
                                disabled={Boolean(a.posted)}
                                onChange={e => updateAdjustment(i, { amount: Number(e.target.value) })}
                            />
                            {a.posted ? (
                                <span className="px-3 py-2 rounded-xl text-xs font-black bg-accentGreen/10 text-accentGreen">
                                    {language === 'ar' ? 'مرحّل ✓' : 'Posted ✓'}
                                </span>
                            ) : (
                                (allowed('reconciliation', 'approve') && <button
                                    onClick={() => postAdjustment(a)}
                                    disabled={toMinor(a.amount) === 0}
                                    title={language === 'ar' ? 'ترحيل للدفاتر (بنك 1120)' : 'Post to Bank GL (1120)'}
                                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-black transition-all ${toMinor(a.amount) !== 0
                                        ? 'bg-accentGreen/10 text-accentGreen hover:bg-accentGreen hover:text-white'
                                        : 'bg-cardAccent text-secondary cursor-not-allowed'
                                        }`}
                                >
                                    <Send size={14} />
                                    {language === 'ar' ? 'ترحيل' : 'Post'}
                                </button>)
                            )}
                            {allowed('reconciliation', 'void') && <button onClick={() => removeAdjustment(i)} className="p-2 text-red-500 hover:bg-red-500/10 rounded-xl"><XCircle size={20} /></button>}
                        </div>
                    ))}
                </div>
            </div>

            <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                <div className="flex justify-between items-center mb-3">
                    <div>
                        <h3 className="font-black text-textPrimary">{language === 'ar' ? 'حركات البنك الدفترية (1120)' : 'Bank GL Transactions (1120)'}</h3>
                        <p className="text-xs text-secondary font-bold">
                            {language === 'ar'
                                ? `المطابق: ${clearedIds.filter(id => bankLedgerLines.some(l => l.id === id)).length} من ${bankLedgerLines.length}`
                                : `Cleared: ${clearedIds.filter(id => bankLedgerLines.some(l => l.id === id)).length} / ${bankLedgerLines.length}`}
                        </p>
                    </div>
                </div>
                {bankLedgerLines.length === 0 ? (
                    <p className="text-xs text-secondary font-bold py-4 text-center">{language === 'ar' ? 'لا توجد حركات بنكية مرحّلة' : 'No posted bank entries'}</p>
                ) : (
                    <div className="overflow-x-auto max-h-72 overflow-y-auto">
                        <table className="w-full text-xs">
                            <thead className="border-b border-cardAccent bg-background/50">
                                <tr>
                                    <th className="p-2.5 text-center font-black text-secondary">{language === 'ar' ? 'مطابق' : 'Cleared'}</th>
                                    <th className="p-2.5 text-start font-black text-secondary">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                                    <th className="p-2.5 text-start font-black text-secondary">{language === 'ar' ? 'القيد' : 'Entry'}</th>
                                    <th className="p-2.5 text-start font-black text-secondary">{language === 'ar' ? 'البيان' : 'Description'}</th>
                                    <th className="p-2.5 text-start font-black text-secondary">{language === 'ar' ? 'وارد (+)' : 'Debit (+)'}</th>
                                    <th className="p-2.5 text-start font-black text-secondary">{language === 'ar' ? 'صادر (-)' : 'Credit (-)'}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-cardAccent/50">
                                {bankLedgerLines.map(line => {
                                    const cleared = clearedSet.has(line.id);
                                    return (
                                        <tr key={line.id} className={`hover:bg-background/30 ${cleared ? 'bg-accentGreen/5' : ''}`}>
                                            <td className="p-2.5 text-center">
                                                <input type="checkbox" checked={cleared} onChange={() => toggleCleared(line.id)} className="w-4 h-4 accent-primary cursor-pointer" />
                                            </td>
                                            <td className="p-2.5 text-secondary font-bold whitespace-nowrap">{new Date(line.date).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}</td>
                                            <td className="p-2.5 font-mono text-textPrimary">{line.entryNumber}</td>
                                            <td className="p-2.5 font-bold text-textPrimary">{line.description}</td>
                                            <td className="p-2.5 font-black text-accentGreen">{line.debit > 0 ? line.debit.toLocaleString() : '-'}</td>
                                            <td className="p-2.5 font-black text-red-500">{line.credit > 0 ? line.credit.toLocaleString() : '-'}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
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

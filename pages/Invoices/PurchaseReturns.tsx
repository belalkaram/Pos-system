// الفواتير - مرتجعات المشتريات (حقيقية: تخرج المخزون وتعكس الخزينة وحساب المورد والقيد المحاسبي)
import React, { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { RotateCcw, Search, Plus, XCircle } from 'lucide-react';
import type { PurchaseDoc } from '../../services/business';

interface PurchaseReturn { id: string; date: string; originalInvoice: string; supplierName: string; items: { itemId: string; name: string; qty: number }[]; total: number; reason: string }

const PurchaseReturns: React.FC = () => {
    const { purchases, settings, returnPurchase } = useData();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const currency = ar ? settings.currencyAr : settings.currencyEn;

    const [returns, setReturns] = useState<PurchaseReturn[]>(() => { try { return JSON.parse(localStorage.getItem('purchase_returns') || '[]'); } catch { return []; } });
    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [purchaseId, setPurchaseId] = useState('');
    const [qtys, setQtys] = useState<Record<string, number>>({});
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');

    const eligible = useMemo(() => (purchases as PurchaseDoc[]).filter(p => p.status !== 'cancelled'), [purchases]);
    const purchase = eligible.find(p => p.id === purchaseId);

    const reset = () => { setShowModal(false); setPurchaseId(''); setQtys({}); setReason(''); setError(''); };

    const handleAdd = () => {
        if (!purchase) return;
        const items = Object.entries(qtys).filter(([, q]) => q > 0).map(([inventoryItemId, quantity]) => ({ inventoryItemId, quantity }));
        if (!items.length) { setError(ar ? 'حدد كمية للإرجاع' : 'Select a quantity'); return; }
        if (!reason.trim()) { setError(ar ? 'سبب الإرجاع مطلوب' : 'Reason required'); return; }
        const res = returnPurchase(purchase.id, items, reason.trim());
        if (!res.ok) { setError(res.message || ''); return; }
        try { setReturns(JSON.parse(localStorage.getItem('purchase_returns') || '[]')); } catch { /* ignore */ }
        reset();
    };

    const filtered = returns.filter(r => (r.supplierName + r.originalInvoice).toLowerCase().includes(searchQuery.toLowerCase()));
    const stats = useMemo(() => ({ total: returns.length, amount: returns.reduce((s, r) => s + r.total, 0) }), [returns]);

    return (
        <div className="space-y-8 pb-12 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <h2 className="text-xl sm:text-2xl font-black text-textPrimary">{ar ? 'مرتجعات المشتريات' : 'Purchase Returns'}</h2>
                <div className="flex gap-3">
                    <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input type="text" placeholder={ar ? 'بحث...' : 'Search...'} className="pr-12 pl-4 py-3 bg-surface border border-cardAccent rounded-2xl text-textPrimary font-bold text-sm" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} /></div>
                    <button onClick={() => setShowModal(true)} className="flex items-center gap-2 bg-primary text-background px-6 py-3 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{ar ? 'مرتجع جديد' : 'New Return'}</button>
                </div>
            </div>

            <div className="grid grid-cols-2 gap-6">
                <div className="bg-surface p-6 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{ar ? 'عدد المرتجعات' : 'Total Returns'}</p><p className="text-xl sm:text-2xl font-black text-textPrimary">{stats.total}</p></div>
                <div className="bg-surface p-6 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{ar ? 'إجمالي المبلغ' : 'Total Amount'}</p><p className="text-xl sm:text-2xl font-black text-red-500">{stats.amount.toLocaleString()} {currency}</p></div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        {[ar ? 'التاريخ' : 'Date', ar ? 'الفاتورة' : 'Invoice', ar ? 'المورد' : 'Supplier', ar ? 'الأصناف' : 'Items', ar ? 'المبلغ' : 'Amount', ar ? 'السبب' : 'Reason'].map(h => <th key={h} className="text-right p-5 text-xs font-black text-secondary uppercase">{h}</th>)}
                    </tr></thead>
                    <tbody>
                        {filtered.length === 0 ? <tr><td colSpan={6} className="p-6 sm:p-10 text-center text-secondary"><RotateCcw size={40} className="mx-auto mb-3 opacity-30" />{ar ? 'لا توجد مرتجعات' : 'No returns'}</td></tr> :
                            filtered.map(r => (
                                <tr key={r.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-5 text-secondary">{r.date}</td>
                                    <td className="p-5 font-black text-primary">{r.originalInvoice}</td>
                                    <td className="p-5 font-bold text-textPrimary">{r.supplierName}</td>
                                    <td className="p-5 text-textPrimary">{r.items.map(i => `${i.name} ×${i.qty}`).join('، ')}</td>
                                    <td className="p-5 font-black text-red-500">{r.total.toLocaleString()} {currency}</td>
                                    <td className="p-5 text-secondary text-sm">{r.reason}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>

            {showModal && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 backdrop-blur-md p-6">
                <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-5 sm:p-8 max-h-[90dvh] overflow-y-auto">
                    <div className="flex justify-between items-center mb-8"><h3 className="text-2xl font-black text-textPrimary">{ar ? 'مرتجع جديد' : 'New Return'}</h3><button onClick={reset} className="text-secondary"><XCircle size={32} /></button></div>
                    <div className="space-y-4">
                        <select className="w-full p-4 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={purchaseId} onChange={e => { setPurchaseId(e.target.value); setQtys({}); setError(''); }}>
                            <option value="">{ar ? 'اختر فاتورة الشراء' : 'Select purchase'}</option>
                            {eligible.map(p => <option key={p.id} value={p.id}>{p.docNumber ?? p.invoiceNumber} — {p.supplierName ?? '-'} — {p.totalAmount.toLocaleString()} {currency}</option>)}
                        </select>
                        {purchase && purchase.items.map(it => {
                            const left = it.quantity - (purchase.returnedQty?.[it.inventoryItemId] ?? 0);
                            return (
                                <div key={it.inventoryItemId} className="flex items-center justify-between gap-3 bg-background p-3 rounded-2xl border border-cardAccent">
                                    <span className="font-bold text-textPrimary text-sm">{it.itemName} <span className="text-secondary">({ar ? 'المتاح للإرجاع' : 'left'}: {left})</span></span>
                                    <input type="number" min={0} max={left} step="any" disabled={left <= 0} className="w-24 p-2 bg-surface border border-cardAccent rounded-xl text-textPrimary font-bold text-center" value={qtys[it.inventoryItemId] ?? 0} onChange={e => setQtys({ ...qtys, [it.inventoryItemId]: Math.max(0, Math.min(left, Number(e.target.value) || 0)) })} />
                                </div>
                            );
                        })}
                        <input placeholder={ar ? 'سبب الإرجاع (مطلوب)' : 'Return reason (required)'} className="w-full p-4 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={reason} onChange={e => setReason(e.target.value)} />
                        {error && <p className="text-red-500 text-sm font-bold">{error}</p>}
                        <button onClick={handleAdd} disabled={!purchase} className="w-full bg-primary text-background py-5 rounded-2xl font-black text-lg glow-primary disabled:opacity-40">{ar ? 'تنفيذ المرتجع' : 'Process return'}</button>
                    </div>
                </div>
            </div>}
        </div>
    );
};

export default PurchaseReturns;

// الفواتير - مرتجعات المبيعات (حقيقية: تعكس المخزون والخزينة وحساب العميل والقيد المحاسبي)
import { usePermissions } from '../../security/usePermissions';
import React, { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { RotateCcw, Search, Plus, XCircle } from 'lucide-react';
import type { SaleOrder } from '../../services/business';
import { Select, NumberInput } from '../../components/ui/fields';
import { RangeFilter, useRangeBounds } from '../../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../../services/dashboard/range';

interface SalesReturn { id: string; date: string; originalInvoice: string; customerName: string; items: { itemId: string; name: string; qty: number; price: number }[]; total: number; reason: string }

const SalesReturns: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { orders, settings, returnSale, menuItems } = useData();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const currency = ar ? settings.currencyAr : settings.currencyEn;

    const [returns, setReturns] = useState<SalesReturn[]>(() => { try { return JSON.parse(localStorage.getItem('sales_returns') || '[]'); } catch { return []; } });
    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('all'));
    const { range: periodRange } = useRangeBounds(rangeSpec);
    const [orderId, setOrderId] = useState('');
    const [qtys, setQtys] = useState<Record<string, number>>({});
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');

    const eligible = useMemo(() => (orders as SaleOrder[]).filter(o => o.status !== 'cancelled'), [orders]);
    const order = eligible.find(o => o.id === orderId);
    const remaining = (o: SaleOrder, itemId: string, q: number) => Math.max(0, Math.round((q - (o.returnedQty?.[itemId] ?? 0)) * 1000) / 1000);
    // pool cart lines of the same menu item (different variants) into one returnable row
    const pooled = (o: SaleOrder) => [...o.items.reduce((m, it) => { const prev = m.get(it.id); const isWeighted = Boolean(prev?.isWeighted || it.isWeighted || menuItems.find(mi => mi.id === it.id)?.isWeighted); return m.set(it.id, { id: it.id, nameAr: it.nameAr, quantity: Math.round(((prev?.quantity ?? 0) + it.quantity) * 1000) / 1000, isWeighted }); }, new Map<string, { id: string; nameAr: string; quantity: number; isWeighted: boolean }>()).values()];

    const reset = () => { setShowModal(false); setOrderId(''); setQtys({}); setReason(''); setError(''); };

    const handleAdd = () => {
        if (!order) return;
        const items = Object.entries(qtys).filter(([, q]) => q > 0).map(([id, quantity]) => ({ id, quantity }));
        if (!items.length) { setError(ar ? 'حدد كمية للإرجاع' : 'Select a quantity'); return; }
        if (!reason.trim()) { setError(ar ? 'سبب الإرجاع مطلوب' : 'Reason required'); return; }
        const res = returnSale(order.id, items, reason.trim());
        if (!res.ok) { setError(res.message || ''); return; }
        try { setReturns(JSON.parse(localStorage.getItem('sales_returns') || '[]')); } catch { /* ignore */ }
        reset();
    };

    const filtered = returns.filter(r => inRangeValue(r.date, periodRange) && (r.customerName + r.originalInvoice).toLowerCase().includes(searchQuery.toLowerCase()));
    const stats = useMemo(() => ({ total: returns.length, amount: returns.reduce((s, r) => s + r.total, 0) }), [returns]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{ar ? 'مرتجعات المبيعات' : 'Sales Returns'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{ar ? 'تسجيل ومتابعة مرتجعات المبيعات للعملاء واسترداد الأصناف للمخزون' : 'Record customer sales returns and restock returned items'}</p>
                </div>
                <div className="flex gap-3">
                    <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input type="text" placeholder={ar ? 'بحث...' : 'Search...'} className="pr-12 pl-4 py-2.5 bg-surface border border-cardAccent rounded-2xl text-textPrimary font-bold text-sm" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} /></div>
                    <RangeFilter value={rangeSpec} onChange={setRangeSpec} language={language} label={language === 'ar' ? 'فلتر المرتجعات' : 'Returns filter'} />
                    {allowed('sales_returns', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{ar ? 'مرتجع جديد' : 'New Return'}</button>}
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{ar ? 'عدد المرتجعات' : 'Total Returns'}</p><p className="text-xl sm:text-xl font-black text-textPrimary">{stats.total}</p></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{ar ? 'إجمالي المبلغ' : 'Total Amount'}</p><p className="text-xl sm:text-xl font-black text-red-500">{stats.amount.toLocaleString()} {currency}</p></div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        {[ar ? 'التاريخ' : 'Date', ar ? 'الفاتورة' : 'Invoice', ar ? 'العميل' : 'Customer', ar ? 'الأصناف' : 'Items', ar ? 'المبلغ' : 'Amount', ar ? 'السبب' : 'Reason'].map(h => <th key={h} className="text-right p-3 text-xs font-black text-secondary uppercase">{h}</th>)}
                    </tr></thead>
                    <tbody>
                        {filtered.length === 0 ? <tr><td colSpan={6} className="p-4 sm:p-6 text-center text-secondary"><RotateCcw size={40} className="mx-auto mb-3 opacity-30" />{ar ? 'لا توجد مرتجعات' : 'No returns'}</td></tr> :
                            filtered.map(r => (
                                <tr key={r.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 text-secondary">{r.date}</td>
                                    <td className="p-3 font-black text-primary">{r.originalInvoice}</td>
                                    <td className="p-3 font-bold text-textPrimary">{r.customerName}</td>
                                    <td className="p-3 text-textPrimary">{r.items.map(i => `${i.name} ×${i.qty}`).join(ar ? '، ' : ', ')}</td>
                                    <td className="p-3 font-black text-red-500">{r.total.toLocaleString()} {currency}</td>
                                    <td className="p-3 text-secondary text-sm">{r.reason}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>

            {showModal && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 max-h-[90dvh] overflow-y-auto">
                    <div className="flex justify-between items-center mb-4"><h3 className="text-xl font-black text-textPrimary">{ar ? 'مرتجع جديد' : 'New Return'}</h3><button onClick={reset} className="text-secondary"><XCircle size={22} /></button></div>
                    <div className="space-y-4">
                        <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={orderId} placeholder={ar ? 'اختر الفاتورة...' : 'Select invoice...'} onChange={e => { setOrderId(e.target.value); setQtys({}); setError(''); }}>
                            <option value="">{ar ? 'اختر الفاتورة' : 'Select invoice'}</option>
                            {eligible.map(o => <option key={o.id} value={o.id}>{o.invoiceNumber ?? `#${o.id}`} — {o.total.toLocaleString()} {currency}</option>)}
                        </Select>
                        {order && pooled(order).map(it => {
                            const left = remaining(order, it.id, it.quantity);
                            return (
                                <div key={it.id} className="flex items-center justify-between gap-3 bg-background p-3 rounded-2xl border border-cardAccent">
                                    <span className="font-bold text-textPrimary text-sm">{it.nameAr} <span className="text-secondary">({ar ? 'المتاح للإرجاع' : 'left'}: {left})</span></span>
                                    <NumberInput type="number" min={0} max={left} step={it.isWeighted ? '0.001' : '1'} disabled={left <= 0} className="w-24 p-2 bg-surface border border-cardAccent rounded-xl text-textPrimary font-bold text-center" value={qtys[it.id] ?? 0} placeholder="0" onChange={e => { const clamped = Math.max(0, Math.min(left, Number(e.target.value) || 0)); const val = it.isWeighted ? Math.round(clamped * 1000) / 1000 : Math.floor(clamped); setQtys({ ...qtys, [it.id]: val }); }} />
                                </div>
                            );
                        })}
                        <input placeholder={ar ? 'سبب الإرجاع (مطلوب)' : 'Return reason (required)'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={reason} onChange={e => setReason(e.target.value)} />
                        {error && <p className="text-red-500 text-sm font-bold">{error}</p>}
                        <button onClick={handleAdd} disabled={!order} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary disabled:opacity-40">{ar ? 'تنفيذ المرتجع' : 'Process return'}</button>
                    </div>
                </div>
            </div>}
        </div>
    );
};

export default SalesReturns;

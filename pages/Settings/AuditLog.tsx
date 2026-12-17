// الإعدادات - سجل النشاط والمراجعة (للقراءة فقط)
import React, { useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { Search, User } from 'lucide-react';
import { Select } from '../../components/ui/fields';
import { loadCancelled } from '../../services/store';

import { RangeFilter, useRangeBounds } from '../../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../../services/dashboard/range';
type ActivityKind = 'order' | 'purchase' | 'treasury' | 'stock' | 'shift' | 'cancelled';

interface ActivityEntry {
    id: string;
    timestamp: string;
    user: string;
    kind: ActivityKind;
    entity: string;
    details: string;
}

const AuditLog: React.FC = () => {
    const { language } = useLanguage();
    const ar = language === 'ar';
    const { orders, purchases, treasury, stockMovements, shiftHistory, inventory, settings } = useData();
    const currency = ar ? settings.currencyAr : settings.currencyEn;

    const [searchQuery, setSearchQuery] = useState('');
    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('all'));
    const { range: periodRange } = useRangeBounds(rangeSpec);
    const [filterType, setFilterType] = useState<'all' | ActivityKind>('all');

    const logs = useMemo<ActivityEntry[]>(() => {
        const itemsById = new Map(inventory.map((i) => [i.id, ar ? i.nameAr : i.nameEn]));
        const entries: ActivityEntry[] = [];

        for (const o of orders) {
            const numLabel = (o as any).invoiceNumber ?? o.id.slice(-6);
            entries.push({
                id: `ord-${o.id}`,
                timestamp: o.completedAt || o.createdAt,
                user: o.performedBy?.name || (ar ? 'النظام' : 'System'),
                kind: 'order',
                entity: ar ? `فاتورة بيع #${numLabel}` : `Sale #${numLabel}`,
                details: `${o.total.toLocaleString()} ${currency} (${o.status === 'cancelled' ? (ar ? 'ملغاة' : 'Cancelled') : o.paymentMethod})`,
            });
        }

        for (const p of purchases) {
            const numLabel = (p as any).docNumber || p.invoiceNumber || p.id.slice(-6);
            entries.push({
                id: `pur-${p.id}`,
                timestamp: p.date,
                user: p.performedBy?.name || (ar ? 'النظام' : 'System'),
                kind: 'purchase',
                entity: ar ? `فاتورة شراء #${numLabel}` : `Purchase #${numLabel}`,
                details: `${p.totalAmount.toLocaleString()} ${currency}${p.supplierName ? ` — ${p.supplierName}` : ''}`,
            });
        }

        for (const tx of treasury) {
            entries.push({
                id: `tx-${tx.id}`,
                timestamp: tx.date,
                user: tx.performedBy?.name || (ar ? 'النظام' : 'System'),
                kind: 'treasury',
                entity: tx.type === 'income' ? (ar ? 'سند قبض' : 'Receipt') : (ar ? 'سند صرف' : 'Payment'),
                details: `${tx.amount.toLocaleString()} ${currency} — ${tx.description}`,
            });
        }

        for (const m of stockMovements) {
            const itemName = itemsById.get(m.itemId) || m.itemId;
            entries.push({
                id: `stk-${m.id}`,
                timestamp: m.date,
                user: ar ? 'المخزون' : 'Inventory',
                kind: 'stock',
                entity: ar ? `حركة مخزون (${m.type})` : `Stock (${m.type})`,
                details: `${itemName}: ${m.quantity}${m.notes ? ` — ${m.notes}` : ''}`,
            });
        }

        for (const s of shiftHistory) {
            entries.push({
                id: `shf-${s.id}`,
                timestamp: s.endTime || s.startTime,
                user: s.userName || (ar ? 'كاشير' : 'Cashier'),
                kind: 'shift',
                entity: ar ? `إغلاق وردية #${s.id.slice(-6)}` : `Shift #${s.id.slice(-6)}`,
                details: ar
                    ? `المبيعات: ${(s.totalSales || 0).toLocaleString()} ${currency}${s.variance !== undefined ? ` | الفرق: ${s.variance}` : ''}`
                    : `Sales: ${(s.totalSales || 0).toLocaleString()} ${currency}`,
            });
        }

        for (const c of loadCancelled()) {
            entries.push({
                id: `can-${c.id}`,
                timestamp: c.deletedAt || c.date,
                user: c.deletedBy || (ar ? 'النظام' : 'System'),
                kind: 'cancelled',
                entity: ar ? `إلغاء ${c.type === 'sale' ? 'بيع' : 'شراء'} #${c.number}` : `Cancelled ${c.type} #${c.number}`,
                details: `${c.total.toLocaleString()} ${currency} — ${c.reason}`,
            });
        }

        return entries.sort((a, b) => (new Date(b.timestamp).getTime() || 0) - (new Date(a.timestamp).getTime() || 0));
    }, [orders, purchases, treasury, stockMovements, shiftHistory, inventory, ar, currency]);

    const types: { id: 'all' | ActivityKind; labelAr: string; labelEn: string }[] = [
        { id: 'all', labelAr: 'الكل', labelEn: 'All' },
        { id: 'order', labelAr: 'المبيعات', labelEn: 'Sales' },
        { id: 'purchase', labelAr: 'المشتريات', labelEn: 'Purchases' },
        { id: 'treasury', labelAr: 'الخزينة', labelEn: 'Treasury' },
        { id: 'stock', labelAr: 'المخزون', labelEn: 'Stock' },
        { id: 'shift', labelAr: 'الورديات', labelEn: 'Shifts' },
        { id: 'cancelled', labelAr: 'الإلغاءات', labelEn: 'Cancellations' },
    ];

    const filtered = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return logs.filter((l) => {
            const matchesType = filterType === 'all' || l.kind === filterType;
            const matchesSearch =
                !q ||
                l.user.toLowerCase().includes(q) ||
                l.entity.toLowerCase().includes(q) ||
                l.details.toLowerCase().includes(q);
            return matchesType && matchesSearch && inRangeValue(l.timestamp, periodRange);
        });
    }, [logs, searchQuery, filterType]);

    const getTypeColor = (kind: ActivityKind) => {
        switch (kind) {
            case 'order': return 'bg-accentGreen/10 text-accentGreen';
            case 'purchase': return 'bg-accentBlue/10 text-accentBlue';
            case 'treasury': return 'bg-primary/10 text-primary';
            case 'stock': return 'bg-amber-500/10 text-amber-500';
            case 'shift': return 'bg-purple-500/10 text-purple-400';
            case 'cancelled': return 'bg-red-500/10 text-red-500';
        }
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{ar ? 'سجل النشاط والمراجعة' : 'Activity Log'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{ar ? 'سجل للقراءة فقط يعرض أحدث العمليات المسجلة في النظام' : 'Read-only activity log aggregated from system transactions'}</p>
                </div>
                <div className="flex gap-3 flex-wrap">
                    <div className="relative">
                        <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                        <input
                            type="text"
                            placeholder={ar ? 'بحث...' : 'Search...'}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary w-56"
                        />
                    </div>
                    <RangeFilter value={rangeSpec} onChange={setRangeSpec} language={language} label={language === 'ar' ? 'فلتر السجل' : 'Audit log filter'} />
                    <Select className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" value={filterType} onChange={e => setFilterType(e.target.value as 'all' | ActivityKind)}>
                        {types.map(t => <option key={t.id} value={t.id}>{ar ? t.labelAr : t.labelEn}</option>)}
                    </Select>
                </div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase">{ar ? 'الوقت' : 'Time'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase">{ar ? 'المستخدم' : 'User'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase">{ar ? 'النوع' : 'Type'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase">{ar ? 'العملية' : 'Entity'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase">{ar ? 'التفاصيل' : 'Details'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filtered.length === 0 ? (
                            <tr><td colSpan={5} className="p-6 text-center text-secondary font-bold">{ar ? 'لا توجد سجلات' : 'No activity logs'}</td></tr>
                        ) : (
                            filtered.slice(0, 200).map((l) => (
                                <tr key={l.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 text-secondary text-sm whitespace-nowrap">{l.timestamp ? new Date(l.timestamp).toLocaleString(ar ? 'ar-EG' : 'en-US') : '—'}</td>
                                    <td className="p-3"><div className="flex items-center gap-2"><User size={14} className="text-secondary" /><span className="font-bold text-textPrimary">{l.user}</span></div></td>
                                    <td className="p-3 text-center"><span className={`px-3 py-1 rounded-lg text-xs font-black ${getTypeColor(l.kind)}`}>{types.find(t => t.id === l.kind)?.[ar ? 'labelAr' : 'labelEn'] || l.kind}</span></td>
                                    <td className="p-3 text-textPrimary font-bold">{l.entity}</td>
                                    <td className="p-3 text-secondary text-sm">{l.details || '—'}</td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default AuditLog;

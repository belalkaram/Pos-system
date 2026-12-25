
import { isServiceLine } from '../services/delivery';
import { usePermissions } from '../security/usePermissions';
import React, { useEffect, useState, useMemo } from 'react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { 
    Clock, CheckCircle2, Flame, ListOrdered, 
    Volume2, VolumeX, Maximize2, Minimize2, AlertTriangle, RotateCcw
} from 'lucide-react';
import { Order, Table } from '../types';
import { setBatchStatus } from '../services/pos/tableTabs';
import { EmptyState } from '../components/ui/Atoms';

// Local WebAudio beep: no external asset, works offline.
const playNewOrderBeep = () => {
    try {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new Ctx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = 880; gain.gain.value = 0.15;
        osc.start(); osc.stop(ctx.currentTime + 0.25);
        setTimeout(() => { void ctx.close(); }, 400);
    } catch { /* audio not available */ }
};

const KitchenTicket = React.memo(({ 
    order, 
    onUpdateStatus, 
    tables, 
    isCompact,
    label,
}: { 
    order: Order, 
    onUpdateStatus: (id: string, s: Order['status']) => void, 
    tables: any[],
    isCompact: boolean,
    /** shown instead of the invoice number (rounds sent from an open table bill have none yet) */
    label?: string,
}) => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const [elapsed, setElapsed] = useState(0);

    useEffect(() => {
        const calculateElapsed = () => {
            const mins = Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000);
            setElapsed(mins);
        };
        calculateElapsed();
        const interval = setInterval(calculateElapsed, 60000);
        return () => clearInterval(interval);
    }, [order.createdAt]);

    const isLate = elapsed >= 10;
    const isWarning = elapsed >= 5 && elapsed < 10;

    const getAgeColor = () => {
        if (elapsed < 5) return 'border-accentGreen bg-accentGreen/5';
        if (isWarning) return 'border-primary bg-primary/5';
        return 'border-red-500 bg-red-500/10 animate-pulse';
    };

    const getBadgeColor = () => {
        if (elapsed < 5) return 'bg-accentGreen';
        if (isWarning) return 'bg-primary';
        return 'bg-red-500';
    };

    const table = tables.find(t => t.id === order.tableId);

    return (
        <div className={`rounded-xl border-2 flex flex-col justify-between overflow-hidden shadow-md transition-all duration-500 ${getAgeColor()} ${isCompact ? 'min-h-[180px]' : 'min-h-[240px]'}`}>
            <div className="p-3">
                <div className="flex justify-between items-start mb-3">
                    <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                            <span className={`${isCompact ? 'text-lg' : 'text-xl'} font-black text-textPrimary`}>{label ?? (order.orderNumber ? `#${order.orderNumber}` : `#${order.id.slice(-4)}`)}</span>
                            {isLate && <AlertTriangle size={14} className="text-red-500" />}
                        </div>
                        <p className="text-xs font-black text-secondary uppercase tracking-widest truncate max-w-[80px]">
                            {order.type === 'dine-in' ? (table?.name || (ar ? 'طاولة' : 'Table')) : order.type === 'delivery' ? (ar ? 'توصيل' : 'Delivery') : (ar ? 'سفري' : 'Takeaway')}
                        </p>
                    </div>
                    <div className={`px-1.5 py-0.5 rounded-lg text-xs font-black flex items-center gap-1 text-white shadow-sm ${getBadgeColor()}`}>
                        <Clock size={8} /> {elapsed} {ar ? 'د' : 'm'}
                    </div>
                </div>

                <div className="space-y-1.5">
                    {order.items.map((item, idx) => (
                        <div key={idx} className="bg-background/40 p-1.5 rounded-lg border border-cardAccent">
                            <div className="flex gap-2 items-start">
                                <span className="text-xs font-black text-primary">{item.quantity}x</span>
                                <div className="min-w-0 flex-1">
                                    <span className="text-xs font-black text-textPrimary block truncate">{ar ? item.nameAr : (item.nameEn || item.nameAr)}</span>
                                    {item.selectedVariant && (
                                        <span className="text-xs font-bold text-accentBlue block leading-none mt-0.5">
                                            {ar ? item.selectedVariant.nameAr : (item.selectedVariant.nameEn || item.selectedVariant.nameAr)}
                                        </span>
                                    )}
                                    {item.selectedAddons && item.selectedAddons.length > 0 && (
                                        <div className="flex flex-wrap gap-1 mt-1">
                                            {item.selectedAddons.map((addon, aIdx) => (
                                                <span key={addon.id || aIdx} className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-accentGreen/15 text-accentGreen">
                                                    + {ar ? (addon.nameAr || addon.nameEn) : (addon.nameEn || addon.nameAr)}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    {item.notes && item.notes.trim() && (
                                        <p className="text-[11px] font-black text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded px-1.5 py-0.5 mt-1 break-words">
                                            {ar ? 'ملاحظة:' : 'Note:'} {item.notes.trim()}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            <div className="p-2 bg-background/80 border-t border-cardAccent">
                {order.status === 'pending' && (
                    (allowed('kitchen', 'update') && <button onClick={() => onUpdateStatus(order.id, 'preparing')} className="w-full py-2 bg-blue-600 text-white rounded-lg font-black text-xs hover:bg-blue-700 transition-all">{ar ? 'بدء التحضير' : 'Start Preparing'}</button>)
                )}
                {order.status === 'preparing' && (
                    (allowed('kitchen', 'update') && <button onClick={() => onUpdateStatus(order.id, 'ready')} className="w-full py-2 bg-accentGreen text-white rounded-lg font-black text-xs hover:bg-accentGreen/90 transition-all">{ar ? 'جاهز' : 'Ready'}</button>)
                )}
                {order.status === 'ready' && (
                    (allowed('kitchen', 'update') && <button onClick={() => onUpdateStatus(order.id, 'completed')} className="w-full py-2 bg-emerald-500 text-white rounded-lg font-black text-xs hover:bg-emerald-600 transition-all">{ar ? 'إتمام' : 'Complete'}</button>)
                )}
            </div>
        </div>
    );
});

const Kitchen: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { orders, updateOrderStatus, tables, updateTable, recallLastOrder, lastCompletedOrderId, categories } = useData();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const [stationFilter, setStationFilter] = useState('all');
    const [prevOrdersCount, setPrevOrdersCount] = useState(0);
    const [isMuted, setIsMuted] = useState(false);
    const [isCompact, setIsCompact] = useState(true);

    // Paid orders still in preparation + rounds sent from open table bills (restaurant / cafe table tabs).
    type Ticket = { key: string; order: Order; label?: string; table?: Table; batchId?: string };
    const tickets = useMemo<Ticket[]>(() => {
        const paid: Ticket[] = orders
            .filter(o => o.status !== 'completed' && o.status !== 'cancelled')
            .map(o => ({ ...o, items: o.items.filter(it => !isServiceLine(it)) }))
            .map(o => {
                const hasKitchenFilter = o.items.some(it => typeof (it as any).kitchenQty === 'number');
                if (!hasKitchenFilter) return { key: `o-${o.id}`, order: o };
                const filteredItems = o.items
                    .map(it => ({ ...it, quantity: Number((it as any).kitchenQty) || 0 }))
                    .filter(it => it.quantity > 0);
                return { key: `o-${o.id}`, order: { ...o, items: filteredItems } };
            })
            .filter(tk => tk.order.items.length > 0);
        const rounds: Ticket[] = tables.flatMap(tb => (tb.tab?.batches ?? [])
            .filter(b => b.lines.length > 0 && b.status !== 'served')
            .map(b => ({
                key: `b-${tb.id}-${b.id}`, table: tb, batchId: b.id, label: tb.name,
                order: { id: b.id, items: b.lines, subtotal: 0, discount: 0, tax: 0, serviceCharge: 0, total: 0, paymentMethod: 'cash', type: 'dine-in', tableId: tb.id, status: b.status === 'ready' ? 'ready' : b.status, createdAt: b.sentAt } as Order,
            })));
        return [...paid, ...rounds].sort((a, b) => new Date(a.order.createdAt).getTime() - new Date(b.order.createdAt).getTime());
    }, [orders, tables]);

    // station filter: only the lines of the chosen category (a ticket with none of them is hidden)
    const activeTickets = useMemo<Ticket[]>(() => {
        if (stationFilter === 'all') return tickets;
        return tickets
            .map(tk => ({ ...tk, order: { ...tk.order, items: tk.order.items.filter(i => i.categoryId === stationFilter) } }))
            .filter(tk => tk.order.items.length > 0);
    }, [tickets, stationFilter]);
    const activeOrders = activeTickets.map(tk => tk.order);

    const updateTicket = (tk: Ticket) => (id: string, status: Order['status']) => {
        if (!tk.table || !tk.batchId) { updateOrderStatus(id, status); return; }
        const current = tables.find(t => t.id === tk.table!.id);
        if (!current) return;
        updateTable(setBatchStatus(current, tk.batchId, status === 'completed' ? 'served' : status === 'ready' ? 'ready' : status === 'preparing' ? 'preparing' : 'pending'));
    };

    useEffect(() => {
        if (activeOrders.length > prevOrdersCount && !isMuted) {
            playNewOrderBeep();
        }
        setPrevOrdersCount(activeOrders.length);
    }, [activeOrders.length, prevOrdersCount, isMuted]);

    const consolidatedItems = useMemo(() => {
        const counts: Record<string, { name: string, qty: number, variant?: string }> = {};
        activeOrders.forEach(order => {
            order.items.forEach(item => {
                const key = `${item.id}-${item.selectedVariant?.id || 'base'}`;
                if (counts[key]) counts[key].qty += item.quantity;
                else counts[key] = { name: ar ? item.nameAr : (item.nameEn || item.nameAr), qty: item.quantity, variant: ar ? item.selectedVariant?.nameAr : (item.selectedVariant?.nameEn || item.selectedVariant?.nameAr) };
            });
        });
        return Object.values(counts);
    }, [activeOrders]);

    return (
        <div className="h-full bg-background font-cairo overflow-hidden flex flex-col gap-3">
            <div className="flex flex-col xl:flex-row justify-between items-center gap-3 bg-surface p-3 rounded-2xl border border-cardAccent">
                <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-orange-600 rounded-lg flex items-center justify-center text-white shadow-lg">
                        <Flame size={16} />
                    </div>
                    <div>
                        <h2 className="text-lg font-black text-textPrimary leading-tight">{ar ? 'شاشة طلبات المطبخ' : 'Kitchen Display'}</h2>
                        <p className="text-xs font-bold text-secondary">{ar ? 'متابعة وتحديث حالة الطلبات الواردة من الكاشير لحظياً' : 'Track and update incoming cashier orders in real time'}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                             <button onClick={() => setIsMuted(!isMuted)} className={`text-xs font-black uppercase ${isMuted ? 'text-red-500' : 'text-accentGreen'}`}>
                                {isMuted ? (ar ? 'صامت' : 'Muted') : (ar ? 'تنبيه مفعل' : 'Sound On')}
                             </button>
                        </div>
                    </div>
                </div>

                <div className="flex gap-2">
                    {lastCompletedOrderId && (
                        (allowed('kitchen', 'update') && <button onClick={recallLastOrder} className="flex items-center gap-1.5 bg-purple-600/20 text-purple-400 border border-purple-600/30 px-3 py-1.5 rounded-xl font-black text-xs hover:bg-purple-600 hover:text-white transition-all">
                            <RotateCcw size={14} /> {ar ? 'تراجع' : 'Recall'}
                        </button>)
                    )}
                    <button onClick={() => setIsCompact(!isCompact)} aria-pressed={isCompact} className="flex items-center gap-1.5 bg-background border border-cardAccent px-3 py-1.5 rounded-xl font-black text-xs text-secondary hover:text-textPrimary transition-all">
                        {isCompact ? <Maximize2 size={14} /> : <Minimize2 size={14} />} {isCompact ? (ar ? 'عرض موسّع' : 'Expanded') : (ar ? 'عرض مضغوط' : 'Compact')}
                    </button>
                    <div className="flex bg-background p-1 rounded-xl border border-cardAccent max-w-[60vw] overflow-x-auto no-scrollbar">
                        <button onClick={() => setStationFilter('all')} className={`px-3 py-1 rounded-lg font-black text-xs transition-all ${stationFilter === 'all' ? 'bg-primary text-background shadow-sm' : 'text-secondary'}`}>{ar ? 'الكل' : 'All'}</button>
                        {categories.map(cat => (
                             <button key={cat.id} onClick={() => setStationFilter(cat.id)} className={`px-3 py-1 rounded-lg font-black text-xs whitespace-nowrap transition-all ${stationFilter === cat.id ? 'bg-primary text-background shadow-sm' : 'text-secondary'}`}>{ar ? cat.nameAr : (cat.nameEn || cat.nameAr)}</button>
                        ))}
                    </div>
                </div>
            </div>

            {/* تصغير مربعات إجمالي المطلوب الآن */}
            {consolidatedItems.length > 0 && (
                <div className="bg-surface/30 p-2 rounded-xl border border-cardAccent overflow-x-auto no-scrollbar">
                    <div className="flex gap-2 min-w-max">
                        <div className="flex items-center gap-1 px-2 text-primary">
                            <ListOrdered size={14} />
                            <span className="text-xs font-black uppercase whitespace-nowrap">{ar ? 'المطلوب:' : 'Needed:'}</span>
                        </div>
                        {consolidatedItems.map((item, idx) => (
                            <div key={idx} className="bg-background px-3 py-1.5 rounded-lg border border-primary/10 flex items-center gap-2 shadow-sm">
                                <span className="text-sm font-black text-primary leading-none">{item.qty}</span>
                                <span className="text-xs font-black text-textPrimary truncate max-w-[70px]">{item.name}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {activeOrders.length === 0 ? (
                <EmptyState icon={CheckCircle2} title={ar ? 'المطبخ فارغ' : 'Kitchen is Clear'} description={ar ? 'جميع الطلبات تم تجهيزها بنجاح' : 'All orders have been prepared'} />
            ) : (
                <div className="flex-1 overflow-y-auto custom-scrollbar pb-4">
                    <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7 2xl:grid-cols-8">
                        {activeTickets.map(tk => (
                            <KitchenTicket key={tk.key} order={tk.order} label={tk.label} onUpdateStatus={updateTicket(tk)} tables={tables} isCompact={isCompact} />
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default Kitchen;

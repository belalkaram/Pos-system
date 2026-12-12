// المخزون - الجرد المخزني
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { Calculator, CheckCircle, AlertCircle, Search } from 'lucide-react';
import { showAlert } from '../../store/toastStore';

const StockCount: React.FC = () => {
    const { inventory, warehouses, adjustStock } = useData();
    const { language } = useLanguage();

    const [searchQuery, setSearchQuery] = useState('');
    const [counts, setCounts] = useState<{ [key: string]: number }>({});

    // تحويل inventory لقائمة مع الكميات الإجمالية
    const inventoryWithTotals = useMemo(() => {
        return inventory.map(item => {
            const totalQty = Object.values(item.warehouseQuantities || {}).reduce((sum, qty) => sum + qty, 0);
            return {
                ...item,
                name: language === 'ar' ? item.nameAr : item.nameEn,
                quantity: totalQty
            };
        });
    }, [inventory, language]);

    const filtered = inventoryWithTotals.filter(i =>
        i.name.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const handleCount = (id: string, value: number) => {
        setCounts({ ...counts, [id]: value });
    };

    const getDifference = (item: any) => {
        const counted = counts[item.id];
        if (counted === undefined) return null;
        return counted - item.quantity;
    };

    // approve the count: every difference becomes a stock adjustment (movement + journal), applied to the sales warehouse
    const approveCount = () => {
        const items = inventoryWithTotals
            .map(i => ({ id: `CNT-${Date.now()}`, itemId: i.id, delta: Math.round(((getDifference(i) ?? 0)) * 1000) / 1000, reason: 'تسوية جرد' }))
            .filter(x => x.delta !== 0);
        if (!items.length) { showAlert(language === 'ar' ? 'لا توجد فروقات لاعتمادها' : 'No differences to approve'); return; }
        const res = adjustStock(items);
        if (!res.ok) { showAlert(res.message || 'تعذر اعتماد الجرد'); return; }
        setCounts({});
    };

    const hasDiscrepancy = inventoryWithTotals.some(i => {
        const diff = getDifference(i);
        return diff !== null && diff !== 0;
    });

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'الجرد المخزني' : 'Stock Count'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'مطابقة الكميات الفعلية في المخزن مع الأرصدة المسجلة' : 'Reconcile physical stock counts with recorded balances'}</p>
                </div>
                <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input type="text" placeholder={language === 'ar' ? 'بحث...' : 'Search...'} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary w-64" /></div>
            </div>

            {hasDiscrepancy && <button onClick={approveCount} className="bg-primary text-background px-6 py-2.5 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'اعتماد الجرد وتسوية الفروقات' : 'Approve count & adjust'}</button>}

            {hasDiscrepancy && <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex items-center gap-3"><AlertCircle className="text-red-500" size={20} /><span className="text-red-500 font-bold">{language === 'ar' ? 'توجد فروقات في بعض الأصناف' : 'Some items have discrepancies'}</span></div>}

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الصنف' : 'Item'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الرصيد الفعلي' : 'System Qty'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'العد الفعلي' : 'Counted'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الفرق' : 'Difference'}</th>
                    </tr></thead>
                    <tbody>
                        {filtered.length === 0 ? (
                            <tr><td colSpan={4} className="p-4 sm:p-6 text-center text-secondary">{language === 'ar' ? 'لا توجد أصناف' : 'No items'}</td></tr>
                        ) : (
                            filtered.map(item => {
                                const diff = getDifference(item);
                                return (
                                    <tr key={item.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                        <td className="p-3 font-bold text-textPrimary">{item.name}</td>
                                        <td className="p-3 text-textPrimary">{item.quantity} {item.unit}</td>
                                        <td className="p-3"><input type="number" className="w-24 p-2 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold text-center" value={counts[item.id] ?? ''} onChange={e => handleCount(item.id, Number(e.target.value))} /></td>
                                        <td className="p-3 text-center">{diff !== null && <span className={`px-3 py-1 rounded-lg text-xs font-black ${diff === 0 ? 'bg-accentGreen/10 text-accentGreen' : diff > 0 ? 'bg-accentBlue/10 text-accentBlue' : 'bg-red-500/10 text-red-500'}`}>{diff > 0 ? '+' : ''}{diff}</span>}</td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default StockCount;

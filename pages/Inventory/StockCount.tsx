// المخزون - الجرد المخزني
import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { AlertCircle, Search, Eye, EyeOff } from 'lucide-react';
import { confirmDialog } from '../../store/dialogStore';
import { fromMinor, toMinor } from '../../services/money';
import { showAlert } from '../../store/toastStore';
import { Select, NumberInput } from '../../components/ui/fields';
import { isVehicleWarehouse } from '../../services/mobileSales';

const StockCount: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { inventory, warehouses, adjustStock, settings } = useData();
    const { language } = useLanguage();

    const regularWarehouses = useMemo(
        () => warehouses.filter(w => !isVehicleWarehouse(w.id)),
        [warehouses]
    );

    const [selectedWh, setSelectedWh] = useState<string>(() => regularWarehouses[0]?.id || '');
    const activeWh = regularWarehouses.some(w => w.id === selectedWh)
        ? selectedWh
        : (regularWarehouses[0]?.id || '');

    const [searchQuery, setSearchQuery] = useState('');
    const [counts, setCounts] = useState<Record<string, number | undefined>>({});
    const [blind, setBlind] = useState(false);

    // الكميات حسب المخزن المحدد
    const inventoryForWh = useMemo(() => {
        return inventory.map(item => ({
            ...item,
            name: language === 'ar' ? item.nameAr : item.nameEn,
            quantity: activeWh ? (item.warehouseQuantities?.[activeWh] ?? 0) : 0
        }));
    }, [inventory, activeWh, language]);

    const filtered = inventoryForWh.filter(i =>
        i.name.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const handleCount = (id: string, rawValue: string) => {
        if (rawValue.trim() === '') {
            setCounts(prev => {
                const next = { ...prev };
                delete next[id];
                return next;
            });
            return;
        }
        const parsed = Number(rawValue);
        if (!Number.isNaN(parsed)) {
            setCounts(prev => ({ ...prev, [id]: parsed }));
        }
    };

    const getDifference = (item: { id: string; quantity: number }) => {
        const counted = counts[item.id];
        if (counted === undefined) return null;
        return Math.round((counted - item.quantity) * 1000) / 1000;
    };

    // approve the count: every difference becomes a stock adjustment (movement + journal) on the selected warehouse
    const changeWarehouse = async (id: string) => {
        if (id === activeWh) return;
        if (Object.keys(counts).length > 0) {
            const ok = await confirmDialog(language === 'ar'
                ? 'توجد كميات مجرودة غير محفوظة وسيتم فقدانها عند تغيير المخزن. هل تريد المتابعة؟'
                : 'You have unsaved counts that will be lost when switching warehouse. Continue?');
            if (!ok) return;
        }
        setSelectedWh(id);
        setCounts({});
    };

    const approveCount = async () => {
        if (!activeWh) {
            showAlert(language === 'ar' ? 'يرجى اختيار المخزن أولاً' : 'Please select a warehouse first');
            return;
        }
        const batchId = `CNT-${Date.now()}`;
        const items = inventoryForWh
            .map(i => {
                const diff = getDifference(i);
                return {
                    id: batchId,
                    itemId: i.id,
                    warehouseId: activeWh,
                    delta: diff ?? 0,
                    reason: language === 'ar' ? 'تسوية جرد' : 'Stock count adjustment'
                };
            })
            .filter(x => x.delta !== 0);
        if (!items.length) { showAlert(language === 'ar' ? 'لا توجد فروقات لاعتمادها' : 'No differences to approve'); return; }
        const varianceMinor = items.reduce((s, x) => {
            const inv = inventory.find(i => i.id === x.itemId);
            return s + toMinor(Math.abs(x.delta) * (inv?.costPerUnit || 0));
        }, 0);
        const ok = await confirmDialog(language === 'ar'
            ? `سيتم اعتماد الجرد وتسوية ${items.length} صنف بقيمة فروقات ${fromMinor(varianceMinor).toFixed(2)} ${settings.currencyAr}. هل تريد المتابعة؟`
            : `Approve count and adjust ${items.length} item(s) with a variance value of ${fromMinor(varianceMinor).toFixed(2)} ${settings.currencyEn}?`);
        if (!ok) return;
        const res = adjustStock(items);
        if (!res.ok) { showAlert(res.message || (language === 'ar' ? 'تعذر اعتماد الجرد' : 'Failed to approve stock count')); return; }
        setCounts({});
    };

    const hasDiscrepancy = inventoryForWh.some(i => {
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
                <div className="toolbar-row flex items-center gap-3 flex-wrap">
                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary min-w-[180px]"
                        value={activeWh}
                        placeholder={language === 'ar' ? 'اختر المخزن...' : 'Select warehouse...'}
                        onChange={e => { void changeWarehouse(e.target.value); }}
                    >
                        {regularWarehouses.map(w => (
                            <option key={w.id} value={w.id}>{w.name}</option>
                        ))}
                    </Select>
                    <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input type="text" placeholder={language === 'ar' ? 'بحث...' : 'Search...'} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary w-64" /></div>
                    <button onClick={() => setBlind(b => !b)} className="flex items-center gap-2 bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary">{blind ? <EyeOff size={16} /> : <Eye size={16} />}{language === 'ar' ? 'جرد أعمى' : 'Blind count'}</button>
                </div>
            </div>

            {hasDiscrepancy && (allowed('stock_counts', 'approve') && <button onClick={approveCount} className="bg-primary text-background px-6 py-2.5 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'اعتماد الجرد وتسوية الفروقات' : 'Approve count & adjust'}</button>)}

            {hasDiscrepancy && <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex items-center gap-3"><AlertCircle className="text-red-500" size={20} /><span className="text-red-500 font-bold">{language === 'ar' ? 'توجد فروقات في بعض الأصناف' : 'Some items have discrepancies'}</span></div>}

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-x-auto">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الصنف' : 'Item'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الرصيد الدفتري' : 'Book Qty'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الجرد الفعلي' : 'Counted'}</th>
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
                                        <td className="p-3 text-textPrimary">{blind ? '•••' : `${item.quantity} ${item.unit}`}</td>
                                        <td className="p-3"><NumberInput placeholder={language === 'ar' ? "0" : "0"} type="number" className="w-24 p-2 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold text-center" value={counts[item.id] ?? ''} onChange={e => handleCount(item.id, e.target.value)} /></td>
                                        <td className="p-3 text-center">{!blind && diff !== null && <span className={`px-3 py-1 rounded-lg text-xs font-black ${diff === 0 ? 'bg-accentGreen/10 text-accentGreen' : diff > 0 ? 'bg-accentBlue/10 text-accentBlue' : 'bg-red-500/10 text-red-500'}`}>{diff > 0 ? '+' : ''}{diff}</span>}</td>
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

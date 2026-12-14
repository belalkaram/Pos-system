// المخزون - حركة المخزن
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { TrendingUp, TrendingDown, Search, Package } from 'lucide-react';
import { Select } from '../../components/ui/fields';

const PAGE_SIZE = 50;

const StockMovement: React.FC = () => {
    const { inventory, warehouses, stockMovements } = useData();
    const { language } = useLanguage();

    const [searchQuery, setSearchQuery] = useState('');
    const [filterType, setFilterType] = useState<string>('all');
    const [filterWarehouse, setFilterWarehouse] = useState<string>('all');
    const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

    const movements = useMemo(() => {
        const storedMovements = stockMovements || JSON.parse(localStorage.getItem('stock_movements') || '[]');
        const whById = new Map(warehouses.map(w => [w.id, w.name]));

        const mvts = storedMovements.map((m: any) => {
            const item = inventory.find(i => i.id === m.itemId);
            const itemName = item ? (language === 'ar' ? item.nameAr : item.nameEn) : 'غير معروف';
            const isTransfer = m.type === 'transfer_in' || m.type === 'transfer_out';
            const type = m.type === 'purchase' || m.type === 'transfer_in' ? 'in'
                : (m.type === 'production' || m.type === 'adjustment') ? (m.quantity >= 0 ? 'in' : 'out') : 'out';
            return {
                id: m.id,
                date: m.date,
                rawType: m.type,
                isTransfer,
                type,
                warehouseId: m.warehouseId || '',
                warehouseName: whById.get(m.warehouseId) || m.warehouseId || '-',
                itemName,
                quantity: Math.abs(m.quantity),
                ref: m.notes || m.type
            };
        });

        return mvts.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }, [stockMovements, inventory, warehouses, language]);

    const filtered = useMemo(() => {
        return movements.filter((m: any) => {
            const matchesSearch =
                m.itemName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                m.warehouseName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                m.ref?.toLowerCase().includes(searchQuery.toLowerCase());
            const matchesType = filterType === 'all' || m.type === filterType;
            const matchesWh = filterWarehouse === 'all' || m.warehouseId === filterWarehouse;
            return matchesSearch && matchesType && matchesWh;
        });
    }, [movements, searchQuery, filterType, filterWarehouse]);

    const stats = useMemo(() => {
        const base = filterWarehouse === 'all'
            ? movements.filter((m: any) => !m.isTransfer)
            : movements.filter((m: any) => m.warehouseId === filterWarehouse);
        return {
            totalIn: Math.round(base.filter((m: any) => m.type === 'in').reduce((s: number, m: any) => s + m.quantity, 0) * 1000) / 1000,
            totalOut: Math.round(base.filter((m: any) => m.type === 'out').reduce((s: number, m: any) => s + m.quantity, 0) * 1000) / 1000,
            totalItems: inventory.length
        };
    }, [movements, inventory, filterWarehouse]);

    const visibleRows = filtered.slice(0, visibleCount);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'حركة المخزن' : 'Stock Movement'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'متابعة حركات الوارد والصادر والتحويلات على المخزون' : 'Track incoming, outgoing, and transfer stock movements'}</p>
                </div>
                <div className="flex flex-wrap gap-3">
                    <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input type="text" placeholder={language === 'ar' ? 'بحث...' : 'Search...'} value={searchQuery} onChange={(e) => { setSearchQuery(e.target.value); setVisibleCount(PAGE_SIZE); }} className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary w-48" /></div>
                    <Select className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" value={filterWarehouse} onChange={e => { setFilterWarehouse(e.target.value); setVisibleCount(PAGE_SIZE); }}>
                        <option value="all">{language === 'ar' ? 'كل المخازن' : 'All Warehouses'}</option>
                        {warehouses.map(w => (
                            <option key={w.id} value={w.id}>{w.name}</option>
                        ))}
                    </Select>
                    <Select className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" value={filterType} onChange={e => { setFilterType(e.target.value); setVisibleCount(PAGE_SIZE); }}>
                        <option value="all">{language === 'ar' ? 'الكل' : 'All'}</option>
                        <option value="in">{language === 'ar' ? 'وارد' : 'In'}</option>
                        <option value="out">{language === 'ar' ? 'صادر' : 'Out'}</option>
                    </Select>
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><div className="flex items-center gap-4"><div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center"><TrendingUp className="text-accentGreen" size={24} /></div><div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الوارد (صافي)' : 'Total In (Net)'}</p><p className="text-xl font-black text-accentGreen">{stats.totalIn}</p></div></div></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><div className="flex items-center gap-4"><div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center"><TrendingDown className="text-red-500" size={24} /></div><div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الصادر (صافي)' : 'Total Out (Net)'}</p><p className="text-xl font-black text-red-500">{stats.totalOut}</p></div></div></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><div className="flex items-center gap-4"><div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center"><Package className="text-primary" size={24} /></div><div><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عدد الأصناف' : 'Items'}</p><p className="text-xl font-black text-primary">{stats.totalItems}</p></div></div></div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'النوع' : 'Type'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الصنف' : 'Item'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المخزن' : 'Warehouse'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الكمية' : 'Qty'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المرجع' : 'Reference'}</th>
                    </tr></thead>
                    <tbody>
                        {visibleRows.length === 0 ? <tr><td colSpan={6} className="p-4 sm:p-6 text-center text-secondary">{language === 'ar' ? 'لا توجد حركات' : 'No movements'}</td></tr> :
                            visibleRows.map((m: any) => (
                                <tr key={m.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 text-secondary">{new Date(m.date).toLocaleDateString('ar-EG')}</td>
                                    <td className="p-3 text-center"><span className={`px-3 py-1 rounded-lg text-xs font-black ${m.type === 'in' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>{m.type === 'in' ? (language === 'ar' ? 'وارد' : 'In') : (language === 'ar' ? 'صادر' : 'Out')}</span></td>
                                    <td className="p-3 font-bold text-textPrimary">{m.itemName}</td>
                                    <td className="p-3 text-secondary font-bold text-sm">{m.warehouseName}</td>
                                    <td className="p-3 font-black">{m.type === 'in' ? '+' : '-'}{m.quantity}</td>
                                    <td className="p-3 text-secondary text-sm">{m.ref}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
                {filtered.length > visibleCount && (
                    <div className="p-4 border-t border-cardAccent flex justify-center">
                        <button
                            onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                            className="px-6 py-2.5 bg-background border border-cardAccent rounded-2xl text-sm font-black text-primary hover:border-primary/50 transition-all"
                        >
                            {language === 'ar' ? `عرض المزيد (${filtered.length - visibleCount} متبقية)` : `Load More (${filtered.length - visibleCount} remaining)`}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default StockMovement;

// البيانات الأساسية - قوائم الأسعار
// إدارة قوائم أسعار مختلفة

import { usePermissions } from '../../security/usePermissions';
import { NumberInput } from '../../components/ui/fields';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import {
    Tag, Search, Plus, XCircle, Trash2, Edit3,
    Percent, Package, Grid, List
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';

interface PriceList {
    id: string;
    name: string;
    description?: string;
    discountPercent: number;
    items: { itemId: string; itemName: string; customPrice: number }[];
    isActive: boolean;
}

const normalizePriceList = (raw: any): PriceList | null => {
    if (!raw || typeof raw !== 'object') return null;

    const id = String(raw.id ?? Date.now());
    const name = String(raw.name ?? raw.nameAr ?? raw.nameEn ?? '').trim();
    if (!name) return null;

    const discountRaw = raw.discountPercent ?? raw.discount ?? 0;
    const discountPercent = Number.isFinite(Number(discountRaw)) ? Number(discountRaw) : 0;

    const items = Array.isArray(raw.items)
        ? raw.items.map((item: any) => ({
            itemId: String(item?.itemId ?? item?.id ?? ''),
            itemName: String(item?.itemName ?? item?.name ?? item?.nameAr ?? item?.nameEn ?? ''),
            customPrice: Number(item?.customPrice ?? item?.price ?? 0) || 0,
        }))
        : [];

    return {
        id,
        name,
        description: raw.description ? String(raw.description) : '',
        discountPercent: Math.max(0, Math.min(100, discountPercent)),
        items,
        isActive: typeof raw.isActive === 'boolean' ? raw.isActive : true,
    };
};

const PriceLists: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { menuItems, settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [priceLists, setPriceLists] = useState<PriceList[]>(() => {
        const saved = localStorage.getItem('price_lists');
        if (!saved) return [];

        try {
            const parsed = JSON.parse(saved);
            if (!Array.isArray(parsed)) return [];
            return parsed
                .map(normalizePriceList)
                .filter((list): list is PriceList => list !== null);
        } catch {
            return [];
        }
    });

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
    const [editingList, setEditingList] = useState<PriceList | null>(null);
    const [selectedListId, setSelectedListId] = useState<string | null>(null);
    const [formData, setFormData] = useState({
        name: '',
        description: '',
        discountPercent: 0
    });

    const savePriceLists = (data: PriceList[]) => {
        localStorage.setItem('price_lists', JSON.stringify(data));
        setPriceLists(data);
    };

    const filteredLists = priceLists.filter(p =>
        (p.name || '').toLowerCase().includes(searchQuery.toLowerCase())
    );

    const clampDiscount = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0);

    const handleAdd = () => {
        if (!formData.name.trim()) {
            showAlert(language === 'ar' ? 'يرجى إدخال اسم القائمة' : 'Please enter list name');
            return;
        }

        const newList: PriceList = {
            id: Date.now().toString(),
            name: formData.name.trim(),
            description: formData.description,
            discountPercent: clampDiscount(Number(formData.discountPercent)),
            items: [],
            isActive: true
        };

        savePriceLists([...priceLists, newList]);
        closeModal();
    };

    const handleEdit = () => {
        if (!editingList) return;
        if (!formData.name.trim()) {
            showAlert(language === 'ar' ? 'يرجى إدخال اسم القائمة' : 'Please enter list name');
            return;
        }

        savePriceLists(priceLists.map(p => p.id === editingList.id ? {
            ...p,
            name: formData.name.trim(),
            description: formData.description,
            discountPercent: clampDiscount(Number(formData.discountPercent))
        } : p));
        closeModal();
    };

    const openEditModal = (list: PriceList) => {
        setEditingList(list);
        setFormData({
            name: list.name,
            description: list.description || '',
            discountPercent: list.discountPercent
        });
        setShowModal(true);
    };

    const closeModal = () => {
        setShowModal(false);
        setEditingList(null);
        setFormData({ name: '', description: '', discountPercent: 0 });
    };

    const handleDelete = async (id: string) => {
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف هذه القائمة؟' : 'Delete this price list?')) {
            savePriceLists(priceLists.filter(p => p.id !== id));
        }
    };

    const toggleActive = (id: string) => {
        savePriceLists(priceLists.map(p => p.id === id ? { ...p, isActive: !p.isActive } : p));
    };

    const selectedList = priceLists.find(p => p.id === selectedListId);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'قوائم الأسعار' : 'Price Lists'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'إدارة قوائم الأسعار المختلفة' : 'Manage different price lists'}
                    </p>
                </div>

                <div className="toolbar-row flex items-center gap-3 flex-wrap">
                    <div className="relative toolbar-search">
                        <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                        <input
                            type="text"
                            placeholder={language === 'ar' ? 'بحث...' : 'Search...'}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary placeholder:text-secondary/50 w-48"
                        />
                    </div>

                    <div className="flex bg-surface rounded-xl border border-cardAccent">
                        <button onClick={() => setViewMode('grid')} className={`p-3 rounded-xl transition-all ${viewMode === 'grid' ? 'bg-primary text-background' : 'text-secondary'}`}>
                            <Grid size={18} />
                        </button>
                        <button onClick={() => setViewMode('list')} className={`p-3 rounded-xl transition-all ${viewMode === 'list' ? 'bg-primary text-background' : 'text-secondary'}`}>
                            <List size={18} />
                        </button>
                    </div>

                    {allowed('price_lists', 'create') && <button aria-label={language === 'ar' ? 'قائمة جديدة' : 'New List'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'قائمة جديدة' : 'New List'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Tag className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عدد القوائم' : 'Total Lists'}</p>
                            <p className="text-xl font-black text-textPrimary">{priceLists.length}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <Tag className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'قوائم نشطة' : 'Active Lists'}</p>
                            <p className="text-xl font-black text-accentGreen">{priceLists.filter(p => p.isActive).length}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <Package className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الأصناف' : 'Total Items'}</p>
                            <p className="text-xl font-black text-accentBlue">{menuItems.length}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Price Lists Grid / List */}
            {viewMode === 'grid' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {filteredLists.map(list => (
                        <div
                            key={list.id}
                            className={`bg-surface p-4 rounded-3xl border transition-all group cursor-pointer ${selectedListId === list.id ? 'border-primary ring-2 ring-primary/20' : 'border-cardAccent hover:border-primary/40'
                                } ${!list.isActive && 'opacity-60'}`}
                            onClick={() => setSelectedListId(list.id === selectedListId ? null : list.id)}
                        >
                            <div className="flex items-start justify-between mb-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                                        <Tag className="text-primary" size={24} />
                                    </div>
                                    <div>
                                        <h3 className="font-black text-textPrimary">{list.name}</h3>
                                        <p className="text-xs text-secondary">{list.description}</p>
                                    </div>
                                </div>
                                <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                    {allowed('price_lists', 'update') && <button onClick={(e) => { e.stopPropagation(); openEditModal(list); }} className="p-2 bg-background border border-cardAccent text-primary rounded-lg hover:bg-primary hover:text-background transition-all">
                                        <Edit3 size={14} />
                                    </button>}
                                    {allowed('price_lists', 'delete') && <button onClick={(e) => { e.stopPropagation(); handleDelete(list.id); }} className="p-2 bg-background border border-cardAccent text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all">
                                        <Trash2 size={14} />
                                    </button>}
                                </div>
                            </div>

                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <Percent size={16} className="text-accentBlue" />
                                    <span className="font-black text-accentBlue">{list.discountPercent}%</span>
                                    <span className="text-secondary text-sm">{language === 'ar' ? 'خصم' : 'discount'}</span>
                                </div>
                                <button disabled={!allowed('price_lists', 'update')}
                                    onClick={(e) => { e.stopPropagation(); toggleActive(list.id); }}
                                    className={`px-3 py-1 rounded-lg text-xs font-black ${list.isActive ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}
                                >
                                    {list.isActive ? (language === 'ar' ? 'نشطة' : 'Active') : (language === 'ar' ? 'معطلة' : 'Inactive')}
                                </button>
                            </div>
                        </div>
                    ))}
                    {filteredLists.length === 0 && (
                        <div className="col-span-full text-center py-10">
                            <Tag size={48} className="mx-auto text-secondary/30 mb-4" />
                            <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد قوائم أسعار' : 'No price lists found'}</p>
                        </div>
                    )}
                </div>
            ) : (
                <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                    <table className="w-full">
                        <thead>
                            <tr className="border-b border-cardAccent bg-background/50">
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'القائمة' : 'List'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الوصف' : 'Description'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'نسبة الخصم' : 'Discount'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredLists.length === 0 ? (
                                <tr><td colSpan={5} className="p-6 text-center text-secondary font-bold">{language === 'ar' ? 'لا توجد قوائم أسعار' : 'No price lists found'}</td></tr>
                            ) : (
                                filteredLists.map(list => (
                                    <tr
                                        key={list.id}
                                        onClick={() => setSelectedListId(list.id === selectedListId ? null : list.id)}
                                        className={`border-b border-cardAccent/50 hover:bg-background/30 transition-colors cursor-pointer ${selectedListId === list.id ? 'bg-primary/5' : ''}`}
                                    >
                                        <td className="p-3 font-black text-textPrimary">{list.name}</td>
                                        <td className="p-3 text-secondary text-sm">{list.description || '—'}</td>
                                        <td className="p-3 text-center font-black text-accentBlue">{list.discountPercent}%</td>
                                        <td className="p-3 text-center">
                                            <button disabled={!allowed('price_lists', 'update')}
                                                onClick={(e) => { e.stopPropagation(); toggleActive(list.id); }}
                                                className={`px-3 py-1 rounded-lg text-xs font-black ${list.isActive ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}
                                            >
                                                {list.isActive ? (language === 'ar' ? 'نشطة' : 'Active') : (language === 'ar' ? 'معطلة' : 'Inactive')}
                                            </button>
                                        </td>
                                        <td className="p-3">
                                            <div className="flex justify-center gap-2">
                                                {allowed('price_lists', 'update') && <button onClick={(e) => { e.stopPropagation(); openEditModal(list); }} className="p-2 bg-primary/10 text-primary rounded-lg hover:bg-primary hover:text-white transition-all"><Edit3 size={14} /></button>}
                                                {allowed('price_lists', 'delete') && <button onClick={(e) => { e.stopPropagation(); handleDelete(list.id); }} className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={14} /></button>}
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Selected List Items Preview */}
            {selectedList && (
                <div className="bg-surface rounded-3xl border border-cardAccent p-4">
                    <h3 className="font-black text-textPrimary text-lg mb-4">
                        {language === 'ar' ? 'أصناف القائمة:' : 'List Items:'} {selectedList.name} ({menuItems.length})
                    </h3>
                    <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 max-h-96 overflow-y-auto custom-scrollbar">
                        {menuItems.map(item => {
                            const basePrice = Number((item as any).basePrice ?? (item as any).price ?? 0);
                            const discountedPrice = basePrice * (1 - selectedList.discountPercent / 100);
                            return (
                                <div key={item.id} className="bg-background rounded-xl p-4 border border-cardAccent">
                                    <p className="font-bold text-textPrimary text-sm truncate">{language === 'ar' ? item.nameAr : item.nameEn}</p>
                                    <div className="flex items-center gap-2 mt-2">
                                        <span className="text-secondary line-through text-xs">{basePrice.toLocaleString()}</span>
                                        <span className="font-black text-accentGreen">{discountedPrice.toLocaleString()} {currency}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {editingList ? (language === 'ar' ? 'تعديل القائمة' : 'Edit List') : (language === 'ar' ? 'قائمة أسعار جديدة' : 'New Price List')}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'اسم القائمة' : 'List Name'} *
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.name}
                                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                                    placeholder={language === 'ar' ? 'مثال: أسعار الجملة' : 'e.g., Wholesale Prices'}
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الوصف' : 'Description'}
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.description}
                                    onChange={e => setFormData({ ...formData, description: e.target.value })}
                                    placeholder={language === 'ar' ? 'وصف قائمة الأسعار...' : 'Price list description...'}
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'نسبة الخصم (%)' : 'Discount Rate (%)'}
                                </label>
                                <NumberInput
                                    type="number"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold text-xl focus:border-primary outline-none"
                                    value={formData.discountPercent}
                                    onChange={e => setFormData({ ...formData, discountPercent: Number(e.target.value) })}
                                    placeholder="0"
                                    min={0}
                                    max={100}
                                />
                            </div>

                            <button
                                onClick={editingList ? handleEdit : handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {editingList ? (language === 'ar' ? 'حفظ التعديلات' : 'Save Changes') : (language === 'ar' ? 'إنشاء القائمة' : 'Create List')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default PriceLists;

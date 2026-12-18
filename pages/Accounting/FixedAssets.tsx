// المحاسبة - الأصول الثابتة
// إدارة وتتبع الأصول الثابتة والإهلاك

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import {
    Building2, Search, Plus, XCircle, Trash2, Edit3,
    DollarSign, TrendingDown, Package
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { Select, DateInput, MonthInput, NumberInput } from '../../components/ui/fields';
import { fromMinor, toMinor } from '../../services/money';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

interface FixedAsset {
    id: string;
    code: string;
    name: string;
    category: string;
    purchaseDate: string;
    purchaseValue: number;
    currentValue: number;
    depreciationRate: number;
    location?: string;
    status: 'active' | 'disposed' | 'fully_depreciated';
    /** sum of posted monthly depreciation (journal is the source of truth) */
    accumulatedDepreciation?: number;
    depreciatedPeriods?: string[];
}

const FixedAssets: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings, postAssetPurchase, revertAssetPurchase, postDepreciation } = useData();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const categoryOptions = useMemo(() => [
        { value: 'مباني', label: language === 'ar' ? 'مباني' : 'Buildings' },
        { value: 'سيارات', label: language === 'ar' ? 'سيارات' : 'Vehicles' },
        { value: 'أثاث', label: language === 'ar' ? 'أثاث' : 'Furniture' },
        { value: 'أجهزة كمبيوتر', label: language === 'ar' ? 'أجهزة كمبيوتر' : 'Computers' },
        { value: 'معدات', label: language === 'ar' ? 'معدات' : 'Equipment' },
        { value: 'أخرى', label: language === 'ar' ? 'أخرى' : 'Other' },
    ], [language]);

    const [assets, setAssets] = useState<FixedAsset[]>(() => {
        const saved = localStorage.getItem('fixed_assets');
        return saved ? JSON.parse(saved) : [];
    });

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [filterCategory, setFilterCategory] = useState<string>('all');
    const [depreciationPeriod, setDepreciationPeriod] = useState<string>(() => new Date().toISOString().slice(0, 7));
    const [editingAsset, setEditingAsset] = useState<FixedAsset | null>(null);
    const [formData, setFormData] = useState({
        code: '',
        name: '',
        category: categoryOptions[0].value,
        purchaseDate: new Date().toISOString().split('T')[0],
        purchaseValue: 0,
        depreciationRate: 10,
        location: ''
    });

    const saveAssets = (data: FixedAsset[]) => {
        localStorage.setItem('fixed_assets', JSON.stringify(data));
        setAssets(data);
    };

    const filteredAssets = assets.filter(a => {
        const matchesSearch = a.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
            a.code.includes(searchQuery);
        const matchesCategory = filterCategory === 'all' || a.category === filterCategory;
        return matchesSearch && matchesCategory;
    });

    const handleAdd = () => {
        if (!formData.code || !formData.name || formData.purchaseValue <= 0) {
            showAlert(language === 'ar' ? 'يرجى إدخال البيانات المطلوبة' : 'Please fill required fields');
            return;
        }

        const newAsset: FixedAsset = {
            id: Date.now().toString(),
            code: formData.code,
            name: formData.name,
            category: formData.category,
            purchaseDate: formData.purchaseDate,
            purchaseValue: formData.purchaseValue,
            currentValue: formData.purchaseValue,
            depreciationRate: formData.depreciationRate,
            location: formData.location,
            status: 'active'
        };

        const posted = postAssetPurchase({ id: newAsset.id, name: newAsset.name, value: newAsset.purchaseValue, date: newAsset.purchaseDate });
        if (!posted.ok) { showAlert(posted.message || (language === 'ar' ? 'تعذر تسجيل شراء الأصل' : 'Failed to record asset purchase')); return; }
        saveAssets([...assets, newAsset]);
        closeModal();
    };

    const handleEdit = () => {
        if (!editingAsset) return;

        // purchaseDate and purchaseValue are locked after initial GL posting
        saveAssets(assets.map(a => a.id === editingAsset.id ? {
            ...a,
            code: formData.code,
            name: formData.name,
            category: formData.category,
            depreciationRate: formData.depreciationRate,
            location: formData.location
        } : a));
        closeModal();
    };

    const openEditModal = (asset: FixedAsset) => {
        setEditingAsset(asset);
        setFormData({
            code: asset.code,
            name: asset.name,
            category: asset.category,
            purchaseDate: asset.purchaseDate,
            purchaseValue: asset.purchaseValue,
            depreciationRate: asset.depreciationRate,
            location: asset.location || ''
        });
        setShowModal(true);
    };

    const closeModal = () => {
        setShowModal(false);
        setEditingAsset(null);
        setFormData({ code: '', name: '', category: categoryOptions[0].value, purchaseDate: new Date().toISOString().split('T')[0], purchaseValue: 0, depreciationRate: 10, location: '' });
    };

    const handleDelete = async (id: string) => {
        if (!(await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا الأصل؟' : 'Delete this asset?'))) return;
        const res = revertAssetPurchase(id);
        if (!res.ok) {
            showAlert(res.message || (language === 'ar' ? 'لا يمكن حذف أصل تم تسجيل إهلاك له' : 'Cannot delete asset with recorded depreciation'));
            return;
        }
        saveAssets(assets.filter(a => a.id !== id));
    };

    // accumulated depreciation = what has actually been posted to the journal
    const calculateDepreciation = (asset: FixedAsset) => asset.accumulatedDepreciation ?? 0;

    // post selected month's depreciation for every active asset (straight line, once per asset per month)
    const postMonthlyDepreciation = () => {
        const period = depreciationPeriod || new Date().toISOString().slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(period)) {
            showAlert(language === 'ar' ? 'يرجى اختيار شهر صحيح للإهلاك' : 'Please select a valid depreciation month');
            return;
        }
        let posted = 0;
        const updated = assets.map(a => {
            const done = a.accumulatedDepreciation ?? 0;
            const monthly = fromMinor(Math.round((toMinor(a.purchaseValue) * (a.depreciationRate / 100)) / 12));
            const remaining = fromMinor(Math.max(0, toMinor(a.purchaseValue) - toMinor(done)));
            const amount = Math.min(monthly, remaining);
            if (a.status !== 'active' || (a.depreciatedPeriods || []).includes(period) || amount <= 0) return a;
            const res = postDepreciation({ assetId: a.id, name: a.name, amount, period });
            if (!res.ok) return a;
            posted++;
            const acc = fromMinor(toMinor(done) + toMinor(amount));
            return {
                ...a,
                accumulatedDepreciation: acc,
                currentValue: fromMinor(Math.max(0, toMinor(a.purchaseValue) - toMinor(acc))),
                depreciatedPeriods: [...(a.depreciatedPeriods || []), period],
                status: toMinor(acc) >= toMinor(a.purchaseValue) ? 'fully_depreciated' as const : a.status,
            };
        });
        saveAssets(updated);
        showAlert(posted > 0 ? (language === 'ar' ? `تم ترحيل إهلاك ${period} لعدد ${posted} أصل` : `Depreciation ${period} posted for ${posted} assets`) : (language === 'ar' ? `لا يوجد إهلاك جديد لفترة ${period}` : `No new depreciation for ${period}`));
    };

    const stats = useMemo(() => {
        const totalPurchaseValue = assets.reduce((sum, a) => sum + a.purchaseValue, 0);
        const totalDepreciation = assets.reduce((sum, a) => sum + calculateDepreciation(a), 0);
        return {
            total: assets.length,
            active: assets.filter(a => a.status === 'active').length,
            totalPurchaseValue,
            totalCurrentValue: totalPurchaseValue - totalDepreciation,
            totalDepreciation
        };
    }, [assets]);

    const categoryLabel = (val: string) => categoryOptions.find(c => c.value === val)?.label || val;

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'الأصول الثابتة' : 'Fixed Assets'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'إدارة وتتبع الأصول والإهلاك' : 'Manage assets and depreciation'}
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

                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={filterCategory}
                        onChange={(e) => setFilterCategory(e.target.value)}
                    >
                        <option value="all">{language === 'ar' ? 'جميع الفئات' : 'All Categories'}</option>
                        {categoryOptions.map((cat) => (
                            <option key={cat.value} value={cat.value}>{cat.label}</option>
                        ))}
                    </Select>

                    <div className="flex items-center gap-2 bg-surface border border-cardAccent rounded-2xl px-3 py-1.5">
                        <MonthInput
                            value={depreciationPeriod}
                            onChange={(e) => setDepreciationPeriod(e.target.value)}
                            className="bg-transparent text-sm font-bold text-textPrimary"
                        />
                        {allowed('fixed_assets', 'update') && <button onClick={postMonthlyDepreciation} className="flex items-center gap-2 bg-background text-textPrimary border border-cardAccent px-4 py-1.5 rounded-xl hover:border-primary transition-all font-black text-sm whitespace-nowrap">
                            {language === 'ar' ? 'ترحيل إهلاك الشهر' : 'Post depreciation'}
                        </button>}
                    </div>
                    {allowed('fixed_assets', 'create') && <button aria-label={language === 'ar' ? 'أصل جديد' : 'New Asset'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'أصل جديد' : 'New Asset'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Package className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عدد الأصول' : 'Total Assets'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.total}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'قيمة الشراء' : 'Purchase Value'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.totalPurchaseValue.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <TrendingDown className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مجمع الإهلاك' : 'Acc. Depreciation'}</p>
                            <p className="text-xl font-black text-red-500">{stats.totalDepreciation.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <Building2 className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'القيمة الحالية' : 'Current Value'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.totalCurrentValue.toLocaleString()}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Assets Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الأصل' : 'Asset'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الفئة' : 'Category'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'تاريخ الشراء' : 'Purchase Date'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'قيمة الشراء' : 'Purchase Value'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الإهلاك' : 'Depreciation'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'القيمة الحالية' : 'Current Value'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredAssets.length === 0 ? (
                            <tr>
                                <td colSpan={7} className="p-4 sm:p-6 text-center">
                                    <Building2 size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد أصول' : 'No assets found'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredAssets.map(asset => {
                                const depreciation = calculateDepreciation(asset);
                                const currentValue = asset.purchaseValue - depreciation;
                                return (
                                    <tr key={asset.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                        <td className="p-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center font-black text-primary text-xs">
                                                    {asset.code}
                                                </div>
                                                <div>
                                                    <span className="font-black text-textPrimary block">{asset.name}</span>
                                                    <span className="text-xs text-secondary">{asset.location}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className="px-3 py-1 rounded-lg text-xs font-black bg-accentBlue/10 text-accentBlue">
                                                {asset.category}
                                            </span>
                                        </td>
                                        <td className="p-3"><span className="text-secondary font-bold">{new Date(asset.purchaseDate).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}</span></td>
                                        <td className="p-3"><span className="font-bold text-textPrimary">{asset.purchaseValue.toLocaleString()}</span></td>
                                        <td className="p-3"><span className="font-bold text-red-500">-{depreciation.toLocaleString()}</span></td>
                                        <td className="p-3"><span className="font-black text-accentGreen">{currentValue.toLocaleString()} {currency}</span></td>
                                        <td className="p-3">
                                            <div className="flex justify-center gap-2">
                                                {allowed('fixed_assets', 'update') && <button onClick={() => openEditModal(asset)} className="p-2 bg-primary/10 text-primary rounded-lg hover:bg-primary hover:text-white transition-all"><Edit3 size={14} /></button>}
                                                {allowed('fixed_assets', 'delete') && <button onClick={() => handleDelete(asset.id)} className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={14} /></button>}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
                </div>
            </div>

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300 max-h-[90dvh] overflow-y-auto">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {editingAsset ? (language === 'ar' ? 'تعديل الأصل' : 'Edit Asset') : (language === 'ar' ? 'أصل ثابت جديد' : 'New Fixed Asset')}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'الكود' : 'Code'} *
                                    </label>
                                    <input
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.code}
                                        onChange={e => setFormData({ ...formData, code: e.target.value })}
                                        placeholder={language === 'ar' ? 'مثال: FA001' : 'e.g. FA001'}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'الفئة' : 'Category'}
                                    </label>
                                    <Select
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.category}
                                        placeholder={language === 'ar' ? 'اختر الفئة...' : 'Select category...'}
                                        onChange={e => setFormData({ ...formData, category: e.target.value })}
                                    >
                                        {categoryOptions.map((cat) => (
                                            <option key={cat.value} value={cat.value}>{cat.label}</option>
                                        ))}
                                    </Select>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'اسم الأصل' : 'Asset Name'} *
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.name}
                                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                                    placeholder={language === 'ar' ? 'أدخل اسم الأصل الثابت...' : 'Enter asset name...'}
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'تاريخ الشراء' : 'Purchase Date'}
                                    </label>
                                    <DateInput
                                        className={`w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none ${editingAsset ? 'opacity-60 cursor-not-allowed' : ''}`}
                                        value={formData.purchaseDate}
                                        disabled={Boolean(editingAsset)}
                                        placeholder={language === 'ar' ? 'اختر تاريخ الشراء' : 'Pick purchase date'}
                                        onChange={e => setFormData({ ...formData, purchaseDate: e.target.value })}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'الموقع' : 'Location'}
                                    </label>
                                    <input
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.location}
                                        onChange={e => setFormData({ ...formData, location: e.target.value })}
                                        placeholder={language === 'ar' ? 'مثال: الفرع الرئيسي' : 'e.g. Main Branch'}
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'قيمة الشراء' : 'Purchase Value'} *
                                    </label>
                                    <NumberInput
                                        type="number"
                                        className={`w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none ${editingAsset ? 'opacity-60 cursor-not-allowed' : ''}`}
                                        value={formData.purchaseValue || ''}
                                        disabled={Boolean(editingAsset)}
                                        onChange={e => setFormData({ ...formData, purchaseValue: Number(e.target.value) })}
                                        placeholder="0.00"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'نسبة الإهلاك (%)' : 'Depreciation Rate (%)'}
                                    </label>
                                    <NumberInput
                                        type="number"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.depreciationRate}
                                        onChange={e => setFormData({ ...formData, depreciationRate: Number(e.target.value) })}
                                        placeholder="10"
                                        min={0}
                                        max={100}
                                    />
                                </div>
                            </div>

                            <button
                                onClick={editingAsset ? handleEdit : handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {editingAsset ? (language === 'ar' ? 'حفظ التعديلات' : 'Save Changes') : (language === 'ar' ? 'إضافة الأصل' : 'Add Asset')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default FixedAssets;

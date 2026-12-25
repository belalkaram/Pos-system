
import { usePermissions } from '../security/usePermissions';
import React, { useState } from 'react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { MenuItem, ProductVariant, ProductAddon, RecipeItem, Category } from '../types';
import {
    Plus, Edit3, Trash2, XCircle, ChefHat, Coffee, Cake,
    UtensilsCrossed, Settings2, Trash, Archive, Download,
    UploadCloud, FileSpreadsheet, AlertCircle, CheckCircle2,
    Sparkles, Image as ImageIcon, FileJson, ArrowLeftRight,
    LayoutGrid, List, Search
} from 'lucide-react';
import { useToastStore } from '../store/toastStore';
import { confirmDialog } from '../store/dialogStore';
import { round2 } from '../services/money';
import { recipeCost, recipeUnits } from '../services/inventory';
import { downloadXlsx, readSheetRows } from '../utils/spreadsheet';
import { EmptyState } from '../components/ui/Atoms';
import { Select, NumberInput } from '../components/ui/fields';
import { useAuth } from '../context/AuthContext';
import { ItemModifierLinks } from '../components/modifiers/ItemModifierLinks';
import { api } from '../services/web/apiClient';
import { isWebRuntime } from '../services/web/runtime';

const Menu: React.FC = () => {
    const { can: allowed, hasModule } = usePermissions();
    const canLinkModifiers = isWebRuntime() && hasModule('modifiers');
    /** modifier groups chosen in the open form; null = unchanged */
    const [modifierIds, setModifierIds] = useState<string[] | null>(null);
    const { menuItems, addMenuItem, updateMenuItem, deleteMenuItem, categories, addCategory, settings, inventory } = useData();
    const { t, language } = useLanguage();
    const { addToast } = useToastStore();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    // scale codes and sold-by-weight are retail features: hidden for restaurants and cafes
    const { tenant } = useAuth();
    const isFood = tenant?.vertical === 'restaurant' || tenant?.vertical === 'cafe';

    const [showModal, setShowModal] = useState(false);
    const [showImportModal, setShowImportModal] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isEdit, setIsEdit] = useState(false);
    const [activeTab, setActiveTab] = useState<'info' | 'recipe'>('info');
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
    const [searchQuery, setSearchQuery] = useState('');
    const [categoryFilter, setCategoryFilter] = useState('all');
    const [currentPage, setCurrentPage] = useState(1);
    const PAGE_SIZE = 24;

    const [formData, setFormData] = useState<MenuItem>({
        id: '',
        nameEn: '',
        nameAr: '',
        basePrice: 0,
        cost: 0,
        categoryId: '',
        image: '',
        available: true,
        variants: [],
        addons: [],
        recipe: []
    });

    const handleOpenAdd = () => {
        setFormData({ id: Date.now().toString(), nameEn: '', nameAr: '', basePrice: 0, cost: 0, categoryId: categories[0]?.id || '', image: '', available: true, variants: [], addons: [], recipe: [] });
        setIsEdit(false);
        setModifierIds(null);
        setActiveTab('info');
        setShowModal(true);
    };

    const handleOpenEdit = (item: MenuItem) => {
        setFormData({ ...item, recipe: item.recipe || [] });
        setIsEdit(true);
        setModifierIds(null);
        setActiveTab('info');
        setShowModal(true);
    };

    const handleDeleteItem = async (item: MenuItem) => {
        const label = language === 'ar' ? item.nameAr : item.nameEn;
        if (await confirmDialog(`هل أنت متأكد من حذف الصنف "${label}"؟`, { title: 'حذف صنف', danger: true })) {
            deleteMenuItem(item.id);
        }
    };

    const addVariantField = () => {
        const newVariant: ProductVariant = { id: Date.now().toString() + Math.random(), nameAr: '', nameEn: '', price: 0 };
        setFormData({ ...formData, variants: [...formData.variants, newVariant] });
    };

    const removeVariantField = (id: string) => {
        setFormData({ ...formData, variants: formData.variants.filter(v => v.id !== id) });
    };

    const addAddonField = () => {
        const newAddon: ProductAddon = { id: Date.now().toString() + Math.random(), nameAr: '', nameEn: '', price: 0 };
        setFormData({ ...formData, addons: [...formData.addons, newAddon] });
    };

    const removeAddonField = (id: string) => {
        setFormData({ ...formData, addons: formData.addons.filter(a => a.id !== id) });
    };

    const addRecipeItem = () => {
        setFormData({
            ...formData,
            recipe: [...(formData.recipe || []), { inventoryItemId: '', quantity: 0 }]
        });
    };

    const updateRecipeItem = (index: number, field: keyof RecipeItem, value: any) => {
        const newRecipe = [...(formData.recipe || [])];
        newRecipe[index] = { ...newRecipe[index], [field]: value };
        setFormData({ ...formData, recipe: newRecipe });
    };

    const removeRecipeItem = (index: number) => {
        const newRecipe = [...(formData.recipe || [])];
        newRecipe.splice(index, 1);
        setFormData({ ...formData, recipe: newRecipe });
    };

    const calculateCost = () => {
        return recipeCost(formData.recipe, inventory);
    };

    const handleDownloadTemplate = () => {
        const headers = language === 'ar'
            ? ["الاسم بالعربي", "الاسم بالإنجليزي", "القسم بالعربي", "القسم بالإنجليزي", "السعر", "اسم الخيار (اختياري)"]
            : ["Name (AR)", "Name (EN)", "Category (AR)", "Category (EN)", "Price", "Option Name (Optional)"];
        const rows = language === 'ar' ? [
            ["بيتزا مشكل", "Mixed Pizza", "بيتزا", "Pizza", "100", "صغير"],
            ["بيتزا مشكل", "Mixed Pizza", "بيتزا", "Pizza", "150", "كبير"],
            ["عصير مانجو", "Mango Juice", "مشروبات", "Drinks", "40", ""],
            ["عصير مانجو", "Mango Juice", "مشروبات", "Drinks", "80", "لتر عائلي"]
        ] : [
            ["بيتزا مشكل", "Mixed Pizza", "بيتزا", "Pizza", "100", "Small"],
            ["بيتزا مشكل", "Mixed Pizza", "بيتزا", "Pizza", "150", "Large"],
            ["عصير مانجو", "Mango Juice", "مشروبات", "Drinks", "40", ""],
            ["عصير مانجو", "Mango Juice", "مشروبات", "Drinks", "80", "Family Liter"]
        ];

        void downloadXlsx("smart_menu_template.xlsx", [{ name: "Menu Template", rows: [headers, ...rows], widths: [24, 24, 20, 20, 10, 24] }]);
        addToast(language === 'ar' ? 'تم تحميل قالب الدمج التلقائي' : 'Smart merge template downloaded', 'success');
    };

    const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setIsProcessing(true);
        const reader = new FileReader();

        reader.onload = async (event) => {
            try {
                const jsonData = (await readSheetRows(event.target?.result as ArrayBuffer, file.name)) as any[][];

                const rows = jsonData.slice(1);
                const groupedRows = new Map<string, { nameAr: string; nameEn: string; categoryId: string; price: number; optionName: string }[]>();
                const tempCategoriesMap = new Map<string, Category>();

                categories.forEach(c => {
                    tempCategoriesMap.set(c.nameAr.trim().toLowerCase(), c);
                    tempCategoriesMap.set(c.nameEn.trim().toLowerCase(), c);
                });

                rows.forEach(columns => {
                    if (columns.length >= 5) {
                        const nameAr = String(columns[0] || '').trim();
                        const nameEn = String(columns[1] || '').trim();
                        const catAr = String(columns[2] || '').trim();
                        const catEn = String(columns[3] || '').trim();
                        const price = parseFloat(columns[4]) || 0;
                        const optionName = String(columns[5] || "").trim();

                        if (!nameAr || !catAr) return;
                        const normalizedCatAr = catAr.trim().toLowerCase();
                        const normalizedCatEn = catEn.trim().toLowerCase();

                        let targetCat = tempCategoriesMap.get(normalizedCatAr) || tempCategoriesMap.get(normalizedCatEn);

                        if (!targetCat) {
                            targetCat = {
                                id: `CAT-${Date.now()}-${Math.random()}`,
                                nameAr: catAr.trim(),
                                nameEn: (catEn || catAr).trim()
                            };
                            addCategory(targetCat);
                            tempCategoriesMap.set(normalizedCatAr, targetCat);
                            if (normalizedCatEn) tempCategoriesMap.set(normalizedCatEn, targetCat);
                        }

                        const existingGroup = groupedRows.get(nameAr) || [];
                        existingGroup.push({ nameAr, nameEn: nameEn || nameAr, categoryId: targetCat.id, price, optionName });
                        groupedRows.set(nameAr, existingGroup);
                    }
                });

                let importedCount = 0;
                groupedRows.forEach((itemRows) => {
                    const first = itemRows[0];
                    const plainRow = itemRows.find(r => !r.optionName);
                    const basePrice = plainRow ? plainRow.price : Math.min(...itemRows.map(r => r.price));
                    const variants: ProductVariant[] = itemRows
                        .filter(r => r.optionName || itemRows.length > 1)
                        .filter(r => !(plainRow && r === plainRow))
                        .map((r, idx) => ({
                            id: `VAR-${Date.now()}-${Math.random()}`,
                            nameAr: r.optionName || `خيار ${idx + 1}`,
                            nameEn: r.optionName || `Option ${idx + 1}`,
                            price: Math.max(0, round2(r.price - basePrice)),
                        }));
                    const item: MenuItem = {
                        id: `PROD-${Date.now()}-${Math.random()}`,
                        nameAr: first.nameAr,
                        nameEn: first.nameEn,
                        categoryId: first.categoryId,
                        basePrice: round2(basePrice),
                        cost: 0,
                        available: true,
                        image: '',
                        variants,
                        addons: [],
                        recipe: [],
                    };
                    addMenuItem(item);
                    importedCount++;
                });

                addToast(language === 'ar' ? `تم دمج واستيراد ${importedCount} صنف بنجاح` : `Merged and imported ${importedCount} items successfully`, 'success');
                setShowImportModal(false);
            } catch (error) {
                addToast(language === 'ar' ? "حدث خطأ، تأكد من سلامة ملف الإكسيل" : "An error occurred, please check the Excel file", "error");
            } finally {
                setIsProcessing(false);
            }
        };
        reader.readAsArrayBuffer(file);
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div>
                <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'قائمة الأصناف والمنتجات' : 'Items & Products List'}</h2>
                <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'تحكم في الأصناف، الأحجام، والإضافات' : 'Manage items, sizes, and add-ons'}</p>
            </div>

            {/* One toolbar row: search, category, view, import and add. On phones the row never wraps. */}
            <div className="toolbar-row flex flex-wrap gap-3 items-center bg-surface p-3 rounded-2xl border border-cardAccent">
                <div className="relative toolbar-search flex-1 min-w-[220px]">
                    <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                        placeholder={language === 'ar' ? 'بحث باسم الصنف أو الباركود...' : 'Search item name or barcode...'}
                        className="w-full pr-10 pl-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-bold text-textPrimary outline-none focus:border-primary"
                    />
                </div>
                <div className="w-28 sm:w-56 shrink-0">
                    <Select
                        value={categoryFilter}
                        onChange={(e) => { setCategoryFilter(e.target.value); setCurrentPage(1); }}
                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-bold text-textPrimary"
                    >
                        <option value="all">{language === 'ar' ? 'كل الأقسام' : 'All Categories'}</option>
                        {categories.map((c) => (
                            <option key={c.id} value={c.id}>{language === 'ar' ? c.nameAr : c.nameEn}</option>
                        ))}
                    </Select>
                </div>
                {/* View Mode Toggle: phones always show the grid, so the toggle is desktop only */}
                <div className="hidden md:flex bg-surface rounded-xl border border-cardAccent p-1">
                    <button
                        onClick={() => setViewMode('grid')}
                        className={`p-2.5 rounded-lg transition-all ${viewMode === 'grid' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
                        title={language === 'ar' ? 'عرض شبكي' : 'Grid View'}
                    >
                        <LayoutGrid size={18} />
                    </button>
                    <button
                        onClick={() => setViewMode('list')}
                        className={`p-2.5 rounded-lg transition-all ${viewMode === 'list' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
                        title={language === 'ar' ? 'عرض قائمة' : 'List View'}
                    >
                        <List size={18} />
                    </button>
                </div>
                {allowed('items', 'create') && <button aria-label={language === 'ar' ? 'استيراد ودمج ذكي' : 'Smart Import & Merge'} onClick={() => setShowImportModal(true)} className="flex items-center gap-2 bg-surface text-secondary border border-cardAccent px-4 md:px-6 py-2.5 md:py-3.5 rounded-2xl hover:text-textPrimary transition-all font-black text-sm whitespace-nowrap">
                    <FileSpreadsheet size={20} className="text-accentGreen" /> <span className="toolbar-label">{language === 'ar' ? 'استيراد ودمج ذكي' : 'Smart Import & Merge'}</span>
                </button>}
                {allowed('items', 'create') && <button aria-label={t('addItem')} onClick={handleOpenAdd} className="flex items-center gap-2 bg-primary text-background px-4 md:px-5 py-2.5 md:py-3.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm shadow-xl whitespace-nowrap">
                    <Plus size={20} /> <span className="toolbar-label">{t('addItem')}</span>
                </button>}
            </div>

            {(() => {
                const q = searchQuery.trim().toLowerCase();
                const filteredMenu = menuItems.filter((item) => {
                    if (categoryFilter !== 'all' && item.categoryId !== categoryFilter) return false;
                    if (!q) return true;
                    return item.nameAr.toLowerCase().includes(q)
                        || item.nameEn.toLowerCase().includes(q)
                        || (item.barcode || '').toLowerCase().includes(q)
                        || (item.plu || '').toLowerCase().includes(q);
                });
                const totalPages = Math.max(1, Math.ceil(filteredMenu.length / PAGE_SIZE));
                const safePage = Math.min(currentPage, totalPages);
                const pageItems = filteredMenu.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
                if (menuItems.length === 0) return (
                <div className="bg-surface rounded-3xl border border-cardAccent">
                    <EmptyState
                        icon={UtensilsCrossed}
                        title={language === 'ar' ? 'لا توجد أصناف بعد' : 'No menu items yet'}
                        description={language === 'ar' ? 'ابدأ بإضافة أول صنف أو استيراد القائمة من ملف إكسيل' : 'Add your first item or import from Excel'}
                        actionLabel={allowed('items', 'create') ? t('addItem') : undefined}
                        onAction={allowed('items', 'create') ? handleOpenAdd : undefined}
                    />
                </div>
                );
                return (
                <>
                    {/* Grid View */}
                    {viewMode === 'grid' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                            {pageItems.map((item) => {
                                const category = categories.find(c => c.id === item.categoryId);
                                return (
                                    <div key={item.id} className="bg-surface rounded-3xl border border-cardAccent p-4 hover:border-primary/50 transition-all group relative overflow-hidden shadow-sm">
                                        <div className="flex justify-between items-start mb-4 relative z-10">
                                            <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-white bg-primary/20 shadow-lg">
                                                <UtensilsCrossed size={20} className="text-primary" />
                                            </div>
                                            <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                                {allowed('items', 'update') && <button onClick={() => handleOpenEdit(item)} className="p-2.5 bg-background border border-cardAccent text-secondary hover:text-primary rounded-xl transition-all"><Edit3 size={16} /></button>}
                                                {allowed('items', 'delete') && <button onClick={() => void handleDeleteItem(item)} className="p-2.5 bg-background border border-cardAccent text-secondary hover:text-red-500 rounded-xl transition-all"><Trash2 size={16} /></button>}
                                            </div>
                                        </div>
                                        <div className="relative z-10">
                                            <h3 className="font-black text-textPrimary text-lg mb-1 truncate">{language === 'ar' ? item.nameAr : item.nameEn}</h3>
                                            <div className="flex items-center justify-between gap-2 mb-4">
                                                <span className="text-xs font-black text-secondary uppercase tracking-widest bg-background px-2 py-1 rounded-md border border-cardAccent">
                                                    {category ? (language === 'ar' ? category.nameAr : category.nameEn) : 'بدون قسم'}
                                                </span>
                                                <button
                                                    type="button" disabled={!allowed('items', 'update')}
                                                    onClick={() => updateMenuItem({ ...item, available: !item.available })}
                                                    className={`px-2 py-1 rounded-md text-xs font-black border ${item.available ? 'bg-accentGreen/10 text-accentGreen border-accentGreen/20' : 'bg-red-500/10 text-red-500 border-red-500/20'}`}
                                                >
                                                    {item.available ? (language === 'ar' ? 'متوفر' : 'Available') : (language === 'ar' ? 'غير متوفر' : 'Unavailable')}
                                                </button>
                                            </div>
                                            <p className="text-xl font-black text-primary">{item.basePrice} <span className="text-xs text-secondary font-bold">{currency}</span></p>
                                            <div className="mt-4 flex gap-2 overflow-x-auto no-scrollbar">
                                                {item.variants.length > 0 && <span className="px-2 py-1 bg-accentBlue/10 text-accentBlue text-xs font-black rounded-lg border border-accentBlue/20">+{item.variants.length} {language === 'ar' ? 'أحجام' : 'sizes'}</span>}
                                                {item.addons.length > 0 && <span className="px-2 py-1 bg-accentGreen/10 text-accentGreen text-xs font-black rounded-lg border border-accentGreen/20">+{item.addons.length} {language === 'ar' ? 'إضافات' : 'add-ons'}</span>}
                                            </div>
                                        </div>
                                        <div className="absolute top-0 right-0 w-16 h-16 bg-primary/5 rounded-full blur-3xl -mr-12 -mt-12 group-hover:bg-primary/10 transition-colors" />
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {/* List View */}
                    {viewMode === 'list' && (
                        <div className="bg-surface rounded-3xl border border-cardAccent overflow-x-auto animate-in fade-in duration-500">
                            <table className="w-full">
                                <thead>
                                    <tr className="border-b border-cardAccent bg-background/50">
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الصنف' : 'Item'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'القسم' : 'Category'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'السعر' : 'Price'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الأحجام' : 'Sizes'}</th>
                                        <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الإضافات' : 'Add-ons'}</th>
                                        <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {pageItems.map((item) => {
                                        const category = categories.find(c => c.id === item.categoryId);
                                        return (
                                            <tr key={item.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                                <td className="p-3">
                                                    <div className="flex items-center gap-4">
                                                        <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center">
                                                            <UtensilsCrossed size={16} className="text-primary" />
                                                        </div>
                                                        <span className="font-black text-textPrimary">{language === 'ar' ? item.nameAr : item.nameEn}</span>
                                                    </div>
                                                </td>
                                                <td className="p-3">
                                                    <span className="text-xs font-bold text-secondary">{category ? (language === 'ar' ? category.nameAr : category.nameEn) : '-'}</span>
                                                </td>
                                                <td className="p-3">
                                                    <span className="font-black text-primary">{item.basePrice}</span>
                                                    <span className="text-xs text-secondary mr-1">{currency}</span>
                                                </td>
                                                <td className="p-3">
                                                    <button
                                                        type="button" disabled={!allowed('items', 'update')}
                                                        onClick={() => updateMenuItem({ ...item, available: !item.available })}
                                                        className={`px-2 py-1 rounded-lg text-xs font-black border ${item.available ? 'bg-accentGreen/10 text-accentGreen border-accentGreen/20' : 'bg-red-500/10 text-red-500 border-red-500/20'}`}
                                                    >
                                                        {item.available ? (language === 'ar' ? 'متوفر' : 'Available') : (language === 'ar' ? 'غير متوفر' : 'Unavailable')}
                                                    </button>
                                                </td>
                                                <td className="p-3">
                                                    {item.variants.length > 0 ? (
                                                        <span className="px-2 py-1 bg-accentBlue/10 text-accentBlue text-xs font-black rounded-lg">{item.variants.length}</span>
                                                    ) : <span className="text-secondary">-</span>}
                                                </td>
                                                <td className="p-3">
                                                    {item.addons.length > 0 ? (
                                                        <span className="px-2 py-1 bg-accentGreen/10 text-accentGreen text-xs font-black rounded-lg">{item.addons.length}</span>
                                                    ) : <span className="text-secondary">-</span>}
                                                </td>
                                                <td className="p-3">
                                                    <div className="flex justify-center gap-2">
                                                        {allowed('items', 'update') && <button onClick={() => handleOpenEdit(item)} className="p-2.5 bg-background border border-cardAccent text-accentBlue rounded-lg hover:bg-accentBlue hover:text-white transition-all"><Edit3 size={14} /></button>}
                                                        {allowed('items', 'delete') && <button onClick={() => void handleDeleteItem(item)} className="p-2.5 bg-background border border-cardAccent text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={14} /></button>}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {totalPages > 1 && (
                        <div className="flex items-center justify-between bg-surface px-4 py-3 rounded-2xl border border-cardAccent text-xs font-black text-secondary">
                            <span>{language === 'ar' ? `صفحة ${safePage} من ${totalPages} (${filteredMenu.length} صنف)` : `Page ${safePage} / ${totalPages} (${filteredMenu.length} items)`}</span>
                            <div className="flex gap-2">
                                <button type="button" disabled={safePage <= 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="px-3 py-1.5 rounded-xl bg-background border border-cardAccent disabled:opacity-40">{language === 'ar' ? 'السابق' : 'Prev'}</button>
                                <button type="button" disabled={safePage >= totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="px-3 py-1.5 rounded-xl bg-background border border-cardAccent disabled:opacity-40">{language === 'ar' ? 'التالي' : 'Next'}</button>
                            </div>
                        </div>
                    )}
                </>
                );
            })()}

            {/* Import Modal */}
            {showImportModal && (
                <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
                    <div className="bg-surface rounded-3xl border border-white/10 w-full max-w-5xl shadow-2xl p-4 md:p-6 my-8 animate-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary flex items-center gap-3"><UploadCloud className="text-primary" /> الاستيراد والدمج الذكي</h3>
                            <button onClick={() => setShowImportModal(false)} className="text-secondary hover:text-textPrimary transition-colors" disabled={isProcessing}><XCircle size={22} /></button>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            {/* Left Side: AI Converter Guide */}
                            <div className="bg-primary/5 p-3 sm:p-5 rounded-3xl border border-primary/20 space-y-4">
                                <div className="flex items-center gap-3 mb-2">
                                    <Sparkles className="text-primary animate-pulse" size={28} />
                                    <h4 className="text-xl font-black text-textPrimary">{language === 'ar' ? 'دليل استيراد قائمة الأصناف' : 'Menu Import Guide'}</h4>
                                </div>
                                <p className="text-sm text-secondary font-bold leading-relaxed">{language === 'ar' ? 'جهّز ملف إكسيل لقائمة الأصناف والأقسام والأسعار واستورده في النظام بسهولة عبر الخطوات التالية:' : 'Prepare an Excel file with items, categories, and prices and import it easily via these steps:'}</p>

                                <div className="space-y-4 pt-4">
                                    <div className="flex gap-4">
                                        <div className="w-8 h-8 rounded-full bg-primary text-background flex items-center justify-center font-black shrink-0">1</div>
                                        <div>
                                            <p className="font-black text-textPrimary text-sm">{language === 'ar' ? 'تحميل قالب الدمج' : 'Download Merge Template'}</p>
                                            <button onClick={handleDownloadTemplate} className="mt-2 flex items-center gap-2 text-primary hover:underline font-bold text-xs"><Download size={14} /> {language === 'ar' ? 'اضغط هنا لتحميل القالب الفارغ' : 'Click here to download the blank template'}</button>
                                        </div>
                                    </div>
                                    <div className="flex gap-4">
                                        <div className="w-8 h-8 rounded-full bg-primary text-background flex items-center justify-center font-black shrink-0">2</div>
                                        <div>
                                            <p className="font-black text-textPrimary text-sm">{language === 'ar' ? 'تعبئة ملف الإكسيل' : 'Fill in the Excel File'}</p>
                                            <p className="text-xs text-secondary mt-1">{language === 'ar' ? 'أدخل الأصناف والأقسام والأسعار والأحجام في أعمدة القالب' : 'Enter items, categories, prices, and sizes in the template columns'}</p>
                                        </div>
                                    </div>
                                    <div className="flex gap-4">
                                        <div className="w-8 h-8 rounded-full bg-primary text-background flex items-center justify-center font-black shrink-0">3</div>
                                        <div>
                                            <p className="font-black text-textPrimary text-sm">{language === 'ar' ? 'حفظ الملف' : 'Save the File'}</p>
                                            <p className="text-xs text-secondary mt-1">{language === 'ar' ? 'احفظ ملف الإكسيل بصيغة xlsx أو csv بعد الانتهاء من تعبئته' : 'Save the Excel file as xlsx or csv after filling it out'}</p>
                                        </div>
                                    </div>
                                    <div className="flex gap-4">
                                        <div className="w-8 h-8 rounded-full bg-primary text-background flex items-center justify-center font-black shrink-0">4</div>
                                        <div>
                                            <p className="font-black text-textPrimary text-sm">{language === 'ar' ? 'الرفع النهائي هنا' : 'Upload Here'}</p>
                                            <p className="text-xs text-secondary mt-1">{language === 'ar' ? 'استخدم زر الرفع على اليسار لرفع ملف الإكسيل المحفوظ' : 'Use the upload area on the side to upload the saved Excel file'}</p>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Right Side: File Upload Area */}
                            <div className="flex flex-col justify-center space-y-4">
                                <div className={`relative group ${isProcessing ? 'pointer-events-none opacity-50' : ''}`}>
                                    <input
                                        type="file"
                                        accept=".xlsx, .xls, .csv"
                                        onChange={handleImportFile}
                                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                                    />
                                    <div className="border-2 border-dashed border-cardAccent rounded-3xl p-8 flex flex-col items-center justify-center group-hover:border-primary/50 transition-all bg-background/40">
                                        {isProcessing ? (
                                            <div className="w-12 h-12 border-2 border-primary border-t-transparent rounded-full animate-spin mb-4" />
                                        ) : (
                                            <FileSpreadsheet size={64} className="text-secondary opacity-30 mb-4 group-hover:scale-110 group-hover:text-primary transition-all" />
                                        )}
                                        <p className="font-black text-textPrimary text-lg">{isProcessing ? (language === 'ar' ? 'جاري التحليل والدمج...' : 'Analyzing & merging...') : (language === 'ar' ? 'ارفع ملف الإكسيل المولد هنا' : 'Upload generated Excel file here')}</p>
                                        <p className="text-xs text-secondary mt-3">{language === 'ar' ? 'سيتم دمج الأصناف والأقسام المتكررة آلياً' : 'Duplicate items and categories will be merged automatically'}</p>
                                    </div>
                                </div>

                                <div className="flex items-center gap-3 p-3 bg-accentGreen/5 rounded-2xl border border-accentGreen/20">
                                    <CheckCircle2 size={24} className="text-accentGreen shrink-0" />
                                    <p className="text-xs text-accentGreen font-bold leading-relaxed">{language === 'ar' ? 'نظام الدمج الذكي يقوم بتوحيد الأقسام المتكررة وتحويل الأسعار المختلفة لنفس المنتج إلى (أحجام/خيارات) تلقائياً.' : 'Smart merge unifies duplicate categories and converts different prices for the same item into (sizes/options) automatically.'}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Add / Edit Modal */}
            {showModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
                    <div className="bg-surface rounded-3xl border border-white/10 w-full max-w-3xl shadow-2xl p-4 md:p-6 my-8">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">{isEdit ? (language === 'ar' ? 'تعديل صنف' : 'Edit Item') : t('addItem')}</h3>
                            <button onClick={() => setShowModal(false)} className="text-secondary hover:text-textPrimary transition-colors"><XCircle size={22} /></button>
                        </div>

                        <div className="flex gap-4 border-b border-cardAccent mb-4">
                            <button onClick={() => setActiveTab('info')} className={`pb-4 px-4 text-sm font-black transition-all ${activeTab === 'info' ? 'text-primary border-b-2 border-primary' : 'text-secondary hover:text-textPrimary'}`}>{language === 'ar' ? 'البيانات الأساسية' : 'Basic Info'}</button>
                            <button onClick={() => setActiveTab('recipe')} className={`pb-4 px-4 text-sm font-black transition-all ${activeTab === 'recipe' ? 'text-primary border-b-2 border-primary' : 'text-secondary hover:text-textPrimary'}`}>{language === 'ar' ? 'مكونات الوصفة (Recipe)' : 'Recipe Ingredients'}</button>
                        </div>

                        {activeTab === 'info' ? (
                            <div className="space-y-4">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{t('nameAr')}</label>
                                        <input className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.nameAr} placeholder="أدخل اسم الصنف بالعربية..." onChange={e => setFormData({ ...formData, nameAr: e.target.value })} />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{t('nameEn')}</label>
                                        <input className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.nameEn} placeholder="أدخل اسم الصنف بالإنجليزية..." onChange={e => setFormData({ ...formData, nameEn: e.target.value })} />
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                    <div className="space-y-2">
                                        <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{language === 'ar' ? 'السعر' : 'Price'} (الأساسي)</label>
                                        <NumberInput type="number" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black" value={formData.basePrice} placeholder="0.00" onChange={e => setFormData({ ...formData, basePrice: Number(e.target.value) })} />
                                    </div>
                                    <div className="space-y-2">
                                        <label htmlFor="mi-cost" className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{language === 'ar' ? 'التكلفة' : 'Cost Price'}</label>
                                        {(formData.recipe || []).some(r => r.inventoryItemId && r.quantity > 0) ? (
                                            <div className="w-full px-3 py-2 bg-background/50 border border-cardAccent rounded-2xl text-accentGreen font-black text-sm">
                                                {round2(calculateCost()).toFixed(2)} {currency} <span className="text-[11px] text-secondary font-bold">({language === 'ar' ? 'من الوصفة' : 'from recipe'})</span>
                                            </div>
                                        ) : (
                                            <NumberInput id="mi-cost" type="number" min={0} step="any" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black" value={formData.cost} placeholder="0.00" onChange={e => setFormData({ ...formData, cost: Math.max(0, Number(e.target.value) || 0) })} />
                                        )}
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{t('category')}</label>
                                        <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.categoryId} placeholder="اختر القسم..." onChange={e => setFormData({ ...formData, categoryId: e.target.value })}>
                                            {categories.map(c => <option key={c.id} value={c.id}>{language === 'ar' ? c.nameAr : c.nameEn}</option>)}
                                        </Select>
                                    </div>
                                </div>
                                {/* retail scanning (R7): plain barcode, scale item code, sold by weight */}
                                <div className={`grid grid-cols-1 gap-4 ${isFood ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
                                    <div className="space-y-2">
                                        <label htmlFor="mi-barcode" className="text-xs font-black text-secondary tracking-widest mr-2">{language === 'ar' ? 'الباركود' : 'Barcode'}</label>
                                        <input id="mi-barcode" placeholder="6281000000000" dir="ltr" inputMode="numeric" maxLength={32} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                            value={formData.barcode ?? ''} onChange={e => setFormData({ ...formData, barcode: e.target.value.trim() || undefined })} />
                                    </div>
                                    {!isFood && <div className="space-y-2">
                                        <label htmlFor="mi-plu" className="text-xs font-black text-secondary tracking-widest mr-2">{language === 'ar' ? 'كود الميزان (PLU)' : 'Scale code (PLU)'}</label>
                                        <input id="mi-plu" placeholder="12345" dir="ltr" inputMode="numeric" maxLength={5} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                            value={formData.plu ?? ''} onChange={e => setFormData({ ...formData, plu: e.target.value.replace(/\D/g, '').slice(0, 5) || undefined })} />
                                    </div>}
                                    {!isFood && <label className="flex items-center gap-2 mt-6 text-sm font-black text-textPrimary">
                                        <input type="checkbox" className="w-5 h-5 accent-primary" checked={!!formData.isWeighted} onChange={e => setFormData({ ...formData, isWeighted: e.target.checked })} />
                                        {language === 'ar' ? 'يُباع بالوزن (السعر للكيلو)' : 'Sold by weight (price per kg)'}
                                    </label>}
                                </div>

                                <div className="bg-background/50 rounded-3xl p-4 border border-cardAccent">
                                    <div className="flex justify-between items-center mb-4">
                                        <div>
                                            <h4 className="text-xs font-black text-primary uppercase">{language === 'ar' ? 'الأحجام / الأنواع' : 'Sizes / types'}</h4>
                                            <p className="text-xs text-secondary font-bold mt-1">{language === 'ar' ? 'المبلغ يُضاف على السعر الأساسي (صغير = 0، كبير = +4 مثلاً)' : 'Amount added to the base price (small = 0, large = +4)'}</p>
                                        </div>
                                        <button onClick={addVariantField} className="p-2 bg-primary text-background rounded-lg hover:scale-110 transition-transform"><Plus size={16} /></button>
                                    </div>
                                    <div className="space-y-3">
                                        {formData.variants.map((v, idx) => (
                                            <div key={v.id} className="flex flex-wrap gap-2 items-center">
                                                <input placeholder={language === 'ar' ? 'الاسم (عربي)' : 'Name (AR)'} className="flex-1 min-w-[120px] p-2 bg-surface rounded-xl text-xs text-textPrimary" value={v.nameAr} onChange={e => {
                                                    const newV = [...formData.variants]; newV[idx].nameAr = e.target.value; setFormData({ ...formData, variants: newV });
                                                }} />
                                                <NumberInput type="number" aria-label={language === 'ar' ? 'زيادة السعر' : 'Price Increase'} placeholder="+0" className="w-20 shrink-0 p-2 bg-surface rounded-xl text-xs text-textPrimary" value={v.price} onChange={e => {
                                                    const newV = [...formData.variants]; newV[idx].price = Number(e.target.value); setFormData({ ...formData, variants: newV });
                                                }} />
                                                <span className="whitespace-nowrap text-xs font-black text-secondary">= {(Number(formData.basePrice) + Number(v.price || 0)).toFixed(2)} {currency}</span>
                                                <button aria-label={language === 'ar' ? 'حذف الحجم' : 'Delete Size'} onClick={() => removeVariantField(v.id)} className="p-2 text-red-500"><Trash size={16} /></button>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="bg-background/50 rounded-3xl p-4 border border-cardAccent">
                                    <div className="flex justify-between items-center mb-4">
                                        <div>
                                            <h4 className="text-xs font-black text-accentGreen uppercase">{language === 'ar' ? 'الإضافات' : 'Add-ons'}</h4>
                                            <p className="text-xs text-secondary font-bold mt-1">{language === 'ar' ? 'يختار منها الكاشير أكثر من إضافة (شوت إسبريسو، صوص، جبن...)' : 'The cashier can pick several (extra shot, sauce, cheese...)'}</p>
                                        </div>
                                        <button aria-label={language === 'ar' ? 'إضافة' : 'Add'} onClick={addAddonField} className="p-2 bg-accentGreen text-background rounded-lg hover:scale-110 transition-transform"><Plus size={16} /></button>
                                    </div>
                                    <div className="space-y-3">
                                        {formData.addons.map((a, idx) => (
                                            <div key={a.id} className="flex flex-wrap gap-2 items-center">
                                                <input placeholder={language === 'ar' ? 'اسم الإضافة' : 'Add-on Name'} className="flex-1 p-2 bg-surface rounded-xl text-xs text-textPrimary" value={a.nameAr} onChange={e => {
                                                    const newA = [...formData.addons]; newA[idx] = { ...newA[idx], nameAr: e.target.value, nameEn: newA[idx].nameEn || e.target.value }; setFormData({ ...formData, addons: newA });
                                                }} />
                                                <NumberInput type="number" aria-label={language === 'ar' ? 'سعر الإضافة' : 'Add-on Price'} placeholder="+0" className="w-20 p-2 bg-surface rounded-xl text-xs text-textPrimary" value={a.price} onChange={e => {
                                                    const newA = [...formData.addons]; newA[idx] = { ...newA[idx], price: Number(e.target.value) }; setFormData({ ...formData, addons: newA });
                                                }} />
                                                <button aria-label={language === 'ar' ? 'حذف الإضافة' : 'Delete Add-on'} onClick={() => removeAddonField(a.id)} className="p-2 text-red-500"><Trash size={16} /></button>
                                            </div>
                                        ))}
                                        {formData.addons.length === 0 && <p className="text-xs text-secondary font-bold">{language === 'ar' ? 'لا توجد إضافات' : 'No add-ons'}</p>}
                                    </div>
                                </div>

                                {canLinkModifiers && <ItemModifierLinks itemId={formData.id} ar={language === 'ar'} onChange={setModifierIds} />}
                            </div>
                        ) : (
                            <div className="space-y-4 animate-in slide-in-from-right duration-300">
                                <div className="bg-purple-500/10 p-4 rounded-2xl border border-purple-500/20 text-purple-600 text-xs font-bold leading-relaxed mb-4">
                                    {language === 'ar' ? 'ربط الصنف بالمخزون يساعد في حساب التكلفة الفعلية وخصم الكميات تلقائياً عند البيع.' : 'Linking an item to inventory helps calculate actual cost and deduct stock automatically on sale.'}
                                </div>

                                <div className="flex justify-between items-center bg-background/50 p-4 rounded-2xl border border-cardAccent">
                                    <h4 className="font-black text-textPrimary text-sm">{language === 'ar' ? 'التكلفة التقديرية:' : 'Estimated Cost:'}</h4>
                                    <span className="text-xl font-black text-accentGreen">{calculateCost().toFixed(2)} {currency}</span>
                                </div>

                                <div className="space-y-3">
                                    {(formData.recipe || []).map((item, idx) => (
                                        <div key={idx} className="flex gap-3 items-center bg-surface p-3 rounded-xl border border-cardAccent">
                                            <Select
                                                className="flex-1 px-3 py-2 bg-background border border-cardAccent rounded-xl text-xs font-bold text-textPrimary"
                                                value={item.inventoryItemId}
                                                placeholder={language === 'ar' ? 'اختر المادة الخام...' : 'Select raw material...'}
                                                onChange={(e) => {
                                                    // another material has other units: back to its own stock unit
                                                    const newRecipe = [...(formData.recipe || [])];
                                                    newRecipe[idx] = { inventoryItemId: e.target.value, quantity: item.quantity };
                                                    setFormData({ ...formData, recipe: newRecipe });
                                                }}
                                            >
                                                <option value="">{language === 'ar' ? 'اختر المادة الخام' : 'Select raw material'}</option>
                                                {inventory.map(inv => (
                                                    <option key={inv.id} value={inv.id}>{language === 'ar' ? inv.nameAr : inv.nameEn} ({inv.unit})</option>
                                                ))}
                                            </Select>
                                            <div className="flex items-center gap-2">
                                                <NumberInput
                                                    type="number"
                                                    placeholder={language === 'ar' ? 'الكمية' : 'Qty'}
                                                    className="w-24 px-3 py-2 bg-background border border-cardAccent rounded-xl text-xs font-bold text-textPrimary"
                                                    value={item.quantity}
                                                    onChange={(e) => updateRecipeItem(idx, 'quantity', Number(e.target.value))}
                                                />
                                                {(() => {
                                                    const stockUnit = inventory.find(i => i.id === item.inventoryItemId)?.unit;
                                                    const units = recipeUnits(stockUnit);
                                                    if (!units.length) return <span className="text-xs text-secondary w-8">{stockUnit || '-'}</span>;
                                                    return (
                                                        <Select aria-label={language === 'ar' ? 'وحدة المكون' : 'Ingredient unit'} className="w-20 px-2 py-2 bg-background border border-cardAccent rounded-xl text-xs font-bold text-textPrimary"
                                                            value={item.unit ?? stockUnit} onChange={(e) => updateRecipeItem(idx, 'unit', e.target.value === stockUnit ? undefined : e.target.value)}>
                                                            {units.map(u => <option key={u} value={u}>{u}</option>)}
                                                        </Select>
                                                    );
                                                })()}
                                            </div>
                                            <button onClick={() => removeRecipeItem(idx)} className="p-3 bg-red-500/10 text-red-500 rounded-xl hover:bg-red-500 hover:text-white transition-all"><Trash2 size={16} /></button>
                                        </div>
                                    ))}
                                    <button onClick={addRecipeItem} className="w-full py-2.5 border border-dashed border-cardAccent rounded-xl text-secondary hover:text-textPrimary hover:border-primary/50 text-xs font-black transition-all flex items-center justify-center gap-2">
                                        <Plus size={16} /> {language === 'ar' ? 'إضافة مكون' : 'Add Ingredient'}
                                    </button>
                                </div>
                            </div>
                        )}

                        {allowed('categories', 'create') && <button onClick={() => {
                            const name = formData.nameAr.trim();
                            if (!name) { addToast(language === 'ar' ? 'اكتب اسم الصنف' : 'Enter item name', 'error'); setActiveTab('info'); return; }
                            if (!(Number(formData.basePrice) >= 0)) { addToast(language === 'ar' ? 'السعر غير صحيح' : 'Invalid price', 'error'); setActiveTab('info'); return; }
                            if (!formData.categoryId) { addToast(language === 'ar' ? 'اختر القسم (أضف قسماً من «فئات الأصناف» أولاً)' : 'Select a category (add one from Item Categories first)', 'error'); setActiveTab('info'); return; }
                            const cleanRecipe = (formData.recipe || []).filter(r => r.inventoryItemId && r.quantity > 0);
                            const computedCost = cleanRecipe.length > 0
                                ? round2(recipeCost(cleanRecipe, inventory))
                                : Math.max(0, round2(Number(formData.cost) || 0));
                            const clean: MenuItem = {
                                ...formData, nameAr: name, nameEn: formData.nameEn.trim() || name,
                                cost: computedCost,
                                variants: formData.variants.filter(v => v.nameAr.trim()).map(v => ({ ...v, nameEn: v.nameEn || v.nameAr, price: Number(v.price) || 0 })),
                                addons: formData.addons.filter(a => a.nameAr.trim()).map(a => ({ ...a, price: Number(a.price) || 0 })),
                                recipe: cleanRecipe,
                            };
                            if (isEdit) updateMenuItem(clean); else addMenuItem(clean);
                            if (canLinkModifiers && modifierIds) {
                                void api('PUT', `/api/pos/modifiers/items/${encodeURIComponent(clean.id)}`, { groupIds: modifierIds })
                                    .catch((e: Error) => addToast(language === 'ar' ? `لم تُحفظ مجموعات الإضافات: ${e.message}` : `Modifier groups were not saved: ${e.message}`, 'error'));
                            }
                            setShowModal(false);
                        }} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-6 hover:scale-[1.02] transition-all">
                            {t('save')}
                        </button>}
                    </div>
                </div>
            )}
        </div>
    );
};

export default Menu;

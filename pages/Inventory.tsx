import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { usePermissions } from '../security/usePermissions';
import { Plus, XCircle, Trash2, Edit, Warehouse as WarehouseIcon, ArrowRightLeft, Search, Filter, Archive, AlertTriangle, Package } from 'lucide-react';
import { InventoryItem } from '../types';
import { EmptyState, Button, Input } from '../components/ui/Atoms';
import { Modal } from '../components/ui/Modal';
import { Select, NumberInput } from '../components/ui/fields';
import { confirmDialog } from '../store/dialogStore';
import { showAlert } from '../store/toastStore';
import { computeStockShortage, effectiveMinStock, getItemQuantity } from '../services/inventoryShortage';

export interface InventoryProps {
    initialView?: 'balances' | 'shortage';
}

const Inventory: React.FC<InventoryProps> = ({ initialView = 'balances' }) => {
    const { inventory, addInventoryItem, editInventoryItem, deleteInventoryItem, settings, warehouses, transferStock } = useData();
    const { t, language } = useLanguage();
    const navigate = useNavigate();
    const perms = usePermissions();

    const canViewBalances = perms.canAccessPath('/inventory/balances');
    const canViewShortage = perms.canAccessPath('/inventory/shortage');
    const canCreate = canViewBalances && perms.can('stock_balances', 'create');
    const canEdit = canViewBalances && perms.can('stock_balances', 'update');
    const canDelete = canViewBalances && perms.can('stock_balances', 'delete');
    const canSeeCost = canViewBalances && perms.fieldAccess('stock_balances', 'costPrice') !== 'hidden';

    const resolvedInitialMode: 'balances' | 'shortage' =
        !canViewBalances && canViewShortage
            ? 'shortage'
            : canViewBalances && !canViewShortage
                ? 'balances'
                : initialView;

    const [viewMode, setViewMode] = useState<'balances' | 'shortage'>(resolvedInitialMode);

    useEffect(() => {
        if (!canViewBalances && canViewShortage) {
            setViewMode('shortage');
        } else if (canViewBalances && !canViewShortage) {
            setViewMode('balances');
        } else {
            setViewMode(initialView);
        }
    }, [initialView, canViewBalances, canViewShortage]);

    const [showModal, setShowModal] = useState(false);
    const [showTransferModal, setShowTransferModal] = useState(false);
    const [isEdit, setIsEdit] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [warehouseFilter, setWarehouseFilter] = useState('all');

    const [formItem, setFormItem] = useState<Partial<InventoryItem>>({
        nameEn: '', nameAr: '', unit: 'kg', minLevel: 5, costPerUnit: 0, warehouseQuantities: {}
    });

    const [transferData, setTransferData] = useState({ itemId: '', fromId: '', toId: '', quantity: 0, notes: '' });
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const filteredInventory = useMemo(() => {
        return inventory.filter(item => {
            const matchesSearch = item.nameAr.toLowerCase().includes(searchQuery.toLowerCase()) || item.nameEn.toLowerCase().includes(searchQuery.toLowerCase());
            return matchesSearch;
        });
    }, [inventory, searchQuery]);

    const shortageSummary = useMemo(
        () => computeStockShortage(filteredInventory, warehouseFilter),
        [filteredInventory, warehouseFilter],
    );
    const allShortageSummary = useMemo(
        () => computeStockShortage(inventory, warehouseFilter),
        [inventory, warehouseFilter],
    );

    const handleSwitchMode = (next: 'balances' | 'shortage') => {
        if (next === viewMode) return;
        setViewMode(next);
        navigate(next === 'shortage' ? '/inventory/shortage' : '/inventory/balances');
    };

    const handleOpenAdd = () => {
        setFormItem({ nameEn: '', nameAr: '', unit: 'kg', minLevel: 5, costPerUnit: 0, warehouseQuantities: {} });
        setIsEdit(false);
        setShowModal(true);
    };

    const handleOpenEdit = (e: React.MouseEvent, item: InventoryItem) => {
        e.stopPropagation();
        setFormItem(item);
        setIsEdit(true);
        setShowModal(true);
    };

    const handleSave = () => {
        if (!formItem.nameEn || !formItem.nameAr) return;
        if (isEdit && formItem.id) {
            const existing = inventory.find(i => i.id === formItem.id);
            editInventoryItem({
                ...(existing || {}),
                ...formItem,
                costPerUnit: existing ? existing.costPerUnit : Number(formItem.costPerUnit || 0),
                warehouseQuantities: existing ? { ...existing.warehouseQuantities } : { ...(formItem.warehouseQuantities || {}) },
            } as InventoryItem);
        } else {
            const safeQuantities: { [key: string]: number } = { ...(formItem.warehouseQuantities || {}) };
            warehouses.forEach(w => { safeQuantities[w.id] = Number(formItem.warehouseQuantities?.[w.id] || 0); });
            addInventoryItem({ id: Date.now().toString(), nameEn: formItem.nameEn!, nameAr: formItem.nameAr!, unit: formItem.unit || 'kg', minLevel: Number(formItem.minLevel), costPerUnit: Number(formItem.costPerUnit), warehouseQuantities: safeQuantities });
        }
        setShowModal(false);
    };

    const handleDelete = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        if (!(await confirmDialog(language === 'ar' ? 'هل تريد حذف هذه المادة؟' : 'Delete this item?'))) return;
        const res = deleteInventoryItem(id);
        if (!res.ok) {
            showAlert(res.message || (language === 'ar' ? 'تعذر حذف المادة' : 'Could not delete item'));
        }
    };

    const resetTransferModal = () => {
        setShowTransferModal(false);
        setTransferData({ itemId: '', fromId: '', toId: '', quantity: 0, notes: '' });
    };

    const handleTransfer = () => {
        if (!transferData.itemId || !transferData.fromId || !transferData.toId || transferData.quantity <= 0) {
            showAlert(language === 'ar' ? 'يرجى تحديد المادة والمخزنين والكمية' : 'Please select item, warehouses, and quantity');
            return;
        }
        const res = transferStock(transferData.itemId, transferData.fromId, transferData.toId, transferData.quantity, transferData.notes);
        if (!res.ok) {
            showAlert(res.message || (language === 'ar' ? 'تعذر تنفيذ عملية النقل' : 'Transfer failed'));
            return;
        }
        resetTransferModal();
    };

    return (
        <div className="space-y-4 font-cairo">
            <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {viewMode === 'shortage'
                            ? (language === 'ar' ? 'نواقص المخزون' : 'Stock Shortage')
                            : t('inventory')}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {viewMode === 'shortage'
                            ? (language === 'ar' ? 'الأصناف التي تحتاج إعادة طلب' : 'Items that need reordering')
                            : (language === 'ar' ? 'إدارة المواد الخام والكميات المتوفرة' : 'Manage raw materials and available quantities')}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {canViewBalances && canViewShortage && (
                        <div className="flex items-center gap-1 bg-surface p-1 rounded-2xl border border-cardAccent">
                            <button
                                type="button"
                                onClick={() => handleSwitchMode('balances')}
                                className={`px-4 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap ${viewMode === 'balances' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
                            >
                                {language === 'ar' ? `الأرصدة (${inventory.length})` : `Balances (${inventory.length})`}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleSwitchMode('shortage')}
                                className={`px-4 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap flex items-center gap-1.5 ${viewMode === 'shortage' ? 'bg-red-500 text-white' : 'text-secondary hover:text-textPrimary'}`}
                            >
                                <AlertTriangle size={14} />
                                {language === 'ar' ? `النواقص (${allShortageSummary.items.length})` : `Shortage (${allShortageSummary.items.length})`}
                            </button>
                        </div>
                    )}
                    {viewMode === 'balances' && canEdit && (
                        <Button variant="secondary" onClick={() => setShowTransferModal(true)} className="gap-3">
                            <ArrowRightLeft size={18} className="text-accentBlue" /> {language === 'ar' ? 'نقل مخزون' : 'Transfer Stock'}
                        </Button>
                    )}
                    {viewMode === 'balances' && canCreate && (
                        <Button onClick={handleOpenAdd} className="gap-3">
                            <Plus size={20} /> {language === 'ar' ? 'إضافة مادة' : 'Add Material'}
                        </Button>
                    )}
                </div>
            </div>

            {/* Advanced Filter Row - UX Improvement */}
            <div className="bg-surface p-4 rounded-3xl border border-cardAccent flex flex-col md:flex-row gap-4 items-center">
                <div className="relative flex-1 w-full">
                    <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                    <Input
                        placeholder={language === 'ar' ? 'ابحث باسم المادة الخام...' : 'Search by raw material name...'}
                        className="pr-12 py-2.5 h-12"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                </div>
                <div className="flex items-center gap-3 bg-background/50 p-1.5 rounded-2xl border border-cardAccent w-full md:w-auto overflow-x-auto">
                    <Filter size={14} className="text-secondary mr-3 shrink-0" />
                    <button
                        onClick={() => setWarehouseFilter('all')}
                        className={`px-6 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap ${warehouseFilter === 'all' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
                    >
                        {language === 'ar' ? 'كل المخازن' : 'All Warehouses'}
                    </button>
                    {warehouses.map(w => (
                        <button
                            key={w.id}
                            onClick={() => setWarehouseFilter(w.id)}
                            className={`px-6 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap ${warehouseFilter === w.id ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
                        >
                            {w.name}
                        </button>
                    ))}
                </div>
            </div>

            {viewMode === 'shortage' ? (
                <div className="space-y-4 pb-6">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                            <div className="flex items-center gap-4">
                                <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center"><Package className="text-primary" size={24} /></div>
                                <div>
                                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الأصناف' : 'Total Items'}</p>
                                    <p className="text-xl font-black text-textPrimary">{allShortageSummary.totalItems}</p>
                                </div>
                            </div>
                        </div>
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                            <div className="flex items-center gap-4">
                                <div className="w-11 h-11 bg-yellow-500/10 rounded-2xl flex items-center justify-center"><AlertTriangle className="text-yellow-500" size={24} /></div>
                                <div>
                                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مخزون منخفض' : 'Low Stock'}</p>
                                    <p className="text-xl font-black text-yellow-500">{allShortageSummary.lowStock.length}</p>
                                </div>
                            </div>
                        </div>
                        <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                            <div className="flex items-center gap-4">
                                <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center"><AlertTriangle className="text-red-500" size={24} /></div>
                                <div>
                                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'نفذ من المخزون' : 'Out of Stock'}</p>
                                    <p className="text-xl font-black text-red-500">{allShortageSummary.outOfStock.length}</p>
                                </div>
                            </div>
                        </div>
                    </div>

                    {shortageSummary.outOfStock.length > 0 && (
                        <div className="bg-red-500/5 border border-red-500/20 rounded-3xl p-4">
                            <h3 className="font-black text-red-500 mb-4 flex items-center gap-2"><AlertTriangle size={20} />{language === 'ar' ? 'نفذ من المخزون' : 'Out of Stock'}</h3>
                            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                                {shortageSummary.outOfStock.map(({ item, quantity }) => (
                                    <div key={item.id} className="bg-surface p-4 rounded-2xl border border-red-500/20">
                                        <p className="font-black text-textPrimary">{language === 'ar' ? item.nameAr : item.nameEn}</p>
                                        <p className="text-red-500 text-sm font-bold">
                                            {quantity < 0 ? `${quantity} ${item.unit}` : (language === 'ar' ? 'نفذ' : 'Out of stock')}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {shortageSummary.lowStock.length > 0 && (
                        <div className="bg-yellow-500/5 border border-yellow-500/20 rounded-3xl p-4">
                            <h3 className="font-black text-yellow-500 mb-4 flex items-center gap-2"><AlertTriangle size={20} />{language === 'ar' ? 'مخزون منخفض' : 'Low Stock'}</h3>
                            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                                {shortageSummary.lowStock.map(({ item, quantity }) => (
                                    <div key={item.id} className="bg-surface p-4 rounded-2xl border border-yellow-500/20">
                                        <p className="font-black text-textPrimary">{language === 'ar' ? item.nameAr : item.nameEn}</p>
                                        <p className="text-yellow-500 text-sm font-bold">{language === 'ar' ? 'المتبقي:' : 'Remaining:'} {quantity} {item.unit}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {shortageSummary.items.length === 0 && (
                        <div className="text-center py-10">
                            <Package size={64} className="mx-auto text-accentGreen/30 mb-4" />
                            <p className="text-accentGreen font-bold text-xl">{language === 'ar' ? 'جميع الأصناف متوفرة ✓' : 'All items in stock ✓'}</p>
                        </div>
                    )}
                </div>
            ) : (
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden shadow-2xl">
                {filteredInventory.length === 0 ? (
                    <EmptyState icon={Archive} title={language === 'ar' ? 'لا توجد مواد خام' : 'No raw materials'} description={language === 'ar' ? 'ابدأ بإضافة أول مادة خام لتتبع مخزونك بدقة' : 'Start by adding your first raw material to track inventory'} actionLabel={canCreate ? (language === 'ar' ? 'إضافة الآن' : 'Add Now') : undefined} onAction={canCreate ? handleOpenAdd : undefined} />
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm text-right">
                            <thead className="text-xs text-secondary uppercase bg-background/50 border-b border-cardAccent">
                                <tr>
                                    <th className="px-5 py-3 font-black">{language === 'ar' ? 'اسم المادة' : 'Material Name'}</th>
                                    <th className="px-5 py-3 font-black text-center">{warehouseFilter === 'all' ? (language === 'ar' ? 'الكمية الإجمالية' : 'Total Qty') : (language === 'ar' ? 'كمية المخزن' : 'Warehouse Qty')}</th>
                                    <th className="px-5 py-3 font-black">{language === 'ar' ? 'حد التنبيه' : 'Low Stock Alert'}</th>
                                    {canSeeCost && <th className="px-5 py-3 font-black">{language === 'ar' ? 'التكلفة' : 'Cost'}</th>}
                                    {(canEdit || canDelete) && <th className="px-5 py-3 font-black text-left">{language === 'ar' ? 'إجراء' : 'Action'}</th>}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-cardAccent">
                                {filteredInventory.map(item => {
                                    const displayQty = getItemQuantity(item, warehouseFilter);
                                    const minStock = effectiveMinStock(item);
                                    const isCritical = displayQty <= minStock;
                                    return (
                                        <tr key={item.id} className="hover:bg-background/40 transition-colors group">
                                            <td className="px-5 py-3">
                                                <div className="flex items-center gap-4">
                                                    <div className={`w-1.5 h-10 rounded-full ${isCritical ? 'bg-red-500 shadow-[0_0_15px_rgba(239,68,68,0.4)]' : 'bg-accentGreen'}`} />
                                                    <div>
                                                        <p className="font-black text-textPrimary text-base">{language === 'ar' ? item.nameAr : item.nameEn}</p>
                                                        <p className="text-xs text-secondary font-bold uppercase mt-0.5">{item.unit}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-5 py-3 text-center">
                                                <span className={`px-5 py-2.5 rounded-2xl font-black text-xs border ${isCritical ? 'bg-red-500/10 text-red-500 border-red-500/20' : 'bg-accentGreen/10 text-accentGreen border-accentGreen/20'
                                                    }`}>
                                                    {displayQty} {item.unit}
                                                </span>
                                            </td>
                                            <td className="px-5 py-3 text-secondary font-bold">{minStock} {item.unit}</td>
                                            {canSeeCost && <td className="px-5 py-3 font-black text-textPrimary">{item.costPerUnit} {currency}</td>}
                                            {(canEdit || canDelete) && (
                                                <td className="px-5 py-3">
                                                    <div className="flex gap-2 justify-end opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                                        {canEdit && <button onClick={(e) => handleOpenEdit(e, item)} className="p-3 bg-surface border border-cardAccent text-accentBlue rounded-xl hover:bg-accentBlue hover:text-white transition-all"><Edit size={16} /></button>}
                                                        {canDelete && <button onClick={(e) => handleDelete(e, item.id)} className="p-3 bg-surface border border-cardAccent text-red-500 rounded-xl hover:bg-red-500 hover:text-white transition-all"><Trash2 size={16} /></button>}
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
            )}

            {showModal && (
                <Modal isOpen={showModal} onClose={() => setShowModal(false)}>
                    <Modal.Header title={isEdit ? (language === 'ar' ? 'تعديل مادة خام' : 'Edit Raw Material') : (language === 'ar' ? 'إضافة مادة خام جديدة' : 'Add New Raw Material')} subtitle={language === 'ar' ? 'أدخل تفاصيل المادة الخام والكميات الأولية' : 'Enter raw material details and initial quantities'} />
                    <Modal.Body>
                        <div className="space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'اسم المادة (عربي)' : 'Material Name (Arabic)'}</label>
                                    <Input value={formItem.nameAr} onChange={e => setFormItem({ ...formItem, nameAr: e.target.value })} placeholder={language === 'ar' ? 'مثال: طحين ابيض' : 'e.g. طحين ابيض'} />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'اسم المادة (إنجليزي)' : 'Material Name (English)'}</label>
                                    <Input value={formItem.nameEn} onChange={e => setFormItem({ ...formItem, nameEn: e.target.value })} placeholder={language === 'ar' ? 'مثال: White Flour' : 'e.g. White Flour'} />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'وحدة القياس' : 'Unit of Measure'}</label>
                                    <Select
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold appearance-none"
                                        value={formItem.unit}
                                        placeholder={language === 'ar' ? 'اختر وحدة القياس...' : 'Select unit...'}
                                        onChange={e => setFormItem({ ...formItem, unit: e.target.value })}
                                    >
                                        <option value="kg">{language === 'ar' ? 'كيلوجرام (KG)' : 'Kilogram (KG)'}</option>
                                        <option value="g">{language === 'ar' ? 'جرام (G)' : 'Gram (G)'}</option>
                                        <option value="l">{language === 'ar' ? 'لتر (L)' : 'Liter (L)'}</option>
                                        <option value="ml">{language === 'ar' ? 'ملليلتر (ML)' : 'Milliliter (ML)'}</option>
                                        <option value="piece">{language === 'ar' ? 'قطعة (Piece)' : 'Piece'}</option>
                                        <option value="box">{language === 'ar' ? 'كرتونة (Box)' : 'Box'}</option>
                                        <option value="sack">{language === 'ar' ? 'شوال (Sack)' : 'Sack'}</option>
                                    </Select>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'حد التنبيه (Low Stock Alert)' : 'Low Stock Alert'}</label>
                                    <Input type="number" value={formItem.minLevel} placeholder="0" onChange={e => setFormItem({ ...formItem, minLevel: Number(e.target.value) })} />
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'تكلفة الوحدة الواحدة' : 'Unit Cost'}</label>
                                <Input type="number" disabled={isEdit} value={formItem.costPerUnit} placeholder="0.00" onChange={e => setFormItem({ ...formItem, costPerUnit: Number(e.target.value) })} />
                            </div>

                            {!isEdit && (
                                <div className="p-4 bg-background/50 rounded-2xl border border-cardAccent">
                                    <h4 className="text-xs font-black text-secondary mb-4 flex items-center gap-2"><WarehouseIcon size={14} /> {language === 'ar' ? 'رصيد المخزون الافتتاحي' : 'Opening Stock Balance'}</h4>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {warehouses.map(w => (
                                            <div key={w.id} className="space-y-1">
                                                <label className="text-xs font-bold text-secondary">{w.name}</label>
                                                <Input
                                                    type="number"
                                                    placeholder="0"
                                                    className="text-center font-bold"
                                                    onChange={e => setFormItem({
                                                        ...formItem,
                                                        warehouseQuantities: {
                                                            ...formItem.warehouseQuantities,
                                                            [w.id]: Number(e.target.value)
                                                        }
                                                    })}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Button fullWidth size="lg" onClick={handleSave}>{isEdit ? (language === 'ar' ? 'حفظ التغييرات' : 'Save Changes') : (language === 'ar' ? 'إضافة المادة' : 'Add Material')}</Button>
                    </Modal.Footer>
                </Modal>
            )}

            {showTransferModal && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-2xl shadow-2xl p-4 sm:p-6 animate-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-5">
                            <h3 className="text-xl sm:text-xl font-black text-textPrimary flex items-center gap-4">
                                <ArrowRightLeft className="text-primary" size={32} /> {language === 'ar' ? 'نقل مخزون بين المواقع' : 'Transfer Stock Between Locations'}
                            </h3>
                            <button onClick={resetTransferModal} className="text-secondary hover:text-textPrimary transition-colors"><XCircle size={22} /></button>
                        </div>

                        <div className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="space-y-3">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-3">{language === 'ar' ? 'المادة الخام' : 'Raw Material'}</label>
                                    <Select value={transferData.itemId} placeholder={language === 'ar' ? 'اختر المادة...' : 'Select material...'} className="w-full px-3.5 py-2.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-black outline-none focus:border-primary/50" onChange={e => setTransferData({ ...transferData, itemId: e.target.value })}>
                                        <option value="">{language === 'ar' ? 'اختر المادة...' : 'Select material...'}</option>
                                        {inventory.map(i => <option key={i.id} value={i.id}>{language === 'ar' ? i.nameAr : i.nameEn}</option>)}
                                    </Select>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-3">{language === 'ar' ? 'الكمية' : 'Quantity'}</label>
                                    <Input type="number" value={transferData.quantity || ''} placeholder="0.00" className="p-3 h-auto text-xl font-black" onChange={e => setTransferData({ ...transferData, quantity: Number(e.target.value) })} />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-3">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-3">{language === 'ar' ? 'من موقع' : 'From Location'}</label>
                                    <Select value={transferData.fromId} placeholder={language === 'ar' ? 'اختر موقع المصدر...' : 'Select source...'} className="w-full px-3.5 py-2.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-black outline-none focus:border-primary/50" onChange={e => setTransferData({ ...transferData, fromId: e.target.value })}>
                                        <option value="">{language === 'ar' ? 'المصدر' : 'Source'}</option>
                                        {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                                    </Select>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-3">{language === 'ar' ? 'إلى موقع' : 'To Location'}</label>
                                    <Select value={transferData.toId} placeholder={language === 'ar' ? 'اختر موقع الوجهة...' : 'Select destination...'} className="w-full px-3.5 py-2.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-black outline-none focus:border-primary/50" onChange={e => setTransferData({ ...transferData, toId: e.target.value })}>
                                        <option value="">{language === 'ar' ? 'الوجهة' : 'Destination'}</option>
                                        {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                                    </Select>
                                </div>
                            </div>

                            <Button fullWidth size="lg" onClick={handleTransfer} className="py-3 text-xl">{language === 'ar' ? 'تأكيد عملية النقل' : 'Confirm Transfer'}</Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Inventory;

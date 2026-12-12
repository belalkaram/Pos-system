// المبيعات المتنقلة - جرد السيارات
// متابعة مخزون كل سيارة

import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToastStore } from '../../store/toastStore';
import { vehicleWarehouseId, isVehicleWarehouse } from '../../services/mobileSales';
import {
    Package, Search, Car, Plus, XCircle, Minus,
    TrendingUp, AlertTriangle
} from 'lucide-react';
import { Select } from '../../components/ui/fields';

const VehicleInventoryPage: React.FC = () => {
    const { inventory, settings, warehouses, transferStock } = useData();
    const { language } = useLanguage();
    const { addToast } = useToastStore();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const vehicles = useMemo(() => {
        const saved = localStorage.getItem('mobile_sales_vehicles');
        return saved ? JSON.parse(saved) : [];
    }, []);

    const [selectedVehicle, setSelectedVehicle] = useState<string>('');
    const [showModal, setShowModal] = useState(false);
    const [formData, setFormData] = useState({ itemId: '', quantity: 0 });

    // van stock is real warehouse stock: loading = a stock transfer from the main warehouse (journal-neutral, auditable)
    const mainWarehouse = (settings as any).salesWarehouseId || warehouses.find(w => !isVehicleWarehouse(w.id))?.id || '';
    const vehicleItems = (vehicleId: string) => {
        const wh = vehicleWarehouseId(vehicleId);
        return inventory
            .filter(i => (i.warehouseQuantities?.[wh] ?? 0) > 0)
            .map(i => ({ itemId: i.id, itemName: i.nameAr, quantity: i.warehouseQuantities[wh], unit: i.unit }));
    };
    const currentItems = selectedVehicle ? vehicleItems(selectedVehicle) : [];
    const currentVehicleInventory = selectedVehicle ? { items: currentItems } : undefined;

    const addItemToVehicle = () => {
        if (!selectedVehicle || !formData.itemId || formData.quantity <= 0) {
            addToast(language === 'ar' ? 'يرجى اختيار الصنف والكمية' : 'Please select item and quantity', 'error');
            return;
        }
        if (!warehouses.some(w => w.id === vehicleWarehouseId(selectedVehicle))) {
            addToast('مخزن السيارة غير موجود — أعد حفظ السيارة من صفحة السيارات', 'error');
            return;
        }
        const r = transferStock(formData.itemId, mainWarehouse, vehicleWarehouseId(selectedVehicle), formData.quantity, 'تحميل سيارة');
        if (r && !r.ok) { addToast(r.message || 'تعذر التحميل', 'error'); return; }
        setShowModal(false);
        setFormData({ itemId: '', quantity: 0 });
    };

    // "remove" returns the whole quantity of that item to the main warehouse
    const removeItem = (itemId: string) => {
        const it = currentItems.find(i => i.itemId === itemId);
        if (!it || !selectedVehicle) return;
        const r = transferStock(itemId, vehicleWarehouseId(selectedVehicle), mainWarehouse, it.quantity, 'إرجاع من السيارة');
        if (r && !r.ok) addToast(r.message || 'تعذر الإرجاع', 'error');
    };

    const stats = useMemo(() => {
        const rows = vehicles.flatMap((v: any) => inventory.filter(i => (i.warehouseQuantities?.[vehicleWarehouseId(v.id)] ?? 0) > 0)
            .map(i => i.warehouseQuantities[vehicleWarehouseId(v.id)]));
        const withStock = vehicles.filter((v: any) => inventory.some(i => (i.warehouseQuantities?.[vehicleWarehouseId(v.id)] ?? 0) > 0)).length;
        return { totalItems: rows.length, totalQuantity: rows.reduce((a: number, b: number) => a + b, 0), vehiclesWithStock: withStock };
    }, [vehicles, inventory]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'جرد السيارات' : 'Vehicle Inventory'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'متابعة مخزون كل سيارة' : 'Track inventory per vehicle'}
                    </p>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary min-w-[200px]"
                        value={selectedVehicle}
                        onChange={(e) => setSelectedVehicle(e.target.value)}
                    >
                        <option value="">{language === 'ar' ? 'اختر السيارة...' : 'Select Vehicle...'}</option>
                        {vehicles.map((v: any) => (
                            <option key={v.id} value={v.id}>{v.plateNumber} - {v.model}</option>
                        ))}
                    </Select>

                    {selectedVehicle && (
                        <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                            <Plus size={20} />
                            {language === 'ar' ? 'إضافة صنف' : 'Add Item'}
                        </button>
                    )}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Car className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'سيارات بمخزون' : 'Vehicles w/ Stock'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.vehiclesWithStock}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <Package className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'أنواع الأصناف' : 'Item Types'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.totalItems}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الكميات' : 'Total Qty'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.totalQuantity}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Vehicle Inventory */}
            {selectedVehicle ? (
                <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                    <div className="p-4 border-b border-cardAccent bg-background/30 flex justify-between items-center">
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                                <Car className="text-primary" size={24} />
                            </div>
                            <div>
                                <h3 className="font-black text-textPrimary text-lg">
                                    {vehicles.find((v: any) => v.id === selectedVehicle)?.plateNumber}
                                </h3>
                                <p className="text-secondary text-sm">
                                    {currentVehicleInventory?.items.length || 0} {language === 'ar' ? 'أصناف' : 'items'}
                                </p>
                            </div>
                        </div>
                    </div>
                    <table className="w-full">
                        <thead>
                            <tr className="border-b border-cardAccent bg-background/50">
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الصنف' : 'Item'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الكمية' : 'Qty'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الوحدة' : 'Unit'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إزالة' : 'Remove'}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(!currentVehicleInventory || currentVehicleInventory.items.length === 0) ? (
                                <tr>
                                    <td colSpan={4} className="p-4 sm:p-6 text-center">
                                        <Package size={48} className="mx-auto text-secondary/30 mb-4" />
                                        <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد أصناف في هذه السيارة' : 'No items in this vehicle'}</p>
                                    </td>
                                </tr>
                            ) : (
                                currentVehicleInventory.items.map(item => (
                                    <tr key={item.itemId} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                        <td className="p-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-xl bg-accentBlue/10 flex items-center justify-center">
                                                    <Package className="text-accentBlue" size={18} />
                                                </div>
                                                <span className="font-black text-textPrimary">{item.itemName}</span>
                                            </div>
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className={`font-black text-lg ${item.quantity < 10 ? 'text-red-500' : 'text-accentGreen'}`}>
                                                {item.quantity}
                                            </span>
                                        </td>
                                        <td className="p-3 text-center"><span className="text-secondary font-bold">{item.unit}</span></td>
                                        <td className="p-3 text-center">
                                            <button
                                                onClick={() => removeItem(item.itemId)}
                                                className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"
                                            >
                                                <Minus size={14} />
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="bg-surface rounded-3xl border border-cardAccent p-4 sm:p-6 text-center">
                    <Car size={64} className="mx-auto text-secondary/30 mb-4" />
                    <p className="text-secondary font-bold text-lg">{language === 'ar' ? 'اختر سيارة لعرض المخزون' : 'Select a vehicle to view inventory'}</p>
                </div>
            )}

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {language === 'ar' ? 'إضافة صنف للسيارة' : 'Add Item to Vehicle'}
                            </h3>
                            <button onClick={() => setShowModal(false)} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الصنف' : 'Item'} *
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.itemId}
                                    placeholder={language === 'ar' ? 'اختر الصنف...' : 'Select Item...'}
                                    onChange={e => setFormData({ ...formData, itemId: e.target.value })}
                                >
                                    <option value="">{language === 'ar' ? 'اختر الصنف...' : 'Select Item...'}</option>
                                    {inventory.map(item => (
                                        <option key={item.id} value={item.id}>{item.nameAr} (المتاح: {item.warehouseQuantities?.[mainWarehouse] ?? 0})</option>
                                    ))}
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الكمية' : 'Quantity'} *
                                </label>
                                <input
                                    type="number"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold text-xl focus:border-primary outline-none"
                                    value={formData.quantity || ''}
                                    onChange={e => setFormData({ ...formData, quantity: Number(e.target.value) })}
                                    placeholder="0"
                                    min={1}
                                />
                            </div>

                            <button
                                onClick={addItemToVehicle}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {language === 'ar' ? 'إضافة للسيارة' : 'Add to Vehicle'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default VehicleInventoryPage;

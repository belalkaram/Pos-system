// المبيعات المتنقلة - جرد السيارات
// متابعة مخزون كل سيارة

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToastStore } from '../../store/toastStore';
import { vehicleWarehouseId, isVehicleWarehouse } from '../../services/mobileSales';
import {
    Package, Car, Plus, XCircle, RotateCcw,
    TrendingUp
} from 'lucide-react';
import { Select, NumberInput } from '../../components/ui/fields';

const VehicleInventoryPage: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { inventory, settings, warehouses, transferStock } = useData();
    const { language } = useLanguage();
    const { addToast } = useToastStore();

    const vehicles = useMemo(() => {
        const saved = localStorage.getItem('mobile_sales_vehicles');
        return saved ? JSON.parse(saved) : [];
    }, []);

    const [selectedVehicle, setSelectedVehicle] = useState<string>('');
    const [showModal, setShowModal] = useState(false);
    const [formData, setFormData] = useState({ itemId: '', quantity: 0 });
    const [returnTarget, setReturnTarget] = useState<{ itemId: string; itemName: string; maxQty: number; unit: string } | null>(null);
    const [returnQty, setReturnQty] = useState<number>(0);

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
        if (!mainWarehouse) {
            addToast(language === 'ar' ? 'المخزن الرئيسي غير محدد' : 'Main warehouse not configured', 'error');
            return;
        }
        if (!warehouses.some(w => w.id === vehicleWarehouseId(selectedVehicle))) {
            addToast(language === 'ar' ? 'مخزن السيارة غير موجود — أعد حفظ السيارة من صفحة السيارات' : 'Vehicle warehouse not found — re-save the vehicle from the Vehicles page', 'error');
            return;
        }
        const r = transferStock(formData.itemId, mainWarehouse, vehicleWarehouseId(selectedVehicle), formData.quantity, language === 'ar' ? 'تحميل سيارة' : 'Vehicle Load');
        if (r && !r.ok) { addToast(r.message || (language === 'ar' ? 'تعذر التحميل' : 'Failed to load'), 'error'); return; }
        setShowModal(false);
        setFormData({ itemId: '', quantity: 0 });
    };

    const openReturnModal = (item: { itemId: string; itemName: string; quantity: number; unit: string }) => {
        setReturnTarget({ itemId: item.itemId, itemName: item.itemName, maxQty: item.quantity, unit: item.unit });
        setReturnQty(item.quantity);
    };

    const confirmReturnToMain = () => {
        if (!returnTarget || !selectedVehicle) return;
        if (!mainWarehouse) {
            addToast(language === 'ar' ? 'المخزن الرئيسي غير محدد' : 'Main warehouse not configured', 'error');
            return;
        }
        if (returnQty <= 0 || returnQty > returnTarget.maxQty) {
            addToast(language === 'ar' ? 'الكمية المرتجعة غير صالحة' : 'Invalid return quantity', 'error');
            return;
        }
        const r = transferStock(returnTarget.itemId, vehicleWarehouseId(selectedVehicle), mainWarehouse, returnQty, language === 'ar' ? 'إرجاع للمخزن الرئيسي' : 'Return to Main Warehouse');
        if (r && !r.ok) { addToast(r.message || (language === 'ar' ? 'تعذر الإرجاع للمخزن الرئيسي' : 'Failed to return to main warehouse'), 'error'); return; }
        addToast(language === 'ar' ? 'تم إرجاع الكمية للمخزن الرئيسي' : 'Returned to main warehouse', 'success');
        setReturnTarget(null);
        setReturnQty(0);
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
                        (allowed('vehicle_inventory', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                            <Plus size={20} />
                            {language === 'ar' ? 'إضافة صنف' : 'Add Item'}
                        </button>)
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
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إرجاع للمخزن الرئيسي' : 'Return to Main Warehouse'}</th>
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
                                            {allowed('vehicle_inventory', 'update') && <button
                                                onClick={() => openReturnModal(item)}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-accentBlue/10 text-accentBlue rounded-xl hover:bg-accentBlue hover:text-white transition-all font-bold text-xs"
                                            >
                                                <RotateCcw size={14} />
                                                {language === 'ar' ? 'إرجاع للمخزن الرئيسي' : 'Return to Main'}
                                            </button>}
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

            {/* Add to Vehicle Modal */}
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
                                <NumberInput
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

            {/* Return to Main Warehouse Modal */}
            {returnTarget && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-md shadow-2xl p-4 sm:p-6 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-lg font-black text-textPrimary">
                                {language === 'ar' ? 'إرجاع للمخزن الرئيسي' : 'Return to Main Warehouse'}
                            </h3>
                            <button onClick={() => setReturnTarget(null)} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-4">
                            <div className="p-3 bg-background rounded-2xl border border-cardAccent">
                                <p className="font-black text-textPrimary">{returnTarget.itemName}</p>
                                <p className="text-xs text-secondary font-bold mt-1">
                                    {language === 'ar' ? 'المتاح بالسيارة:' : 'Available in vehicle:'} {returnTarget.maxQty} {returnTarget.unit}
                                </p>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الكمية المرتجعة' : 'Return Quantity'}
                                </label>
                                <NumberInput placeholder={language === 'ar' ? "0" : "0"}
                                    type="number"
                                    min={0.001}
                                    max={returnTarget.maxQty}
                                    step="any"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold text-xl focus:border-primary outline-none"
                                    value={returnQty || ''}
                                    onChange={e => setReturnQty(Number(e.target.value))}
                                />
                            </div>

                            <button
                                onClick={confirmReturnToMain}
                                className="w-full bg-accentBlue text-white py-3 rounded-2xl font-black text-sm hover:opacity-90 transition-opacity"
                            >
                                {language === 'ar' ? 'تأكيد الإرجاع للمخزن الرئيسي' : 'Confirm Return to Main Warehouse'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default VehicleInventoryPage;

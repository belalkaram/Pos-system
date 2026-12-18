// المبيعات المتنقلة - العمليات
// متابعة عمليات البيع والتوصيل

import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { usePermissions } from '../../security/usePermissions';
import { useLanguage } from '../../context/LanguageContext';
import { useToastStore } from '../../store/toastStore';
import { buildVehicleOrder, vehicleWarehouseId } from '../../services/mobileSales';
import { formatOrderDisplayNumber, newOrderId } from '../../services/numbering';
import { getActiveDeviceCode } from '../../services/device';
import {
    ShoppingCart, Search, Car, User,
    CheckCircle, Clock, XCircle, DollarSign, Plus
} from 'lucide-react';
import { Select, DateInput, NumberInput } from '../../components/ui/fields';

interface SalesOperation {
    id: string;
    vehicleId: string;
    vehiclePlate: string;
    driverName: string;
    customerId: string;
    customerName: string;
    routeId?: string;
    routeName?: string;
    priceListId?: string;
    items: { name: string; qty: number; price: number }[];
    lines?: { itemId: string; qty: number }[];
    paymentMethod?: 'cash' | 'credit';
    orderId?: string;
    total: number;
    status: 'pending' | 'delivered' | 'cancelled';
    date: string;
    notes?: string;
}

const Operations: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { customers, settings, menuItems, addVehicleSale, updateOrderStatus, nextOrderNumber } = useData();
    const { addToast } = useToastStore();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [operations, setOperations] = useState<SalesOperation[]>(() => {
        const saved = localStorage.getItem('mobile_sales_operations');
        return saved ? JSON.parse(saved) : [];
    });

    const [searchQuery, setSearchQuery] = useState('');
    const [filterStatus, setFilterStatus] = useState<string>('all');
    const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);

    const saveOperations = (data: SalesOperation[]) => {
        localStorage.setItem('mobile_sales_operations', JSON.stringify(data));
        setOperations(data);
    };

    const filteredOperations = operations.filter(o => {
        const matchesSearch = o.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
            o.vehiclePlate.includes(searchQuery) ||
            (o.routeName || '').toLowerCase().includes(searchQuery.toLowerCase());
        const matchesStatus = filterStatus === 'all' || o.status === filterStatus;
        const matchesDate = o.date === selectedDate;
        return matchesSearch && matchesStatus && matchesDate;
    });

    const vehicles: any[] = useMemo(() => JSON.parse(localStorage.getItem('mobile_sales_vehicles') || '[]'), []);
    const salesRoutes: any[] = useMemo(() => JSON.parse(localStorage.getItem('sales_routes') || '[]'), []);
    const priceLists: any[] = useMemo(() => JSON.parse(localStorage.getItem('price_lists') || '[]'), []);

    const [showModal, setShowModal] = useState(false);
    const [cancelTarget, setCancelTarget] = useState<SalesOperation | null>(null);
    const [cancelReason, setCancelReason] = useState('');
    const [form, setForm] = useState({
        vehicleId: '',
        routeId: '',
        customerId: '',
        priceListId: '',
        paymentMethod: 'cash' as 'cash' | 'credit',
        lines: [{ itemId: '', qty: 1 }]
    });

    const perms = usePermissions();
    const canCustomerPricing = perms.hasCapability('pos.customer_pricing');
    const pricingCtx = (customerId?: string, priceListId?: string) => ({
        customerId,
        priceListId: priceListId || undefined,
        customerPrices: JSON.parse(localStorage.getItem('customer_prices') || '[]'),
        priceLists,
        customerDiscounts: JSON.parse(localStorage.getItem('customer_discounts') || '[]'),
        features: {
            priceLists: perms.hasPage('basic-data.price-lists'),
            customerPricing: canCustomerPricing && perms.hasPage('customers.pricing'),
            customerDiscounts: canCustomerPricing && perms.hasPage('customers.discounts'),
        },
    });

    const estimate = (customerId: string | undefined, lines: { itemId: string; qty: number }[], method: 'cash' | 'credit', priceListId?: string) =>
        buildVehicleOrder({ id: 'x', lines, menuItems, settings, customerId, method, pricing: pricingCtx(customerId, priceListId), now: new Date().toISOString() });

    const handleCreate = () => {
        const v = vehicles.find(x => x.id === form.vehicleId);
        const c = customers.find(x => x.id === form.customerId);
        const route = salesRoutes.find(r => r.id === form.routeId);
        const lines = form.lines.filter(l => l.itemId && l.qty > 0);
        if (!v) { addToast(language === 'ar' ? 'اختر السيارة' : 'Select a vehicle', 'error'); return; }
        if (form.paymentMethod === 'credit' && !c) { addToast(language === 'ar' ? 'البيع الآجل يتطلب عميلاً' : 'Credit sale requires a customer', 'error'); return; }
        const est = estimate(c?.id, lines, form.paymentMethod, form.priceListId);
        if (!est.ok) { addToast((est as { message: string }).message, 'error'); return; }
        saveOperations([...operations, {
            id: Date.now().toString(),
            vehicleId: v.id,
            vehiclePlate: v.plateNumber,
            driverName: v.driverName || '',
            customerId: c?.id || '',
            customerName: c?.name || (language === 'ar' ? 'عميل نقدي' : 'Cash Customer'),
            routeId: route?.id || undefined,
            routeName: route?.name || undefined,
            priceListId: form.priceListId || undefined,
            items: est.order.items.map(i => ({ name: i.nameAr, qty: i.quantity, price: i.totalItemPrice })),
            lines,
            paymentMethod: form.paymentMethod,
            total: est.order.total,
            status: 'pending',
            date: selectedDate,
        }]);
        setShowModal(false);
        setForm({ vehicleId: '', routeId: '', customerId: '', priceListId: '', paymentMethod: 'cash', lines: [{ itemId: '', qty: 1 }] });
    };

    const updateStatus = (id: string, status: SalesOperation['status']) => {
        const op = operations.find(o => o.id === id);
        if (!op) return;
        if (status === 'delivered') {
            // delivery = a real sale from the van's own stock (inventory, VAT, revenue, COGS, customer balance)
            const b = buildVehicleOrder({
                id: newOrderId(),
                orderNumber: formatOrderDisplayNumber(nextOrderNumber, getActiveDeviceCode()),
                lines: op.lines || [],
                menuItems,
                settings,
                customerId: op.customerId || undefined,
                method: op.paymentMethod || 'cash',
                pricing: pricingCtx(op.customerId || undefined, op.priceListId),
                now: new Date().toISOString(),
                by: { name: op.driverName || (language === 'ar' ? 'مندوب' : 'Driver'), role: 'driver' }, // attributes the sale to the driver for commissions
            });
            if (!b.ok) { addToast((b as { message: string }).message, 'error'); return; }
            const r = addVehicleSale(b.order, vehicleWarehouseId(op.vehicleId));
            if (r && !r.ok) { addToast(r.message || (language === 'ar' ? 'تعذر تسجيل البيع — تحقق من مخزون السيارة' : 'Failed to record sale — check vehicle stock'), 'error'); return; }
            saveOperations(operations.map(o => o.id === id ? { ...o, status, orderId: b.order.id, total: b.order.total } : o));
            return;
        }
        if (status === 'cancelled') {
            if (op.status === 'delivered') {
                setCancelTarget(op);
                setCancelReason('');
                return;
            }
            saveOperations(operations.map(o => o.id === id ? { ...o, status } : o));
        }
    };

    const confirmCancelDelivered = () => {
        if (!cancelTarget) return;
        const reason = cancelReason.trim();
        if (!reason) {
            addToast(language === 'ar' ? 'يرجى إدخال سبب الإلغاء' : 'Cancellation reason is required', 'error');
            return;
        }
        if (cancelTarget.orderId) {
            const res = updateOrderStatus(cancelTarget.orderId, 'cancelled', reason);
            if (!res.ok) {
                addToast(res.message || (language === 'ar' ? 'تعذر إلغاء العملية' : 'Could not cancel operation'), 'error');
                return;
            }
        }
        saveOperations(operations.map(o => o.id === cancelTarget.id ? { ...o, status: 'cancelled', notes: reason } : o));
        setCancelTarget(null);
        setCancelReason('');
    };

    const getStatusColor = (status: SalesOperation['status']) => {
        switch (status) {
            case 'pending': return 'bg-primary/10 text-primary';
            case 'delivered': return 'bg-accentGreen/10 text-accentGreen';
            case 'cancelled': return 'bg-red-500/10 text-red-500';
            default: return 'bg-secondary/10 text-secondary';
        }
    };

    const getStatusName = (status: SalesOperation['status']) => {
        const names = {
            pending: language === 'ar' ? 'قيد التوصيل' : 'Pending',
            delivered: language === 'ar' ? 'تم التسليم' : 'Delivered',
            cancelled: language === 'ar' ? 'ملغي' : 'Cancelled'
        };
        return names[status];
    };

    const stats = useMemo(() => ({
        total: filteredOperations.length,
        pending: filteredOperations.filter(o => o.status === 'pending').length,
        delivered: filteredOperations.filter(o => o.status === 'delivered').length,
        totalSales: filteredOperations.filter(o => o.status === 'delivered').reduce((sum, o) => sum + o.total, 0)
    }), [filteredOperations]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'العمليات' : 'Operations'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'متابعة عمليات البيع والتوصيل' : 'Track sales and delivery operations'}
                    </p>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                    {allowed('mobile_operations', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{language === 'ar' ? 'عملية جديدة' : 'New'}</button>}
                    <div className="relative">
                        <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                        <input
                            type="text"
                            placeholder={language === 'ar' ? 'بحث...' : 'Search...'}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary placeholder:text-secondary/50 w-48"
                        />
                    </div>

                    <DateInput
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    />

                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value)}
                    >
                        <option value="all">{language === 'ar' ? 'الكل' : 'All'}</option>
                        <option value="pending">{language === 'ar' ? 'قيد التوصيل' : 'Pending'}</option>
                        <option value="delivered">{language === 'ar' ? 'تم التسليم' : 'Delivered'}</option>
                        <option value="cancelled">{language === 'ar' ? 'ملغي' : 'Cancelled'}</option>
                    </Select>
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <ShoppingCart className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي العمليات' : 'Total'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.total}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Clock className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'قيد التوصيل' : 'Pending'}</p>
                            <p className="text-xl font-black text-primary">{stats.pending}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <CheckCircle className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'تم التسليم' : 'Delivered'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.delivered}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المبيعات' : 'Total Sales'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.totalSales.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Operations Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-x-auto">
                <table className="w-full min-w-[640px]">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'السيارة' : 'Vehicle'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'العميل' : 'Customer'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الأصناف' : 'Items'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredOperations.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="p-4 sm:p-6 text-center">
                                    <ShoppingCart size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد عمليات لهذا اليوم' : 'No operations for this day'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredOperations.map(op => (
                                <tr key={op.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                    <td className="p-3">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                                                <Car className="text-primary" size={18} />
                                            </div>
                                            <div>
                                                <span className="font-black text-textPrimary block">{op.vehiclePlate}</span>
                                                <span className="text-xs text-secondary">{op.driverName}{op.routeName ? ` • ${op.routeName}` : ''}</span>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="p-3">
                                        <div className="flex items-center gap-2">
                                            <User size={14} className="text-secondary" />
                                            <span className="font-bold text-textPrimary">{op.customerName}</span>
                                        </div>
                                    </td>
                                    <td className="p-3 text-center"><span className="font-black text-textPrimary">{op.items.length}</span></td>
                                    <td className="p-3"><span className="font-black text-primary">{op.total.toLocaleString()} {currency}</span></td>
                                    <td className="p-3 text-center">
                                        <span className={`px-3 py-1 rounded-lg text-xs font-black ${getStatusColor(op.status)}`}>
                                            {getStatusName(op.status)}
                                        </span>
                                    </td>
                                    <td className="p-3">
                                        <div className="flex justify-center gap-2">
                                            {op.status === 'pending' && (
                                                <>
                                                    {allowed('mobile_operations', 'update') && <button
                                                        onClick={() => updateStatus(op.id, 'delivered')}
                                                        className="p-2 bg-accentGreen/10 text-accentGreen rounded-lg hover:bg-accentGreen hover:text-white transition-all"
                                                        title={language === 'ar' ? 'تم التسليم' : 'Delivered'}
                                                    >
                                                        <CheckCircle size={14} />
                                                    </button>}
                                                    {allowed('mobile_operations', 'void') && <button
                                                        onClick={() => updateStatus(op.id, 'cancelled')}
                                                        className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"
                                                        title={language === 'ar' ? 'إلغاء' : 'Cancel'}
                                                    >
                                                        <XCircle size={14} />
                                                    </button>}
                                                </>
                                            )}
                                            {op.status === 'delivered' && (
                                                (allowed('mobile_operations', 'void') && <button
                                                    onClick={() => updateStatus(op.id, 'cancelled')}
                                                    className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"
                                                    title={language === 'ar' ? 'إلغاء العملية المسلمة' : 'Cancel delivered operation'}
                                                >
                                                    <XCircle size={14} />
                                                </button>)
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>

            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 max-h-[90vh] overflow-y-auto">
                        <div className="flex justify-between items-center mb-4"><h3 className="text-xl font-black text-textPrimary">{language === 'ar' ? 'عملية بيع جديدة' : 'New operation'}</h3><button onClick={() => setShowModal(false)} className="text-secondary"><XCircle size={22} /></button></div>
                        <div className="space-y-4">
                            <Select aria-label={language === 'ar' ? 'السيارة' : 'Vehicle'} placeholder={language === 'ar' ? 'اختر السيارة...' : 'Select vehicle...'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={form.vehicleId} onChange={e => setForm({ ...form, vehicleId: e.target.value })}>
                                <option value="">{language === 'ar' ? 'اختر السيارة...' : 'Select vehicle...'}</option>
                                {vehicles.map(v => <option key={v.id} value={v.id}>{v.plateNumber} - {v.model}</option>)}
                            </Select>
                            {salesRoutes.length > 0 && (
                                <Select
                                    aria-label={language === 'ar' ? 'خط السير' : 'Route'}
                                    placeholder={language === 'ar' ? 'خط السير (اختياري)...' : 'Route (optional)...'}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                    value={form.routeId}
                                    onChange={e => {
                                        const route = salesRoutes.find(r => r.id === e.target.value);
                                        setForm({
                                            ...form,
                                            routeId: e.target.value,
                                            vehicleId: (!form.vehicleId && route?.vehicleId) ? route.vehicleId : form.vehicleId
                                        });
                                    }}
                                >
                                    <option value="">{language === 'ar' ? 'بدون خط سير' : 'No Route'}</option>
                                    {salesRoutes
                                        .filter((r: any) => !form.vehicleId || !r.vehicleId || r.vehicleId === form.vehicleId)
                                        .map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
                                </Select>
                            )}
                            <Select aria-label={language === 'ar' ? 'العميل' : 'Customer'} placeholder={language === 'ar' ? 'اختر العميل (أو عميل نقدي)...' : 'Select customer (or cash)...'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={form.customerId} onChange={e => setForm({ ...form, customerId: e.target.value })}>
                                <option value="">{language === 'ar' ? 'عميل نقدي' : 'Cash Customer'}</option>
                                {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </Select>
                            {priceLists.length > 0 && (
                                <Select aria-label={language === 'ar' ? 'قائمة الأسعار' : 'Price List'} placeholder={language === 'ar' ? 'قائمة الأسعار (اختياري)...' : 'Price list (optional)...'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={form.priceListId} onChange={e => setForm({ ...form, priceListId: e.target.value })}>
                                    <option value="">{language === 'ar' ? 'السعر الافتراضي' : 'Default Pricing'}</option>
                                    {priceLists.filter((pl: any) => pl.isActive !== false).map((pl: any) => (
                                        <option key={pl.id} value={pl.id}>{pl.name}</option>
                                    ))}
                                </Select>
                            )}
                            <div className="flex gap-3">
                                <button onClick={() => setForm({ ...form, paymentMethod: 'cash' })} className={`flex-1 py-2.5 rounded-xl font-black ${form.paymentMethod === 'cash' ? 'bg-accentGreen text-white' : 'bg-background border border-cardAccent text-secondary'}`}>{language === 'ar' ? 'نقدي' : 'Cash'}</button>
                                <button onClick={() => setForm({ ...form, paymentMethod: 'credit' })} className={`flex-1 py-2.5 rounded-xl font-black ${form.paymentMethod === 'credit' ? 'bg-primary text-background' : 'bg-background border border-cardAccent text-secondary'}`}>{language === 'ar' ? 'آجل' : 'Credit'}</button>
                            </div>
                            {form.lines.map((l, i) => (
                                <div key={i} className="flex gap-2">
                                    <Select aria-label={language === 'ar' ? 'الصنف' : 'Item'} placeholder={language === 'ar' ? 'اختر الصنف...' : 'Select item...'} className="flex-1 px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold" value={l.itemId} onChange={e => setForm({ ...form, lines: form.lines.map((x, j) => j === i ? { ...x, itemId: e.target.value } : x) })}>
                                        <option value="">{language === 'ar' ? 'الصنف...' : 'Item...'}</option>
                                        {menuItems.map(m => <option key={m.id} value={m.id}>{language === 'ar' ? m.nameAr : (m.nameEn || m.nameAr)}</option>)}
                                    </Select>
                                    <NumberInput aria-label={language === 'ar' ? 'الكمية' : 'Quantity'} placeholder="1" type="number" min={1} className="w-24 px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold" value={l.qty} onChange={e => setForm({ ...form, lines: form.lines.map((x, j) => j === i ? { ...x, qty: Number(e.target.value) } : x) })} />
                                    {form.lines.length > 1 && <button onClick={() => setForm({ ...form, lines: form.lines.filter((_, j) => j !== i) })} className="text-red-500 px-1"><XCircle size={20} /></button>}
                                </div>
                            ))}
                            <button onClick={() => setForm({ ...form, lines: [...form.lines, { itemId: '', qty: 1 }] })} className="text-primary font-black text-sm">{language === 'ar' ? '+ صنف آخر' : '+ Add Item'}</button>
                            {(() => { const e = estimate(form.customerId || undefined, form.lines.filter(l => l.itemId && l.qty > 0), form.paymentMethod, form.priceListId); return e.ok ? <p className="text-center font-black text-primary">{language === 'ar' ? 'الإجمالي' : 'Total'}: {e.order.total.toLocaleString()} {currency}</p> : null; })()}
                            <button onClick={handleCreate} className="w-full bg-primary text-background py-2.5 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'حفظ العملية' : 'Save Operation'}</button>
                        </div>
                    </div>
                </div>
            )}

            {cancelTarget && (
                <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-md shadow-2xl p-4 sm:p-6">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-lg font-black text-textPrimary">
                                {language === 'ar' ? 'إلغاء عملية مسلمة' : 'Cancel Delivered Operation'}
                            </h3>
                            <button onClick={() => setCancelTarget(null)} className="text-secondary"><XCircle size={22} /></button>
                        </div>
                        <div className="space-y-4">
                            <p className="text-sm text-secondary font-bold">
                                {language === 'ar'
                                    ? `سيتم إلغاء الفاتورة المرتبطة بالعملية (${cancelTarget.customerName}) وإرجاع المخزون للسيارة.`
                                    : `This will cancel the associated sale order for ${cancelTarget.customerName} and restore vehicle stock.`}
                            </p>
                            <input
                                type="text"
                                className="w-full px-3 py-2.5 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                value={cancelReason}
                                onChange={e => setCancelReason(e.target.value)}
                                placeholder={language === 'ar' ? 'سبب الإلغاء...' : 'Cancellation reason...'}
                            />
                            <button
                                onClick={confirmCancelDelivered}
                                className="w-full bg-red-500 text-white py-2.5 rounded-2xl font-black text-sm hover:opacity-90 transition-opacity"
                            >
                                {language === 'ar' ? 'تأكيد الإلغاء' : 'Confirm Cancellation'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Operations;

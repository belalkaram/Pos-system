
import React, { useState, useMemo } from 'react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import {
    Calendar, Printer, FileDown, Eye, XCircle, Search,
    Filter, RotateCcw, ChevronDown, ChevronUp, CreditCard,
    Banknote, Utensils, Bike, ShoppingBag, CheckCircle2, X, User, FileText
} from 'lucide-react';
import { Order } from '../types';
import { ReceiptTemplate } from '../components/ReceiptTemplate';
import { Input, Button } from '../components/ui/Atoms';
import { Modal } from '../components/ui/Modal';
import { downloadXlsx, recordsToRows } from '../utils/spreadsheet';
import { printTaxInvoiceA4, printThermalReceipt } from '../utils/printService';
import { generateZatcaBase64 } from '../utils/zatca';
import { showAlert } from '../store/toastStore';
import { promptDialog } from '../store/dialogStore';
import { DateInput } from '../components/ui/fields';
import type { SaleOrder } from '../services/business';
import { fromMinor, round2, toMinor } from '../services/money';
import { usePermissions } from '../security/usePermissions';
import { AR_GREGORIAN_LOCALE } from '../utils/dateFormat';
import { DUPLICATE_PRINTED_ORDERS_KEY } from '../services/device';

const PAGE_SIZE = 25;

const Sales: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { orders, settings, updateOrderStatus, customers } = useData();
    const perms = usePermissions();
    const canVoid = perms.can('sales_invoices', 'void');
    const [reviewOrders, setReviewOrders] = useState<SaleOrder[]>(() => {
        try {
            const raw = localStorage.getItem(DUPLICATE_PRINTED_ORDERS_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
    });

    React.useEffect(() => {
        const refresh = () => {
            try {
                const raw = localStorage.getItem(DUPLICATE_PRINTED_ORDERS_KEY);
                const parsed = raw ? JSON.parse(raw) : [];
                setReviewOrders(Array.isArray(parsed) ? parsed : []);
            } catch { setReviewOrders([]); }
        };
        window.addEventListener('bridge-rejected', refresh);
        return () => window.removeEventListener('bridge-rejected', refresh);
    }, []);

    const dismissReviewOrder = (id: string) => {
        const next = reviewOrders.filter((o) => o.id !== id);
        setReviewOrders(next);
        try { localStorage.setItem(DUPLICATE_PRINTED_ORDERS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    };

    const [page, setPage] = useState(1);
    const { t, language } = useLanguage();
    const ar = language === 'ar';
    const { userRole } = useAuth();
    const currency = ar ? settings.currencyAr : settings.currencyEn;

    // Filter States
    const [showFilters, setShowFilters] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [typeFilter, setTypeFilter] = useState<string>('all');
    const [paymentFilter, setPaymentFilter] = useState<string>('all');
    const [statusFilter, setStatusFilter] = useState<string>('all');

    const [printOrder, setPrintOrder] = useState<Order | null>(null);
    const [isPreviewMode, setIsPreviewMode] = useState(false);

    // Advanced Filtering Logic
    const filteredOrders = useMemo(() => {
        return orders.filter(order => {
            const q = searchQuery.trim().toLowerCase();
            const o = order as any;
            const custName = o.customerName || (customers || []).find((c: any) => c.id === order.customerId)?.name || '';
            const haystack = [order.id, o.invoiceNumber, custName, order.performedBy?.name, ...order.items.map(i => `${i.nameAr || ''} ${i.nameEn || ''}`)].filter(Boolean).join(' ').toLowerCase();
            const matchesSearch = !q || haystack.includes(q);
            const matchesType = typeFilter === 'all' || order.type === typeFilter;
            const matchesPayment = paymentFilter === 'all' || order.paymentMethod === paymentFilter;
            const matchesStatus = statusFilter === 'all' || order.status === statusFilter;

            const orderDate = order.createdAt.split('T')[0];
            const matchesDateFrom = !dateFrom || orderDate >= dateFrom;
            const matchesDateTo = !dateTo || orderDate <= dateTo;

            return matchesSearch && matchesType && matchesPayment && matchesStatus && matchesDateFrom && matchesDateTo;
        });
    }, [orders, customers, searchQuery, typeFilter, paymentFilter, statusFilter, dateFrom, dateTo]);

    const totalPages = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
    const currentPage = Math.min(page, totalPages);
    const pagedOrders = useMemo(() => filteredOrders.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE), [filteredOrders, currentPage]);
    React.useEffect(() => { setPage(1); }, [searchQuery, typeFilter, paymentFilter, statusFilter, dateFrom, dateTo]);

    const activeOrders = useMemo(() => filteredOrders.filter(o => o.status !== 'cancelled'), [filteredOrders]);
    const totalGross = fromMinor(activeOrders.reduce((acc, o) => acc + Math.max(0, toMinor(o.total) - toMinor((o as SaleOrder).refunded?.total ?? 0)), 0));
    const totalTax = fromMinor(activeOrders.reduce((acc, o) => acc + Math.max(0, toMinor(o.tax) - toMinor((o as SaleOrder).refunded?.tax ?? 0)), 0));
    const totalNet = fromMinor(toMinor(totalGross) - toMinor(totalTax));

    const handlePrintAction = (order: Order, type: 'a4' | 'thermal' = 'thermal') => {
        const qrValue = generateZatcaBase64(
            settings.restaurantNameAr,
            settings.taxId,
            order.createdAt,
            order.total.toString(),
            order.tax.toString()
        );

        if (type === 'a4') {
            const cust = (customers || []).find(c => c.id === order.customerId);
            printTaxInvoiceA4({ order, settings, currency, language, qrValue, customer: cust ? { name: cust.name, vatNumber: cust.vatNumber, address: cust.address } : undefined });
        } else {
            printThermalReceipt({ order, settings, currency, language, qrValue });
        }
    };

    const handleViewAction = (order: Order) => {
        setPrintOrder(order);
        setIsPreviewMode(true);
    };

    // إلغاء فاتورة = حالة ملغاة بسبب + عكس المخزون والخزينة والقيد (لا حذف فعلي)
    const handleCancelOrder = async (order: Order) => {
        if (!canVoid) { showAlert(ar ? 'ليست لديك صلاحية إلغاء الفواتير' : 'You do not have permission to void invoices'); return; }
        const reason = await promptDialog(ar ? 'سبب إلغاء الفاتورة (مطلوب):' : 'Cancellation reason (required):');
        if (!reason || !reason.trim()) return;
        const res = updateOrderStatus(order.id, 'cancelled', reason.trim());
        if (!res.ok) showAlert(res.message || (ar ? 'تعذر إلغاء الفاتورة' : 'Failed to cancel invoice'));
    };

    const resetFilters = () => {
        setSearchQuery('');
        setDateFrom('');
        setDateTo('');
        setTypeFilter('all');
        setPaymentFilter('all');
        setStatusFilter('all');
    };

    // Excel Export Function
    const handleExportExcel = () => {
        const loc = language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US';
        const exportData = filteredOrders.map(order => ({
            [ar ? 'رقم الفاتورة' : 'Invoice #']: (order as any).invoiceNumber || order.id,
            [ar ? 'التاريخ' : 'Date']: new Date(order.createdAt).toLocaleDateString(loc),
            [ar ? 'الوقت' : 'Time']: new Date(order.createdAt).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }),
            [ar ? 'نوع الخدمة' : 'Order Type']: order.type === 'dine-in' ? (ar ? 'داخل المطعم' : 'Dine-in') : order.type === 'takeaway' ? (ar ? 'تيك أواي' : 'Takeaway') : (ar ? 'توصيل' : 'Delivery'),
            [ar ? 'طريقة الدفع' : 'Payment Method']: order.paymentMethod === 'cash' ? (ar ? 'نقدي' : 'Cash') : order.paymentMethod === 'card' ? (ar ? 'بطاقة' : 'Card') : (ar ? 'آجل' : 'Credit'),
            [ar ? 'الحالة' : 'Status']: order.status === 'completed' ? (ar ? 'مكتمل' : 'Completed') : order.status === 'cancelled' ? (ar ? 'ملغي' : 'Cancelled') : (ar ? 'معلق' : 'Pending'),
            [ar ? 'المجموع الفرعي' : 'Subtotal']: order.subtotal,
            [ar ? 'الضريبة' : 'Tax']: order.tax,
            [ar ? 'رسوم الخدمة' : 'Service Charge']: order.serviceCharge || 0,
            [ar ? 'الإجمالي' : 'Total']: order.total,
            [ar ? 'المسؤول' : 'Cashier']: order.performedBy?.name || (ar ? 'غير محدد' : 'Unspecified'),
            [ar ? 'عدد الأصناف' : 'Items Count']: order.items.length,
            [ar ? 'الأصناف' : 'Items']: order.items.map(i => `${ar ? (i.nameAr || i.nameEn) : (i.nameEn || i.nameAr)} x${i.quantity}`).join(' | ')
        }));

        const summaryData = [
            { [ar ? 'البيان' : 'Metric']: ar ? 'إجمالي المبيعات' : 'Total Sales', [ar ? 'القيمة' : 'Value']: totalGross },
            { [ar ? 'البيان' : 'Metric']: ar ? 'إجمالي الضريبة' : 'Total Tax', [ar ? 'القيمة' : 'Value']: totalTax },
            { [ar ? 'البيان' : 'Metric']: ar ? 'صافي المبيعات' : 'Net Sales', [ar ? 'القيمة' : 'Value']: totalNet },
            { [ar ? 'البيان' : 'Metric']: ar ? 'عدد الطلبات' : 'Orders Count', [ar ? 'القيمة' : 'Value']: filteredOrders.length },
            { [ar ? 'البيان' : 'Metric']: ar ? 'تاريخ التصدير' : 'Export Date', [ar ? 'القيمة' : 'Value']: new Date().toLocaleString(loc) }
        ];

        const timestamp = new Date().toISOString().slice(0, 10);
        void downloadXlsx(`sales_report_${timestamp}.xlsx`, [
            { name: ar ? 'المبيعات' : 'Sales', rows: recordsToRows(exportData), widths: [15, 12, 10, 15, 12, 10, 12, 10, 12, 12, 15, 12, 50] },
            { name: ar ? 'ملخص' : 'Summary', rows: recordsToRows(summaryData), widths: [20, 25] },
        ]);
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header Area */}
            <div className="flex flex-wrap gap-3 justify-between items-center no-print">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{t('salesHistory')}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">{ar ? 'تتبع وتحليل العمليات بدقة متناهية' : 'Track and analyze sales transactions'}</p>
                </div>
                <div className="flex flex-wrap gap-3">
                    <button
                        onClick={() => setShowFilters(!showFilters)}
                        className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl border transition-all font-black text-sm ${showFilters ? 'bg-primary/20 border-primary text-primary' : 'bg-surface border-cardAccent text-secondary hover:text-textPrimary'}`}
                    >
                        <Filter size={18} /> {showFilters ? (ar ? 'إخفاء الفلاتر' : 'Hide Filters') : (ar ? 'تفعيل الفلترة' : 'Show Filters')}
                    </button>
                    {userRole !== 'cashier' && (
                        (allowed('sales_invoices', 'export') && <button onClick={handleExportExcel} className="flex items-center gap-2 bg-surface text-secondary border border-cardAccent px-6 py-2.5 rounded-2xl hover:text-textPrimary hover:bg-accentGreen/10 hover:border-accentGreen/30 transition-all font-black text-sm">
                            <FileDown size={18} className="text-accentGreen" /> {t('export')}
                        </button>)
                    )}
                </div>
            </div>

            {/* Advanced Filter Panel */}
            {showFilters && (
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent shadow-2xl space-y-4 no-print animate-in slide-in-from-top-4 duration-500">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                        {/* Search */}
                        <div className="space-y-2">
                            <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{ar ? 'رقم الطلب / المرجع' : 'Order # / Reference'}</label>
                            <div className="relative group">
                                <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary group-focus-within:text-primary transition-colors" size={16} />
                                <Input
                                    className="pr-12 h-12"
                                    placeholder={ar ? 'بحث رقمي سريع...' : 'Quick search...'}
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                />
                            </div>
                        </div>

                        {/* Dates */}
                        <div className="space-y-2">
                            <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{ar ? 'من تاريخ' : 'From Date'}</label>
                            <DateInput
                                className="h-12"
                                value={dateFrom}
                                onChange={(e) => setDateFrom(e.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{ar ? 'إلى تاريخ' : 'To Date'}</label>
                            <DateInput
                                className="h-12"
                                value={dateTo}
                                onChange={(e) => setDateTo(e.target.value)}
                            />
                        </div>

                        {/* Reset */}
                        <div className="flex items-end">
                            <Button
                                variant="outline"
                                fullWidth
                                onClick={resetFilters}
                                className="h-12 gap-2 border-dashed border-cardAccent hover:border-red-500/50 hover:text-red-500"
                            >
                                <RotateCcw size={16} /> {ar ? 'إعادة تعيين الفلترة' : 'Reset Filters'}
                            </Button>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-4 pt-4 border-t border-cardAccent">
                        {/* Type Toggle */}
                        <div className="flex bg-background p-1 rounded-xl border border-cardAccent">
                            {['all', 'dine-in', 'takeaway', 'delivery'].map(type => (
                                <button
                                    key={type}
                                    onClick={() => setTypeFilter(type)}
                                    className={`px-4 py-1.5 rounded-lg text-xs font-black transition-all ${typeFilter === type ? 'bg-primary text-white shadow-lg' : 'text-secondary hover:text-textPrimary'}`}
                                >
                                    {type === 'all' ? (ar ? 'كل الأنواع' : 'All Types') : t(type as any)}
                                </button>
                            ))}
                        </div>

                        {/* Payment Toggle */}
                        <div className="flex bg-background p-1 rounded-xl border border-cardAccent">
                            {['all', 'cash', 'card', 'credit'].map(pm => (
                                <button
                                    key={pm}
                                    onClick={() => setPaymentFilter(pm)}
                                    className={`px-4 py-1.5 rounded-lg text-xs font-black transition-all ${paymentFilter === pm ? 'bg-accentBlue text-white shadow-lg' : 'text-secondary hover:text-textPrimary'}`}
                                >
                                    {pm === 'all' ? (ar ? 'كل الدفع' : 'All Payments') : t(pm as any)}
                                </button>
                            ))}
                        </div>

                        {/* Status Toggle */}
                        <div className="flex bg-background p-1 rounded-xl border border-cardAccent">
                            {['all', 'completed', 'cancelled', 'pending'].map(st => (
                                <button
                                    key={st}
                                    onClick={() => setStatusFilter(st)}
                                    className={`px-4 py-1.5 rounded-lg text-xs font-black transition-all ${statusFilter === st ? 'bg-accentGreen text-white shadow-lg' : 'text-secondary hover:text-textPrimary'}`}
                                >
                                    {st === 'all' ? (ar ? 'كل الحالات' : 'All Statuses') : st === 'completed' ? (ar ? 'مكتمل' : 'Completed') : st === 'cancelled' ? (ar ? 'ملغي' : 'Cancelled') : (ar ? 'معلق' : 'Pending')}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* Dynamic Statistics Cards */}
            {userRole !== 'cashier' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 no-print">
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent relative overflow-hidden group">
                        <p className="text-secondary text-xs font-black uppercase tracking-widest mb-2">{ar ? 'إجمالي مبيعات الفلترة' : 'Filtered Gross Sales'}</p>
                        <h3 className="text-xl sm:text-xl font-black text-accentGreen group-hover:scale-105 transition-transform duration-500">{totalGross.toLocaleString()} <span className="text-sm opacity-50 font-bold">{currency}</span></h3>
                        <div className="absolute -bottom-4 -left-4 w-14 h-14 bg-accentGreen/10 rounded-full blur-2xl group-hover:bg-accentGreen/20 transition-all" />
                    </div>
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent relative overflow-hidden group">
                        <p className="text-secondary text-xs font-black uppercase tracking-widest mb-2">{ar ? 'ضريبة القيمة المضافة' : 'Value Added Tax (VAT)'}</p>
                        <h3 className="text-xl sm:text-xl font-black text-red-500 group-hover:scale-105 transition-transform duration-500">{totalTax.toLocaleString()} <span className="text-sm opacity-50 font-bold">{currency}</span></h3>
                        <div className="absolute -bottom-4 -left-4 w-14 h-14 bg-red-500/10 rounded-full blur-2xl group-hover:bg-red-500/20 transition-all" />
                    </div>
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent relative overflow-hidden group">
                        <p className="text-secondary text-xs font-black uppercase tracking-widest mb-2">{language === 'ar' ? 'صافي المبيعات (بدون ضريبة)' : 'Filtered Net Sales (Ex-VAT)'}</p>
                        <h3 className="text-xl sm:text-xl font-black text-primary group-hover:scale-105 transition-transform duration-500">{totalNet.toLocaleString()} <span className="text-sm opacity-50 font-bold">{currency}</span></h3>
                        <div className="absolute -bottom-4 -left-4 w-14 h-14 bg-primary/10 rounded-full blur-2xl group-hover:bg-primary/20 transition-all" />
                    </div>
                </div>
            )}

            {reviewOrders.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-3xl p-4 space-y-3 no-print">
                    <div className="flex items-center justify-between gap-2">
                        <h3 className="font-black text-amber-600 dark:text-amber-400 text-sm">
                            {ar ? `فواتير تحتاج مراجعة (${reviewOrders.length})` : `Invoices Needing Review (${reviewOrders.length})`}
                        </h3>
                        <span className="text-xs font-bold text-secondary">
                            {ar ? 'مرفوضة من الخادم بسبب تكرار الرقم — لم يُعد ترقيمها' : 'Rejected by server due to duplicate number — not renumbered'}
                        </span>
                    </div>
                    <div className="space-y-2">
                        {reviewOrders.map((ro) => (
                            <div key={ro.id} className="flex flex-wrap items-center justify-between gap-2 bg-surface p-3 rounded-2xl border border-cardAccent text-xs">
                                <div className="flex items-center gap-3">
                                    <span className="font-black text-amber-600">{(ro as any).invoiceNumber || `#${ro.id}`}</span>
                                    <span className="font-bold text-textPrimary">{Number(ro.total || 0).toLocaleString()} {currency}</span>
                                    <span className="text-secondary">{new Date(ro.createdAt).toLocaleString()}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => handleViewAction(ro)} className="px-3 py-1.5 rounded-xl bg-background border border-cardAccent font-bold hover:text-primary">
                                        {ar ? 'معاينة' : 'Preview'}
                                    </button>
                                    {allowed('sales_invoices', 'update') && <button type="button" onClick={() => dismissReviewOrder(ro.id)} className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-600 font-black">
                                        {ar ? 'تمت المراجعة' : 'Dismiss'}
                                    </button>}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Results Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden shadow-2xl no-print relative">
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-right">
                        <thead className="text-xs text-secondary uppercase bg-background/50 border-b border-cardAccent">
                            <tr>
                                <th className="px-5 py-3 font-black tracking-widest">{ar ? 'رقم الطلب' : 'Order #'}</th>
                                <th className="px-5 py-3 font-black tracking-widest text-center">{ar ? 'المسؤول' : 'Cashier'}</th>
                                <th className="px-5 py-3 font-black tracking-widest">{ar ? 'التفاصيل' : 'Details'}</th>
                                <th className="px-5 py-3 font-black tracking-widest text-center">{ar ? 'نوع الخدمة' : 'Order Type'}</th>
                                <th className="px-5 py-3 font-black tracking-widest text-left">{t('total')}</th>
                                <th className="px-5 py-3 font-black tracking-widest text-left">{t('action')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-cardAccent">
                            {filteredOrders.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="text-center py-12">
                                        <div className="flex flex-col items-center opacity-30">
                                            <ShoppingBag size={64} className="mb-4" />
                                            <p className="font-black text-lg italic text-textPrimary">{ar ? 'لا توجد مبيعات مطابقة لهذه الفلاتر' : 'No sales match these filters'}</p>
                                            <Button variant="outline" size="sm" className="mt-4" onClick={resetFilters}>{ar ? 'عرض كل المبيعات' : 'Show All Sales'}</Button>
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                pagedOrders.map(order => { const saleOrder = order as SaleOrder; const isCancelled = order.status === 'cancelled'; const refundedTotal = saleOrder.refunded?.total ?? 0; const isRefunded = !isCancelled && refundedTotal > 0; const netOrderTotal = Math.max(0, round2(order.total - refundedTotal)); return (
                                    <tr key={order.id} className={`hover:bg-background/40 transition-colors group ${isCancelled ? 'opacity-60' : ''}`}>
                                        <td className="px-5 py-3">
                                            <div className="flex flex-col">
                                                <span className="bg-primary/10 text-primary px-3 py-1.5 rounded-lg font-black text-sm w-fit">{(order as any).invoiceNumber || `#${order.orderNumber || order.id}`}</span>{isCancelled && <span className="mt-1 text-[11px] font-black px-2 py-0.5 rounded bg-red-500/15 text-red-500 w-fit">{ar ? 'ملغاة' : 'Cancelled'}</span>}{isRefunded && <span className="mt-1 text-[11px] font-black px-2 py-0.5 rounded bg-amber-500/15 text-amber-500 w-fit">{ar ? `مرتجع جزئي (-${refundedTotal.toLocaleString()} ${currency})` : `Partial Refund (-${refundedTotal.toLocaleString()} ${currency})`}</span>}
                                            </div>
                                        </td>
                                        <td className="px-5 py-3 text-center">
                                            <div className="flex items-center justify-center gap-2 px-3 py-1.5 bg-background/50 rounded-xl border border-cardAccent">
                                                <User size={14} className="text-primary" />
                                                <div className="text-xs text-textPrimary">
                                                    <p className="font-black">{order.performedBy?.name || 'Unknown'}</p>
                                                    <p className="text-secondary opacity-70 uppercase tracking-tighter">({order.performedBy?.role || 'Guest'})</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-5 py-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-xl bg-background flex items-center justify-center text-secondary border border-cardAccent group-hover:border-primary/30 transition-all"><Calendar size={18} /></div>
                                                <div>
                                                    <p className="font-black text-textPrimary">{new Date(order.createdAt).toLocaleDateString()}</p>
                                                    <p className="text-xs text-secondary font-bold">{new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-5 py-3 text-center">
                                            <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-background/50 rounded-xl border border-cardAccent">
                                                {order.type === 'dine-in' ? <Utensils size={14} className="text-accentBlue" /> : order.type === 'takeaway' ? <ShoppingBag size={14} className="text-primary" /> : <Bike size={14} className="text-accentGreen" />}
                                                <span className="text-xs font-black text-textPrimary">{t(order.type)}</span>
                                            </div>
                                        </td>
                                        <td className="px-5 py-3 text-left">
                                            <div className="flex flex-col items-end"><span className={`text-lg font-black text-textPrimary ${isCancelled ? 'line-through' : ''}`}>{order.total.toLocaleString()} <span className="text-xs opacity-40">{currency}</span></span>{isRefunded && <span className="text-xs font-black text-amber-500">{ar ? 'الصافي:' : 'Net:'} {netOrderTotal.toLocaleString()} {currency}</span>}</div>
                                        </td>
                                        <td className="px-5 py-3">
                                            <div className="flex justify-end gap-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                                <button onClick={() => handleViewAction(order)} className="p-3 bg-background border border-cardAccent text-secondary hover:text-textPrimary rounded-xl transition-all shadow-sm" title={ar ? 'معاينة' : 'Preview'}><Eye size={18} /></button>
                                                {allowed('sales_invoices', 'print') && <button onClick={() => handlePrintAction(order)} className="p-3 bg-background border border-cardAccent text-primary rounded-xl hover:bg-primary hover:text-white transition-all shadow-sm" title={ar ? 'طباعة' : 'Print'}><Printer size={18} /></button>}
                                                {canVoid && order.status !== 'cancelled' && <button onClick={() => handleCancelOrder(order)} className="p-3 bg-background border border-cardAccent text-red-500 rounded-xl hover:bg-red-500 hover:text-white transition-all shadow-sm" title={ar ? 'إلغاء الفاتورة' : 'Cancel Invoice'}><XCircle size={18} /></button>}
                                            </div>
                                        </td>
                                    </tr>
                                    ); })
                            )}
                        </tbody>
                    </table>
                </div>
                {filteredOrders.length > PAGE_SIZE && (
                    <div className="flex items-center justify-between p-3 border-t border-cardAccent text-sm text-textPrimary">
                        <span className="text-secondary font-bold">{filteredOrders.length} / {currentPage} - {totalPages}</span>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>{language === 'ar' ? 'السابق' : 'Prev'}</Button>
                            <Button variant="outline" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>{language === 'ar' ? 'التالي' : 'Next'}</Button>
                        </div>
                    </div>
                )}
            </div>

            {/* Invoice View Modal */}
            {isPreviewMode && printOrder && (
                <Modal isOpen={isPreviewMode} onClose={() => setIsPreviewMode(false)}>
                    <Modal.Header title={ar ? 'معاينة الفاتورة الضريبية' : 'Tax Invoice Preview'} subtitle={ar ? `رقم الفاتورة: ${(printOrder as any).invoiceNumber || `#${printOrder.id}`}` : `Invoice #: ${(printOrder as any).invoiceNumber || `#${printOrder.id}`}`} />
                    <Modal.Body className="bg-gray-100">
                        <div className="bg-white shadow-inner p-4 rounded-xl overflow-hidden">
                            <ReceiptTemplate
                                order={printOrder}
                                settings={settings}
                                currency={currency}
                                language={language}
                                t={t}
                            />
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <div className="grid grid-cols-3 gap-3">
                            <Button variant="outline" onClick={() => setIsPreviewMode(false)}>{t('cancel')}</Button>
                            {allowed('sales_invoices', 'print') && <Button
                                variant="outline"
                                onClick={() => { handlePrintAction(printOrder, 'a4'); setIsPreviewMode(false); }}
                                className="gap-2 border-accentBlue text-accentBlue hover:bg-accentBlue hover:text-white"
                            >
                                <FileText size={16} /> A4
                            </Button>}
                            {allowed('sales_invoices', 'print') && <Button onClick={() => { handlePrintAction(printOrder, 'thermal'); setIsPreviewMode(false); }} className="gap-2">
                                <Printer size={16} /> {ar ? 'حراري' : 'Thermal'}
                            </Button>}
                        </div>
                    </Modal.Footer>
                </Modal>
            )}

            {/* Hidden Print Container */}
            <div className="hidden print:block fixed inset-0 bg-white z-[9999]">
                {printOrder && (
                    <ReceiptTemplate
                        order={printOrder}
                        settings={settings}
                        currency={currency}
                        language={language}
                        t={t}
                    />
                )}
            </div>
        </div>
    );
};

export default Sales;

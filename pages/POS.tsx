
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { usePermissions } from '../security/usePermissions';
import { FeatureLink } from '../components/FeatureLink';
import { cashTender, pressCashKey, sanitizeCash } from '../services/cashTender';
import { useDocumentViewer } from '../utils/documentViewer';
import '../features/pos/pos.css';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useCartStore } from '../store/cartStore';
import { useToastStore } from '../store/toastStore';
import { useCartCalculation } from '../features/pos/hooks/useCartCalculation';
import { Button, Input } from '../components/ui/Atoms';
import { Modal } from '../components/ui/Modal';
import { CartItem, InventoryItem, MenuItem, Order, ProductVariant, ProductAddon } from '../types';
import { ReceiptTemplate } from '../components/ReceiptTemplate';
import {
    Plus, Minus, CreditCard, Banknote, ShoppingBag,
    Printer, Utensils, Bike, LayoutGrid, CheckCircle2,
    Settings2, Trash2, PauseCircle, PlayCircle, MessageSquare,
    Coins, DoorOpen, DoorClosed, FileText, Menu as MenuIcon, X, Sun, Moon, LogOut,
    LayoutDashboard, History, ChefHat, Receipt, BarChart3, Delete,
    Coffee, CupSoda, Pizza, Sandwich, CakeSlice, Salad, Beef, ScanBarcode, Globe
} from 'lucide-react';
import { printTaxInvoiceA4, printThermalReceipt } from '../utils/printService';
import { generateZatcaBase64 } from '../utils/zatca';
import { repriceCart, effectiveBasePrice, customerDiscountAmount, PricingContext } from '../services/pricing';
import { formatOrderDisplayNumber, newOrderId } from '../services/numbering';
import { getActiveDeviceCode } from '../services/device';
import { lineTotal } from '../services/totals';
import { createScanDetector, DEFAULT_SCALE_CONFIG, resolveScan } from '../services/pos/barcode';
import { useActivePromotions, useCartPromotions } from '../features/pos/hooks/usePromotions';
import { useExpiredItems } from '../features/pos/hooks/useExpiredItems';
import { useModifiers } from '../features/pos/hooks/useModifiers';
import { ModifierPicker } from '../components/pos/ModifierPicker';
import { groupsForItem, selectionProblems, toAddons } from '../services/pos/modifiers';
import { fromMinor, round2, toMinor } from '../services/money';
import type { SaleOrder } from '../services/business';
import { isWebRuntime } from '../services/web/runtime';
import { dataApi } from '../services/web/dataApi';
import { Select, NumberInput } from '../components/ui/fields';
import { confirmDialog } from '../store/dialogStore';
import {
    TAB_ERRORS, billTotals, equalShares, hasTab, mergeLines, mergeTabs, pendingBatches, removeFromTab,
    sendToTable, tabLines, takeLines, transferTab, freeTable,
} from '../services/pos/tableTabs';
import { ArrowLeftRight, Combine, Send, SplitSquareHorizontal } from 'lucide-react';
import { AR_GREGORIAN_LOCALE } from '../utils/dateFormat';
import { ReservationNotice } from '../features/reservations/ReservationNotice';
import { DeliveryFields, EMPTY_DELIVERY } from '../features/delivery/DeliveryFields';
import { OutstandingCashNotice } from '../features/delivery/OutstandingCashNotice';
import { useDeliveryOptions } from '../features/delivery/useDeliveryOptions';
import { deliveryFeeLine, type OrderDelivery } from '../services/delivery';

const readList = <T,>(key: string): T[] => {
    try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};

// Tile icon picked from the category name (used when the item has no stored picture)
const CATEGORY_ICONS: [RegExp, typeof Utensils][] = [
    [/ساخن|قهوة|coffee|hot/i, Coffee], [/مشروب|عصير|بارد|drink|juice/i, CupSoda], [/بيتزا|pizza/i, Pizza],
    [/ساندو|برجر|sandwich|burger/i, Sandwich], [/حلو|حلا|dessert|sweet/i, CakeSlice], [/سلط|مقبل|salad|starter/i, Salad],
    [/رئيسي|مشاوي|لحم|grill|main/i, Beef],
];

const MENU_LINKS = [
    { path: '/', labelAr: 'لوحة التحكم', labelEn: 'Dashboard', icon: LayoutDashboard },
    { path: '/pos/tables', labelAr: 'الطاولات', labelEn: 'Tables', icon: LayoutGrid },
    { path: '/pos/shifts', labelAr: 'الورديات', labelEn: 'Shifts', icon: History },
    { path: '/pos/kitchen', labelAr: 'المطبخ', labelEn: 'Kitchen', icon: ChefHat },
    { path: '/invoices/sales', labelAr: 'فواتير البيع', labelEn: 'Sales Invoices', icon: Receipt },
    { path: '/pos/reports', labelAr: 'التقارير', labelEn: 'Reports', icon: BarChart3 },
];

const KEYPAD = ['1', '2', '3', 'exact', '10', '4', '5', '6', 'C', '20', '7', '8', '9', '50', '100', '.', '0', 'back', '200', '500'];

// Palette for categories
const CATEGORY_COLORS = [
    '#FF9F43', // Orange
    '#28C76F', // Green
    '#00CFDE', // Cyan
    '#EA5455', // Red
    '#7367F0', // Indigo
    '#F1C40F', // Yellow
    '#E91E63', // Pink
    '#009688', // Teal
    '#607D8B', // Blue Gray
    '#9C27B0'  // Purple
];

const POS: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { menuItems, addOrder, confirmSaved, categories, settings, nextOrderNumber, tables, updateTable, activeShift, openShift, closeShift, customers, orders, treasury, inventory } = useData();
    const { t, language, setLanguage } = useLanguage();
    const ar = language === 'ar';
    const { user, userRole, logout, tenant } = useAuth();
    const perms = usePermissions();
    const canCreditSale = perms.hasCapability('pos.credit_sale');
    const canSplitPay = perms.hasCapability('pos.split_payment');
    const canPriceList = perms.hasCapability('pos.price_list_select');
    const canCustomerPricing = perms.hasCapability('pos.customer_pricing');
    const canAgentSelect = perms.hasCapability('pos.agent_select');
    const canTableSelect = perms.hasCapability('pos.table_select');
    const isRetailMode = tenant?.posMode === 'retail' || !perms.canAccessPath('/pos/tables') || !canTableSelect;
    const { theme, toggleTheme } = useTheme();
    const navigate = useNavigate();
    const documentOpen = useDocumentViewer(v => !!v.doc);
    const { addToast } = useToastStore();

    const {
        cart, addToCart, removeFromCart, updateQuantity,
        clearCart, holdOrder, heldOrders, deleteHeldOrder, resumeOrder, updateItemNote
    } = useCartStore();

    const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
    const [mobileView, setMobileView] = useState<'items' | 'cart'>('items');
    const [orderType, setOrderType] = useState<Order['type']>(isRetailMode ? 'takeaway' : 'takeaway');
    const [cashReceived, setCashReceived] = useState<string>('');
    const [cashIsPreset, setCashIsPreset] = useState(false); // a quick button filled the amount: next digit replaces it
    const [showMenu, setShowMenu] = useState(false);
    const saleDone = useRef(false); // blocks a second sale of the same cart until the screen is reset
    const [isCompactView, setIsCompactView] = useState(settings.defaultCompactView || false);
    const [isAutoPrint, setIsAutoPrint] = useState(settings.defaultAutoPrint || false);
    const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
    // table tabs: open bills on tables (send rounds to the kitchen, then pay in full or split / merge / move)
    const [tableModal, setTableModal] = useState<null | 'split' | 'merge' | 'transfer'>(null);
    const [splitPicks, setSplitPicks] = useState<number[]>([]);
    const [splitPeople, setSplitPeople] = useState(2);

    const canShift = allowed('shifts', 'create'); // opening and closing a shift
    const [shiftModalRequested, setShowShiftModal] = useState(!activeShift && userRole === 'cashier');
    const showShiftModal = shiftModalRequested && canShift;
    const needShiftMessage = canShift
        ? (ar ? 'يجب فتح وردية قبل إتمام الدفع' : 'Please open a shift before checkout')
        : (ar ? 'لا توجد وردية مفتوحة، وليست لديك صلاحية الورديات' : 'No open shift, and you do not have the shifts permission');
    const [shiftStartBalance, setShiftStartBalance] = useState<number>(0);
    const [showCloseShiftModal, setShowCloseShiftModal] = useState(false);
    const [closeShiftBalance, setCloseShiftBalance] = useState<string>('');

    const [noteModal, setNoteModal] = useState<{ show: boolean, index?: number, value: string }>({ show: false, value: '' });
    const [selectionModal, setSelectionModal] = useState<{ show: boolean, product?: MenuItem }>({ show: false });
    const [selectedVar, setSelectedVar] = useState<ProductVariant | null>(null);
    const [selectedAds, setSelectedAds] = useState<ProductAddon[]>([]);
    const [selectedOptions, setSelectedOptions] = useState<Set<string>>(() => new Set());
    const [showSuccessModal, setShowSuccessModal] = useState(false);
    // retail scanning (R7): typed/scanned code in the bar, or a hardware scanner anywhere on the screen
    const [scanText, setScanText] = useState('');
    const scanDetector = useRef(createScanDetector());
    const [showHeldModal, setShowHeldModal] = useState(false);
    const [lastOrder, setLastOrder] = useState<Order | null>(null);
    const [showSplitModal, setShowSplitModal] = useState(false);
    const [splitCashInput, setSplitCashInput] = useState('');
    const [editingQtyIdx, setEditingQtyIdx] = useState<number | null>(null);
    const [editingQtyVal, setEditingQtyVal] = useState('');

    const [customerId, setCustomerId] = useState<string>('');
    const [priceListId, setPriceListId] = useState<string>('');
    const [salesRepId, setSalesRepId] = useState<string>('');
    const deliveryOptions = useDeliveryOptions(!isRetailMode);
    const [delivery, setDelivery] = useState<OrderDelivery>(EMPTY_DELIVERY);
    const salesAgents = useMemo(
        () => readList<{ id: string; name: string; isActive?: boolean }>('sales_agents_list').filter(a => a.isActive !== false),
        []
    );
    const selectedAgent = useMemo(() => salesAgents.find(a => a.id === salesRepId), [salesAgents, salesRepId]);
    useEffect(() => {
        const c = customers.find(x => x.id === customerId) as { name?: string; phone?: string; address?: string } | undefined;
        if (c) setDelivery(d => ({ ...d, name: c.name ?? '', phone: c.phone ?? '', address: c.address ?? '' }));
    }, [customerId]);
    const pricingCtx = useMemo<PricingContext>(() => ({
        customerId: customerId || undefined,
        priceListId: canPriceList ? (priceListId || undefined) : undefined,
        customerPrices: readList('customer_prices'),
        priceLists: readList<any>('price_lists').filter((l: any) => l.isActive !== false),
        customerDiscounts: readList('customer_discounts'),
        features: {
            priceLists: canPriceList,
            customerPricing: canCustomerPricing && perms.hasPage('customers.pricing'),
            customerDiscounts: canCustomerPricing && perms.hasPage('customers.discounts'),
        },
    }), [customerId, priceListId, cart, canPriceList, canCustomerPricing, perms]);
    const pricedCart = useMemo(() => repriceCart(cart, pricingCtx), [cart, pricingCtx]);
    const selectedTable = !isRetailMode && orderType === 'dine-in' ? tables.find(tb => tb.id === selectedTableId) : undefined;
    const tabOpen = hasTab(selectedTable);
    const rawOnTable = useMemo(() => (tabOpen ? tabLines(selectedTable) : []), [tabOpen, selectedTable]);
    const onTable = useMemo(() => repriceCart(rawOnTable, pricingCtx), [rawOnTable, pricingCtx]);
    // what this payment settles: the table's open bill (if any) plus what is in the cart now
    const billLines = useMemo(() => (tabOpen ? mergeLines([...onTable, ...pricedCart]) : pricedCart), [tabOpen, onTable, pricedCart]);
    const itemsGross = billLines.reduce((n, i) => n + lineTotal(i.totalItemPrice, i.quantity), 0);
    const customerDiscount = customerDiscountAmount(
        itemsGross,
        customerId || undefined,
        pricingCtx.customerDiscounts,
        pricingCtx.features?.customerDiscounts !== false,
    );
    const promotions = useActivePromotions();
    const isItemExpired = useExpiredItems(orders.length);
    const modifiers = useModifiers(tenant?.id ?? '');
    const promo = useCartPromotions(billLines, promotions);
    // customer discount + promotions, never more than the items (both are VAT-inclusive like the prices)
    const orderDiscount = fromMinor(Math.min(toMinor(itemsGross), toMinor(customerDiscount) + toMinor(promo.discount)));
    // the delivery fee is added after discounts and promotions, which apply to the goods only
    const deliveryOn = orderType === 'delivery' && deliveryOptions.enabled;
    const deliveryFee = deliveryOn ? (deliveryOptions.zones.find(z => z.id === delivery.zoneId)?.fee ?? 0) : 0;
    const chargedLines = useMemo(() => (deliveryFee > 0 && billLines.length ? [...billLines, deliveryFeeLine(deliveryFee)] : billLines), [billLines, deliveryFee]);
    const { subtotal, serviceCharge, tax, total } = useCartCalculation(chargedLines, settings, orderType, orderDiscount);
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const tender = cashTender(cashReceived, total);
    const receivedNum = tender.received;
    const changeAmount = tender.change;

    // Helper to get color for a category ID
    const getCategoryColor = (catId: string) => {
        if (catId === 'all') return '#FF9F43';
        const index = categories.findIndex(c => c.id === catId);
        return CATEGORY_COLORS[index % CATEGORY_COLORS.length];
    };

    // The ref always holds the latest handler, so F1/F2/F3/F4/Enter/Escape never act on stale state.
    const shortcuts = useRef<(e: KeyboardEvent) => void>(() => {});
    shortcuts.current = (e: KeyboardEvent) => {
        if (e.repeat || documentOpen) return;
        if (showSuccessModal) {
            if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                resetPOS();
            }
            return;
        }
        if (e.key !== 'F1' && e.key !== 'F2' && e.key !== 'F3' && e.key !== 'F4') return;
        e.preventDefault();
        if (showMenu || showHeldModal || showShiftModal || showCloseShiftModal || showSplitModal || tableModal !== null || noteModal.show || selectionModal.show) return;
        if (e.key === 'F4') { handleHold(); return; }
        if (!activeShift) { addToast(needShiftMessage, 'warning'); setShowShiftModal(true); return; }
        if (e.key === 'F1') finalizeOrder('cash');
        else if (e.key === 'F2') finalizeOrder('card');
        else if (e.key === 'F3') {
            if (!canCreditSale) return;
            if (!customerId) { addToast(ar ? 'اختر العميل أولاً للبيع الآجل' : 'Select a customer first for credit sale', 'error'); return; }
            finalizeOrder('credit');
        }
    };
    const handleScan = (code: string) => {
        const r = resolveScan(code, menuItems, settings.scaleBarcode ?? DEFAULT_SCALE_CONFIG);
        if (r.ok === false) { addToast((r as { message: string }).message, 'error'); return false; }
        const { item, quantity, source } = r as { item: MenuItem; quantity: number; source: string };
        if (isItemExpired(item.id)) {
            addToast(language === 'ar' ? `تحذير: الصنف "${item.nameAr}" كل الكمية المتبقية منه منتهية الصلاحية ولا يمكن بيعه` : `Blocked: all remaining stock of "${item.nameEn}" is expired`, 'error');
            return false;
        }
        if (source !== 'scale' && (item.variants.length > 0 || item.addons.length > 0 || groupsForItem(modifiers, item.id).length > 0)) { handleProductClick(item); return true; }
        addToCart(item, null, [], quantity);
        if (source === 'scale') addToast(`${ar ? item.nameAr : (item.nameEn || item.nameAr)}: ${quantity.toFixed(3)} ${ar ? 'كغ' : 'kg'}`, 'success');
        return true;
    };
    const scanner = useRef<(e: KeyboardEvent) => void>(() => {});
    scanner.current = (e: KeyboardEvent) => {
        const el = e.target as HTMLElement | null;
        // typing in a field (other than the scan bar, which submits itself) or a dialog open: not a scan
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
        if (documentOpen || showMenu || showHeldModal || showShiftModal || showSuccessModal || noteModal.show || selectionModal.show) return;
        const code = scanDetector.current(e.key, e.timeStamp || performance.now());
        if (code) { e.preventDefault(); handleScan(code); }
    };
    useEffect(() => {
        const onScanKey = (e: KeyboardEvent) => scanner.current(e);
        window.addEventListener('keydown', onScanKey);
        return () => window.removeEventListener('keydown', onScanKey);
    }, []);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => shortcuts.current(e);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        if (isRetailMode && orderType === 'dine-in') setOrderType('takeaway');
    }, [isRetailMode, orderType]);

    useEffect(() => {
        const preSelected = localStorage.getItem('selectedTableId');
        if (preSelected) {
            if (!isRetailMode) {
                setSelectedTableId(preSelected);
                setOrderType('dine-in');
            }
            localStorage.removeItem('selectedTableId');
        }
    }, [isRetailMode]);

    const activeExpectedBalance = useMemo(() => {
        if (!activeShift) return 0;
        const shiftOrders = (orders as SaleOrder[]).filter(o => o.shiftId === activeShift.id);
        let cashSalesM = 0;
        let cashRefundsM = 0;
        for (const o of shiftOrders) {
            if (o.paymentMethod === 'cash') {
                cashSalesM += toMinor(o.total);
                cashRefundsM += toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0));
            } else if (o.paymentMethod === 'split' && o.splitPayment) {
                cashSalesM += toMinor(o.splitPayment.cash);
                const refTotalM = toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0));
                if (refTotalM > 0) {
                    const fromTx = treasury
                        .filter(t => t.referenceId === o.id && t.id.startsWith('TX-R-') && t.id.endsWith('-C'))
                        .reduce((s, t) => s + toMinor(t.amount), 0);
                    const cashRefM = fromTx > 0
                        ? Math.min(refTotalM, fromTx)
                        : (toMinor(o.total) > 0 ? Math.min(refTotalM, Math.round((refTotalM * toMinor(o.splitPayment.cash)) / toMinor(o.total))) : 0);
                    cashRefundsM += cashRefM;
                }
            }
        }
        const shiftCashTx = treasury.filter(t =>
            t.shiftId === activeShift.id
            && !t.id.startsWith('TX-S-')
            && !t.id.startsWith('TX-R-')
            && !t.id.startsWith('VAR-')
            && t.paymentMethod !== 'bank'
        );
        const cashReceipts = fromMinor(shiftCashTx.filter(t => t.type === 'income').reduce((s, t) => s + toMinor(t.amount), 0));
        const cashExpenses = fromMinor(shiftCashTx.filter(t => t.type === 'expense').reduce((s, t) => s + toMinor(t.amount), 0));
        return fromMinor(toMinor(activeShift.startBalance) + cashSalesM - cashRefundsM + toMinor(cashReceipts) - toMinor(cashExpenses));
    }, [activeShift, orders, treasury]);

    const handleOpenShift = () => {
        if (shiftStartBalance < 0) {
            addToast(ar ? 'رصيد البداية لا يمكن أن يكون بالسالب' : 'Opening balance cannot be negative', 'error');
            return;
        }
        openShift(user || 'guest', user || (ar ? 'المستخدم' : 'User'), shiftStartBalance);
        setShowShiftModal(false);
        addToast(ar ? 'تم فتح الوردية بنجاح' : 'Shift opened successfully', 'success');
    };

    const handleCloseShift = () => {
        if (!activeShift) return;
        if (closeShiftBalance.trim() === '') {
            addToast(ar ? 'أدخل الرصيد الفعلي في الدرج أولاً' : 'Enter actual drawer balance first', 'error');
            return;
        }
        const val = round2(Number(closeShiftBalance));
        if (!Number.isFinite(val) || val < 0) {
            addToast(ar ? 'أدخل الرصيد الفعلي بشكل صحيح' : 'Enter a valid actual balance', 'error');
            return;
        }
        closeShift(val);
        setShowCloseShiftModal(false);
        setCloseShiftBalance('');
        addToast(ar ? 'تم إغلاق الوردية بنجاح' : 'Shift closed successfully', 'success');
    };

    const handleProductClick = (item: MenuItem) => {
        if (!item.available) return;
        if (isItemExpired(item.id)) {
            addToast(language === 'ar' ? `تحذير: الصنف "${item.nameAr}" كل الكمية المتبقية منه منتهية الصلاحية ولا يمكن بيعه` : `Blocked: all remaining stock of "${item.nameEn}" is expired`, 'error');
            return;
        }
        if (item.variants.length > 0 || item.addons.length > 0 || groupsForItem(modifiers, item.id).length > 0) {
            setSelectedOptions(new Set());
            // regular size (no surcharge) first; a 0-priced size stands for it when the menu defines one
            setSelectedVar(item.variants.find(v => !v.price) ?? null);
            setSelectedAds([]);
            setSelectionModal({ show: true, product: item });
        } else {
            addToCart(item, null, []);
        }
    };

    const handleConfirmSelection = () => {
        if (selectionModal.product) {
            const groups = groupsForItem(modifiers, selectionModal.product.id);
            if (selectionProblems(groups, selectedOptions).length) return;
            addToCart(selectionModal.product, selectedVar, [...selectedAds, ...toAddons(groups, selectedOptions)]);
            setSelectionModal({ show: false });
        }
    };

    const currentCartMeta = () => ({
        customerId: customerId || undefined,
        priceListId: priceListId || undefined,
        salesRepId: salesRepId || undefined,
        orderType,
        tableId: selectedTableId || undefined,
        total,
        customerName: customers.find(c => c.id === customerId)?.name,
    });

    const handleHold = () => {
        if (cart.length === 0) return;
        holdOrder(currentCartMeta());
        setDelivery(EMPTY_DELIVERY); // the next customer must not inherit this address
        setCustomerId('');
        setPriceListId('');
        setSalesRepId('');
        setSelectedTableId(null);
        setCashReceived('');
        addToast(ar ? 'تم تعليق الطلب' : 'Order held', 'info');
    };

    const handleResumeHeldOrder = (held: typeof heldOrders[number]) => {
        resumeOrder(held.id, { autoHoldCurrent: true, currentMeta: currentCartMeta() });
        setCustomerId(held.customerId ?? '');
        setPriceListId(held.priceListId ?? '');
        setSalesRepId(held.salesRepId ?? '');
        if (held.orderType && (!isRetailMode || held.orderType !== 'dine-in')) {
            setOrderType(held.orderType);
        }
        setSelectedTableId(!isRetailMode && held.tableId ? held.tableId : null);
        setCashReceived('');
        setShowHeldModal(false);
    };

    const tableError = (r: { ok: boolean }) => { addToast(TAB_ERRORS[(r as { error?: string }).error ?? ''] ?? (ar ? 'تعذر تنفيذ العملية' : 'Operation failed'), 'error'); };

    const unpriceLine = (l: CartItem): CartItem => {
        const orig = round2(l.basePrice + (l.selectedVariant?.price ?? 0) + (l.selectedAddons ?? []).reduce((s, a) => s + a.price, 0));
        return orig === l.totalItemPrice ? l : { ...l, totalItemPrice: orig };
    };

    const kitchenMatchKey = (l: CartItem) =>
        [l.id, l.selectedVariant?.id ?? '', (l.selectedAddons ?? []).map(a => a.id).sort().join(','), (l.notes ?? '').trim()].join('|');

    const splitShareDiscount = (pickedLines: CartItem[]) => {
        const pickedGrossMinor = pickedLines.reduce((n, i) => n + toMinor(lineTotal(i.totalItemPrice, i.quantity)), 0);
        const totalGrossMinor = toMinor(itemsGross);
        const orderDiscMinor = toMinor(orderDiscount);
        if (totalGrossMinor <= 0 || orderDiscMinor <= 0 || pickedGrossMinor <= 0) {
            return { discount: 0, promotions: [] as { promotionId: string; name: string; amount: number }[] };
        }
        const splitDiscMinor = pickedGrossMinor >= totalGrossMinor
            ? orderDiscMinor
            : Math.min(pickedGrossMinor, Math.round((orderDiscMinor * pickedGrossMinor) / totalGrossMinor));
        const ratio = splitDiscMinor / orderDiscMinor;
        const promotions = promo.applied
            .map(a => ({ ...a, amount: pickedGrossMinor >= totalGrossMinor ? a.amount : round2(a.amount * ratio) }))
            .filter(a => a.amount > 0);
        return { discount: fromMinor(splitDiscMinor), promotions };
    };

    /** Send the cart to the selected table's open bill (and to the kitchen) without payment. */
    const sendCartToTable = () => {
        if (!selectedTable || cart.length === 0) return;
        const r = sendToTable(selectedTable, cart, new Date().toISOString(), `b${Date.now()}`);
        if (r.ok === false) { tableError(r); return; }
        updateTable(r.value);
        clearCart(); setMobileView('items');
        addToast(ar ? `أُرسل إلى ${selectedTable.name} والمطبخ` : `Sent to ${selectedTable.name} & Kitchen`, 'success');
    };

    const openSplit = () => {
        if (!selectedTable || billLines.length === 0) return;
        setSplitPicks(billLines.map(() => 0));
        setTableModal('split');
    };

    /** Wait until the sale is stored for good. No receipt before that: a printed invoice must never be lost. */
    const waitUntilSaved = async (order: Order): Promise<boolean> => {
        while (!(await confirmSaved(order.id))) {
            const again = await confirmDialog(
                ar ? `الفاتورة ${(order as SaleOrder).invoiceNumber ?? ''} لم تُحفظ على هذا الجهاز (قد تكون مساحة التخزين ممتلئة). لا تسلّم الإيصال ولا تغلق الصفحة. إعادة المحاولة؟`
                    : `Invoice ${(order as SaleOrder).invoiceNumber ?? ''} was not saved on this device (storage may be full). Do not hand over a receipt or close the page. Try again?`,
                { title: ar ? 'لم تُحفظ الفاتورة' : 'Invoice not saved' },
            );
            if (!again) return false;
        }
        return true;
    };

    /** Pay the picked part of the table's bill as its own invoice; the rest stays on the table. */
    const paySplit = async (method: 'cash' | 'card' | 'credit') => {
        if (!selectedTable || saleDone.current) return;
        if (!activeShift) { addToast(needShiftMessage, 'warning'); setShowShiftModal(true); return; }
        if (method === 'credit' && !customerId) { addToast(ar ? 'اختر العميل أولاً للبيع الآجل' : 'Select a customer first for credit sale', 'error'); return; }
        const picked = takeLines(billLines, splitPicks);
        if (picked.ok === false) { tableError(picked); return; }
        const base = cart.length ? sendToTable(selectedTable, cart, new Date().toISOString(), `b${Date.now()}`) : { ok: true as const, value: selectedTable };
        if (base.ok === false) { tableError(base); return; }
        const unpricedTaken = picked.value.taken.map(unpriceLine);
        const firstAttempt = removeFromTab(base.value, unpricedTaken);
        const after = firstAttempt.ok ? firstAttempt : removeFromTab(base.value, picked.value.taken);
        if (after.ok === false) { tableError(after); return; }
        const share = splitShareDiscount(picked.value.taken);
        const t = billTotals(picked.value.taken, settings, true, share.discount);
        const order: Order = {
            id: newOrderId(),
            orderNumber: formatOrderDisplayNumber(nextOrderNumber, getActiveDeviceCode()), items: picked.value.taken, subtotal: t.subtotal, discount: share.discount,
            promotions: share.promotions.length ? share.promotions : undefined,
            customerId: customerId || undefined,
            serviceCharge: t.serviceCharge,
            tax: t.tax, total: t.total, paymentMethod: method, amountReceived: t.total, changeAmount: 0, type: 'dine-in',
            tableId: selectedTable.id, status: 'completed', createdAt: new Date().toISOString(),
            performedBy: { name: user || 'Anonymous', role: userRole || 'Unknown' },
            ...(salesRepId ? { salesRepId, salesRepName: selectedAgent?.name } : {}),
        };
        const res = addOrder(order, { tableAfter: after.value });
        const savedOrder = res?.order ?? order;
        if (res && !res.ok) { addToast(res.message || (ar ? 'تعذر إتمام البيع' : 'Could not complete sale'), 'error'); return; }
        clearCart();
        setTableModal(null);
        saleDone.current = true;
        setLastOrder(savedOrder);
        if (!(await waitUntilSaved(savedOrder))) { saleDone.current = false; return; }
        if (after.value.status === 'available') addToast(ar ? `تم إغلاق حساب ${selectedTable.name}` : `Closed bill for ${selectedTable.name}`, 'success');
        setShowSuccessModal(true);
    };

    const doMerge = (otherId: string) => {
        const other = tables.find(tb => tb.id === otherId);
        if (!selectedTable || !other) return;
        // the cart goes on the bill first so nothing is lost
        const base = cart.length ? sendToTable(selectedTable, cart, new Date().toISOString(), `b${Date.now()}`) : { ok: true as const, value: selectedTable };
        if (base.ok === false) { tableError(base); return; }
        const r = mergeTabs(base.value, other);
        if (r.ok === false) { tableError(r); return; }
        updateTable(r.value[0]); updateTable(r.value[1]);
        clearCart(); setTableModal(null);
        addToast(ar ? `دُمجت ${other.name} في ${selectedTable.name}` : `Merged ${other.name} into ${selectedTable.name}`, 'success');
    };

    const doTransfer = (toId: string) => {
        const to = tables.find(tb => tb.id === toId);
        if (!selectedTable || !to) return;
        const r = transferTab(selectedTable, to);
        if (r.ok === false) { tableError(r); return; }
        updateTable(r.value[0]); updateTable(r.value[1]);
        setSelectedTableId(to.id); setTableModal(null);
        addToast(ar ? `نُقل الحساب إلى ${to.name}` : `Transferred bill to ${to.name}`, 'success');
    };

    const finalizeOrder = async (method: 'cash' | 'card' | 'credit') => {
        if (!activeShift) {
            addToast(needShiftMessage, 'warning');
            setShowShiftModal(true);
            return;
        }
        if (billLines.length === 0 || saleDone.current) return;
        if (method === 'cash' && tender.shortfall > 0) {
            addToast(ar ? `المبلغ المستلم أقل من الإجمالي (ناقص ${tender.shortfall.toFixed(2)})` : `Received amount is short by ${tender.shortfall.toFixed(2)}`, 'error');
            return;
        }
        if (method === 'credit' && !customerId) {
            addToast(ar ? 'اختر العميل أولاً للبيع الآجل' : 'Select a customer first for credit sale', 'error');
            return;
        }
        if (orderType === 'dine-in' && !selectedTableId) {
            addToast(ar ? 'يرجى اختيار الطاولة أولاً' : 'Please select a table first', 'error');
            return;
        }
        if (deliveryOn && (!delivery.phone.trim() || !delivery.address.trim())) {
            addToast(ar ? 'اكتب جوال وعنوان المستلم أولاً' : "Enter the recipient's phone and address first", 'error');
            return;
        }

        // paying a table's open bill: its rounds were already sent to the kitchen, so the invoice is complete
        // and the table is freed; unsent cart lines are part of the bill too.
        let tableAfter: typeof selectedTable;
        let kitchenBusy = false; // rounds not yet ready/served stay on the kitchen screen as this paid invoice
        let orderItems: CartItem[] = [...chargedLines];
        if (tabOpen && selectedTable) {
            const sent = cart.length ? sendToTable(selectedTable, cart, new Date().toISOString(), `b${Date.now()}`) : { ok: true as const, value: selectedTable };
            if (sent.ok === false) { addToast(TAB_ERRORS[(sent as { error: string }).error] ?? (ar ? 'تعذر الدفع' : 'Payment failed'), 'error'); return; }
            const unservedBatches = pendingBatches(sent.value);
            kitchenBusy = unservedBatches.length > 0;
            if (kitchenBusy && !(await confirmDialog(ar ? 'بعض أصناف الطاولة لم تُجهَّز في المطبخ بعد. إغلاق الحساب الآن؟' : 'Some table items are not yet ready in the kitchen. Close bill now?', { title: ar ? 'إغلاق حساب الطاولة' : 'Close Table Bill' }))) return;
            if (kitchenBusy) {
                const unservedQty = new Map<string, number>();
                for (const b of unservedBatches) {
                    for (const l of b.lines) {
                        const k = kitchenMatchKey(l);
                        unservedQty.set(k, Math.round(((unservedQty.get(k) ?? 0) + l.quantity) * 1000) / 1000);
                    }
                }
                orderItems = billLines.map(l => {
                    const k = kitchenMatchKey(l);
                    const avail = unservedQty.get(k) ?? 0;
                    const take = Math.min(l.quantity, avail);
                    unservedQty.set(k, Math.max(0, Math.round((avail - take) * 1000) / 1000));
                    return Object.assign({}, l, { kitchenQty: take });
                });
            }
            tableAfter = freeTable(sent.value);
        }

        const order: Order = {
            id: newOrderId(),
            orderNumber: formatOrderDisplayNumber(nextOrderNumber, getActiveDeviceCode()),
            items: orderItems,
            subtotal,
            discount: orderDiscount,
            promotions: promo.applied.length ? promo.applied : undefined,
            customerId: customerId || undefined,
            serviceCharge,
            tax,
            total,
            paymentMethod: method,
            amountReceived: method === 'cash' ? (receivedNum || total) : total,
            changeAmount: method === 'cash' ? changeAmount : 0,
            type: orderType,
            tableId: selectedTableId || undefined,
            ...(deliveryOn ? { delivery: { ...delivery, name: delivery.name.trim() || customers.find(c => c.id === customerId)?.name || '' } } : {}),
            status: tableAfter && !kitchenBusy ? 'completed' : 'pending',
            createdAt: new Date().toISOString(),
            performedBy: { name: user || 'Anonymous', role: userRole || 'Unknown' },
            ...(salesRepId ? { salesRepId, salesRepName: selectedAgent?.name } : {}),
        };

        const result = addOrder(order, tableAfter ? { tableAfter } : undefined);
        const savedOrder = result?.order ?? order;
        if (result && !result.ok) {
            addToast(result.message || (ar ? 'تعذر إتمام البيع' : 'Could not complete sale'), 'error');
            return;
        }
        saleDone.current = true;
        setLastOrder(savedOrder);
        if (!(await waitUntilSaved(savedOrder))) { resetPOS(); return; }
        if (isAutoPrint) {
            // show the receipt as a PDF-style preview (handlePrintOrder persists first); printing stays an explicit button
            setTimeout(() => { void handlePrintOrder(savedOrder, 'thermal'); }, 300);
        } else {
            setShowSuccessModal(true);
        }
    };

    const resetPOS = () => {
        saleDone.current = false;
        clearCart(); setMobileView("items");
        setCashReceived('');
        // after a split payment the rest of the bill is still on the table: stay on it
        setSelectedTableId(id => (id && hasTab(tables.find(tb => tb.id === id)) ? id : null));
        setCustomerId(''); setPriceListId(''); setSalesRepId('');
        setDelivery(EMPTY_DELIVERY);
        setShowSuccessModal(false);
    };

    const handlePrintOrder = async (order: Order, type: 'a4' | 'thermal') => {
        if (!(await waitUntilSaved(order))) return; // persist BEFORE opening the print window
        const qrValue = generateZatcaBase64(
            settings.restaurantNameAr,
            settings.taxId,
            order.createdAt,
            order.total.toString(),
            order.tax.toString()
        );

        if (type === 'a4') {
            const cust = customers.find(c => c.id === order.customerId);
            printTaxInvoiceA4({ order, settings, currency, language, qrValue, customer: cust ? { name: cust.name, vatNumber: cust.vatNumber, address: cust.address } : undefined });
        } else {
            printThermalReceipt({ order, settings, currency, language, qrValue });
        }
        resetPOS();
    };

    const filteredItems = useMemo(() => {
        const q = scanText.trim().toLowerCase();
        return menuItems.filter(item => {
            if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) return false;
            if (!q) return true;
            return item.nameAr.toLowerCase().includes(q) || item.nameEn.toLowerCase().includes(q) || (item.barcode ?? '').startsWith(q) || item.plu === q;
        });
    }, [menuItems, selectedCategoryId, scanText]);

    const pressKey = (key: string) => {
        if (key === 'exact') { setCashReceived(total.toFixed(2)); setCashIsPreset(true); return; }
        if (key === '50' || key === '100' || key === '500') { setCashReceived(key); setCashIsPreset(true); return; }
        setCashReceived(prev => pressCashKey(cashIsPreset && key !== 'back' ? '' : prev, key));
        setCashIsPreset(false);
    };

    const itemsCount = cart.reduce((n, i) => n + i.quantity, 0);
    const narrowHidden = (view: 'items' | 'cart') => (mobileView === view ? '' : 'pos-hide-narrow');

    return (
        <div className="pos-screen font-cairo">

            {/* Overlay if shift is closed */}
            {!activeShift && userRole === 'cashier' && (
                <div className="pos-overlay">
                    <div className="bg-surface p-5 rounded-3xl border border-primary/20 shadow-2xl text-center w-full max-w-sm">
                        <DoorOpen size={36} className="text-primary mx-auto mb-3" />
                        <h3 className="text-xl font-black text-textPrimary mb-2">{ar ? 'الوردية مغلقة' : 'Shift Closed'}</h3>
                        <p className="text-secondary font-bold mb-4 text-sm">{ar ? 'يجب فتح وردية جديدة للبدء' : 'Open a new shift to begin'}</p>
                        <div className="space-y-2">
                            {canShift
                                ? <Button fullWidth size="md" onClick={() => setShowShiftModal(true)}>{ar ? 'بدء الوردية' : 'Start Shift'}</Button>
                                : <p className="text-sm font-black text-red-500">{ar ? 'اطلب من المسؤول صلاحية الورديات' : 'Ask your manager for the shifts permission'}</p>}
                            <button onClick={() => setShowMenu(true)} className="w-full py-2 text-sm font-black text-secondary">{ar ? 'القائمة' : 'Menu'}</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Category rail */}
            <nav aria-label={ar ? 'الأقسام' : 'Categories'} className={`pos-rail pos-glass no-print ${narrowHidden('items')}`}>
                {[{ id: 'all', nameAr: t('all'), nameEn: t('all') }, ...categories].map(cat => (
                    <button key={cat.id} className="pos-cat" aria-pressed={selectedCategoryId === cat.id}
                        style={cat.id !== 'all' && selectedCategoryId !== cat.id ? { borderColor: getCategoryColor(cat.id) } : undefined}
                        onClick={() => setSelectedCategoryId(cat.id)}>
                        {language === 'ar' ? cat.nameAr : cat.nameEn}
                    </button>
                ))}
            </nav>

            <main className={`pos-main no-print ${narrowHidden('items')}`}>
                <header className="pos-bar pos-glass">
                    <button className="pos-pill" onClick={() => setShowMenu(true)}><MenuIcon size={18} /> {ar ? 'القائمة' : 'Menu'}</button>
                    <div className="flex-1 min-w-0 px-2">
                        <h1 className="font-black text-base truncate">{ar ? settings.restaurantNameAr : (settings.restaurantNameEn || settings.restaurantNameAr)}</h1>
                        <p className="text-xs font-bold truncate" style={{ color: 'var(--pos-muted)' }}>{user}</p>
                    </div>
                    <form role="search" className="pos-scan" onSubmit={(e) => { e.preventDefault(); if (scanText.trim() && handleScan(scanText.trim())) setScanText(''); }}>
                        <label htmlFor="pos-scan" className="sr-only">{ar ? 'باركود أو بحث' : 'Barcode or search'}</label>
                        <ScanBarcode size={16} aria-hidden />
                        <input id="pos-scan" value={scanText} onChange={(e) => setScanText(e.target.value)} placeholder={ar ? 'باركود / بحث' : 'Barcode / Search'} autoComplete="off" dir="auto"
                            onKeyDown={(e) => { if (e.key === 'Escape') setScanText(''); }} />
                    </form>
                    <button className={`pos-pill ${isCompactView ? 'is-on' : ''}`} aria-label={ar ? 'عرض مصغر' : 'Compact view'} aria-pressed={isCompactView} onClick={() => setIsCompactView(!isCompactView)}><LayoutGrid size={18} /></button>
                    <button className="pos-pill" aria-label={ar ? 'التبديل للإنجليزية' : 'Switch to Arabic'} onClick={() => setLanguage(ar ? 'en' : 'ar')}><Globe size={16} /> {ar ? 'EN' : 'AR'}</button>
                    <button className="pos-pill" aria-label={ar ? 'تغيير المظهر' : 'Toggle theme'} onClick={toggleTheme}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
                    <button className="pos-pill" onClick={() => setShowHeldModal(true)}>
                        <PauseCircle size={18} /> {ar ? 'المعلقة' : 'Held'}
                        {heldOrders.length > 0 && <span className="pos-badge">{heldOrders.length}</span>}
                    </button>
                    {canShift && (!activeShift ? (
                        <button className="pos-pill is-on" onClick={() => setShowShiftModal(true)}><DoorOpen size={18} /> {ar ? 'فتح وردية' : 'Open Shift'}</button>
                    ) : (
                        <button className="pos-pill" onClick={() => { setCloseShiftBalance(''); setShowCloseShiftModal(true); }}><DoorClosed size={18} /> {ar ? 'الوردية' : 'Shift'}</button>
                    ))}
                    {perms.canAccessPath('/') && <button className="pos-pill" onClick={() => navigate('/')}><X size={18} /> {ar ? 'خروج' : 'Exit'}</button>}
                </header>

                <div className="pos-scroll">
                    {filteredItems.length === 0 ? (
                        <div className="pos-empty"><ShoppingBag size={40} /><p>{ar ? 'لا توجد أصناف' : 'No items found'}</p></div>
                    ) : (
                        <div className={`pos-grid ${isCompactView ? 'is-compact' : ''}`}>
                            {filteredItems.map(item => {
                                const count = cart.filter(i => i.id === item.id).reduce((sum, i) => sum + i.quantity, 0);
                                const category = categories.find(c => c.id === item.categoryId);
                                const label = `${category?.nameAr} ${category?.nameEn}`;
                                const Icon = CATEGORY_ICONS.find(([re]) => re.test(label))?.[1] || Utensils;
                                const color = getCategoryColor(item.categoryId);
                                const tilePrice = effectiveBasePrice(item.id, item.basePrice, pricingCtx);
                                return (
                                    <button key={item.id} disabled={!item.available} onClick={() => handleProductClick(item)}
                                        className={`pos-tile pos-glass ${count > 0 ? 'is-picked' : ''}`}>
                                        {item.image?.startsWith('data:')
                                            ? <img src={item.image} alt="" className="pos-dot" />
                                            : <span className="pos-dot" style={{ backgroundColor: color }}><Icon size={30} /></span>}
                                        <span className="pos-name">{language === 'ar' ? item.nameAr : item.nameEn}</span>
                                        <span className="pos-price">{tilePrice} {currency}</span>
                                        {count > 0 && <span className="pos-count">{count}</span>}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                <button onClick={() => setMobileView('cart')} className="pos-pay credit pos-only-narrow" style={{ flex: 'none' }}>
                    <ShoppingBag size={20} /> {ar ? 'السلة' : 'Cart'} ({itemsCount}) · {total.toFixed(2)} {currency}
                </button>
            </main>

            {/* Order panel */}
            <aside className={`pos-order pos-glass no-print ${narrowHidden('cart')}`}>
                <button onClick={() => setMobileView('items')} className="pos-pill pos-only-narrow">{ar ? '→ الرجوع للأصناف' : '← Back to Items'}</button>

                <div className="pos-between">
                    <h2 className="font-black text-base">{ar ? 'فاتورة' : 'Invoice'} <span className="text-primary">#{formatOrderDisplayNumber(nextOrderNumber, getActiveDeviceCode())}</span></h2>
                    {allowed('pos', 'create') && <button className="pos-pill" style={{ height: 34 }} disabled={cart.length === 0} onClick={handleHold}><PauseCircle size={15} /> {ar ? 'تعليق F4' : 'Hold F4'}</button>}
                </div>

                <div className="pos-row">
                    <div className="pos-seg">
                        {[
                            ...(isRetailMode ? [] : [{ id: 'dine-in', icon: Utensils, label: t('dine-in') }]),
                            { id: 'takeaway', icon: ShoppingBag, label: t('takeaway') },
                            { id: 'delivery', icon: Bike, label: t('delivery') }
                        ].map(type => (
                            <button key={type.id} aria-pressed={orderType === type.id} onClick={() => setOrderType(type.id as Order['type'])}>{type.label}</button>
                        ))}
                    </div>
                </div>

                <div className="pos-row">
                    {!isRetailMode && orderType === 'dine-in' && (
                        <Select aria-label={ar ? 'الطاولة' : 'Table'} className="pos-field" value={selectedTableId || ''} onChange={e => setSelectedTableId(e.target.value)}>
                            <option value="">{ar ? 'اختر الطاولة' : 'Select Table'}</option>
                            {tables.map(table => (
                                <option key={table.id} value={table.id} disabled={table.status === 'occupied' && !hasTab(table)}>
                                    {table.name}{hasTab(table) ? (ar ? ' · مفتوحة' : ' · Open') : table.status === 'occupied' ? (ar ? ' · مشغولة' : ' · Occupied') : ''}
                                </option>
                            ))}
                        </Select>
                    )}
                    <Select aria-label={ar ? 'العميل' : 'Customer'} className="pos-field" value={customerId} onChange={e => setCustomerId(e.target.value)}>
                        <option value="">{ar ? 'عميل نقدي' : 'Walk-in Customer'}</option>
                        {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                    {canPriceList && (
                        <Select aria-label={ar ? 'قائمة الأسعار' : 'Price List'} className="pos-field" value={priceListId} onChange={e => setPriceListId(e.target.value)}>
                            <option value="">{ar ? 'السعر العادي' : 'Standard Price'}</option>
                            {readList<any>('price_lists').filter(l => l.isActive !== false).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </Select>
                    )}
                </div>

                {deliveryOn && <DeliveryFields value={delivery} onChange={setDelivery} zones={deliveryOptions.zones} currency={currency} />}

                {!isRetailMode && orderType === 'dine-in' && <ReservationNotice tableId={selectedTableId} />}

                {canAgentSelect && (
                    <div className="pos-row">
                        <Select aria-label={ar ? 'مندوب المبيعات' : 'Sales Rep'} className="pos-field" value={salesRepId} onChange={e => setSalesRepId(e.target.value)}>
                            <option value="">{ar ? 'بدون مندوب' : 'No Sales Rep'}</option>
                            {salesAgents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </Select>
                    </div>
                )}

                {!isRetailMode && orderType === 'dine-in' && selectedTable && (
                    <div className="pos-row pos-table-actions">
                        <button className="pos-pill" disabled={pricedCart.length === 0} onClick={sendCartToTable}><Send size={15} /> {ar ? 'إرسال للمطبخ' : 'Send to Kitchen'}</button>
                        {canSplitPay && (
                            <button className="pos-pill" disabled={billLines.length === 0} onClick={openSplit}><SplitSquareHorizontal size={15} /> {ar ? 'تقسيم' : 'Split'}</button>
                        )}
                        <button className="pos-pill" disabled={!tabOpen && pricedCart.length === 0} onClick={() => setTableModal('merge')}><Combine size={15} /> {ar ? 'دمج' : 'Merge'}</button>
                        <button className="pos-pill" disabled={!tabOpen} onClick={() => setTableModal('transfer')}><ArrowLeftRight size={15} /> {ar ? 'نقل' : 'Transfer'}</button>
                    </div>
                )}

                <div className="pos-lines custom-scrollbar">
                    {!isRetailMode && tabOpen && (
                        <div className="pos-on-table">
                            <p className="pos-on-table-title">{ar ? `على ${selectedTable?.name} (مُرسل للمطبخ)` : `On ${selectedTable?.name} (Sent to Kitchen)`}</p>
                            {onTable.map((l, i) => (
                                <div key={i} className="pos-on-table-line">
                                    <span>{l.quantity}×</span>
                                    <span className="flex-1 truncate">{ar ? l.nameAr : (l.nameEn || l.nameAr)}{l.selectedVariant ? ` · ${ar ? l.selectedVariant.nameAr : (l.selectedVariant.nameEn || l.selectedVariant.nameAr)}` : ''}</span>
                                    <span>{lineTotal(l.totalItemPrice, l.quantity).toFixed(2)}</span>
                                </div>
                            ))}
                        </div>
                    )}
                    {cart.length === 0 ? (tabOpen ? null : <div className="pos-empty"><ShoppingBag size={28} /><p>{ar ? 'السلة فارغة' : 'Cart is empty'}</p></div>) : pricedCart.map((item, idx) => (
                        <div key={idx} className="pos-line">
                            <button className="pos-round" aria-label={ar ? 'زيادة' : 'Increase'} onClick={() => updateQuantity(idx, 1)}><Plus size={16} /></button>
                            <span className="w-6 text-center text-sm font-black">{item.quantity}</span>
                            <button className="pos-round" aria-label={ar ? 'إنقاص' : 'Decrease'} onClick={() => updateQuantity(idx, -1)}><Minus size={16} /></button>
                            <div className="pos-line-name">
                                {ar ? item.nameAr : (item.nameEn || item.nameAr)}
                                {(item.selectedVariant || item.selectedAddons.length > 0 || item.notes) && (
                                    <small>{[item.selectedVariant ? (ar ? item.selectedVariant.nameAr : (item.selectedVariant.nameEn || item.selectedVariant.nameAr)) : undefined, ...item.selectedAddons.map(a => ar ? a.nameAr : (a.nameEn || a.nameAr)), item.notes].filter(Boolean).join(' · ')}</small>
                                )}
                            </div>
                            <span className="text-sm font-black">{lineTotal(item.totalItemPrice, item.quantity).toFixed(2)}</span>
                            <button className="pos-round" aria-label={ar ? 'ملاحظة' : 'Note'} onClick={() => setNoteModal({ show: true, index: idx, value: item.notes || '' })}><MessageSquare size={14} /></button>
                            <button className="pos-round" aria-label={ar ? 'حذف' : 'Remove'} onClick={() => removeFromCart(idx)}><Trash2 size={14} /></button>
                        </div>
                    ))}
                </div>

                <div className="pos-total">
                    <div>
                        <span className="font-black text-sm">{ar ? `الإجمالي (${currency})` : `Total (${currency})`}</span>
                        <small>{ar ? `شامل ضريبة ${tax.toFixed(2)}` : `Incl. VAT ${tax.toFixed(2)}`}{serviceCharge > 0 && (ar ? ` · خدمة ${serviceCharge.toFixed(2)}` : ` · Service ${serviceCharge.toFixed(2)}`)}{deliveryFee > 0 && (ar ? ` · توصيل ${deliveryFee.toFixed(2)}` : ` · Delivery ${deliveryFee.toFixed(2)}`)}</small>
                        {customerDiscount > 0 && <small>{ar ? 'خصم العميل' : 'Customer Discount'} -{customerDiscount.toFixed(2)}</small>}
                        {promo.applied.map((a) => <small key={a.promotionId} className="pos-promo">{a.name} -{a.amount.toFixed(2)}</small>)}
                    </div>
                    <strong>{total.toFixed(2)}</strong>
                </div>

                <div className="pos-row">
                    <input aria-label={ar ? 'المبلغ المستلم' : 'Cash Received'} inputMode="decimal" placeholder={ar ? 'المبلغ المستلم' : 'Cash Received'} className="pos-field text-center"
                        value={cashReceived} onChange={e => { setCashReceived(sanitizeCash(e.target.value)); setCashIsPreset(false); }} />
                    <span className={`pos-change ${tender.shortfall > 0 ? 'is-short' : ''}`}>
                        {tender.shortfall > 0 ? (ar ? `ناقص ${tender.shortfall.toFixed(2)}` : `Short ${tender.shortfall.toFixed(2)}`) : (ar ? `الباقي ${changeAmount.toFixed(2)}` : `Change ${changeAmount.toFixed(2)}`)}
                    </span>
                </div>

                <div className="pos-keys" dir="ltr">
                    {KEYPAD.map(key => (
                        <button key={key} className={['exact', '50', '100', '500'].includes(key) ? 'is-quick' : ''}
                            aria-label={key === 'back' ? (ar ? 'مسح رقم' : 'Backspace') : undefined} onClick={() => pressKey(key)}>
                            {key === 'back' ? <Delete size={18} /> : key === 'exact' ? (ar ? 'بالضبط' : 'Exact') : key}
                        </button>
                    ))}
                </div>

                <div className="pos-row">
                    {allowed('pos', 'create') && <button className="pos-pay cash" disabled={billLines.length === 0 || tender.shortfall > 0} onClick={() => finalizeOrder('cash')}><Coins size={20} /> {ar ? 'نقدي F1' : 'Cash F1'}</button>}
                    {allowed('pos', 'create') && <button className="pos-pay card" disabled={billLines.length === 0} onClick={() => finalizeOrder('card')}><CreditCard size={18} /> {ar ? 'بطاقة' : 'Card'}</button>}
                    {canCreditSale && (
                        (allowed('pos', 'create') && <button className="pos-pay credit" disabled={billLines.length === 0 || !customerId} onClick={() => finalizeOrder('credit')}><Banknote size={18} /> {ar ? 'آجل' : 'Credit'}</button>)
                    )}
                </div>
            </aside>

            {/* Navigation menu (this screen has no sidebar) */}
            {showMenu && (
                <Modal isOpen={showMenu} onClose={() => setShowMenu(false)}>
                    <Modal.Header title={ar ? 'القائمة' : 'Menu'} />
                    <Modal.Body>
                        <div className="grid grid-cols-2 gap-2">
                            {MENU_LINKS.filter(l => perms.canAccessPath(l.path) && !(isRetailMode && (l.path === '/pos/tables' || l.path === '/pos/kitchen'))).map(l => (
                                <button key={l.path} onClick={() => navigate(l.path)} className="flex items-center gap-2 bg-background border border-cardAccent rounded-xl px-4 py-3 text-sm font-black">
                                    <l.icon size={18} className="text-primary" /> {ar ? l.labelAr : l.labelEn}
                                </button>
                            ))}
                            <button onClick={logout} className="col-span-2 flex items-center justify-center gap-2 bg-background border border-cardAccent rounded-xl px-4 py-3 text-sm font-black text-red-500">
                                <LogOut size={18} /> {ar ? 'تسجيل الخروج' : 'Logout'}
                            </button>
                        </div>
                    </Modal.Body>
                </Modal>
            )}

            {/* --- Standard Modals --- */}

            {/* Product Selection Modal */}
            {selectionModal.show && selectionModal.product && (() => {
                const selBase = effectiveBasePrice(selectionModal.product.id, selectionModal.product.basePrice, pricingCtx);
                const selGroups = groupsForItem(modifiers, selectionModal.product.id);
                const selModifiers = toAddons(selGroups, selectedOptions);
                return (
                <Modal isOpen={selectionModal.show} onClose={() => setSelectionModal({ show: false })}>
                    <Modal.Header title={ar ? 'تخصيص الصنف' : 'Customize Item'} subtitle={ar ? selectionModal.product.nameAr : (selectionModal.product.nameEn || selectionModal.product.nameAr)} />
                    <Modal.Body>
                        <div className="space-y-5">
                            {selectionModal.product.variants.length > 0 && (
                                <div className="space-y-2">
                                    <h4 className="text-xs font-black text-secondary uppercase flex items-center gap-1"><Settings2 size={14} /> {ar ? 'الحجم / النوع' : 'Size / Variant'}</h4>
                                    <div className="grid grid-cols-2 gap-2">
                                        {!selectionModal.product.variants.some(v => !v.price) && (
                                            <button
                                                onClick={() => setSelectedVar(null)}
                                                className={`p-3 rounded-xl border-2 text-right transition-all ${selectedVar === null ? 'border-primary bg-primary/5 text-textPrimary font-black' : 'border-cardAccent text-secondary'}`}
                                            >
                                                <p className="text-sm">{ar ? 'عادي' : 'Regular'}</p>
                                                <p className="text-xs opacity-60 mt-0.5">{selBase.toFixed(2)} {currency}</p>
                                            </button>
                                        )}
                                        {selectionModal.product.variants.map(v => (
                                            <button
                                                key={v.id}
                                                onClick={() => setSelectedVar(v)}
                                                className={`p-3 rounded-xl border-2 text-right transition-all ${selectedVar?.id === v.id ? 'border-primary bg-primary/5 text-textPrimary font-black' : 'border-cardAccent text-secondary'}`}
                                            >
                                                <p className="text-sm">{ar ? v.nameAr : (v.nameEn || v.nameAr)}</p>
                                                <p className="text-xs opacity-60 mt-0.5">{(selBase + (v.price || 0)).toFixed(2)} {currency}{v.price ? ` (+${v.price})` : ''}</p>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {selectionModal.product.addons.length > 0 && (
                                <div className="space-y-2">
                                    <h4 className="text-xs font-black text-secondary uppercase flex items-center gap-1"><Plus size={14} /> {ar ? 'الإضافات' : 'Add-ons'}</h4>
                                    <div className="grid grid-cols-2 gap-2">
                                        {selectionModal.product.addons.map(a => {
                                            const isSel = selectedAds.some(item => item.id === a.id);
                                            return (
                                                <button
                                                    key={a.id}
                                                    onClick={() => isSel ? setSelectedAds(selectedAds.filter(i => i.id !== a.id)) : setSelectedAds([...selectedAds, a])}
                                                    className={`p-3 rounded-xl border-2 text-right transition-all ${isSel ? 'border-accentGreen bg-accentGreen/5 text-textPrimary font-black' : 'border-cardAccent text-secondary'}`}
                                                >
                                                    <p className="text-sm">{ar ? a.nameAr : (a.nameEn || a.nameAr)}</p>
                                                    <p className="text-xs opacity-60">+{a.price}</p>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            <ModifierPicker groups={selGroups} selected={selectedOptions} onChange={setSelectedOptions} ar={ar} currency={currency} />
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Button fullWidth size="lg" onClick={handleConfirmSelection} disabled={selectionProblems(selGroups, selectedOptions).length > 0}>
                            {ar ? 'تأكيد الإضافة' : 'Confirm Add'} · {(selBase + (selectedVar?.price || 0) + [...selectedAds, ...selModifiers].reduce((n, a) => n + a.price, 0)).toFixed(2)} {currency}
                        </Button>
                    </Modal.Footer>
                </Modal>
                );
            })()}

            {/* Item Note Modal */}
            {noteModal.show && (
                <Modal isOpen={noteModal.show} onClose={() => setNoteModal({ show: false, value: '' })}>
                    <Modal.Header title={ar ? 'إضافة ملاحظة' : 'Add Note'} />
                    <Modal.Body>
                        <Input autoFocus placeholder={ar ? 'مثلاً: بدون بصل...' : 'e.g., No onions...'} className="h-14 text-base font-bold" value={noteModal.value} onChange={e => setNoteModal({ ...noteModal, value: e.target.value })} />
                    </Modal.Body>
                    <Modal.Footer>
                        <Button fullWidth onClick={() => { if (noteModal.index !== undefined) updateItemNote(noteModal.index, noteModal.value); setNoteModal({ show: false, value: '' }); }}>{ar ? 'حفظ' : 'Save'}</Button>
                    </Modal.Footer>
                </Modal>
            )}

            {/* Held Orders Modal */}
            {showHeldModal && (
                <Modal isOpen={showHeldModal} onClose={() => setShowHeldModal(false)}>
                    <Modal.Header title={ar ? 'الطلبات المعلقة' : 'Held Orders'} />
                    <Modal.Body>
                        {heldOrders.length === 0 ? <p className="text-center py-10 opacity-30 italic font-black">{ar ? 'لا توجد طلبات' : 'No held orders'}</p> : (
                            <div className="space-y-2">
                                {heldOrders.map(o => (
                                    <div key={o.id} className="bg-background p-3 rounded-2xl border border-cardAccent flex justify-between items-center group">
                                        <div>
                                            <p className="font-black text-sm">{ar ? 'طلب' : 'Order'} #{o.id.slice(-4)}</p>
                                            <p className="text-xs text-secondary font-bold">{new Date(o.timestamp).toLocaleTimeString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}</p>
                                        </div>
                                        <button onClick={() => { resumeOrder(o.id); setShowHeldModal(false); }} className="bg-primary/10 text-primary p-2 rounded-xl hover:bg-primary hover:text-background transition-all">
                                            <PlayCircle size={18} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Modal.Body>
                </Modal>
            )}

            {/* Table bill: split by items */}
            {tableModal === 'split' && selectedTable && (
                <Modal isOpen onClose={() => setTableModal(null)}>
                    <Modal.Header title={ar ? `تقسيم حساب ${selectedTable.name}` : `Split Bill: ${selectedTable.name}`} subtitle={ar ? 'حدد ما يدفعه هذا الشخص الآن؛ الباقي يبقى على الطاولة' : 'Select what this guest pays now; the rest stays on the table'} />
                    <Modal.Body>
                        <div className="space-y-2">
                            {billLines.map((l, i) => {
                                const step = l.isWeighted ? 0.1 : 1;
                                const pickedQty = splitPicks[i] ?? 0;
                                return (
                                <div key={i} className="flex items-center gap-2 bg-background border border-cardAccent rounded-xl px-3 py-2">
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-black truncate">{ar ? l.nameAr : (l.nameEn || l.nameAr)}{l.selectedVariant ? ` · ${ar ? l.selectedVariant.nameAr : (l.selectedVariant.nameEn || l.selectedVariant.nameAr)}` : ''}</p>
                                        <p className="text-xs text-secondary font-bold">{l.quantity} × {l.totalItemPrice.toFixed(2)}</p>
                                    </div>
                                    <button className="pos-round" aria-label={ar ? 'إنقاص' : 'Decrease'} onClick={() => setSplitPicks(p => p.map((v, j) => (j === i ? Math.max(0, Math.round((v - step) * 1000) / 1000) : v)))}><Minus size={14} /></button>
                                    <span className="w-10 text-center font-black">{Number(pickedQty.toFixed(3))}</span>
                                    <button className="pos-round" aria-label={ar ? 'زيادة' : 'Increase'} onClick={() => setSplitPicks(p => p.map((v, j) => (j === i ? Math.min(l.quantity, Math.round((v + step) * 1000) / 1000) : v)))}><Plus size={14} /></button>
                                    <button className="text-xs font-black text-primary px-2" onClick={() => setSplitPicks(p => p.map((v, j) => (j === i ? l.quantity : v)))}>{ar ? 'الكل' : 'All'}</button>
                                </div>
                                );
                            })}
                        </div>
                        {(() => {
                            const picked = takeLines(billLines, splitPicks);
                            const partShare = picked.ok ? splitShareDiscount(picked.value.taken) : { discount: 0, promotions: [] };
                            const part = picked.ok ? billTotals(picked.value.taken, settings, true, partShare.discount).total : 0;
                            return (
                                <div className="mt-4 space-y-2">
                                    <div className="flex justify-between font-black"><span>{ar ? 'المحدد للدفع' : 'Selected to Pay'}</span><span>{part.toFixed(2)} {currency}</span></div>
                                    {partShare.discount > 0 && (
                                        <div className="flex justify-between text-xs font-bold text-accentGreen"><span>{ar ? 'شامل حصة الخصم' : 'Incl. Discount Share'}</span><span>-{partShare.discount.toFixed(2)} {currency}</span></div>
                                    )}
                                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-secondary bg-background border border-cardAccent rounded-xl px-3 py-2">
                                        <span>{ar ? 'تقسيم بالتساوي على' : 'Split evenly by'}</span>
                                        <input aria-label={ar ? 'عدد الأشخاص' : 'Number of guests'} placeholder="2" inputMode="numeric" className="w-12 text-center bg-surface rounded-lg py-1 text-textPrimary font-black"
                                            value={splitPeople} onChange={e => setSplitPeople(Math.max(1, Math.min(50, Number(e.target.value.replace(/\D/g, '')) || 1)))} />
                                        <span>{ar ? 'أشخاص:' : 'guests:'} {equalShares(total, splitPeople).map(v => v.toFixed(2)).join(' / ')} {currency}</span>
                                    </div>
                                </div>
                            );
                        })()}
                    </Modal.Body>
                    <Modal.Footer>
                        <div className={`grid ${canCreditSale ? 'grid-cols-3' : 'grid-cols-2'} gap-2 w-full`}>
                            {allowed('pos', 'create') && <Button fullWidth onClick={() => paySplit('cash')}><Coins size={16} /> {ar ? 'دفع نقدي' : 'Cash'}</Button>}
                            {allowed('pos', 'create') && <Button fullWidth variant="secondary" onClick={() => paySplit('card')}><CreditCard size={16} /> {ar ? 'دفع بطاقة' : 'Card'}</Button>}
                            {canCreditSale && (
                                (allowed('pos', 'create') && <Button fullWidth variant="outline" disabled={!customerId} onClick={() => paySplit('credit')}><Banknote size={16} /> {ar ? 'آجل' : 'Credit'}</Button>)
                            )}
                        </div>
                    </Modal.Footer>
                </Modal>
            )}

            {/* Table bill: merge another table into this one / move this bill to an empty table */}
            {(tableModal === 'merge' || tableModal === 'transfer') && selectedTable && (
                <Modal isOpen onClose={() => setTableModal(null)}>
                    <Modal.Header title={tableModal === 'merge' ? (ar ? `دمج طاولة في ${selectedTable.name}` : `Merge Table into ${selectedTable.name}`) : (ar ? `نقل حساب ${selectedTable.name}` : `Transfer ${selectedTable.name} Bill`)}
                        subtitle={tableModal === 'merge' ? (ar ? 'تنتقل أصناف الطاولة المختارة إلى هذه الطاولة وتصبح فارغة' : 'Items from the selected table move here and that table becomes available') : (ar ? 'اختر طاولة فارغة' : 'Select an available table')} />
                    <Modal.Body>
                        {(() => {
                            const list = tables.filter(tb => tb.id !== selectedTable.id && (tableModal === 'merge' ? hasTab(tb) : tb.status === 'available' && !hasTab(tb)));
                            if (list.length === 0) return <p className="text-center py-8 text-secondary font-bold">{tableModal === 'merge' ? (ar ? 'لا توجد طاولات أخرى عليها حساب مفتوح' : 'No other tables have an open bill') : (ar ? 'لا توجد طاولات فارغة' : 'No available tables')}</p>;
                            return (
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                    {list.map(tb => (
                                        <button key={tb.id} onClick={() => (tableModal === 'merge' ? doMerge(tb.id) : doTransfer(tb.id))}
                                            className="bg-background border border-cardAccent rounded-xl px-3 py-3 text-sm font-black hover:border-primary transition-colors">
                                            {tb.name}
                                            {hasTab(tb) && <span className="block text-xs text-secondary mt-1">{billTotals(tabLines(tb), settings, true).total.toFixed(2)} {currency}</span>}
                                        </button>
                                    ))}
                                </div>
                            );
                        })()}
                    </Modal.Body>
                </Modal>
            )}

            {/* Success Modal */}
            {showSuccessModal && lastOrder && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-background/95 backdrop-blur-md p-4 no-print text-center">
                    <div className="bg-surface rounded-3xl border border-white/10 w-full max-w-sm shadow-2xl p-3 sm:p-5 animate-in zoom-in duration-500">
                        <div className="w-12 h-12 bg-accentGreen/10 rounded-full flex items-center justify-center mx-auto mb-4 border border-accentGreen/20">
                            <CheckCircle2 size={36} className="text-accentGreen" />
                        </div>
                        <h3 className="text-xl font-black text-textPrimary mb-1">{ar ? 'تم بنجاح!' : 'Success!'}</h3>
                        <p className="text-secondary font-bold text-xs mb-4">{ar ? 'رقم الفاتورة:' : 'Invoice #:'} <span className="text-primary font-black">{(lastOrder as any).invoiceNumber || `#${lastOrder.id}`}</span></p>
                        <div className="grid grid-cols-3 gap-2">
                            {allowed('pos', 'print') && <button
                                onClick={() => handlePrintOrder(lastOrder, 'thermal')}
                                className="flex flex-col items-center justify-center py-2.5 bg-primary text-white rounded-2xl font-black text-xs"
                            >
                                <Printer size={18} />
                                <span className="mt-1">{ar ? 'حراري' : 'Thermal'}</span>
                            </button>}
                            {allowed('pos', 'print') && <button
                                onClick={() => handlePrintOrder(lastOrder, 'a4')}
                                className="flex flex-col items-center justify-center py-2.5 bg-accentBlue text-white rounded-2xl font-black text-xs"
                            >
                                <FileText size={18} />
                                <span className="mt-1">A4</span>
                            </button>}
                            <button onClick={resetPOS} className="flex flex-col items-center justify-center py-2.5 bg-cardAccent text-textPrimary rounded-2xl font-black text-xs border border-cardAccent">
                                <Plus size={18} />
                                <span className="mt-1">{ar ? 'جديد' : 'New'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Shift Modal */}
            {showShiftModal && (
                <Modal isOpen={showShiftModal} onClose={() => { if (activeShift || userRole !== 'cashier') setShowShiftModal(false); }}>
                    <Modal.Header title={ar ? 'بدء الوردية' : 'Start Shift'} />
                    <Modal.Body>
                        <div className="space-y-4">
                            <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2 text-right">{ar ? 'عهدة البداية' : 'Opening Balance'}</label>
                            <NumberInput type="number" min={0} step="any" autoFocus placeholder="0.00" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary font-black text-xl text-center outline-none" value={shiftStartBalance || ''} onChange={e => setShiftStartBalance(Number(e.target.value))} />
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <div className="flex gap-2 w-full">
                            {userRole !== 'cashier' && <Button variant="outline" onClick={() => setShowShiftModal(false)}>{ar ? 'إلغاء' : 'Cancel'}</Button>}
                            <Button fullWidth onClick={handleOpenShift}>{ar ? 'تأكيد البدء' : 'Confirm Start'}</Button>
                        </div>
                    </Modal.Footer>
                </Modal>
            )}

            {/* Close Shift Modal */}
            {showCloseShiftModal && canShift && activeShift && (
                <Modal isOpen={showCloseShiftModal} onClose={() => setShowCloseShiftModal(false)}>
                    <Modal.Header title={ar ? 'إغلاق الوردية' : 'Close Shift'} subtitle={ar ? `المستخدم: ${activeShift.userName}` : `User: ${activeShift.userName}`} />
                    <Modal.Body>
                        <div className="space-y-4">
                            <div className="flex justify-between items-center bg-background/60 p-3 rounded-xl border border-cardAccent text-sm font-black">
                                <span className="text-secondary">{ar ? 'الرصيد المتوقع بالدرج' : 'Expected Drawer Balance'}</span>
                                <span className="text-primary">{activeExpectedBalance.toLocaleString()} {currency}</span>
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2 text-right">{ar ? 'الرصيد الفعلي بالدرج' : 'Actual Drawer Balance'}</label>
                                <NumberInput type="number" min={0} step="any" autoFocus placeholder="0.00" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary font-black text-xl text-center outline-none" value={closeShiftBalance} onChange={e => setCloseShiftBalance(e.target.value)} />
                            </div>
                            <OutstandingCashNotice currency={currency} />
                            <FeatureLink to="/pos/shifts" onClick={() => setShowCloseShiftModal(false)} className="w-full py-2 text-xs font-black text-primary hover:underline">
                                {ar ? 'عرض تفاصيل وسجل الورديات' : 'View Shift Details & History'}
                            </FeatureLink>
                        </div>
                    </Modal.Body>
                    <Modal.Footer>
                        <div className="grid grid-cols-2 gap-2 w-full">
                            <Button variant="outline" onClick={() => setShowCloseShiftModal(false)}>{ar ? 'إلغاء' : 'Cancel'}</Button>
                            <Button variant="danger" onClick={handleCloseShift}>{ar ? 'تأكيد الإغلاق' : 'Confirm Close'}</Button>
                        </div>
                    </Modal.Footer>
                </Modal>
            )}

            {/* Receipt Template (Hidden) */}
            <div className="hidden print:block fixed inset-0 z-[9999] bg-white text-black">
                {lastOrder && (
                    <ReceiptTemplate
                        order={lastOrder}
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

export default POS;

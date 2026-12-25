import React, { useMemo, useState } from 'react';
import { useData } from '../context/DataContext';
import { usePermissions } from '../security/usePermissions';
import { useLanguage } from '../context/LanguageContext';
import { Purchase, PurchaseItem } from '../types';
import { Plus, Trash2, XCircle, Printer } from 'lucide-react';
import { printPurchaseInvoice } from '../utils/printService';
import { showAlert } from '../store/toastStore';
import { promptDialog } from '../store/dialogStore';
import { Select, DateInput, NumberInput } from '../components/ui/fields';
import { RangeFilter, useRangeBounds } from '../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../services/dashboard/range';
import { fromMinor, mulBp, round2, toBp, toMinor } from '../services/money';
import { localToday } from '../services/pos/promotions';

const PAGE_SIZE = 25;
// the local calendar day: toISOString() is UTC and gives yesterday between midnight and 03:00 in Saudi
const todayISO = () => localToday();

const Purchases: React.FC = () => {
    const { can: allowed } = usePermissions();
  const { purchases, addPurchase, deletePurchase, inventory, settings, suppliers, warehouses, menuItems, ensureRetailInventoryItem } = useData();
  const { t, language } = useLanguage();
  const perms = usePermissions();
  const canCreditPurchase = perms.hasCapability('purchases.credit');
  const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

  const [showModal, setShowModal] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'credit'>('cash');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [purchaseItems, setPurchaseItems] = useState<PurchaseItem[]>([]);
  const [selectedInventoryId, setSelectedInventoryId] = useState('');
  const [quantity, setQuantity] = useState(0);
  const [cost, setCost] = useState(0);
  const [applyVat, setApplyVat] = useState(true);
  const [customVat, setCustomVat] = useState<string>('');
  const [purchaseDate, setPurchaseDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('all'));
    const { range: periodRange } = useRangeBounds(rangeSpec);
  const [page, setPage] = useState(1);

  const pickableItems = useMemo(() => {
    const invIds = new Set(inventory.map(i => i.id));
    const extra = menuItems
      .filter(m => !invIds.has(m.id) && (!m.recipe || m.recipe.length === 0))
      .map(m => ({ id: m.id, label: `${m.nameAr} (منتج جاهز)` }));
    return [...inventory.map(i => ({ id: i.id, label: i.nameAr })), ...extra];
  }, [inventory, menuItems]);

  const filteredPurchases = useMemo(() => {
    const inPeriod = purchases.filter(p => inRangeValue(p.date, periodRange));
    const q = search.trim().toLowerCase();
    if (!q) return inPeriod;
    return inPeriod.filter(p => [p.invoiceNumber, p.supplierName, p.date, ...p.items.map(i => i.itemName)].filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [purchases, search, periodRange]);
  const totalPages = Math.max(1, Math.ceil(filteredPurchases.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedPurchases = filteredPurchases.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const storeWarehouses = useMemo(() => warehouses.filter(w => !w.id.startsWith('VEH-')), [warehouses]);
  const effectiveWarehouseId = warehouseId || storeWarehouses[0]?.id || '';

  const draftSubtotal = useMemo(
    () => fromMinor(purchaseItems.reduce((s, i) => s + toMinor(round2(i.quantity * i.cost)), 0)),
    [purchaseItems]
  );

  const vatRate = settings.taxRate > 0 ? settings.taxRate : 0.15;
  const effectiveVat = useMemo(() => {
    if (customVat !== '') return Math.max(0, round2(parseFloat(customVat) || 0));
    if (!applyVat) return 0;
    return fromMinor(mulBp(toMinor(draftSubtotal), toBp(vatRate)));
  }, [applyVat, customVat, draftSubtotal, vatRate]);

  const draftTotal = round2(draftSubtotal + effectiveVat);

  const closeModal = () => {
    setShowModal(false);
    setPurchaseItems([]);
    setInvoiceNumber('');
    setSupplierId('');
    setWarehouseId('');
    setPaymentMethod('cash');
    setSelectedInventoryId('');
    setQuantity(0);
    setCost(0);
    setApplyVat(true);
    setCustomVat('');
    setPurchaseDate(todayISO());
    setDueDate('');
    setErrors({});
  };

  const handleAddItem = () => {
    const e: Record<string, string> = {};
    if (!selectedInventoryId) e.item = language === 'ar' ? 'اختر الصنف' : 'Select an item';
    if (!(quantity > 0)) e.quantity = language === 'ar' ? 'أدخل كمية أكبر من صفر' : 'Enter a quantity greater than zero';
    if (!(cost > 0)) e.cost = language === 'ar' ? 'أدخل سعراً أكبر من صفر' : 'Enter a price greater than zero';
    if (Object.keys(e).length) { setErrors(prev => ({ ...prev, ...e })); return; }
    const invItem = inventory.find(i => i.id === selectedInventoryId) ?? ensureRetailInventoryItem(selectedInventoryId);
    if (!invItem) { setErrors(prev => ({ ...prev, item: language === 'ar' ? 'تعذر تجهيز الصنف للمخزون' : 'Failed to prepare inventory item' })); return; }
    setErrors(prev => ({ ...prev, item: '', quantity: '', cost: '' }));
    const newItem: PurchaseItem = {
      inventoryItemId: selectedInventoryId,
      itemName: language === 'ar' ? invItem.nameAr : invItem.nameEn,
      quantity: Number(quantity),
      cost: Number(cost),
      total: round2(Number(quantity) * Number(cost)),
    };
    setPurchaseItems(prev => [...prev, newItem]);
    setSelectedInventoryId('');
    setQuantity(0);
    setCost(0);
  };

  const handleRemoveDraftItem = (index: number) => {
    setPurchaseItems(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleSave = () => {
    const e: Record<string, string> = {};
    if (purchaseItems.length === 0) e.items = language === 'ar' ? 'أضف صنفاً واحداً على الأقل' : 'Add at least one item';
    if (!effectiveWarehouseId) e.warehouse = language === 'ar' ? 'اختر المخزن أولاً' : 'Select a warehouse first';
    const effectiveMethod = canCreditPurchase ? paymentMethod : 'cash';
    if (effectiveMethod === 'credit' && !supplierId) e.supplier = language === 'ar' ? 'اختر المورد للشراء الآجل' : 'Select a supplier for credit purchase';
    if (!purchaseDate) e.date = language === 'ar' ? 'حدد تاريخ الفاتورة' : 'Select invoice date';
    if (dueDate && dueDate < purchaseDate) e.dueDate = language === 'ar' ? 'تاريخ الاستحقاق قبل تاريخ الفاتورة' : 'Due date cannot be before invoice date';
    setErrors(e);
    if (Object.keys(e).length) return;

    const subtotalMinor = toMinor(draftSubtotal);
    const vatMinor = toMinor(effectiveVat);
    const grandTotalMinor = subtotalMinor + vatMinor;
    const grandTotal = fromMinor(grandTotalMinor);

    let allocatedVat = 0;
    const finalItems: PurchaseItem[] = purchaseItems.map((item, idx) => {
      const baseMinor = toMinor(round2(item.quantity * item.cost));
      if (vatMinor <= 0 || subtotalMinor <= 0) {
        return { ...item, total: fromMinor(baseMinor) };
      }
      const itemVat = idx === purchaseItems.length - 1
        ? vatMinor - allocatedVat
        : Math.round((vatMinor * baseMinor) / subtotalMinor);
      allocatedVat += itemVat;
      const incTotal = fromMinor(baseMinor + itemVat);
      const incCost = item.quantity > 0 ? round2(incTotal / item.quantity) : item.cost;
      return { ...item, cost: incCost, total: incTotal };
    });

    const res = addPurchase({
      id: Date.now().toString(),
      supplierId: supplierId || undefined,
      supplierName: suppliers.find(s => s.id === supplierId)?.name,
      warehouseId: effectiveWarehouseId,
      invoiceNumber,
      date: purchaseDate,
      dueDate: dueDate || undefined,
      items: finalItems,
      totalAmount: grandTotal,
      vat: effectiveVat,
      paymentMethod,
    });
    if (!res.ok) { showAlert(res.message || (language === 'ar' ? 'تعذر حفظ الفاتورة' : 'Failed to save invoice')); return; }
    closeModal();
  };

  // حذف = إلغاء بسبب (لا حذف فعلي): يعكس المخزون والخزينة وحساب المورد
  const handleCancel = async (id: string) => {
    const reason = await promptDialog(language === 'ar' ? 'سبب إلغاء الفاتورة (مطلوب):' : 'Cancellation reason (required):');
    if (!reason || !reason.trim()) return;
    const res = deletePurchase(id, reason.trim());
    if (!res.ok) showAlert(res.message || (language === 'ar' ? 'تعذر إلغاء الفاتورة' : 'Failed to cancel invoice'));
  };

  // طباعة فاتورة شراء
  const handlePrintPurchase = (purchase: Purchase) => {
    printPurchaseInvoice({
      invoiceNumber: purchase.invoiceNumber || purchase.id.slice(-8),
      date: purchase.date,
      supplierName: purchase.supplierName || (language === 'ar' ? 'غير محدد' : 'Unspecified'),
      supplierVatNumber: suppliers.find(s => s.id === purchase.supplierId)?.vatNumber,
      items: purchase.items.map(item => ({
        name: item.itemName,
        quantity: item.quantity,
        price: item.cost,
        total: item.total
      })),
      totalAmount: purchase.totalAmount,
      vat: purchase.vat ?? 0,
      subtotal: round2(purchase.totalAmount - (purchase.vat ?? 0)),
      paymentMethod: purchase.paymentMethod,
      currency,
      settings,
      notes: purchase.notes
    });
  };

  return (
    <div className="space-y-4 pb-6 font-cairo">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="text-xl sm:text-xl font-black text-textPrimary">{t('purchases')}</h2>
          <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'توثيق فواتير المشتريات وتوريد المخزون' : 'Record purchase invoices and stock receipts'}</p>
        </div>
        {allowed('purchase_invoices', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center gap-2 bg-primary text-background px-5 py-3.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
          <Plus size={20} /> {t('addPurchase')}
        </button>}
      </div>

      <input
        className="w-full sm:w-80 px-3 py-2 bg-surface border border-cardAccent rounded-2xl text-textPrimary font-bold text-sm"
        placeholder={language === 'ar' ? 'بحث بالمورد / رقم الفاتورة / الصنف...' : 'Search by supplier / invoice # / item...'}
        value={search}
        onChange={e => { setSearch(e.target.value); setPage(1); }}
      />
      <div><RangeFilter value={rangeSpec} onChange={(v) => { setRangeSpec(v); setPage(1); }} language={language} label={language === 'ar' ? 'فلتر المشتريات' : 'Purchases filter'} /></div>

      <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden shadow-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="text-xs text-secondary uppercase bg-background/50 border-b border-cardAccent">
              <tr>
                <th className="px-5 py-3 font-black tracking-widest">{t('date')}</th>
                <th className="px-5 py-3 font-black tracking-widest">{t('supplier')}</th>
                <th className="px-5 py-3 font-black tracking-widest">{t('invoiceNum')}</th>
                <th className="px-5 py-3 font-black tracking-widest text-left">{t('total')}</th>
                <th className="px-5 py-3 font-black tracking-widest text-left">{t('action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cardAccent">
              {pagedPurchases.length === 0 && (
                <tr><td colSpan={5} className="text-center py-12">
                  <p className="font-black text-secondary mb-3">{purchases.length === 0 ? (language === 'ar' ? 'لا توجد فواتير مشتريات بعد' : 'No purchase invoices yet') : (language === 'ar' ? 'لا توجد نتائج مطابقة' : 'No matching results')}</p>
                  {purchases.length === 0 && (allowed('purchase_invoices', 'create') && <button onClick={() => setShowModal(true)} className="inline-flex items-center gap-2 bg-primary text-background px-5 py-2.5 rounded-2xl font-black text-sm"><Plus size={18} /> {t('addPurchase')}</button>)}
                </td></tr>
              )}
              {pagedPurchases.map(p => (
                <tr key={p.id} className={`hover:bg-background/40 transition-colors group ${(p as any).status === 'cancelled' ? 'opacity-50 line-through' : ''}`}>
                  <td className="px-5 py-3 font-bold text-textPrimary">{p.date}</td>
                  <td className="px-5 py-3 font-bold text-secondary">{p.supplierName}</td>
                  <td className="px-5 py-3 font-bold text-secondary">{p.invoiceNumber || '-'}</td>
                  <td className="px-5 py-3 text-left font-black text-accentGreen">{p.totalAmount.toLocaleString()} {currency}</td>
                  <td className="px-5 py-3">
                    <div className="flex gap-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all">
                      {allowed('purchase_invoices', 'print') && <button onClick={() => handlePrintPurchase(p)} className="p-3 bg-background border border-cardAccent text-primary rounded-xl hover:bg-primary hover:text-white transition-all" title={language === 'ar' ? 'طباعة' : 'Print'}>
                        <Printer size={16} />
                      </button>}
                      {allowed('purchase_invoices', 'void') && <button disabled={(p as any).status === 'cancelled'} onClick={() => handleCancel(p.id)} className="p-3 bg-background border border-cardAccent text-red-500 rounded-xl hover:bg-red-500 hover:text-white transition-all" title={language === 'ar' ? 'إلغاء الفاتورة' : 'Cancel Invoice'}>
                        <Trash2 size={16} />
                      </button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filteredPurchases.length > PAGE_SIZE && (
          <div className="flex items-center justify-between p-3 border-t border-cardAccent text-sm">
            <span className="text-secondary font-bold">{currentPage} / {totalPages}</span>
            <div className="flex gap-2">
              <button disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="px-4 py-1.5 rounded-xl border border-cardAccent text-textPrimary font-black disabled:opacity-40">{language === 'ar' ? 'السابق' : 'Previous'}</button>
              <button disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)} className="px-4 py-1.5 rounded-xl border border-cardAccent text-textPrimary font-black disabled:opacity-40">{language === 'ar' ? 'التالي' : 'Next'}</button>
            </div>
          </div>
        )}
      </div>

      {/* Add Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-2xl shadow-2xl p-3 sm:p-5 max-h-[90dvh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-black text-textPrimary">{t('addPurchase')}</h3>
              <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors" aria-label={language === 'ar' ? 'إغلاق' : 'Close'}><XCircle size={22} /></button>
            </div>
            <div className="space-y-4">
              {Object.values(errors).some(Boolean) && (
                <div role="alert" className="rounded-2xl border border-red-500/40 bg-red-500/10 p-3 text-xs font-black text-red-500 space-y-1">
                  {Object.values(errors).filter(Boolean).map((m, i) => <p key={i}>{m}</p>)}
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{t('date')}</label>
                  <DateInput value={purchaseDate} clearable={false} onChange={e => setPurchaseDate(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{language === 'ar' ? 'تاريخ الاستحقاق (اختياري)' : 'Due Date (Optional)'}</label>
                  <DateInput value={dueDate} min={purchaseDate} onChange={e => setDueDate(e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{t('supplier')}</label>
                  <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={supplierId} placeholder={language === 'ar' ? 'اختر المورد...' : 'Select supplier...'} onChange={e => setSupplierId(e.target.value)}>
                    <option value="">{language === 'ar' ? 'اختر مورد' : 'Select supplier'}</option>
                    {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{t('invoiceNum')}</label>
                  <input className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={invoiceNumber} placeholder={language === 'ar' ? 'رقم الفاتورة المرجعي...' : 'Reference invoice #...'} onChange={e => setInvoiceNumber(e.target.value)} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{language === 'ar' ? 'المخزن' : 'Warehouse'}</label>
                  <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={effectiveWarehouseId} placeholder={language === 'ar' ? 'اختر المخزن...' : 'Select warehouse...'} onChange={e => setWarehouseId(e.target.value)}>
                    {storeWarehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{language === 'ar' ? 'طريقة الدفع' : 'Payment Method'}</label>
                  <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={canCreditPurchase ? paymentMethod : 'cash'} placeholder={language === 'ar' ? 'اختر طريقة الدفع...' : 'Select payment method...'} onChange={e => setPaymentMethod(e.target.value as 'cash' | 'credit')}>
                    <option value="cash">{language === 'ar' ? 'نقدي (من الخزينة)' : 'Cash (Treasury)'}</option>
                    {canCreditPurchase && <option value="credit">{language === 'ar' ? 'آجل (على المورد)' : 'Credit (Supplier)'}</option>}
                  </Select>
                </div>
              </div>

              <div className="bg-background rounded-3xl p-4 border border-cardAccent space-y-4">
                <h4 className="text-xs font-black text-primary uppercase">{language === 'ar' ? 'إضافة صنف للفاتورة' : 'Add Item to Invoice'}</h4>
                <div className="grid grid-cols-2 gap-4">
                  <Select className="w-full px-3 py-2 bg-surface border border-cardAccent rounded-xl text-xs font-bold text-textPrimary" value={selectedInventoryId} placeholder={language === 'ar' ? 'اختر الصنف...' : 'Select item...'} onChange={e => setSelectedInventoryId(e.target.value)}>
                    <option value="">{language === 'ar' ? 'اختر الصنف' : 'Select item'}</option>
                    {pickableItems.map(inv => <option key={inv.id} value={inv.id}>{inv.label}</option>)}
                  </Select>
                  <div className="flex gap-2">
                    <NumberInput type="number" min={0} step="any" placeholder={language === 'ar' ? 'الكمية' : 'Qty'} className="w-full px-3 py-2 bg-surface border border-cardAccent rounded-xl text-xs font-bold text-textPrimary" value={quantity || ''} onChange={e => setQuantity(Number(e.target.value))} />
                    <NumberInput type="number" min={0} step="any" placeholder={language === 'ar' ? 'السعر' : 'Cost'} className="w-full px-3 py-2 bg-surface border border-cardAccent rounded-xl text-xs font-bold text-textPrimary" value={cost || ''} onChange={e => setCost(Number(e.target.value))} />
                  </div>
                </div>
                <button type="button" onClick={handleAddItem} className="w-full py-2.5 bg-background hover:bg-cardAccent text-textPrimary rounded-xl text-xs font-black transition-all">{language === 'ar' ? 'إضافة للفاتورة' : 'Add to Invoice'}</button>
              </div>

              <div className="space-y-2">
                {purchaseItems.map((item, idx) => (
                  <div key={idx} className="flex justify-between items-center p-4 bg-background rounded-2xl border border-cardAccent gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black text-textPrimary truncate">{item.itemName}</p>
                      <p className="text-xs text-secondary">{item.quantity} {language === 'ar' ? 'وحدة' : 'unit'} × {item.cost}</p>
                    </div>
                    <p className="font-black text-primary whitespace-nowrap">{item.total.toLocaleString()} {currency}</p>
                    <button type="button" aria-label={language === 'ar' ? 'حذف الصنف' : 'Remove Item'} onClick={() => handleRemoveDraftItem(idx)} className="p-2 bg-surface border border-cardAccent text-red-500 rounded-xl hover:bg-red-500 hover:text-white transition-all">
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>

              {/* VAT & Totals Summary */}
              {purchaseItems.length > 0 && (
                <div className="bg-background rounded-2xl p-4 border border-cardAccent space-y-3">
                  <div className="flex justify-between text-xs font-bold text-secondary">
                    <span>{language === 'ar' ? 'المجموع الفرعي (قبل الضريبة)' : 'Subtotal (Before VAT)'}</span>
                    <span className="text-textPrimary font-black">{draftSubtotal.toLocaleString()} {currency}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-xs font-black text-textPrimary cursor-pointer">
                      <input
                        type="checkbox"
                        className="w-4 h-4 accent-primary"
                        checked={applyVat}
                        onChange={e => { setApplyVat(e.target.checked); setCustomVat(''); }}
                      />
                      {language === 'ar' ? `تطبيق ضريبة القيمة المضافة (${Math.round(vatRate * 100)}%)` : `Apply VAT (${Math.round(vatRate * 100)}%)`}
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-secondary font-bold">{language === 'ar' ? 'مبلغ الضريبة:' : 'VAT Amount:'}</span>
                      <NumberInput placeholder={language === 'ar' ? "0.00" : "0.00"}
                        type="number"
                        min={0}
                        step="any"
                        aria-label={language === 'ar' ? 'مبلغ ضريبة القيمة المضافة' : 'VAT Amount'}
                        className="w-28 px-2.5 py-1.5 bg-surface border border-cardAccent rounded-xl text-xs font-black text-textPrimary text-center"
                        value={customVat !== '' ? customVat : effectiveVat.toFixed(2)}
                        onChange={e => {
                          const v = e.target.value;
                          setCustomVat(v);
                          setApplyVat((parseFloat(v) || 0) > 0);
                        }}
                      />
                    </div>
                  </div>
                  <div className="flex justify-between items-center pt-2 border-t border-cardAccent text-sm font-black">
                    <span className="text-textPrimary">{language === 'ar' ? 'الإجمالي شامل الضريبة' : 'Total Incl. VAT'}</span>
                    <span className="text-accentGreen text-lg">{draftTotal.toLocaleString()} {currency}</span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 pt-2">
                <button type="button" onClick={closeModal} className="bg-background text-secondary py-3 rounded-2xl font-black text-sm border border-cardAccent">{language === 'ar' ? 'إلغاء' : 'Cancel'}</button>
                <button type="button" onClick={handleSave} className="col-span-2 bg-primary text-background py-3 rounded-2xl font-black text-lg shadow-xl active:scale-95 transition-all">{language === 'ar' ? 'حفظ الفاتورة' : 'Save Invoice'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Purchases;

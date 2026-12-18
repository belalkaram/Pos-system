// المخزون - أذونات المخزن
import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { Plus, XCircle, CheckCircle, Trash2 } from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { Select, NumberInput } from '../../components/ui/fields';

interface StockOrder {
    id: string;
    date: string;
    type: 'add' | 'issue' | 'transfer';
    items: { itemId: string; itemName: string; qty: number }[];
    warehouseId?: string;
    fromWarehouseId?: string;
    toWarehouseId?: string;
    status: 'pending' | 'approved';
    notes?: string;
}

const StockOrders: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { inventory, warehouses, adjustStock, transferStock } = useData();
    const { language } = useLanguage();

    const [orders, setOrders] = useState<StockOrder[]>(() => JSON.parse(localStorage.getItem('stock_orders') || '[]'));
    const [showModal, setShowModal] = useState(false);
    const defaultWh = warehouses[0]?.id || '';
    const [formData, setFormData] = useState<{
        type: 'add' | 'issue' | 'transfer';
        itemId: string;
        qty: number;
        notes: string;
        warehouseId: string;
        fromWarehouseId: string;
        toWarehouseId: string;
    }>({ type: 'add', itemId: '', qty: 0, notes: '', warehouseId: defaultWh, fromWarehouseId: defaultWh, toWarehouseId: '' });

    const [lines, setLines] = useState<{ itemId: string; qty: number }[]>([]);

    const save = (data: StockOrder[]) => { localStorage.setItem('stock_orders', JSON.stringify(data)); setOrders(data); };

    const openNewModal = () => {
        const wh = warehouses[0]?.id || '';
        setFormData({ type: 'add', itemId: '', qty: 0, notes: '', warehouseId: wh, fromWarehouseId: wh, toWarehouseId: '' });
        setLines([]);
        setShowModal(true);
    };

    const addLine = () => {
        const item = inventory.find(i => i.id === formData.itemId);
        if (!item || !(formData.qty > 0)) {
            showAlert(language === 'ar' ? 'يرجى اختيار الصنف وإدخال الكمية' : 'Please select item and enter quantity');
            return;
        }
        setLines(prev => {
            const existing = prev.find(l => l.itemId === item.id);
            return existing
                ? prev.map(l => l.itemId === item.id ? { ...l, qty: l.qty + formData.qty } : l)
                : [...prev, { itemId: item.id, qty: formData.qty }];
        });
        setFormData({ ...formData, itemId: '', qty: 0 });
    };

    const handleAdd = () => {
        // include a pending (not yet added) line if the user filled it in
        const allLines = [...lines];
        if (formData.itemId && formData.qty > 0) {
            const ex = allLines.find(l => l.itemId === formData.itemId);
            if (ex) ex.qty += formData.qty; else allLines.push({ itemId: formData.itemId, qty: formData.qty });
        }
        if (allLines.length === 0) {
            showAlert(language === 'ar' ? 'يرجى اختيار الصنف وإدخال الكمية' : 'Please select item and enter quantity');
            return;
        }
        if (formData.type === 'transfer') {
            if (!formData.fromWarehouseId || !formData.toWarehouseId) {
                showAlert(language === 'ar' ? 'يرجى اختيار مخزن المصدر والوجهة' : 'Please select source and destination warehouses');
                return;
            }
            if (formData.fromWarehouseId === formData.toWarehouseId) {
                showAlert(language === 'ar' ? 'مخزن المصدر والوجهة متطابقان' : 'Source and destination warehouses cannot be the same');
                return;
            }
        } else if (!formData.warehouseId) {
            showAlert(language === 'ar' ? 'يرجى اختيار المخزن' : 'Please select a warehouse');
            return;
        }

        const newOrder: StockOrder = {
            id: `SO-${Date.now()}`,
            date: new Date().toISOString().split('T')[0],
            type: formData.type,
            items: allLines.map(l => {
                const inv = inventory.find(i => i.id === l.itemId);
                return { itemId: l.itemId, itemName: inv ? (language === 'ar' ? inv.nameAr : inv.nameEn) : l.itemId, qty: l.qty };
            }),
            ...(formData.type === 'transfer'
                ? { fromWarehouseId: formData.fromWarehouseId, toWarehouseId: formData.toWarehouseId }
                : { warehouseId: formData.warehouseId }),
            status: 'pending',
            notes: formData.notes
        };
        save([...orders, newOrder]);
        setShowModal(false);
    };

    const approve = async (id: string) => {
        const order = orders.find(o => o.id === id);
        if (!order || order.status === 'approved') return;
        const ok = await confirmDialog(language === 'ar'
            ? `هل تريد اعتماد هذا الإذن (${order.items.length} صنف)؟ سيتم تعديل أرصدة المخزون.`
            : `Approve this order (${order.items.length} item(s))? Stock balances will be updated.`);
        if (!ok) return;

        if (order.type === 'transfer') {
            if (!order.fromWarehouseId || !order.toWarehouseId) {
                showAlert(language === 'ar' ? 'بيانات المخازن ناقصة في إذن التحويل' : 'Missing warehouses on transfer order');
                return;
            }
            for (const it of order.items) {
                const res = transferStock(it.itemId, order.fromWarehouseId, order.toWarehouseId, it.qty, order.notes || (language === 'ar' ? 'إذن تحويل مخزني' : 'Stock transfer order'));
                if (!res.ok) { showAlert(res.message || (language === 'ar' ? 'تعذر اعتماد التحويل' : 'Transfer failed')); return; }
            }
            save(orders.map(o => o.id === id ? { ...o, status: 'approved' } : o));
            return;
        }

        const res = adjustStock(order.items.map(it => ({
            id: order.id,
            itemId: it.itemId,
            warehouseId: order.warehouseId,
            delta: order.type === 'add' ? it.qty : -it.qty,
            reason: order.notes || (order.type === 'add' ? (language === 'ar' ? 'إذن إضافة مخزون' : 'Stock addition order') : (language === 'ar' ? 'إذن صرف مخزون' : 'Stock issue order')),
        })));
        if (!res.ok) { showAlert(res.message || (language === 'ar' ? 'تعذر اعتماد الإذن' : 'Failed to approve order')); return; }
        save(orders.map(o => o.id === id ? { ...o, status: 'approved' } : o));
    };

    const handleDelete = async (id: string) => {
        const order = orders.find(o => o.id === id);
        if (!order || order.status !== 'pending') return;
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف/إلغاء هذا الإذن؟' : 'Delete/Cancel this order?')) {
            save(orders.filter(o => o.id !== id));
        }
    };

    const whName = (id?: string) => warehouses.find(w => w.id === id)?.name || '-';

    const stats = useMemo(() => ({ total: orders.length, pending: orders.filter(o => o.status === 'pending').length }), [orders]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'أذونات المخزن' : 'Stock Orders'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'إصدار واعتماد أذونات الإضافة والصرف والتحويل المخزني' : 'Create and approve stock addition, issue, and transfer vouchers'}</p>
                </div>
                {allowed('stock_orders', 'create') && <button onClick={openNewModal} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{language === 'ar' ? 'إذن جديد' : 'New Order'}</button>}
            </div>

            <div className="grid grid-cols-2 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الأذونات' : 'Total Orders'}</p><p className="text-xl font-black text-textPrimary">{stats.total}</p></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{language === 'ar' ? 'في الانتظار' : 'Pending'}</p><p className="text-xl font-black text-primary">{stats.pending}</p></div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-x-auto">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'النوع' : 'Type'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الصنف' : 'Item'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المخزن' : 'Warehouse'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الكمية' : 'Qty'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                    </tr></thead>
                    <tbody>
                        {orders.length === 0 ? <tr><td colSpan={7} className="p-4 sm:p-6 text-center text-secondary">{language === 'ar' ? 'لا توجد أذونات' : 'No orders'}</td></tr> :
                            orders.map(o => (
                                <tr key={o.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 text-secondary">{new Date(o.date).toLocaleDateString('ar-EG')}</td>
                                    <td className="p-3 text-center"><span className={`px-3 py-1 rounded-lg text-xs font-black ${o.type === 'add' ? 'bg-accentGreen/10 text-accentGreen' : o.type === 'issue' ? 'bg-red-500/10 text-red-500' : 'bg-accentBlue/10 text-accentBlue'}`}>{o.type === 'add' ? (language === 'ar' ? 'إضافة' : 'Add') : o.type === 'issue' ? (language === 'ar' ? 'صرف' : 'Issue') : (language === 'ar' ? 'تحويل' : 'Transfer')}</span></td>
                                    <td className="p-3 text-textPrimary">{o.items.map(i => i.itemName).join('، ')}</td>
                                    <td className="p-3 text-secondary text-sm">
                                        {o.type === 'transfer' ? `${whName(o.fromWarehouseId)} ← ${whName(o.toWarehouseId)}` : whName(o.warehouseId)}
                                    </td>
                                    <td className="p-3 font-black">{o.items.map(i => i.qty).join(' / ')}</td>
                                    <td className="p-3 text-center"><span className={`px-3 py-1 rounded-lg text-xs font-black ${o.status === 'approved' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-primary/10 text-primary'}`}>{o.status === 'approved' ? (language === 'ar' ? 'معتمد' : 'Approved') : (language === 'ar' ? 'معلق' : 'Pending')}</span></td>
                                    <td className="p-3 text-center">
                                        {o.status === 'pending' && (
                                            <div className="flex items-center justify-center gap-2">
                                                {allowed('stock_orders', 'approve') && <button onClick={() => approve(o.id)} title={language === 'ar' ? 'اعتماد' : 'Approve'} className="p-2 bg-accentGreen/10 text-accentGreen rounded-lg hover:bg-accentGreen hover:text-white transition-all"><CheckCircle size={16} /></button>}
                                                {allowed('stock_orders', 'void') && <button onClick={() => handleDelete(o.id)} title={language === 'ar' ? 'حذف / إلغاء' : 'Delete / Cancel'} className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={16} /></button>}
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>

            {showModal && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5">
                    <div className="flex justify-between items-center mb-4"><h3 className="text-xl font-black text-textPrimary">{language === 'ar' ? 'إذن جديد' : 'New Order'}</h3><button onClick={() => setShowModal(false)} className="text-secondary"><XCircle size={22} /></button></div>
                    <div className="space-y-4">
                        <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.type} placeholder={language === 'ar' ? 'اختر نوع الإذن...' : 'Select order type...'} onChange={e => setFormData({ ...formData, type: e.target.value as 'add' | 'issue' | 'transfer' })}>
                            <option value="add">{language === 'ar' ? 'إذن إضافة' : 'Add'}</option>
                            <option value="issue">{language === 'ar' ? 'إذن صرف' : 'Issue'}</option>
                            <option value="transfer">{language === 'ar' ? 'إذن تحويل' : 'Transfer'}</option>
                        </Select>
                        <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.itemId} placeholder={language === 'ar' ? 'اختر الصنف...' : 'Select Item...'} onChange={e => setFormData({ ...formData, itemId: e.target.value })}>
                            <option value="">{language === 'ar' ? 'اختر الصنف' : 'Select Item'}</option>
                            {inventory.map(i => <option key={i.id} value={i.id}>{language === 'ar' ? i.nameAr : i.nameEn}</option>)}
                        </Select>

                        {formData.type === 'transfer' ? (
                            <div className="grid grid-cols-2 gap-3">
                                <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.fromWarehouseId} placeholder={language === 'ar' ? 'من مخزن...' : 'From warehouse...'} onChange={e => setFormData({ ...formData, fromWarehouseId: e.target.value })}>
                                    <option value="">{language === 'ar' ? 'من مخزن' : 'From'}</option>
                                    {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                                </Select>
                                <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.toWarehouseId} placeholder={language === 'ar' ? 'إلى مخزن...' : 'To warehouse...'} onChange={e => setFormData({ ...formData, toWarehouseId: e.target.value })}>
                                    <option value="">{language === 'ar' ? 'إلى مخزن' : 'To'}</option>
                                    {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                                </Select>
                            </div>
                        ) : (
                            <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.warehouseId} placeholder={language === 'ar' ? 'اختر المخزن...' : 'Select warehouse...'} onChange={e => setFormData({ ...formData, warehouseId: e.target.value })}>
                                <option value="">{language === 'ar' ? 'اختر المخزن' : 'Select Warehouse'}</option>
                                {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                            </Select>
                        )}

                        {lines.length > 0 && <ul className="space-y-1">
                            {lines.map(l => {
                                const inv = inventory.find(i => i.id === l.itemId);
                                return <li key={l.itemId} className="flex justify-between items-center bg-background rounded-xl px-3 py-2 text-sm font-bold text-textPrimary">
                                    <span>{inv ? (language === 'ar' ? inv.nameAr : inv.nameEn) : l.itemId} × {l.qty}</span>
                                    <button onClick={() => setLines(prev => prev.filter(x => x.itemId !== l.itemId))} className="text-red-500"><Trash2 size={14} /></button>
                                </li>;
                            })}
                        </ul>}
                        <NumberInput type="number" placeholder={language === 'ar' ? 'الكمية' : 'Quantity'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.qty || ''} onChange={e => setFormData({ ...formData, qty: Number(e.target.value) })} />
                        <input type="text" placeholder={language === 'ar' ? 'ملاحظات (اختياري)' : 'Notes (optional)'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.notes} onChange={e => setFormData({ ...formData, notes: e.target.value })} />
                        <button onClick={addLine} className="w-full bg-background border border-primary text-primary py-2.5 rounded-2xl font-black text-sm">{language === 'ar' ? '+ إضافة صنف آخر' : '+ Add another item'}</button>
                        <button onClick={handleAdd} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'حفظ الإذن' : 'Save order'}</button>
                    </div>
                </div>
            </div>}
        </div>
    );
};

export default StockOrders;

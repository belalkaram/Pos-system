// إدارة العملاء - خصومات العملاء
// تحديد الخصومات المسموحة لكل عميل

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import {
    Percent, Search, Plus, XCircle, Trash2, Edit3,
    User
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { Select, NumberInput } from '../../components/ui/fields';
import PricingAndDiscounts from './PricingAndDiscounts';

interface CustomerDiscount {
    id: string;
    customerId: string;
    customerName: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    minPurchase?: number;
    maxDiscount?: number;
    isActive: boolean;
}

export const CustomerDiscountsSection: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { customers, settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [discounts, setDiscounts] = useState<CustomerDiscount[]>(() => {
        const saved = localStorage.getItem('customer_discounts');
        return saved ? JSON.parse(saved) : [];
    });

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [editingDiscount, setEditingDiscount] = useState<CustomerDiscount | null>(null);
    const [formData, setFormData] = useState({
        customerId: '',
        discountType: 'percentage' as 'percentage' | 'fixed',
        discountValue: 0,
        minPurchase: 0,
        maxDiscount: 0
    });

    const saveDiscounts = (data: CustomerDiscount[]) => {
        localStorage.setItem('customer_discounts', JSON.stringify(data));
        setDiscounts(data);
    };

    const filteredDiscounts = discounts.filter(d =>
        d.customerName.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const clampDiscountValue = (type: 'percentage' | 'fixed', value: number) =>
        type === 'percentage' ? Math.max(0, Math.min(100, value)) : Math.max(0, value);

    const handleAdd = () => {
        const discountValue = clampDiscountValue(formData.discountType, formData.discountValue);
        if (!formData.customerId || discountValue <= 0) {
            showAlert(language === 'ar' ? 'يرجى اختيار العميل وإدخال قيمة الخصم' : 'Please select customer and enter discount value');
            return;
        }

        const customer = customers.find(c => c.id === formData.customerId);
        if (!customer) return;

        const newDiscount: CustomerDiscount = {
            id: Date.now().toString(),
            customerId: formData.customerId,
            customerName: customer.name,
            discountType: formData.discountType,
            discountValue,
            minPurchase: formData.minPurchase || undefined,
            maxDiscount: formData.maxDiscount || undefined,
            isActive: true
        };

        saveDiscounts([...discounts, newDiscount]);
        closeModal();
    };

    const handleEdit = () => {
        if (!editingDiscount) return;
        const discountValue = clampDiscountValue(formData.discountType, formData.discountValue);
        if (discountValue <= 0) {
            showAlert(language === 'ar' ? 'يرجى إدخال قيمة خصم صحيحة' : 'Please enter a valid discount value');
            return;
        }

        const customer = customers.find(c => c.id === formData.customerId);

        saveDiscounts(discounts.map(d => d.id === editingDiscount.id ? {
            ...d,
            customerId: formData.customerId,
            customerName: customer?.name || d.customerName,
            discountType: formData.discountType,
            discountValue,
            minPurchase: formData.minPurchase || undefined,
            maxDiscount: formData.maxDiscount || undefined
        } : d));
        closeModal();
    };

    const openEditModal = (discount: CustomerDiscount) => {
        setEditingDiscount(discount);
        setFormData({
            customerId: discount.customerId,
            discountType: discount.discountType,
            discountValue: discount.discountValue,
            minPurchase: discount.minPurchase || 0,
            maxDiscount: discount.maxDiscount || 0
        });
        setShowModal(true);
    };

    const closeModal = () => {
        setShowModal(false);
        setEditingDiscount(null);
        setFormData({ customerId: '', discountType: 'percentage', discountValue: 0, minPurchase: 0, maxDiscount: 0 });
    };

    const handleDelete = async (id: string) => {
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا الخصم؟' : 'Delete this discount?')) {
            saveDiscounts(discounts.filter(d => d.id !== id));
        }
    };

    const toggleActive = (id: string) => {
        saveDiscounts(discounts.map(d => d.id === id ? { ...d, isActive: !d.isActive } : d));
    };

    const stats = useMemo(() => ({
        total: discounts.length,
        active: discounts.filter(d => d.isActive).length,
        customersWithDiscount: new Set(discounts.map(d => d.customerId)).size
    }), [discounts]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'خصومات العملاء' : 'Customer Discounts'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'تحديد الخصومات المسموحة لكل عميل' : 'Define allowed discounts per customer'}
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

                    {allowed('customer_discounts', 'create') && <button aria-label={language === 'ar' ? 'خصم جديد' : 'New Discount'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'خصم جديد' : 'New Discount'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Percent className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الخصومات' : 'Total Discounts'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.total}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <Percent className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'خصومات نشطة' : 'Active Discounts'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.active}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <User className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عملاء بخصومات' : 'Customers w/ Discounts'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.customersWithDiscount}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Discounts Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredDiscounts.map(discount => (
                    <div key={discount.id} className={`bg-surface p-4 rounded-3xl border transition-all group ${discount.isActive ? 'border-cardAccent hover:border-primary/40' : 'border-red-500/20 opacity-60'}`}>
                        <div className="flex items-start justify-between mb-4">
                            <div className="flex items-center gap-3">
                                <div className="w-12 h-12 rounded-xl bg-accentGreen/10 flex items-center justify-center">
                                    <Percent className="text-accentGreen" size={24} />
                                </div>
                                <div>
                                    <h3 className="font-black text-textPrimary">{discount.customerName}</h3>
                                    <p className="text-xs text-secondary">
                                        {discount.discountType === 'percentage' ? (language === 'ar' ? 'نسبة مئوية' : 'Percentage') : (language === 'ar' ? 'مبلغ ثابت' : 'Fixed')}
                                    </p>
                                </div>
                            </div>
                            <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                {allowed('customer_discounts', 'update') && <button onClick={() => openEditModal(discount)} className="p-2 bg-background border border-cardAccent text-primary rounded-lg hover:bg-primary hover:text-background transition-all">
                                    <Edit3 size={14} />
                                </button>}
                                {allowed('customer_discounts', 'delete') && <button onClick={() => handleDelete(discount.id)} className="p-2 bg-background border border-cardAccent text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all">
                                    <Trash2 size={14} />
                                </button>}
                            </div>
                        </div>

                        <div className="bg-background rounded-xl p-4 border border-cardAccent mb-3">
                            <div className="text-center">
                                <span className="text-2xl font-black text-accentGreen">
                                    {discount.discountValue}{discount.discountType === 'percentage' ? '%' : ` ${currency}`}
                                </span>
                            </div>
                        </div>

                        <div className="flex items-center justify-between text-sm">
                            {discount.minPurchase && (
                                <span className="text-secondary">
                                    {language === 'ar' ? 'الحد الأدنى:' : 'Min:'} {discount.minPurchase.toLocaleString()}
                                </span>
                            )}
                            <button disabled={!allowed('customer_discounts', 'update')}
                                onClick={() => toggleActive(discount.id)}
                                className={`px-3 py-1 rounded-lg text-xs font-black ${discount.isActive ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}
                            >
                                {discount.isActive ? (language === 'ar' ? 'نشط' : 'Active') : (language === 'ar' ? 'معطل' : 'Inactive')}
                            </button>
                        </div>
                    </div>
                ))}
                {filteredDiscounts.length === 0 && (
                    <div className="col-span-full text-center py-10">
                        <Percent size={48} className="mx-auto text-secondary/30 mb-4" />
                        <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد خصومات' : 'No discounts found'}</p>
                    </div>
                )}
            </div>

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {editingDiscount ? (language === 'ar' ? 'تعديل الخصم' : 'Edit Discount') : (language === 'ar' ? 'خصم جديد' : 'New Discount')}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'العميل' : 'Customer'} *
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.customerId}
                                    placeholder={language === 'ar' ? 'اختر العميل...' : 'Select Customer...'}
                                    onChange={e => setFormData({ ...formData, customerId: e.target.value })}
                                >
                                    <option value="">{language === 'ar' ? 'اختر العميل...' : 'Select Customer...'}</option>
                                    {customers.map(c => (
                                        <option key={c.id} value={c.id}>{c.name}</option>
                                    ))}
                                </Select>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'نوع الخصم' : 'Type'}
                                    </label>
                                    <Select
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.discountType}
                                        placeholder={language === 'ar' ? 'اختر نوع الخصم...' : 'Select type...'}
                                        onChange={e => setFormData({ ...formData, discountType: e.target.value as 'percentage' | 'fixed' })}
                                    >
                                        <option value="percentage">{language === 'ar' ? 'نسبة مئوية' : 'Percentage'}</option>
                                        <option value="fixed">{language === 'ar' ? 'مبلغ ثابت' : 'Fixed Amount'}</option>
                                    </Select>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'القيمة' : 'Value'} *
                                    </label>
                                    <NumberInput
                                        type="number"
                                        min={0}
                                        max={formData.discountType === 'percentage' ? 100 : undefined}
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.discountValue || ''}
                                        onChange={e => setFormData({ ...formData, discountValue: Number(e.target.value) })}
                                        placeholder="0"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'الحد الأدنى للشراء' : 'Min Purchase'}
                                    </label>
                                    <NumberInput
                                        type="number"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.minPurchase || ''}
                                        onChange={e => setFormData({ ...formData, minPurchase: Number(e.target.value) })}
                                        placeholder="0.00"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'الحد الأقصى للخصم' : 'Max Discount'}
                                    </label>
                                    <NumberInput
                                        type="number"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.maxDiscount || ''}
                                        onChange={e => setFormData({ ...formData, maxDiscount: Number(e.target.value) })}
                                        placeholder="0.00"
                                    />
                                </div>
                            </div>

                            <button
                                onClick={editingDiscount ? handleEdit : handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {editingDiscount ? (language === 'ar' ? 'حفظ التعديلات' : 'Save Changes') : (language === 'ar' ? 'إضافة الخصم' : 'Add Discount')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const CustomerDiscounts: React.FC = () => <PricingAndDiscounts focusSection="discounts" />;

export default CustomerDiscounts;

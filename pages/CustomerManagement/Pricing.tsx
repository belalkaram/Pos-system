// إدارة العملاء - أسعار العملاء
// تخصيص أسعار خاصة لكل عميل

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import {
    Tag, Search, Plus, XCircle, Trash2,
    User, Package, DollarSign
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { Select, NumberInput } from '../../components/ui/fields';
import PricingAndDiscounts from './PricingAndDiscounts';

interface CustomerPrice {
    id: string;
    customerId: string;
    customerName: string;
    itemId: string;
    itemName: string;
    standardPrice: number;
    customPrice: number;
}

export const CustomerPricingSection: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { customers, menuItems: inventory, settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [prices, setPrices] = useState<CustomerPrice[]>(() => {
        const saved = localStorage.getItem('customer_prices');
        return saved ? JSON.parse(saved) : [];
    });

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCustomer, setSelectedCustomer] = useState<string>('all');
    const [formData, setFormData] = useState({
        customerId: '',
        itemId: '',
        customPrice: 0
    });

    const savePrices = (data: CustomerPrice[]) => {
        localStorage.setItem('customer_prices', JSON.stringify(data));
        setPrices(data);
    };

    const filteredPrices = prices.filter(p => {
        const matchesSearch = p.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
            p.itemName.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesCustomer = selectedCustomer === 'all' || p.customerId === selectedCustomer;
        return matchesSearch && matchesCustomer;
    });

    const handleAdd = () => {
        if (!formData.customerId || !formData.itemId || formData.customPrice <= 0) {
            showAlert(language === 'ar' ? 'يرجى اختيار العميل والصنف وإدخال السعر' : 'Please select customer, item and enter price');
            return;
        }

        const customer = customers.find(c => c.id === formData.customerId);
        const item = inventory.find(i => i.id === formData.itemId);
        if (!customer || !item) return;

        // Check if already exists
        const exists = prices.find(p => p.customerId === formData.customerId && p.itemId === formData.itemId);
        if (exists) {
            savePrices(prices.map(p =>
                p.customerId === formData.customerId && p.itemId === formData.itemId
                    ? { ...p, customPrice: formData.customPrice }
                    : p
            ));
        } else {
            const newPrice: CustomerPrice = {
                id: Date.now().toString(),
                customerId: formData.customerId,
                customerName: customer.name,
                itemId: formData.itemId,
                itemName: item.nameAr,
                standardPrice: item.basePrice,
                customPrice: formData.customPrice
            };
            savePrices([...prices, newPrice]);
        }
        closeModal();
    };

    const closeModal = () => {
        setShowModal(false);
        setFormData({ customerId: '', itemId: '', customPrice: 0 });
    };

    const handleDelete = async (id: string) => {
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا السعر؟' : 'Delete this price?')) {
            savePrices(prices.filter(p => p.id !== id));
        }
    };

    const stats = useMemo(() => ({
        totalPrices: prices.length,
        customersWithPrices: new Set(prices.map(p => p.customerId)).size,
        itemsWithPrices: new Set(prices.map(p => p.itemId)).size
    }), [prices]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'أسعار العملاء' : 'Customer Pricing'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'تخصيص أسعار خاصة لكل عميل' : 'Customize prices for each customer'}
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

                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={selectedCustomer}
                        onChange={(e) => setSelectedCustomer(e.target.value)}
                    >
                        <option value="all">{language === 'ar' ? 'جميع العملاء' : 'All Customers'}</option>
                        {customers.map(c => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                    </Select>

                    {allowed('customer_pricing', 'create') && <button aria-label={language === 'ar' ? 'سعر خاص' : 'Custom Price'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'سعر خاص' : 'Custom Price'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Tag className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الأسعار' : 'Total Prices'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.totalPrices}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <User className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عملاء بأسعار خاصة' : 'Customers w/ Prices'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.customersWithPrices}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <Package className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'أصناف بأسعار خاصة' : 'Items w/ Prices'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.itemsWithPrices}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Prices Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'العميل' : 'Customer'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الصنف' : 'Item'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'السعر الأساسي' : 'Standard'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'السعر الخاص' : 'Custom'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الفرق' : 'Diff'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'حذف' : 'Delete'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredPrices.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="p-4 sm:p-6 text-center">
                                    <Tag size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد أسعار خاصة' : 'No custom prices found'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredPrices.map(price => {
                                const diff = price.customPrice - price.standardPrice;
                                const diffPercent = price.standardPrice > 0 ? ((diff / price.standardPrice) * 100).toFixed(1) : null;
                                return (
                                    <tr key={price.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                        <td className="p-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-xl bg-accentBlue/10 flex items-center justify-center font-black text-accentBlue">
                                                    {price.customerName.charAt(0)}
                                                </div>
                                                <span className="font-black text-textPrimary">{price.customerName}</span>
                                            </div>
                                        </td>
                                        <td className="p-3"><span className="font-bold text-textPrimary">{price.itemName}</span></td>
                                        <td className="p-3"><span className="text-secondary line-through">{price.standardPrice.toLocaleString()} {currency}</span></td>
                                        <td className="p-3"><span className="font-black text-primary">{price.customPrice.toLocaleString()} {currency}</span></td>
                                        <td className="p-3 text-center">
                                            <span className={`px-2 py-1 rounded-lg text-xs font-black ${diff < 0 ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>
                                                {diffPercent !== null ? `${diff > 0 ? '+' : ''}${diffPercent}%` : '—'}
                                            </span>
                                        </td>
                                        <td className="p-3 text-center">
                                            {allowed('customer_pricing', 'delete') && <button onClick={() => handleDelete(price.id)} className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all">
                                                <Trash2 size={14} />
                                            </button>}
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {language === 'ar' ? 'سعر خاص جديد' : 'New Custom Price'}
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

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الصنف' : 'Item'} *
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.itemId}
                                    placeholder={language === 'ar' ? 'اختر الصنف...' : 'Select Item...'}
                                    onChange={e => {
                                        const item = inventory.find(i => i.id === e.target.value);
                                        setFormData({ ...formData, itemId: e.target.value, customPrice: item?.basePrice || 0 });
                                    }}
                                >
                                    <option value="">{language === 'ar' ? 'اختر الصنف...' : 'Select Item...'}</option>
                                    {inventory.map(item => (
                                        <option key={item.id} value={item.id}>{item.nameAr} ({item.basePrice} {currency})</option>
                                    ))}
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'السعر الخاص' : 'Custom Price'} *
                                </label>
                                <NumberInput
                                    type="number"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold text-xl focus:border-primary outline-none"
                                    value={formData.customPrice || ''}
                                    onChange={e => setFormData({ ...formData, customPrice: Number(e.target.value) })}
                                    placeholder="0.00"
                                />
                            </div>

                            <button
                                onClick={handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {language === 'ar' ? 'حفظ السعر' : 'Save Price'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const CustomerPricing: React.FC = () => <PricingAndDiscounts focusSection="pricing" />;

export default CustomerPricing;

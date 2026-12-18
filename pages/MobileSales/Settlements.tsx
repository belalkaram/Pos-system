// المبيعات المتنقلة - التسويات
// تسوية حسابات السيارات والمندوبين

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToastStore } from '../../store/toastStore';
import { vehicleDayTotals } from '../../services/mobileSales';
import { round2 } from '../../services/money';
import { TREASURY_PREFIX } from '../../services/treasuryPrefixes';
import {
    Calculator, Search, Car, DollarSign,
    CheckCircle, Clock, FileText, Plus, XCircle
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { Select, DateInput, NumberInput } from '../../components/ui/fields';

import { RangeFilter, useRangeBounds } from '../../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../../services/dashboard/range';
interface Settlement {
    id: string;
    vehicleId: string;
    vehiclePlate: string;
    driverName: string;
    date: string;
    salesTotal: number;
    expectedCash?: number;
    cashCollected: number;
    debtsCollected: number;
    expenses: number;
    netAmount: number;
    status: 'pending' | 'approved';
    notes?: string;
}

const Settlements: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { settings, addTransaction } = useData();
    const { addToast } = useToastStore();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const vehicles = useMemo(() => {
        const saved = localStorage.getItem('mobile_sales_vehicles');
        return saved ? JSON.parse(saved) : [];
    }, []);

    const [settlements, setSettlements] = useState<Settlement[]>(() => {
        const saved = localStorage.getItem('vehicle_settlements');
        return saved ? JSON.parse(saved) : [];
    });

    const today = new Date().toISOString().split('T')[0];
    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [filterStatus, setFilterStatus] = useState<string>('all');
    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('all'));
    const { range: periodRange } = useRangeBounds(rangeSpec);
    const [formData, setFormData] = useState({
        vehicleId: '',
        date: today,
        salesTotal: 0,
        cashCollected: 0,
        debtsCollected: 0,
        expenses: 0,
        notes: ''
    });

    const saveSettlements = (data: Settlement[]) => {
        localStorage.setItem('vehicle_settlements', JSON.stringify(data));
        setSettlements(data);
    };

    // expected figures come from the delivered operations of the selected date, not from typed numbers
    const dayTotals = (vehicleId: string, date: string) => {
        const ops = JSON.parse(localStorage.getItem('mobile_sales_operations') || '[]');
        return vehicleDayTotals(ops, vehicleId, date);
    };
    const expected = formData.vehicleId ? dayTotals(formData.vehicleId, formData.date || today) : null;
    const expectedNetCash = expected ? round2(expected.cashSales - formData.expenses) : null;
    const previewVariance = expectedNetCash !== null ? round2(formData.cashCollected - expectedNetCash) : null;

    const filteredSettlements = settlements.filter(s => {
        const matchesSearch = s.vehiclePlate.includes(searchQuery) || s.driverName.includes(searchQuery);
        const matchesFilter = filterStatus === 'all' || s.status === filterStatus;
        return matchesSearch && matchesFilter && inRangeValue(s.date, periodRange);
    });

    const handleAdd = () => {
        if (!formData.vehicleId) {
            showAlert(language === 'ar' ? 'يرجى اختيار السيارة' : 'Please select vehicle');
            return;
        }
        const settlementDate = formData.date || today;
        if (settlements.some(s => s.vehicleId === formData.vehicleId && s.date === settlementDate)) {
            showAlert(language === 'ar' ? 'توجد تسوية مسجلة بالفعل لهذه السيارة في نفس التاريخ' : 'A settlement already exists for this vehicle on this date');
            return;
        }

        const vehicle = vehicles.find((v: any) => v.id === formData.vehicleId);
        const day = dayTotals(formData.vehicleId, settlementDate);
        // cashCollected is the physical net cash handed over after the driver paid expenses out of the day's cash
        const netAmount = round2(formData.cashCollected);

        const newSettlement: Settlement = {
            id: Date.now().toString(),
            vehicleId: formData.vehicleId,
            vehiclePlate: vehicle?.plateNumber || '',
            driverName: vehicle?.driverName || '',
            date: settlementDate,
            salesTotal: day.salesTotal,
            expectedCash: day.cashSales,
            cashCollected: formData.cashCollected,
            debtsCollected: 0,
            expenses: formData.expenses,
            netAmount,
            status: 'pending',
            notes: formData.notes
        };

        saveSettlements([...settlements, newSettlement]);
        closeModal();
    };

    const approveSettlement = (id: string) => {
        const st = settlements.find(x => x.id === id);
        if (!st || st.status === 'approved') return;

        if (settlements.some(x => x.id !== st.id && x.vehicleId === st.vehicleId && x.date === st.date && x.status === 'approved')) {
            showAlert(language === 'ar' ? 'يوجد تسوية معتمدة مسبقاً لهذه السيارة في نفس التاريخ' : 'An approved settlement already exists for this vehicle on this date');
            return;
        }

        const now = new Date().toISOString();
        // expenses paid by the driver out of the day's cash; expected net cash = expectedCash - expenses
        if (st.expenses > 0) {
            const resExp = addTransaction({
                id: `${TREASURY_PREFIX.SETTLEMENT}${st.id}-EXP`,
                type: 'expense',
                category: 'general',
                amount: st.expenses,
                date: now,
                description: language === 'ar' ? `مصروفات سيارة ${st.vehiclePlate}` : `Vehicle expenses ${st.vehiclePlate}`
            });
            if (!resExp.ok) {
                showAlert(resExp.message || (language === 'ar' ? 'تعذر تسجيل مصروفات التسوية' : 'Failed to post settlement expenses'));
                return;
            }
        }

        const diff = round2((st.expectedCash ?? 0) - st.expenses - st.cashCollected);
        if (st.expectedCash !== undefined && diff !== 0) {
            const resDiff = addTransaction({
                id: `${TREASURY_PREFIX.SETTLEMENT}${st.id}-DIFF`,
                type: diff > 0 ? 'expense' : 'income',
                category: 'other',
                amount: Math.abs(diff),
                date: now,
                description: language === 'ar' ? `${diff > 0 ? 'عجز' : 'زيادة'} تسوية سيارة ${st.vehiclePlate}` : `Vehicle ${st.vehiclePlate} settlement ${diff > 0 ? 'shortage' : 'surplus'}`
            });
            if (!resDiff.ok) {
                showAlert(resDiff.message || (language === 'ar' ? 'تعذر تسجيل فرق التسوية' : 'Failed to post settlement variance'));
                return;
            }
            addToast(language === 'ar' ? `${diff > 0 ? 'عجز' : 'زيادة'} في التسوية: ${Math.abs(diff).toLocaleString()}` : `Settlement ${diff > 0 ? 'shortage' : 'surplus'}: ${Math.abs(diff).toLocaleString()}`, diff > 0 ? 'error' : 'info');
        }

        saveSettlements(settlements.map(s => s.id === id ? { ...s, status: 'approved' as const } : s));
    };

    const closeModal = () => {
        setShowModal(false);
        setFormData({ vehicleId: '', date: today, salesTotal: 0, cashCollected: 0, debtsCollected: 0, expenses: 0, notes: '' });
    };

    const stats = useMemo(() => ({
        total: settlements.length,
        pending: settlements.filter(s => s.status === 'pending').length,
        totalNet: settlements.reduce((sum, s) => sum + s.netAmount, 0),
        todayNet: settlements.filter(s => s.date === new Date().toISOString().split('T')[0]).reduce((sum, s) => sum + s.netAmount, 0)
    }), [settlements]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'التسويات' : 'Settlements'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'تسوية حسابات السيارات والمندوبين' : 'Vehicle and driver account settlements'}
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

                    <RangeFilter value={rangeSpec} onChange={setRangeSpec} language={language} label={language === 'ar' ? 'فلتر التسويات' : 'Settlements filter'} />
                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value)}
                    >
                        <option value="all">{language === 'ar' ? 'الكل' : 'All'}</option>
                        <option value="pending">{language === 'ar' ? 'معلق' : 'Pending'}</option>
                        <option value="approved">{language === 'ar' ? 'معتمد' : 'Approved'}</option>
                    </Select>

                    {allowed('settlements', 'create') && <button aria-label={language === 'ar' ? 'تسوية جديدة' : 'New Settlement'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'تسوية جديدة' : 'New Settlement'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <FileText className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي التسويات' : 'Total'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.total}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <Clock className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'معلقة' : 'Pending'}</p>
                            <p className="text-xl font-black text-red-500">{stats.pending}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <DollarSign className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'صافي اليوم' : 'Today Net'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.todayNet.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <Calculator className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الصافي' : 'Total Net'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.totalNet.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Settlements Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'السيارة' : 'Vehicle'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'النقدي المسلم' : 'Cash Handed'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المتوقع بعد المصروفات' : 'Expected Net'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المصروفات' : 'Expenses'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الصافي' : 'Net'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'اعتماد' : 'Approve'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredSettlements.length === 0 ? (
                            <tr>
                                <td colSpan={8} className="p-4 sm:p-6 text-center">
                                    <Calculator size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد تسويات' : 'No settlements found'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredSettlements.map(s => (
                                <tr key={s.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                    <td className="p-3">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                                                <Car className="text-primary" size={18} />
                                            </div>
                                            <div>
                                                <span className="font-black text-textPrimary block">{s.vehiclePlate}</span>
                                                <span className="text-xs text-secondary">{s.driverName}</span>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="p-3"><span className="text-secondary font-bold">{new Date(s.date).toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US')}</span></td>
                                    <td className="p-3"><span className="font-bold text-accentGreen">{s.cashCollected.toLocaleString()}</span></td>
                                    <td className="p-3"><span className="font-bold text-accentBlue">{round2((s.expectedCash ?? 0) - s.expenses).toLocaleString()}</span></td>
                                    <td className="p-3"><span className="font-bold text-red-500">-{s.expenses.toLocaleString()}</span></td>
                                    <td className="p-3"><span className="font-black text-primary text-lg">{s.netAmount.toLocaleString()} {currency}</span></td>
                                    <td className="p-3 text-center">
                                        <span className={`px-3 py-1 rounded-lg text-xs font-black ${s.status === 'approved' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>
                                            {s.status === 'approved' ? (language === 'ar' ? 'معتمد' : 'Approved') : (language === 'ar' ? 'معلق' : 'Pending')}
                                        </span>
                                    </td>
                                    <td className="p-3 text-center">
                                        {s.status === 'pending' && (
                                            (allowed('settlements', 'approve') && <button
                                                onClick={() => approveSettlement(s.id)}
                                                className="p-2 bg-accentGreen/10 text-accentGreen rounded-lg hover:bg-accentGreen hover:text-white transition-all"
                                            >
                                                <CheckCircle size={14} />
                                            </button>)
                                        )}
                                    </td>
                                </tr>
                            ))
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
                                {language === 'ar' ? 'تسوية جديدة' : 'New Settlement'}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'السيارة' : 'Vehicle'} *
                                    </label>
                                    <Select
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.vehicleId}
                                        placeholder={language === 'ar' ? 'اختر السيارة...' : 'Select Vehicle...'}
                                        onChange={e => setFormData({ ...formData, vehicleId: e.target.value })}
                                    >
                                        <option value="">{language === 'ar' ? 'اختر السيارة...' : 'Select Vehicle...'}</option>
                                        {vehicles.map((v: any) => (
                                            <option key={v.id} value={v.id}>{v.plateNumber} - {v.driverName}</option>
                                        ))}
                                    </Select>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'تاريخ التسوية' : 'Settlement Date'}
                                    </label>
                                    <DateInput
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.date}
                                        onChange={e => setFormData({ ...formData, date: e.target.value })}
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'النقدي المسلم (بعد المصروفات)' : 'Cash Handed Over'}
                                    </label>
                                    <NumberInput
                                        type="number"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.cashCollected || ''}
                                        onChange={e => setFormData({ ...formData, cashCollected: Number(e.target.value) })}
                                        placeholder="0.00"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'المبيعات النقدية المتوقعة' : 'Expected Cash Sales'}
                                    </label>
                                    <div className="w-full p-3 bg-background/50 border border-cardAccent rounded-2xl text-textPrimary font-black">
                                        {expected ? `${expected.cashSales.toLocaleString()} ${currency}` : '—'}
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'المصروفات المدفوعة من العهدة' : 'Expenses Paid by Driver'}
                                </label>
                                <NumberInput
                                    type="number"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.expenses || ''}
                                    onChange={e => setFormData({ ...formData, expenses: Number(e.target.value) })}
                                    placeholder="0.00"
                                />
                            </div>

                            {/* Net & Variance Preview */}
                            <div className="bg-accentGreen/10 border border-accentGreen/20 rounded-2xl p-4 space-y-1.5">
                                <div className="flex justify-between text-xs font-bold text-secondary">
                                    <span>{language === 'ar' ? 'المتوقع تسليمه (النقدي - المصروفات):' : 'Expected Net (Cash - Expenses):'}</span>
                                    <span className="text-textPrimary font-black">{expectedNetCash !== null ? `${expectedNetCash.toLocaleString()} ${currency}` : '—'}</span>
                                </div>
                                <div className="flex justify-between text-sm font-black text-accentGreen">
                                    <span>{language === 'ar' ? 'صافي التسوية المستلم:' : 'Net Settlement Received:'}</span>
                                    <span>{round2(formData.cashCollected).toLocaleString()} {currency}</span>
                                </div>
                                {previewVariance !== null && previewVariance !== 0 && (
                                    <div className={`flex justify-between text-xs font-black ${previewVariance < 0 ? 'text-red-500' : 'text-accentBlue'}`}>
                                        <span>{previewVariance < 0 ? (language === 'ar' ? 'العجز:' : 'Shortage:') : (language === 'ar' ? 'الزيادة:' : 'Surplus:')}</span>
                                        <span>{Math.abs(previewVariance).toLocaleString()} {currency}</span>
                                    </div>
                                )}
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'ملاحظات' : 'Notes'}
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.notes}
                                    onChange={e => setFormData({ ...formData, notes: e.target.value })}
                                    placeholder={language === 'ar' ? 'ملاحظات التسوية...' : 'Settlement notes...'}
                                />
                            </div>

                            <button
                                onClick={handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {language === 'ar' ? 'حفظ التسوية' : 'Save Settlement'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Settlements;

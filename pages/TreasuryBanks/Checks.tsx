// الخزينة - إدارة الشيكات
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { useLedger } from '../../services/useLedger';
import { useToastStore } from '../../store/toastStore';
import { fromMinor, toMinor } from '../../services/money';
import { Plus, XCircle, CheckCircle } from 'lucide-react';
import { Select, DateInput, NumberInput } from '../../components/ui/fields';
import { RangeFilter, useRangeBounds } from '../../components/dashboard/RangeFilter';
import { RangeSpec, makeRangeSpec, inRangeValue } from '../../services/dashboard/range';
import { usePermissions } from '../../security/usePermissions';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

interface Check {
    id: string;
    number: string;
    bank: string;
    amount: number;
    date: string;
    dueDate: string;
    type: 'received' | 'issued';
    status: 'pending' | 'collected' | 'bounced';
    party: string;
    partyId?: string;
}

interface BankOption {
    id: string;
    name: string;
    isActive?: boolean;
}

const CheckManagement: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings, customers, suppliers, setCheckStatus } = useData();
    const { addToast } = useToastStore();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const dateLocale = language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US';
    const defaultBank = language === 'ar' ? 'البنك الرئيسي (1120)' : 'Main Bank (1120)';

    const [checks, setChecks] = useState<Check[]>(() => {
        try {
            return JSON.parse(localStorage.getItem('checks') || '[]');
        } catch {
            return [];
        }
    });
    const [showModal, setShowModal] = useState(false);
    const [filterType, setFilterType] = useState<string>('all');
    const [rangeSpec, setRangeSpec] = useState<RangeSpec>(() => makeRangeSpec('all'));
    const { range: periodRange } = useRangeBounds(rangeSpec);
    const [formData, setFormData] = useState({
        number: '',
        bank: defaultBank,
        amount: 0,
        dueDate: '',
        type: 'received' as 'received' | 'issued',
        partySelection: '',
        party: '',
        partyId: '',
    });

    const hasBanks = usePermissions().hasPage('basic-data.banks');
    const banks = useMemo<BankOption[]>(() => {
        if (!hasBanks) return [];
        try {
            const raw = localStorage.getItem('banks_list');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    }, [showModal, hasBanks]);

    const save = (data: Check[]) => {
        localStorage.setItem('checks', JSON.stringify(data));
        setChecks(data);
    };

    const resetForm = () => setFormData({
        number: '',
        bank: defaultBank,
        amount: 0,
        dueDate: '',
        type: 'received',
        partySelection: '',
        party: '',
        partyId: '',
    });

    const handleAdd = () => {
        if (!formData.number.trim() || formData.amount <= 0 || !formData.dueDate) {
            addToast(
                language === 'ar'
                    ? 'يرجى إدخال رقم الشيك والمبلغ وتاريخ الاستحقاق'
                    : 'Please enter check number, amount, and due date',
                'error'
            );
            return;
        }
        const partyName = formData.party.trim();
        if (!partyName) {
            addToast(language === 'ar' ? 'يرجى تحديد الطرف' : 'Please specify party', 'error');
            return;
        }
        const check: Check =
            {
                id: Date.now().toString(),
                number: formData.number.trim(),
                bank: formData.bank || defaultBank,
                amount: formData.amount,
                date: new Date().toISOString().split('T')[0],
                dueDate: formData.dueDate,
                type: formData.type,
                status: 'pending',
                party: partyName,
                partyId: formData.partyId || undefined,
            };
        if (!post(check, 'pending')) return;
        save([...checks, check]);
        setShowModal(false);
        resetForm();
    };

    // every status, pending included, is written to the journal
    const post = (c: Check, status: Check['status']) => {
        const r = setCheckStatus(
            { id: c.id, number: c.number, type: c.type, amount: c.amount, party: c.party, partyId: c.partyId, date: c.date },
            status
        );
        if (r && !r.ok) {
            addToast(r.message || (language === 'ar' ? 'تعذر تسجيل حالة الشيك' : 'Failed to update check status'), 'error');
            return false;
        }
        return true;
    };

    // pending checks saved before they were journalled get a button to record them
    const ledger = useLedger();
    const isJournalled = (id: string) => ledger.entries.some(e => e.sourceType === 'check_pending' && (e.sourceId === id || e.sourceId?.startsWith(id + '#')));

    const updateStatus = (id: string, status: Check['status']) => {
        const c = checks.find(x => x.id === id);
        if (!c || !post(c, status)) return;
        save(checks.map(x => x.id === id ? { ...x, status } : x));
    };

    // a check is filtered by its due date (issue date when no due date is set)
    const filtered = checks.filter(c => (filterType === 'all' || c.type === filterType) && inRangeValue(c.dueDate || c.date, periodRange));
    const stats = useMemo(() => ({
        received: fromMinor(checks.filter(c => c.type === 'received' && c.status === 'pending').reduce((s, c) => s + toMinor(c.amount), 0)),
        issued: fromMinor(checks.filter(c => c.type === 'issued' && c.status === 'pending').reduce((s, c) => s + toMinor(c.amount), 0)),
    }), [checks]);

    const partyOptions = formData.type === 'received' ? customers : suppliers;

    const formatDueDate = (d: string) => {
        if (!d || Number.isNaN(Date.parse(d))) return '-';
        return new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString(dateLocale);
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'إدارة الشيكات' : 'Check Management'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{language === 'ar' ? 'متابعة الشيكات الواردة والصادرة وتواريخ الاستحقاق والتحصيل' : 'Track received and issued checks, due dates, and collection status'}</p>
                </div>
                <div className="flex gap-3">
                    <RangeFilter value={rangeSpec} onChange={setRangeSpec} language={language} label={language === 'ar' ? 'فلتر الشيكات (تاريخ الاستحقاق)' : 'Checks filter (due date)'} />
                    <Select className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary" value={filterType} onChange={e => setFilterType(e.target.value)}>
                        <option value="all">{language === 'ar' ? 'الكل' : 'All'}</option>
                        <option value="received">{language === 'ar' ? 'واردة' : 'Received'}</option>
                        <option value="issued">{language === 'ar' ? 'صادرة' : 'Issued'}</option>
                    </Select>
                    {allowed('checks', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm"><Plus size={20} />{language === 'ar' ? 'شيك جديد' : 'New Check'}</button>}
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'شيكات واردة معلقة' : 'Pending Received'}</p>
                    <p className="text-xl font-black text-accentGreen">{stats.received.toLocaleString()} {currency}</p>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'شيكات صادرة معلقة' : 'Pending Issued'}</p>
                    <p className="text-xl font-black text-red-500">{stats.issued.toLocaleString()} {currency}</p>
                </div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الرقم' : 'Number'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'البنك' : 'Bank'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الطرف' : 'Party'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                        <th className="text-right p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الاستحقاق' : 'Due'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'النوع' : 'Type'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                        <th className="text-center p-3 text-xs font-black text-secondary uppercase">{language === 'ar' ? 'إجراء' : 'Action'}</th>
                    </tr></thead>
                    <tbody>
                        {filtered.length === 0 ? <tr><td colSpan={8} className="p-4 sm:p-6 text-center text-secondary">{language === 'ar' ? 'لا توجد شيكات' : 'No checks'}</td></tr> :
                            filtered.map(c => (
                                <tr key={c.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 font-black text-primary">{c.number}</td>
                                    <td className="p-3 text-secondary font-bold">{c.bank || defaultBank}</td>
                                    <td className="p-3 text-textPrimary">{c.party}</td>
                                    <td className="p-3 font-black">{c.amount.toLocaleString()} {currency}</td>
                                    <td className="p-3 text-secondary">{formatDueDate(c.dueDate)}</td>
                                    <td className="p-3 text-center"><span className={`px-3 py-1 rounded-lg text-xs font-black ${c.type === 'received' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>{c.type === 'received' ? (language === 'ar' ? 'وارد' : 'In') : (language === 'ar' ? 'صادر' : 'Out')}</span></td>
                                    <td className="p-3 text-center"><span className={`px-3 py-1 rounded-lg text-xs font-black ${c.status === 'collected' ? 'bg-accentGreen/10 text-accentGreen' : c.status === 'bounced' ? 'bg-red-500/10 text-red-500' : 'bg-primary/10 text-primary'}`}>{c.status === 'collected' ? (language === 'ar' ? 'محصل' : 'Collected') : c.status === 'bounced' ? (language === 'ar' ? 'مرتد' : 'Bounced') : (language === 'ar' ? 'معلق' : 'Pending')}</span></td>
                                    <td className="p-3 text-center">{c.status === 'pending' && <div className="flex gap-1 justify-center">{!isJournalled(c.id) && allowed('checks', 'create') && <button onClick={() => post(c, 'pending')} className="px-2 bg-primary/10 text-primary rounded-lg text-xs font-black">{language === 'ar' ? 'سجّل في الحسابات' : 'Record'}</button>}{allowed('checks', 'approve') && <button title={language === 'ar' ? 'تحصيل / صرف' : 'Collect / Clear'} onClick={() => updateStatus(c.id, 'collected')} className="p-2 bg-accentGreen/10 text-accentGreen rounded-lg"><CheckCircle size={14} /></button>}{allowed('checks', 'void') && <button title={language === 'ar' ? 'مرتد' : 'Bounced'} onClick={() => updateStatus(c.id, 'bounced')} className="p-2 bg-red-500/10 text-red-500 rounded-lg"><XCircle size={14} /></button>}</div>}{c.status === 'collected' && allowed('checks', 'void') && <button title={language === 'ar' ? 'ارتداد الشيك' : 'Mark Bounced'} onClick={() => updateStatus(c.id, 'bounced')} className="p-2 bg-red-500/10 text-red-500 rounded-lg"><XCircle size={14} /></button>}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>

            {showModal && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5">
                    <div className="flex justify-between items-center mb-4"><h3 className="text-xl font-black text-textPrimary">{language === 'ar' ? 'شيك جديد' : 'New Check'}</h3><button onClick={() => setShowModal(false)} className="text-secondary"><XCircle size={22} /></button></div>
                    <div className="space-y-4">
                        <div className="flex gap-4">
                            <button onClick={() => setFormData({ ...formData, type: 'received', partySelection: '', party: '', partyId: '' })} className={`flex-1 py-2.5 rounded-xl font-black ${formData.type === 'received' ? 'bg-accentGreen text-white' : 'bg-background border border-cardAccent text-secondary'}`}>{language === 'ar' ? 'وارد' : 'Received'}</button>
                            <button onClick={() => setFormData({ ...formData, type: 'issued', partySelection: '', party: '', partyId: '' })} className={`flex-1 py-2.5 rounded-xl font-black ${formData.type === 'issued' ? 'bg-red-500 text-white' : 'bg-background border border-cardAccent text-secondary'}`}>{language === 'ar' ? 'صادر' : 'Issued'}</button>
                        </div>
                        <input placeholder={language === 'ar' ? 'رقم الشيك' : 'Check Number'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.number} onChange={e => setFormData({ ...formData, number: e.target.value })} />
                        <Select
                            className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                            value={formData.bank}
                            placeholder={language === 'ar' ? 'اختر البنك...' : 'Select Bank...'}
                            onChange={e => setFormData({ ...formData, bank: e.target.value })}
                        >
                            <option value={defaultBank}>{defaultBank}</option>
                            {banks.filter(b => b.isActive !== false).map(b => (
                                <option key={b.id} value={b.name}>{b.name}</option>
                            ))}
                        </Select>
                        <Select
                            className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                            value={formData.partySelection}
                            placeholder={formData.type === 'received' ? (language === 'ar' ? 'اختر العميل...' : 'Select Customer...') : (language === 'ar' ? 'اختر المورد...' : 'Select Supplier...')}
                            onChange={e => {
                                const val = e.target.value;
                                if (val === '__manual__') {
                                    setFormData({ ...formData, partySelection: val, partyId: '', party: '' });
                                } else {
                                    const found = partyOptions.find(p => p.id === val);
                                    setFormData({ ...formData, partySelection: val, partyId: found?.id || '', party: found?.name || '' });
                                }
                            }}
                        >
                            <option value="">{formData.type === 'received' ? (language === 'ar' ? 'اختر العميل...' : 'Select Customer...') : (language === 'ar' ? 'اختر المورد...' : 'Select Supplier...')}</option>
                            {partyOptions.map(p => (
                                <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                            <option value="__manual__">{language === 'ar' ? 'إدخال يدوي لاسم الطرف...' : 'Manual party entry...'}</option>
                        </Select>
                        {formData.partySelection === '__manual__' && (
                            <input
                                placeholder={language === 'ar' ? 'اسم الطرف' : 'Party Name'}
                                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                value={formData.party}
                                onChange={e => setFormData({ ...formData, party: e.target.value })}
                            />
                        )}
                        <NumberInput type="number" placeholder={language === 'ar' ? 'المبلغ' : 'Amount'} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.amount || ''} onChange={e => setFormData({ ...formData, amount: Number(e.target.value) })} />
                        <DateInput className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.dueDate} placeholder={language === 'ar' ? 'اختر تاريخ الاستحقاق *' : 'Pick due date *'} onChange={e => setFormData({ ...formData, dueDate: e.target.value })} />
                        <button onClick={handleAdd} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary">{language === 'ar' ? 'إضافة' : 'Add'}</button>
                    </div>
                </div>
            </div>}
        </div>
    );
};

export default CheckManagement;

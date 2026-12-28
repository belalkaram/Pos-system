
import { usePermissions } from '../security/usePermissions';
import React, { useEffect, useState } from 'react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useNavigate } from 'react-router-dom';
import { Plus, Users, Utensils, X, Clock, ChefHat, Receipt } from 'lucide-react';
import { EmptyState } from '../components/ui/Atoms';
import { confirmDialog } from '../store/dialogStore';
import { useToastStore } from '../store/toastStore';
import { billTotals, hasTab, pendingBatches, tabLines } from '../services/pos/tableTabs';
import { useUpcomingReservations } from '../features/reservations/useUpcoming';
import { timeLabel, upcomingFor } from '../services/pos/reservations';
import type { Table } from '../types';

const minutesSince = (iso: string | undefined, now: number) => (iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000)) : 0);

const Tables: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { tables, addTable, deleteTable, settings } = useData();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const navigate = useNavigate();
    const { addToast } = useToastStore();
    const [showAdd, setShowAdd] = useState(false);
    const [newTableName, setNewTableName] = useState('');
    const [newTableCap, setNewTableCap] = useState(4);
    const [now, setNow] = useState(() => Date.now());
    const currency = ar ? settings.currencyAr : settings.currencyEn;
    const reservations = useUpcomingReservations();

    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(id);
    }, []);

    const handleAddTable = () => {
        const name = newTableName.trim();
        if (!name) { addToast(ar ? 'اكتب اسم الطاولة' : 'Enter table name', 'error'); return; }
        if (tables.some(t => t.name.trim() === name)) { addToast(ar ? 'يوجد طاولة بنفس الاسم' : 'A table with this name already exists', 'error'); return; }
        addTable({ id: Date.now().toString(), name, capacity: Math.max(1, newTableCap || 1), status: 'available' });
        setShowAdd(false);
        setNewTableName('');
    };

    const handleDelete = async (table: Table) => {
        if (hasTab(table) || table.status === 'occupied') { addToast(ar ? 'لا يمكن حذف طاولة عليها حساب مفتوح' : 'Cannot delete a table with an open bill', 'error'); return; }
        if (await confirmDialog(ar ? `حذف ${table.name}؟` : `Delete ${table.name}?`, { title: ar ? 'حذف طاولة' : 'Delete Table', danger: true })) deleteTable(table.id);
    };

    const handleTableClick = (tableId: string) => {
        // POS reads this once on open and pre-selects the table (dine-in)
        localStorage.setItem('selectedTableId', tableId);
        navigate('/pos');
    };

    const open = tables.filter(t => hasTab(t) || t.status === 'occupied').length;

    return (
        <div className="space-y-4 font-cairo pb-6">
            <div className="flex flex-wrap gap-3 justify-between items-center">
                <div>
                    <h2 className="text-xl font-black text-textPrimary">{ar ? 'إدارة الطاولات' : 'Table Management'}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {ar
                            ? `${tables.length} طاولة · ${open} مشغولة · ${tables.length - open} متاحة — اضغط على الطاولة لفتح حسابها في شاشة البيع`
                            : `${tables.length} tables · ${open} occupied · ${tables.length - open} available — click a table to open its bill in POS`}
                    </p>
                </div>
                {allowed('tables', 'create') && <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 bg-primary text-background px-5 py-3 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                    <Plus size={20} /> {ar ? 'إضافة طاولة' : 'Add Table'}
                </button>}
            </div>

            {tables.length === 0 ? (
                <div className="bg-surface rounded-3xl border border-cardAccent">
                    <EmptyState
                        icon={Utensils}
                        title={ar ? 'لا توجد طاولات بعد' : 'No tables yet'}
                        description={ar ? 'أضف طاولات الصالة لفتح حساب لكل طاولة وإرسال الطلبات للمطبخ' : 'Add dining tables to open bills and send orders to the kitchen'}
                        actionLabel={allowed('tables', 'create') ? ar ? 'إضافة طاولة' : 'Add Table' : undefined}
                        onAction={allowed('tables', 'create') ? () => setShowAdd(true) : undefined}
                    />
                </div>
            ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                    {tables.map(table => {
                        const tab = hasTab(table);
                        const busy = tab || table.status === 'occupied';
                        const total = tab ? billTotals(tabLines(table), settings, true).total : 0;
                        const waiting = tab ? pendingBatches(table).length : 0;
                        const mins = minutesSince(table.tab?.openedAt, now);
                        const booking = upcomingFor(reservations.list, table.id, reservations.now);
                        return (
                            <div
                                key={table.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => handleTableClick(table.id)}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleTableClick(table.id); } }}
                                className={`relative p-4 rounded-3xl border transition-all cursor-pointer group hover:-translate-y-1 shadow-xl flex flex-col items-center justify-center min-h-[170px] text-center
                                    ${busy ? 'bg-primary/10 border-primary/40' : 'bg-surface border-white/5 hover:border-accentGreen'}`}
                            >
                                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-3 transition-colors
                                    ${busy ? 'bg-primary text-background' : 'bg-background text-secondary group-hover:bg-accentGreen group-hover:text-white'}`}>
                                    <Utensils size={24} />
                                </div>
                                <h3 className="text-lg font-black text-textPrimary">{table.name}</h3>
                                <div className="flex items-center gap-1 text-xs font-bold text-secondary mt-1">
                                    <Users size={14} /> {table.capacity} {ar ? 'مقاعد' : 'seats'}
                                </div>
                                {tab ? (
                                    <div className="mt-2 space-y-1 text-xs font-black">
                                        <p className="text-primary flex items-center justify-center gap-1"><Receipt size={13} /> {total.toFixed(2)} {currency}</p>
                                        <p className="text-secondary flex items-center justify-center gap-1"><Clock size={13} /> {ar ? `منذ ${mins} د` : `${mins}m ago`}</p>
                                        {waiting > 0 && <p className="text-accentBlue flex items-center justify-center gap-1"><ChefHat size={13} /> {waiting} {ar ? 'في المطبخ' : 'in kitchen'}</p>}
                                    </div>
                                ) : (
                                    <p className={`mt-2 text-xs font-black ${busy ? 'text-primary' : 'text-accentGreen'}`}>{busy ? (ar ? 'مشغولة (طلب مدفوع)' : 'Occupied (Paid Order)') : (ar ? 'متاحة' : 'Available')}</p>
                                )}

                                {booking && (
                                    <p className="mt-2 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500 text-[11px] font-black" title={booking.name}>
                                        {ar ? `محجوزة ${timeLabel(booking.startsAt)}` : `Booked ${timeLabel(booking.startsAt)}`}
                                    </p>
                                )}

                                <span className={`absolute top-4 right-4 w-3 h-3 rounded-full ${busy ? 'bg-primary' : 'bg-accentGreen'}`} />

                                {!busy && (
                                    (allowed('tables', 'delete') && <button aria-label={ar ? `حذف ${table.name}` : `Delete ${table.name}`} onClick={(e) => { e.stopPropagation(); void handleDelete(table); }}
                                        className="absolute top-3 left-3 p-1.5 bg-background rounded-lg text-red-500 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                        <X size={14} />
                                    </button>)
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {showAdd && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setShowAdd(false)}>
                    <div className="bg-surface rounded-3xl border border-white/10 w-full max-w-sm shadow-2xl p-4 sm:p-5" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-xl font-black text-textPrimary mb-4">{ar ? 'إضافة طاولة جديدة' : 'Add New Table'}</h3>
                        <div className="space-y-3">
                            <label className="block text-xs font-black text-secondary" htmlFor="tbl-name">{ar ? 'اسم الطاولة' : 'Table Name'}</label>
                            <input id="tbl-name" autoFocus className="w-full px-3 py-2 bg-background border border-white/5 rounded-2xl text-textPrimary font-bold" placeholder={ar ? 'مثلاً: T-10' : 'e.g., T-10'} value={newTableName}
                                onChange={e => setNewTableName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleAddTable(); }} />
                            <label className="block text-xs font-black text-secondary" htmlFor="tbl-cap">{ar ? 'عدد المقاعد' : 'Seats'}</label>
                            <div className="flex items-center gap-3 bg-background px-3 py-2 rounded-2xl border border-white/5">
                                <Users className="text-secondary" size={18} />
                                <input id="tbl-cap" inputMode="numeric" placeholder="4" className="bg-transparent w-full text-textPrimary font-bold outline-none" value={newTableCap || ''}
                                    onChange={e => setNewTableCap(Number(e.target.value.replace(/\D/g, '')) || 0)} />
                            </div>
                            <div className="grid grid-cols-2 gap-2 pt-2">
                                <button onClick={handleAddTable} className="bg-primary text-background py-2.5 rounded-2xl font-black">{ar ? 'حفظ' : 'Save'}</button>
                                <button onClick={() => setShowAdd(false)} className="bg-background text-secondary py-2.5 rounded-2xl font-black border border-white/5">{ar ? 'إلغاء' : 'Cancel'}</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Tables;

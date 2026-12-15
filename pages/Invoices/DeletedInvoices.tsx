// الفواتير - الفواتير الملغاة (لا حذف فعلي: كل إلغاء يُسجَّل بسبب ومستخدم، والقيود تُعكس)
import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { Trash2, Search, AlertCircle } from 'lucide-react';
import type { CancelledDoc } from '../../services/business';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

const DeletedInvoices: React.FC = () => {
    const { language } = useLanguage();
    const { settings, orders, purchases } = useData(); // re-render when documents change
    const ar = language === 'ar';
    const currency = ar ? settings.currencyAr : settings.currencyEn;

    const [searchQuery, setSearchQuery] = useState('');
    void orders; void purchases;
    let cancelled: CancelledDoc[] = [];
    try { cancelled = JSON.parse(localStorage.getItem('deleted_invoices') || '[]'); } catch { cancelled = []; }

    const filtered = cancelled.filter(d => (d.number || '').includes(searchQuery));

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{ar ? 'الفواتير الملغاة' : 'Cancelled Invoices'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{ar ? 'استعراض سجل فواتير المبيعات والمشتريات الملغاة وأسباب إلغائها' : 'Review cancelled sales and purchase invoices with cancellation reasons'}</p>
                </div>
                <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input placeholder={ar ? 'بحث برقم الفاتورة...' : 'Search by invoice #...'} value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="pr-12 pl-4 py-2.5 bg-surface border border-cardAccent rounded-2xl text-textPrimary font-bold text-sm" /></div>
            </div>

            <div className="bg-accentBlue/5 border border-accentBlue/20 rounded-2xl p-4 flex items-start gap-3"><AlertCircle size={20} className="text-accentBlue shrink-0 mt-0.5" /><div><p className="text-accentBlue font-bold">{ar ? 'ملاحظة' : 'Note'}</p><p className="text-secondary text-sm">{ar ? 'الفواتير لا تُحذف نهائياً؛ يتم إلغاؤها بسبب وتُعكس آثارها على المخزون والخزينة والحسابات، ويبقى سجلها للمراجعة.' : 'Invoices are never hard-deleted; they are cancelled with a reason and all effects are reversed.'}</p></div></div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead><tr className="border-b border-cardAccent bg-background/50">
                        {[ar ? 'الرقم' : 'Number', ar ? 'النوع' : 'Type', ar ? 'التاريخ' : 'Date', ar ? 'المبلغ' : 'Amount', ar ? 'تاريخ الإلغاء' : 'Cancelled', ar ? 'بواسطة' : 'By', ar ? 'السبب' : 'Reason'].map(h => <th key={h} className="text-right p-3 text-xs font-black text-secondary uppercase">{h}</th>)}
                    </tr></thead>
                    <tbody>
                        {filtered.length === 0 ? <tr><td colSpan={7} className="p-4 sm:p-6 text-center"><Trash2 size={48} className="mx-auto text-secondary/30 mb-4" /><p className="text-secondary">{ar ? 'لا توجد فواتير ملغاة' : 'No cancelled invoices'}</p></td></tr> :
                            filtered.map(d => (
                                <tr key={d.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3 font-black text-primary">{d.number}</td>
                                    <td className="p-3"><span className={`px-3 py-1 rounded-lg text-xs font-black ${d.type === 'sale' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>{d.type === 'sale' ? (ar ? 'مبيعات' : 'Sale') : (ar ? 'مشتريات' : 'Purchase')}</span></td>
                                    <td className="p-3 text-secondary">{new Date(d.date).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}</td>
                                    <td className="p-3 font-bold text-textPrimary">{d.total.toLocaleString()} {currency}</td>
                                    <td className="p-3 text-secondary text-sm">{new Date(d.deletedAt).toLocaleDateString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}</td>
                                    <td className="p-3 text-secondary text-sm">{d.deletedBy || '-'}</td>
                                    <td className="p-3 text-textPrimary text-sm">{d.reason}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default DeletedInvoices;

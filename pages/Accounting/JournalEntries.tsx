// الحسابات - قيود اليومية
// تسجيل القيود المحاسبية

import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { useLedger } from '../../services/useLedger';
import { loadLedger, saveLedger, loadCounters, saveCounters } from '../../services/store';
import { allocateNumber, newJournalEntryId } from '../../services/numbering';
import { getActiveDeviceCode } from '../../services/device';
import { assertDateOpen, buildClosingEntry } from '../../services/accounting/periods';
import { buildLines, dateOnly, isBalanced, JournalEntry, JournalLine } from '../../services/accounting/journal';
import { postEntry as postLedgerEntry, reverseEntry } from '../../services/accounting/ledger';
import { isPostable } from '../../services/accounting/chart';
import { fromMinor, toMinor } from '../../services/money';
import {
    FileText, Search, Plus, XCircle, Trash2, CheckCircle, Eye, RotateCcw, Lock, ChevronLeft, ChevronRight
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { Select, DateInput, NumberInput } from '../../components/ui/fields';
import { usePermissions } from '../../security/usePermissions';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

interface CostCenterOption {
    id: string;
    code: string;
    name: string;
    isActive?: boolean;
}

interface FormLine {
    accountCode: string;
    accountName: string;
    debit: number;
    credit: number;
    costCenterId: string;
}

const emptyLine = (): FormLine => ({ accountCode: '', accountName: '', debit: 0, credit: 0, costCenterId: '' });
const PAGE_SIZE = 30;

const JournalEntries: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings } = useData();
    const perms = usePermissions();
    const showCostCenters = perms.hasPage('accounting.cost-centers');
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const ledger = useLedger();
    const entries = ledger.entries;
    const accounts = ledger.accounts;

    const [showModal, setShowModal] = useState(false);
    const [selectedEntry, setSelectedEntry] = useState<JournalEntry | null>(null);
    const [showClosePeriodModal, setShowClosePeriodModal] = useState(false);
    const [closeThroughDate, setCloseThroughDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [searchQuery, setSearchQuery] = useState('');
    const [filterStatus, setFilterStatus] = useState<string>('all');
    const [currentPage, setCurrentPage] = useState(1);
    const [formData, setFormData] = useState<{
        date: string;
        description: string;
        lines: FormLine[];
    }>({
        date: new Date().toISOString().split('T')[0],
        description: '',
        lines: [emptyLine(), emptyLine()],
    });

    const costCenters = useMemo<CostCenterOption[]>(() => {
        if (!showCostCenters) return [];
        try {
            const raw = localStorage.getItem('cost_centers');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    }, [showModal, selectedEntry, showCostCenters]);

    const filteredEntries = useMemo(() => {
        const q = searchQuery.toLowerCase();
        return entries
            .filter(e => {
                const matchesSearch = e.entryNumber.toLowerCase().includes(q) ||
                    e.description.toLowerCase().includes(q);
                const matchesFilter =
                    filterStatus === 'all' ||
                    (filterStatus === 'needs_review' ? Boolean(e.needsReview) : e.status === filterStatus);
                return matchesSearch && matchesFilter;
            })
            .slice()
            .reverse();
    }, [entries, searchQuery, filterStatus]);

    const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
    const safePage = Math.min(currentPage, totalPages);
    const paginatedEntries = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredEntries.slice(start, start + PAGE_SIZE);
    }, [filteredEntries, safePage]);

    const localizeLines = (lines: JournalLine[], accs: typeof accounts): JournalLine[] =>
        lines.map(l => {
            const acc = accs.find(a => a.code === l.accountCode);
            return {
                ...l,
                accountName: acc ? (language === 'ar' ? acc.nameAr : acc.nameEn) : l.accountName,
            };
        });

    const buildLineInputs = () =>
        formData.lines
            .filter(l => l.accountCode)
            .map(l => ({
                accountCode: l.accountCode,
                debit: Number(l.debit) || 0,
                credit: Number(l.credit) || 0,
                costCenterId: l.costCenterId || undefined,
            }));

    const handleAdd = (postImmediately = false) => {
        const lg = loadLedger();
        const counters = loadCounters();
        const lineInputs = buildLineInputs();

        try {
            if (postImmediately) {
                const res = postLedgerEntry(lg, counters, {
                    date: formData.date,
                    description: formData.description,
                    lines: lineInputs,
                });
                const localizedEntry: JournalEntry = {
                    ...res.entry,
                    lines: localizeLines(res.entry.lines, lg.accounts),
                };
                const nextLedger = {
                    ...res.ledger,
                    entries: res.ledger.entries.map(e => (e.id === localizedEntry.id ? localizedEntry : e)),
                };
                saveCounters(res.counters);
                saveLedger(nextLedger);
                closeModal();
                return;
            }

            const validLines = localizeLines(buildLines(lineInputs, lg.accounts), lg.accounts);
            assertDateOpen(lg.lock, formData.date);
            const alloc = allocateNumber(counters, 'journal', getActiveDeviceCode());
            const newEntry: JournalEntry = {
                id: newJournalEntryId(),
                entryNumber: alloc.number,
                date: formData.date,
                description: formData.description,
                lines: validLines,
                status: 'draft',
                createdAt: new Date().toISOString(),
            };
            saveCounters(alloc.counters);
            saveLedger({ ...lg, entries: [...lg.entries, newEntry] });
            closeModal();
        } catch (err) {
            showAlert((language === 'ar' ? 'القيد مرفوض: ' : 'Entry rejected: ') + (err as Error).message);
        }
    };

    const handlePostEntry = (id: string) => {
        const lg = loadLedger();
        const entry = lg.entries.find(e => e.id === id);
        if (!entry || entry.status === 'posted') return;

        try {
            if (!isBalanced(entry.lines)) {
                throw new Error(language === 'ar' ? 'القيد غير متوازن' : 'Unbalanced entry');
            }
            assertDateOpen(lg.lock, entry.date);
            for (const line of entry.lines) {
                const acc = lg.accounts.find(a => a.code === line.accountCode);
                if (!acc) {
                    throw new Error(language === 'ar' ? `الحساب ${line.accountCode} غير موجود` : `Unknown account ${line.accountCode}`);
                }
                if (!acc.isActive) {
                    throw new Error(language === 'ar' ? `الحساب ${line.accountCode} غير نشط` : `Account ${line.accountCode} is inactive`);
                }
                if (!isPostable(acc, lg.accounts)) {
                    throw new Error(language === 'ar' ? `الحساب ${line.accountCode} غير قابل للترحيل` : `Account ${line.accountCode} is not postable`);
                }
            }
        } catch (err) {
            showAlert((err as Error).message);
            return;
        }

        saveLedger({
            ...lg,
            entries: lg.entries.map(e => (e.id === id ? { ...e, status: 'posted' as const } : e)),
        });
    };

    // إقفال فترة: قيد إقفال يرحّل الإيرادات/المصروفات للأرباح المحتجزة ثم يُقفل التاريخ فلا يُقبل أي قيد بتاريخ أقدم
    const openClosePeriodModal = () => {
        setCloseThroughDate(new Date().toISOString().slice(0, 10));
        setShowClosePeriodModal(true);
    };

    const handleClosePeriodSubmit = async () => {
        const through = closeThroughDate.trim();
        if (!through || !/^\d{4}-\d{2}-\d{2}$/.test(through)) {
            showAlert(language === 'ar' ? 'يرجى اختيار تاريخ صحيح لإقفال الفترة' : 'Please select a valid closing date');
            return;
        }
        const lg = loadLedger();
        if (lg.lock.closedThrough && through <= lg.lock.closedThrough) {
            showAlert(language === 'ar' ? 'الفترة مقفلة مسبقاً حتى هذا التاريخ أو أحدث' : 'Period is already closed through this date or later');
            return;
        }
        const hasDrafts = lg.entries.some(e => e.status === 'draft' && dateOnly(e.date) <= through);
        if (hasDrafts) {
            showAlert(
                language === 'ar'
                    ? `لا يمكن إقفال الفترة لوجود قيود مسودة غير مرحّلة حتى تاريخ ${through}`
                    : `Cannot close period: unposted draft entries exist on or before ${through}`
            );
            return;
        }
        if (!(await confirmDialog((language === 'ar' ? 'سيتم إقفال كل القيود حتى ' : 'All entries will be locked through ') + through))) return;

        const freshLg = loadLedger();
        const alloc = allocateNumber(loadCounters(), 'journal', getActiveDeviceCode());
        const closing = buildClosingEntry(freshLg.accounts, freshLg.entries, through, { id: newJournalEntryId(), entryNumber: alloc.number });
        const nextEntries = closing ? [...freshLg.entries, closing] : freshLg.entries;
        if (closing) saveCounters(alloc.counters);
        saveLedger({ ...freshLg, entries: nextEntries, lock: { closedThrough: through } });
        setShowClosePeriodModal(false);
        showAlert(language === 'ar' ? `تم إقفال الفترة حتى ${through}` : `Period closed through ${through}`);
    };

    const handleReverseEntry = async (entry: JournalEntry) => {
        const ok = await confirmDialog(
            language === 'ar'
                ? `هل تريد عكس القيد رقم ${entry.entryNumber}؟ سيتم إنشاء قيد عكسي مرحّل.`
                : `Reverse journal entry ${entry.entryNumber}? A posted reversal entry will be created.`
        );
        if (!ok) return;

        const lg = loadLedger();
        const counters = loadCounters();
        const reversalDate = new Date().toISOString().slice(0, 10);
        const reversalDesc = language === 'ar'
            ? `عكس قيد ${entry.entryNumber}: ${entry.description}`
            : `Reversal of ${entry.entryNumber}: ${entry.description}`;

        try {
            const res = reverseEntry(lg, counters, entry.id, reversalDate, reversalDesc, undefined, getActiveDeviceCode());
            const localizedEntry: JournalEntry = {
                ...res.entry,
                lines: localizeLines(res.entry.lines, lg.accounts),
            };
            const nextLedger = {
                ...res.ledger,
                entries: res.ledger.entries.map(e => (e.id === localizedEntry.id ? localizedEntry : e)),
            };
            saveCounters(res.counters);
            saveLedger(nextLedger);
            showAlert(language === 'ar' ? `تم عكس القيد وإنشاء ${localizedEntry.entryNumber}` : `Entry reversed as ${localizedEntry.entryNumber}`);
        } catch (err) {
            showAlert((language === 'ar' ? 'تعذر عكس القيد: ' : 'Reversal failed: ') + (err as Error).message);
        }
    };

    const closeModal = () => {
        setShowModal(false);
        setFormData({
            date: new Date().toISOString().split('T')[0],
            description: '',
            lines: [emptyLine(), emptyLine()],
        });
    };

    const handleDelete = async (id: string) => {
        const lg = loadLedger();
        const entry = lg.entries.find(e => e.id === id);
        if (entry?.status === 'posted') {
            showAlert(language === 'ar' ? 'لا يمكن حذف قيد مرحّل' : 'Cannot delete posted entry');
            return;
        }
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا القيد؟' : 'Delete this entry?')) {
            const freshLg = loadLedger();
            saveLedger({ ...freshLg, entries: freshLg.entries.filter(e => e.id !== id) });
        }
    };

    const addLine = () => {
        setFormData({
            ...formData,
            lines: [...formData.lines, emptyLine()],
        });
    };

    const updateLine = (index: number, field: keyof FormLine, value: string | number) => {
        const newLines = [...formData.lines];
        newLines[index] = { ...newLines[index], [field]: value };
        setFormData({ ...formData, lines: newLines });
    };

    const removeLine = (index: number) => {
        if (formData.lines.length <= 2) return;
        setFormData({
            ...formData,
            lines: formData.lines.filter((_, i) => i !== index),
        });
    };

    const totals = useMemo(() => {
        const debitMinor = formData.lines.reduce((sum, l) => sum + toMinor(Number(l.debit) || 0), 0);
        const creditMinor = formData.lines.reduce((sum, l) => sum + toMinor(Number(l.credit) || 0), 0);
        return {
            debit: fromMinor(debitMinor),
            credit: fromMinor(creditMinor),
            balanced: debitMinor === creditMinor && debitMinor > 0,
        };
    }, [formData.lines]);

    const dateLocale = language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US';

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                            {language === 'ar' ? 'قيود اليومية' : 'Journal Entries'}
                        </h2>
                        <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-black ${
                                ledger.lock.closedThrough
                                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-500'
                                    : 'bg-accentGreen/10 border-accentGreen/20 text-accentGreen'
                            }`}
                        >
                            <Lock size={13} />
                            {ledger.lock.closedThrough
                                ? (language === 'ar' ? `الفترة مقفلة حتى: ${ledger.lock.closedThrough}` : `Closed through: ${ledger.lock.closedThrough}`)
                                : (language === 'ar' ? 'الفترة المحاسبية مفتوحة' : 'Period Open')}
                        </span>
                    </div>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'تسجيل ومراجعة القيود المحاسبية' : 'Record and review accounting entries'}
                    </p>
                </div>

                <div className="toolbar-row flex items-center gap-3 flex-wrap">
                    <div className="relative toolbar-search">
                        <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                        <input
                            type="text"
                            placeholder={language === 'ar' ? 'بحث...' : 'Search...'}
                            value={searchQuery}
                            onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary placeholder:text-secondary/50 w-48"
                        />
                    </div>

                    <Select
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                        value={filterStatus}
                        onChange={(e) => { setFilterStatus(e.target.value); setCurrentPage(1); }}
                    >
                        <option value="all">{language === 'ar' ? 'الكل' : 'All'}</option>
                        <option value="draft">{language === 'ar' ? 'مسودة' : 'Draft'}</option>
                        <option value="posted">{language === 'ar' ? 'مرحّل' : 'Posted'}</option>
                        <option value="needs_review">{language === 'ar' ? 'تحتاج مراجعة' : 'Needs Review'}</option>
                    </Select>

                    {allowed('accounting_periods', 'manage') && <button aria-label={language === 'ar' ? 'إقفال فترة' : 'Close period'} onClick={openClosePeriodModal} className="flex items-center gap-2 bg-surface border border-cardAccent text-textPrimary hover:border-primary px-6 py-2.5 rounded-2xl font-black text-sm transition-colors">
                        <Lock size={16} />
                        <span className="toolbar-label">{language === 'ar' ? 'إقفال فترة' : 'Close period'}</span>
                    </button>}
                    {allowed('journal_entries', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        {language === 'ar' ? 'قيد جديد' : 'New Entry'}
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <FileText className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي القيود' : 'Total Entries'}</p>
                            <p className="text-xl font-black text-textPrimary">{entries.length}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-secondary/10 rounded-2xl flex items-center justify-center">
                            <FileText className="text-secondary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مسودات' : 'Drafts'}</p>
                            <p className="text-xl font-black text-secondary">{entries.filter(e => e.status === 'draft').length}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <CheckCircle className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'مرحّلة' : 'Posted'}</p>
                            <p className="text-xl font-black text-accentGreen">{entries.filter(e => e.status === 'posted').length}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Entries Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead>
                            <tr className="border-b border-cardAccent bg-background/50">
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'رقم القيد' : 'Entry #'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'التاريخ' : 'Date'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'البيان' : 'Description'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المدين' : 'Debit'}</th>
                                <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الدائن' : 'Credit'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                                <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {paginatedEntries.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="p-4 sm:p-6 text-center">
                                        <FileText size={48} className="mx-auto text-secondary/30 mb-4" />
                                        <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد قيود' : 'No entries found'}</p>
                                    </td>
                                </tr>
                            ) : (
                                paginatedEntries.map(entry => {
                                    const totalDebit = fromMinor(entry.lines.reduce((sum, l) => sum + toMinor(l.debit), 0));
                                    const totalCredit = fromMinor(entry.lines.reduce((sum, l) => sum + toMinor(l.credit), 0));
                                    const isReversed = entries.some(r => r.reversalOf === entry.id);
                                    const canReverse = entry.status === 'posted' && !entry.isClosing && (!entry.sourceType || entry.sourceType === 'manual') && !entry.reversalOf && !isReversed;
                                    return (
                                        <tr
                                            key={entry.id}
                                            onClick={() => setSelectedEntry(entry)}
                                            className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors cursor-pointer"
                                        >
                                            <td className="p-3"><span className="font-black text-primary">{entry.entryNumber}</span></td>
                                            <td className="p-3 whitespace-nowrap"><span className="text-secondary font-bold">{new Date(dateOnly(entry.date) + 'T00:00:00').toLocaleDateString(dateLocale)}</span></td>
                                            <td className="p-3">
                                                <span className="font-bold text-textPrimary">{entry.description}</span>
                                                {entry.reversalOf && (
                                                    <span className="mr-2 ml-2 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-500 text-[10px] font-black">
                                                        {language === 'ar' ? 'قيد عكسي' : 'Reversal'}
                                                    </span>
                                                )}
                                                {isReversed && (
                                                    <span className="mr-2 ml-2 px-2 py-0.5 rounded-md bg-red-500/10 text-red-500 text-[10px] font-black">
                                                        {language === 'ar' ? 'معكوس' : 'Reversed'}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="p-3 whitespace-nowrap"><span className="font-black text-red-500">{totalDebit.toLocaleString()} {currency}</span></td>
                                            <td className="p-3 whitespace-nowrap"><span className="font-black text-accentGreen">{totalCredit.toLocaleString()} {currency}</span></td>
                                            <td className="p-3 text-center">
                                                <span className={`px-3 py-1 rounded-lg text-xs font-black ${entry.status === 'posted' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-secondary/10 text-secondary'}`}>
                                                    {entry.status === 'posted' ? (language === 'ar' ? 'مرحّل' : 'Posted') : (language === 'ar' ? 'مسودة' : 'Draft')}
                                                </span>
                                                {entry.needsReview && (
                                                    <div className="mt-1">
                                                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-600 text-[10px] font-black">
                                                            {language === 'ar' ? 'تحتاج مراجعة' : 'Needs Review'}
                                                        </span>
                                                    </div>
                                                )}
                                            </td>
                                            <td className="p-3" onClick={(ev) => ev.stopPropagation()}>
                                                <div className="flex justify-center gap-2">
                                                    <button
                                                        onClick={() => setSelectedEntry(entry)}
                                                        className="p-2 bg-primary/10 text-primary rounded-lg hover:bg-primary hover:text-background transition-all"
                                                        title={language === 'ar' ? 'عرض التفاصيل' : 'View Details'}
                                                    >
                                                        <Eye size={14} />
                                                    </button>
                                                    {entry.status === 'draft' && (
                                                        (allowed('journal_entries', 'approve') && <button
                                                            onClick={() => handlePostEntry(entry.id)}
                                                            className="p-2 bg-accentGreen/10 text-accentGreen rounded-lg hover:bg-accentGreen hover:text-white transition-all"
                                                            title={language === 'ar' ? 'ترحيل' : 'Post'}
                                                        >
                                                            <CheckCircle size={14} />
                                                        </button>)
                                                    )}
                                                    {canReverse && (
                                                        (allowed('journal_entries', 'void') && <button
                                                            onClick={() => handleReverseEntry(entry)}
                                                            className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500/10 text-amber-500 rounded-lg hover:bg-amber-500 hover:text-white transition-all text-xs font-black whitespace-nowrap"
                                                            title={language === 'ar' ? 'عكس القيد' : 'Reverse Entry'}
                                                        >
                                                            <RotateCcw size={13} />
                                                            <span>{language === 'ar' ? 'عكس القيد' : 'Reverse'}</span>
                                                        </button>)
                                                    )}
                                                    {entry.status === 'draft' && (
                                                        (allowed('journal_entries', 'void') && <button
                                                            onClick={() => handleDelete(entry.id)}
                                                            className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"
                                                            title={language === 'ar' ? 'حذف' : 'Delete'}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>)
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
                {filteredEntries.length > PAGE_SIZE && (
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-cardAccent bg-background/30">
                        <span className="text-xs font-bold text-secondary">
                            {language === 'ar'
                                ? `عرض ${(safePage - 1) * PAGE_SIZE + 1} - ${Math.min(safePage * PAGE_SIZE, filteredEntries.length)} من ${filteredEntries.length}`
                                : `Showing ${(safePage - 1) * PAGE_SIZE + 1} - ${Math.min(safePage * PAGE_SIZE, filteredEntries.length)} of ${filteredEntries.length}`}
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                                disabled={safePage <= 1}
                                className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-cardAccent bg-surface text-xs font-black text-textPrimary disabled:opacity-40"
                            >
                                {language === 'ar' ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
                                {language === 'ar' ? 'السابق' : 'Prev'}
                            </button>
                            <span className="text-xs font-black text-textPrimary px-2">{safePage} / {totalPages}</span>
                            <button
                                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                                disabled={safePage >= totalPages}
                                className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-cardAccent bg-surface text-xs font-black text-textPrimary disabled:opacity-40"
                            >
                                {language === 'ar' ? 'التالي' : 'Next'}
                                {language === 'ar' ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* View Details Modal */}
            {selectedEntry && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-3xl shadow-2xl p-4 sm:p-6 max-h-[90dvh] overflow-y-auto">
                        <div className="flex justify-between items-center mb-4">
                            <div>
                                <h3 className="text-xl font-black text-textPrimary">
                                    {language === 'ar' ? `تفاصيل القيد ${selectedEntry.entryNumber}` : `Entry Details ${selectedEntry.entryNumber}`}
                                </h3>
                                <p className="text-xs font-bold text-secondary mt-1">
                                    {new Date(dateOnly(selectedEntry.date) + 'T00:00:00').toLocaleDateString(dateLocale)}
                                </p>
                            </div>
                            <button onClick={() => setSelectedEntry(null)} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                            <div className="bg-background rounded-2xl p-3 border border-cardAccent">
                                <p className="text-[11px] font-black text-secondary">{language === 'ar' ? 'الحالة' : 'Status'}</p>
                                <p className={`text-sm font-black mt-1 ${selectedEntry.status === 'posted' ? 'text-accentGreen' : 'text-secondary'}`}>
                                    {selectedEntry.status === 'posted' ? (language === 'ar' ? 'مرحّل' : 'Posted') : (language === 'ar' ? 'مسودة' : 'Draft')}
                                </p>
                            </div>
                            <div className="bg-background rounded-2xl p-3 border border-cardAccent">
                                <p className="text-[11px] font-black text-secondary">{language === 'ar' ? 'المصدر' : 'Source Type'}</p>
                                <p className="text-sm font-black text-textPrimary mt-1">{selectedEntry.sourceType || (language === 'ar' ? 'يدوي' : 'Manual')}</p>
                            </div>
                            <div className="bg-background rounded-2xl p-3 border border-cardAccent">
                                <p className="text-[11px] font-black text-secondary">{language === 'ar' ? 'معرّف المصدر' : 'Source ID'}</p>
                                <p className="text-sm font-black text-textPrimary mt-1">{selectedEntry.sourceId || '-'}</p>
                            </div>
                        </div>

                        <div className="bg-background rounded-2xl p-3 border border-cardAccent mb-4">
                            <p className="text-[11px] font-black text-secondary">{language === 'ar' ? 'البيان / الملاحظات' : 'Description / Notes'}</p>
                            <p className="text-sm font-bold text-textPrimary mt-1">{selectedEntry.description}</p>
                            {selectedEntry.reversalOf && (
                                <p className="text-xs font-bold text-amber-500 mt-1">
                                    {language === 'ar' ? `عكس للقيد: ${selectedEntry.reversalOf}` : `Reversal of: ${selectedEntry.reversalOf}`}
                                </p>
                            )}
                        </div>

                        <div className="bg-background rounded-2xl border border-cardAccent overflow-hidden">
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-cardAccent bg-surface/60">
                                            <th className="text-right p-3 text-xs font-black text-secondary">{language === 'ar' ? 'الكود' : 'Code'}</th>
                                            <th className="text-right p-3 text-xs font-black text-secondary">{language === 'ar' ? 'الحساب' : 'Account'}</th>
                                            <th className="text-right p-3 text-xs font-black text-secondary">{language === 'ar' ? 'مركز التكلفة' : 'Cost Center'}</th>
                                            <th className="text-center p-3 text-xs font-black text-secondary">{language === 'ar' ? 'مدين' : 'Debit'}</th>
                                            <th className="text-center p-3 text-xs font-black text-secondary">{language === 'ar' ? 'دائن' : 'Credit'}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {selectedEntry.lines.map((line, idx) => {
                                            const acc = accounts.find(a => a.code === line.accountCode);
                                            const cc = line.costCenterId ? costCenters.find(c => c.id === line.costCenterId) : undefined;
                                            return (
                                                <tr key={idx} className="border-b border-cardAccent/50">
                                                    <td className="p-3 font-mono font-bold text-primary">{line.accountCode}</td>
                                                    <td className="p-3 font-bold text-textPrimary">{acc ? (language === 'ar' ? acc.nameAr : acc.nameEn) : line.accountName}</td>
                                                    <td className="p-3 text-xs font-bold text-secondary">{cc ? `${cc.code} - ${cc.name}` : (line.costCenterId || '-')}</td>
                                                    <td className="p-3 text-center font-black text-red-500">{line.debit > 0 ? line.debit.toLocaleString() : '-'}</td>
                                                    <td className="p-3 text-center font-black text-accentGreen">{line.credit > 0 ? line.credit.toLocaleString() : '-'}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                    <tfoot className="bg-surface/60 border-t border-cardAccent">
                                        <tr>
                                            <td colSpan={3} className="p-3 font-black text-textPrimary">{language === 'ar' ? 'الإجمالي' : 'Total'}</td>
                                            <td className="p-3 text-center font-black text-red-500">
                                                {fromMinor(selectedEntry.lines.reduce((s, l) => s + toMinor(l.debit), 0)).toLocaleString()} {currency}
                                            </td>
                                            <td className="p-3 text-center font-black text-accentGreen">
                                                {fromMinor(selectedEntry.lines.reduce((s, l) => s + toMinor(l.credit), 0)).toLocaleString()} {currency}
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Close Period Modal */}
            {showClosePeriodModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-md shadow-2xl p-4 sm:p-6">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary flex items-center gap-2">
                                <Lock size={20} className="text-amber-500" />
                                {language === 'ar' ? 'إقفال الفترة المحاسبية' : 'Close Accounting Period'}
                            </h3>
                            <button onClick={() => setShowClosePeriodModal(false)} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-4">
                            {ledger.lock.closedThrough && (
                                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs font-bold text-amber-500">
                                    {language === 'ar'
                                        ? `الإقفال الحالي حتى تاريخ: ${ledger.lock.closedThrough}`
                                        : `Currently closed through: ${ledger.lock.closedThrough}`}
                                </div>
                            )}

                            <p className="text-xs font-bold text-secondary leading-relaxed">
                                {language === 'ar'
                                    ? 'سيتم ترحيل صافي الإيرادات والمصروفات إلى الأرباح المحتجزة وقفل الترحيل لأي قيود حتى التاريخ المحدد.'
                                    : 'Revenue and expense balances will be closed to Retained Earnings and entries on or before the selected date will be locked.'}
                            </p>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block">
                                    {language === 'ar' ? 'إقفال الفترة حتى تاريخ' : 'Close Period Through'}
                                </label>
                                <DateInput
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                    value={closeThroughDate}
                                    onChange={(e) => setCloseThroughDate(e.target.value)}
                                />
                            </div>

                            <div className="flex gap-3 pt-2">
                                <button
                                    onClick={() => setShowClosePeriodModal(false)}
                                    className="flex-1 py-2.5 rounded-2xl border border-cardAccent bg-background text-textPrimary font-black text-sm"
                                >
                                    {language === 'ar' ? 'إلغاء' : 'Cancel'}
                                </button>
                                <button
                                    onClick={handleClosePeriodSubmit}
                                    className="flex-1 py-2.5 rounded-2xl bg-primary text-background font-black text-sm glow-primary"
                                >
                                    {language === 'ar' ? 'تأكيد الإقفال' : 'Confirm Close'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-4xl shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300 max-h-[90dvh] overflow-y-auto">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {language === 'ar' ? 'قيد يومية جديد' : 'New Journal Entry'}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-4">
                            {/* Header Fields */}
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'التاريخ' : 'Date'}
                                    </label>
                                    <DateInput
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.date}
                                        placeholder={language === 'ar' ? 'اختر تاريخ القيد' : 'Pick entry date'}
                                        onChange={e => setFormData({ ...formData, date: e.target.value })}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'البيان' : 'Description'}
                                    </label>
                                    <input
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.description}
                                        onChange={e => setFormData({ ...formData, description: e.target.value })}
                                        placeholder={language === 'ar' ? 'وصف القيد...' : 'Entry description...'}
                                    />
                                </div>
                            </div>

                            {/* Lines */}
                            <div className="space-y-4">
                                <div className="flex flex-wrap gap-3 justify-between items-center">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest">
                                        {language === 'ar' ? 'بنود القيد' : 'Entry Lines'}
                                    </label>
                                    <button onClick={addLine} className="text-primary text-sm font-bold flex items-center gap-1 hover:underline">
                                        <Plus size={16} /> {language === 'ar' ? 'إضافة سطر' : 'Add Line'}
                                    </button>
                                </div>

                                <div className="bg-background rounded-2xl border border-cardAccent overflow-hidden">
                                    <table className="w-full">
                                        <thead>
                                            <tr className="border-b border-cardAccent">
                                                <th className="text-right p-3 text-xs font-black text-secondary">{language === 'ar' ? 'الحساب' : 'Account'}</th>
                                                {showCostCenters && <th className="text-right p-3 text-xs font-black text-secondary">{language === 'ar' ? 'مركز التكلفة' : 'Cost Center'}</th>}
                                                <th className="text-center p-3 text-xs font-black text-secondary">{language === 'ar' ? 'مدين' : 'Debit'}</th>
                                                <th className="text-center p-3 text-xs font-black text-secondary">{language === 'ar' ? 'دائن' : 'Credit'}</th>
                                                <th className="w-12"></th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {formData.lines.map((line, index) => (
                                                <tr key={index} className="border-b border-cardAccent/50">
                                                    <td className="p-2">
                                                        <Select
                                                            className="w-full p-2 bg-surface border border-cardAccent rounded-xl text-textPrimary font-bold text-sm"
                                                            value={line.accountCode}
                                                            placeholder={language === 'ar' ? 'اختر الحساب...' : 'Select account...'}
                                                            onChange={e => {
                                                                const acc = accounts.find(a => a.code === e.target.value);
                                                                const newLines = [...formData.lines];
                                                                newLines[index] = {
                                                                    ...newLines[index],
                                                                    accountCode: e.target.value,
                                                                    accountName: acc ? (language === 'ar' ? acc.nameAr : acc.nameEn) : '',
                                                                };
                                                                setFormData({ ...formData, lines: newLines });
                                                            }}
                                                        >
                                                            <option value="">{language === 'ar' ? 'اختر الحساب...' : 'Select...'}</option>
                                                            {accounts.filter(a => isPostable(a, accounts) && a.isActive).map(a => (
                                                                <option key={a.id} value={a.code}>
                                                                    {a.code} - {language === 'ar' ? a.nameAr : a.nameEn}
                                                                </option>
                                                            ))}
                                                        </Select>
                                                    </td>
                                                    {showCostCenters && (
                                                    <td className="p-2">
                                                        <Select
                                                            className="w-full p-2 bg-surface border border-cardAccent rounded-xl text-textPrimary font-bold text-sm"
                                                            value={line.costCenterId}
                                                            placeholder={language === 'ar' ? 'بدون' : 'None'}
                                                            onChange={e => updateLine(index, 'costCenterId', e.target.value)}
                                                        >
                                                            <option value="">{language === 'ar' ? 'بدون' : 'None'}</option>
                                                            {costCenters.filter(c => c.isActive !== false).map(c => (
                                                                <option key={c.id} value={c.id}>{c.code} - {c.name}</option>
                                                            ))}
                                                        </Select>
                                                    </td>
                                                    )}
                                                    <td className="p-2">
                                                        <NumberInput
                                                            type="number"
                                                            className="w-full p-2 bg-surface border border-cardAccent rounded-xl text-red-500 font-bold text-sm text-center"
                                                            value={line.debit || ''}
                                                            onChange={e => updateLine(index, 'debit', Number(e.target.value))}
                                                            placeholder="0"
                                                        />
                                                    </td>
                                                    <td className="p-2">
                                                        <NumberInput
                                                            type="number"
                                                            className="w-full p-2 bg-surface border border-cardAccent rounded-xl text-accentGreen font-bold text-sm text-center"
                                                            value={line.credit || ''}
                                                            onChange={e => updateLine(index, 'credit', Number(e.target.value))}
                                                            placeholder="0"
                                                        />
                                                    </td>
                                                    <td className="p-2">
                                                        {formData.lines.length > 2 && (
                                                            <button onClick={() => removeLine(index)} className="p-1 text-red-500 hover:bg-red-500/10 rounded">
                                                                <Trash2 size={14} />
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                        <tfoot>
                                            <tr className="bg-background/50">
                                                <td colSpan={2} className="p-3 text-left font-black text-textPrimary">{language === 'ar' ? 'الإجمالي' : 'Total'}</td>
                                                <td className="p-3 text-center font-black text-red-500">{totals.debit.toLocaleString()}</td>
                                                <td className="p-3 text-center font-black text-accentGreen">{totals.credit.toLocaleString()}</td>
                                                <td className="p-3 text-center">
                                                    {totals.balanced ? (
                                                        <CheckCircle size={18} className="text-accentGreen mx-auto" />
                                                    ) : (
                                                        <span className="text-red-500 text-xs font-bold">{language === 'ar' ? 'غير متوازن' : 'Unbalanced'}</span>
                                                    )}
                                                </td>
                                            </tr>
                                        </tfoot>
                                    </table>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                                <button
                                    onClick={() => handleAdd(false)}
                                    disabled={!totals.balanced}
                                    className={`w-full py-3 rounded-2xl font-black text-sm transition-transform ${totals.balanced
                                        ? 'bg-surface border border-primary text-primary hover:scale-[1.02]'
                                        : 'bg-cardAccent text-secondary cursor-not-allowed'
                                        }`}
                                >
                                    {language === 'ar' ? 'حفظ كمسودة' : 'Save as Draft'}
                                </button>
                                {allowed('journal_entries', 'approve') && <button
                                    onClick={() => handleAdd(true)}
                                    disabled={!totals.balanced}
                                    className={`w-full py-3 rounded-2xl font-black text-sm transition-transform ${totals.balanced
                                        ? 'bg-primary text-background glow-primary hover:scale-[1.02]'
                                        : 'bg-cardAccent text-secondary cursor-not-allowed'
                                        }`}
                                >
                                    {language === 'ar' ? 'حفظ وترحيل' : 'Save & Post'}
                                </button>}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default JournalEntries;

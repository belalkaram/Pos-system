// الحسابات العامة - شجرة الحسابات
// إدارة الحسابات المحاسبية وتصنيفها

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import {
    ClipboardList, Search, Plus, XCircle, Trash2, Edit3,
    ChevronDown, ChevronRight, Folder, FileText, List
} from 'lucide-react';
import { EmptyState } from '../../components/ui/Atoms';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { Select } from '../../components/ui/fields';
import { Account, ACC, NORMAL_DEBIT } from '../../services/accounting/chart';
import { trialBalance } from '../../services/accounting/reports';
import { fromMinor, toMinor } from '../../services/money';
import { KEYS, loadLedger, notifyLedgerChanged } from '../../services/store';
import { useLedger } from '../../services/useLedger';

const SYSTEM_CODES = new Set<string>(Object.values(ACC));

const ChartOfAccounts: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings } = useData();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const ledger = useLedger();

    const [accounts, setAccounts] = useState<Account[]>(() => loadLedger().accounts);

    const referencedCodes = useMemo(() => {
        const used = new Set<string>();
        for (const entry of ledger.entries) {
            for (const line of entry.lines || []) {
                if (line.accountCode) used.add(line.accountCode);
            }
        }
        return used;
    }, [ledger.entries]);

    const [showModal, setShowModal] = useState(false);
    const [viewMode, setViewMode] = useState<'tree' | 'list'>('tree');
    const [searchQuery, setSearchQuery] = useState('');
    const [expandedIds, setExpandedIds] = useState<string[]>(['1000', '1100', '1200', '2000', '2100', '3000', '4000', '5000']);
    const [editingAccount, setEditingAccount] = useState<Account | null>(null);
    const [formData, setFormData] = useState({
        code: '',
        nameAr: '',
        nameEn: '',
        type: 'asset' as Account['type'],
        parentId: '' as string | null
    });

    const saveAccounts = (newAccounts: Account[]) => {
        localStorage.setItem(KEYS.accounts, JSON.stringify(newAccounts));
        setAccounts(newAccounts);
        notifyLedgerChanged();
    };

    const isProtectedCode = (code: string) => SYSTEM_CODES.has(code) || referencedCodes.has(code);

    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filteredAccounts = useMemo(() => {
        if (!normalizedQuery) return accounts;
        return accounts.filter(a =>
            a.nameAr.toLowerCase().includes(normalizedQuery) ||
            a.nameEn.toLowerCase().includes(normalizedQuery) ||
            a.code.toLowerCase().includes(normalizedQuery)
        );
    }, [accounts, normalizedQuery]);

    // Tree search: show accounts matching code/nameAr/nameEn OR having any matching descendant, and auto-expand ancestors
    const treeFilter = useMemo(() => {
        if (!normalizedQuery) {
            return { directMatchIds: new Set<string>(), visibleIds: null as Set<string> | null, autoExpandIds: new Set<string>() };
        }
        const directMatchIds = new Set<string>();
        for (const a of accounts) {
            if (
                a.code.toLowerCase().includes(normalizedQuery) ||
                a.nameAr.toLowerCase().includes(normalizedQuery) ||
                a.nameEn.toLowerCase().includes(normalizedQuery)
            ) {
                directMatchIds.add(a.id);
            }
        }
        const byId = new Map<string, Account>(accounts.map(a => [a.id, a]));
        const visibleIds = new Set<string>(directMatchIds);
        const autoExpandIds = new Set<string>();
        for (const id of directMatchIds) {
            let cur = byId.get(id);
            const guard = new Set<string>();
            while (cur?.parentId && !guard.has(cur.parentId)) {
                guard.add(cur.parentId);
                visibleIds.add(cur.parentId);
                autoExpandIds.add(cur.parentId);
                cur = byId.get(cur.parentId);
            }
        }
        return { directMatchIds, visibleIds, autoExpandIds };
    }, [accounts, normalizedQuery]);

    // Live posted account balances from trialBalance (with parent rollups)
    const balanceByCode = useMemo(() => {
        const tb = trialBalance(ledger.accounts, ledger.entries);
        const rawNetMinor = new Map<string, number>(); // debit - credit in minor units
        for (const row of tb.rows) {
            rawNetMinor.set(row.code, toMinor(row.debit) - toMinor(row.credit));
        }

        const childrenByParent = new Map<string, Account[]>();
        for (const acc of accounts) {
            if (!acc.parentId) continue;
            const list = childrenByParent.get(acc.parentId) ?? [];
            list.push(acc);
            childrenByParent.set(acc.parentId, list);
        }

        const subtreeNetMinor = (acc: Account, seen = new Set<string>()): number => {
            if (seen.has(acc.id)) return 0;
            seen.add(acc.id);
            let net = rawNetMinor.get(acc.code) ?? 0;
            for (const child of childrenByParent.get(acc.id) ?? []) {
                net += subtreeNetMinor(child, seen);
            }
            return net;
        };

        const balances = new Map<string, number>();
        for (const acc of accounts) {
            const net = subtreeNetMinor(acc);
            const naturalMinor = NORMAL_DEBIT[acc.type] ? net : -net;
            balances.set(acc.code, fromMinor(naturalMinor));
        }
        return balances;
    }, [accounts, ledger.accounts, ledger.entries]);

    // بناء الشجرة
    const buildTree = (parentId: string | null = null): Account[] => {
        return accounts
            .filter(a => a.parentId === parentId && (!treeFilter.visibleIds || treeFilter.visibleIds.has(a.id)))
            .sort((a, b) => a.code.localeCompare(b.code));
    };

    const highlightMatch = (text: string) => {
        if (!normalizedQuery || !text) return text;
        const lower = text.toLowerCase();
        const idx = lower.indexOf(normalizedQuery);
        if (idx === -1) return text;
        const before = text.slice(0, idx);
        const match = text.slice(idx, idx + normalizedQuery.length);
        const after = text.slice(idx + normalizedQuery.length);
        return (
            <>
                {before}
                <mark className="bg-primary/25 text-primary rounded px-0.5">{match}</mark>
                {after}
            </>
        );
    };

    const toggleExpand = (id: string) => {
        setExpandedIds(prev =>
            prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
        );
    };

    const handleAdd = () => {
        const code = formData.code.trim();
        const nameAr = formData.nameAr.trim();
        if (!code || !nameAr) {
            showAlert(language === 'ar' ? 'يرجى إدخال الكود والاسم' : 'Please enter code and name');
            return;
        }

        // التحقق من عدم تكرار الكود
        if (accounts.some(a => a.code === code)) {
            showAlert(language === 'ar' ? 'هذا الكود مستخدم مسبقاً' : 'This code is already in use');
            return;
        }

        const parentAccount = accounts.find(a => a.id === formData.parentId);
        const level = parentAccount ? parentAccount.level + 1 : 0;

        const newAccount: Account = {
            id: Date.now().toString(),
            code,
            nameAr,
            nameEn: formData.nameEn.trim() || nameAr,
            type: formData.type,
            parentId: formData.parentId || null,
            level,
            isActive: true,
            balance: 0,
            postable: true,
        };

        saveAccounts([...accounts, newAccount]);
        closeModal();
    };

    const handleEdit = () => {
        const code = formData.code.trim();
        const nameAr = formData.nameAr.trim();
        if (!editingAccount || !code || !nameAr) return;

        if (code !== editingAccount.code && isProtectedCode(editingAccount.code)) {
            showAlert(language === 'ar' ? 'لا يمكن تغيير كود حساب نظام أساسي أو حساب مرتبط بقيود' : 'Cannot rename code of a system or referenced account');
            return;
        }

        if (accounts.some(a => a.id !== editingAccount.id && a.code === code)) {
            showAlert(language === 'ar' ? 'هذا الكود مستخدم مسبقاً' : 'This code is already in use');
            return;
        }

        const parentAccount = accounts.find(a => a.id === formData.parentId);
        const level = parentAccount ? parentAccount.level + 1 : 0;

        const updatedAccount: Account = {
            ...editingAccount,
            code,
            nameAr,
            nameEn: formData.nameEn.trim() || nameAr,
            type: formData.type,
            parentId: formData.parentId || null,
            level
        };

        saveAccounts(accounts.map(a => a.id === editingAccount.id ? updatedAccount : a));
        closeModal();
    };

    const openEditModal = (account: Account) => {
        setEditingAccount(account);
        setFormData({
            code: account.code,
            nameAr: account.nameAr,
            nameEn: account.nameEn,
            type: account.type,
            parentId: account.parentId
        });
        setShowModal(true);
    };

    const closeModal = () => {
        setShowModal(false);
        setEditingAccount(null);
        setFormData({ code: '', nameAr: '', nameEn: '', type: 'asset', parentId: null });
    };

    const handleDelete = async (id: string) => {
        const target = accounts.find(a => a.id === id);
        if (!target) return;
        if (SYSTEM_CODES.has(target.code)) {
            showAlert(language === 'ar' ? 'لا يمكن حذف حساب نظام أساسي' : 'Cannot delete a system account');
            return;
        }
        if (referencedCodes.has(target.code)) {
            showAlert(language === 'ar' ? 'لا يمكن حذف حساب مرتبط بقيود يومية' : 'Cannot delete an account referenced in journal entries');
            return;
        }
        const hasChildren = accounts.some(a => a.parentId === id);
        if (hasChildren) {
            showAlert(language === 'ar' ? 'لا يمكن حذف حساب له حسابات فرعية' : 'Cannot delete account with sub-accounts');
            return;
        }
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا الحساب؟' : 'Delete this account?')) {
            saveAccounts(accounts.filter(a => a.id !== id));
        }
    };

    // الحصول على لون النوع
    const getTypeColor = (type: Account['type']) => {
        switch (type) {
            case 'asset': return 'text-accentBlue bg-accentBlue/10';
            case 'liability': return 'text-red-500 bg-red-500/10';
            case 'equity': return 'text-purple-500 bg-purple-500/10';
            case 'revenue': return 'text-accentGreen bg-accentGreen/10';
            case 'expense': return 'text-primary bg-primary/10';
            default: return 'text-secondary bg-secondary/10';
        }
    };

    const getTypeName = (type: Account['type']) => {
        const names = {
            asset: language === 'ar' ? 'أصول' : 'Asset',
            liability: language === 'ar' ? 'خصوم' : 'Liability',
            equity: language === 'ar' ? 'ملكية' : 'Equity',
            revenue: language === 'ar' ? 'إيرادات' : 'Revenue',
            expense: language === 'ar' ? 'مصروفات' : 'Expense'
        };
        return names[type];
    };

    // رسم عنصر الشجرة
    const renderTreeItem = (account: Account) => {
        const children = buildTree(account.id);
        const hasChildren = children.length > 0;
        const isExpanded = normalizedQuery
            ? treeFilter.autoExpandIds.has(account.id) || expandedIds.includes(account.id)
            : expandedIds.includes(account.id);
        const isDirectMatch = treeFilter.directMatchIds.has(account.id);
        const bal = balanceByCode.get(account.code) ?? 0;

        return (
            <div key={account.id}>
                <div
                    className={`flex items-center gap-2 sm:gap-3 py-2.5 px-2 sm:px-4 hover:bg-background/50 transition-colors rounded-xl group ${isDirectMatch ? 'bg-primary/5 ring-1 ring-primary/20' : ''}`}
                    style={{ paddingRight: `${account.level * 24 + 16}px` }}
                >
                    <button
                        onClick={() => hasChildren && toggleExpand(account.id)}
                        className={`w-6 h-6 flex items-center justify-center rounded-lg ${hasChildren ? 'hover:bg-cardAccent cursor-pointer' : ''}`}
                    >
                        {hasChildren ? (
                            isExpanded ? <ChevronDown size={16} className="text-secondary" /> : <ChevronRight size={16} className="text-secondary" />
                        ) : null}
                    </button>

                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${hasChildren ? 'bg-primary/10' : 'bg-cardAccent'}`}>
                        {hasChildren ? <Folder size={16} className="text-primary" /> : <FileText size={16} className="text-secondary" />}
                    </div>

                    <span className="text-sm font-bold text-secondary">{highlightMatch(account.code)}</span>
                    <span className="font-black text-textPrimary flex-1">
                        {highlightMatch(language === 'ar' ? account.nameAr : account.nameEn)}
                    </span>

                    <span className={`text-xs sm:text-sm font-black tabular-nums ${bal < 0 ? 'text-red-500' : bal > 0 ? 'text-textPrimary' : 'text-secondary'}`}>
                        {bal.toLocaleString()} {currency}
                    </span>

                    <span className={`px-2 py-1 rounded-lg text-xs font-black ${getTypeColor(account.type)}`}>
                        {getTypeName(account.type)}
                    </span>

                    <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                        {allowed('chart_of_accounts', 'update') && <button onClick={() => openEditModal(account)} className="p-1.5 text-primary hover:bg-primary/10 rounded-lg transition-colors">
                            <Edit3 size={14} />
                        </button>}
                        {allowed('chart_of_accounts', 'delete') && <button onClick={() => handleDelete(account.id)} className="p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg transition-colors">
                            <Trash2 size={14} />
                        </button>}
                    </div>
                </div>

                {hasChildren && isExpanded && (
                    <div>
                        {children.map(child => renderTreeItem(child))}
                    </div>
                )}
            </div>
        );
    };

    // إحصائيات
    const stats = useMemo(() => ({
        total: accounts.length,
        assets: accounts.filter(a => a.type === 'asset').length,
        liabilities: accounts.filter(a => a.type === 'liability').length,
        equity: accounts.filter(a => a.type === 'equity').length,
        revenue: accounts.filter(a => a.type === 'revenue').length,
        expenses: accounts.filter(a => a.type === 'expense').length
    }), [accounts]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'شجرة الحسابات' : 'Chart of Accounts'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'إدارة الحسابات المحاسبية وتصنيفها' : 'Manage accounting accounts and classifications'}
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
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary placeholder:text-secondary/50 w-64"
                        />
                    </div>

                    <div className="flex bg-surface rounded-xl border border-cardAccent p-1">
                        <button onClick={() => setViewMode('tree')} className={`p-2.5 rounded-lg transition-all ${viewMode === 'tree' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}>
                            <Folder size={18} />
                        </button>
                        <button onClick={() => setViewMode('list')} className={`p-2.5 rounded-lg transition-all ${viewMode === 'list' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}>
                            <List size={18} />
                        </button>
                    </div>

                    {allowed('chart_of_accounts', 'create') && <button aria-label={language === 'ar' ? 'إضافة حساب' : 'Add Account'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'إضافة حساب' : 'Add Account'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
                <div className="bg-surface p-4 rounded-2xl border border-cardAccent text-center">
                    <p className="text-xl font-black text-textPrimary">{stats.total}</p>
                    <p className="text-xs text-secondary font-bold">{language === 'ar' ? 'إجمالي' : 'Total'}</p>
                </div>
                <div className="bg-surface p-4 rounded-2xl border border-cardAccent text-center">
                    <p className="text-xl font-black text-accentBlue">{stats.assets}</p>
                    <p className="text-xs text-secondary font-bold">{language === 'ar' ? 'أصول' : 'Assets'}</p>
                </div>
                <div className="bg-surface p-4 rounded-2xl border border-cardAccent text-center">
                    <p className="text-xl font-black text-red-500">{stats.liabilities}</p>
                    <p className="text-xs text-secondary font-bold">{language === 'ar' ? 'خصوم' : 'Liabilities'}</p>
                </div>
                <div className="bg-surface p-4 rounded-2xl border border-cardAccent text-center">
                    <p className="text-xl font-black text-purple-500">{stats.equity}</p>
                    <p className="text-xs text-secondary font-bold">{language === 'ar' ? 'ملكية' : 'Equity'}</p>
                </div>
                <div className="bg-surface p-4 rounded-2xl border border-cardAccent text-center">
                    <p className="text-xl font-black text-accentGreen">{stats.revenue}</p>
                    <p className="text-xs text-secondary font-bold">{language === 'ar' ? 'إيرادات' : 'Revenue'}</p>
                </div>
                <div className="bg-surface p-4 rounded-2xl border border-cardAccent text-center">
                    <p className="text-xl font-black text-primary">{stats.expenses}</p>
                    <p className="text-xs text-secondary font-bold">{language === 'ar' ? 'مصروفات' : 'Expenses'}</p>
                </div>
            </div>

            {/* Tree View */}
            {viewMode === 'tree' && (
                <div className="bg-surface rounded-3xl border border-cardAccent p-4">
                    {buildTree(null).length === 0 ? (
                        <EmptyState
                            compact
                            icon={ClipboardList}
                            title={language === 'ar' ? 'لا توجد حسابات مطابقة' : 'No matching accounts'}
                            description={language === 'ar' ? 'جرّب تعديل البحث أو أضف حساباً جديداً إلى شجرة الحسابات' : 'Try adjusting your search or add a new account'}
                        />
                    ) : buildTree(null).map(account => renderTreeItem(account))}
                </div>
            )}

            {/* List View */}
            {viewMode === 'list' && (
                <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-cardAccent bg-background/50">
                                    <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الكود' : 'Code'}</th>
                                    <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'اسم الحساب' : 'Account Name'}</th>
                                    <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'النوع' : 'Type'}</th>
                                    <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المستوى' : 'Level'}</th>
                                    <th className="text-left p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الرصيد' : 'Balance'}</th>
                                    <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredAccounts.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="p-2">
                                            <EmptyState
                                                compact
                                                icon={ClipboardList}
                                                title={language === 'ar' ? 'لا توجد حسابات مطابقة' : 'No matching accounts'}
                                                description={language === 'ar' ? 'جرّب تعديل البحث أو أضف حساباً جديداً إلى شجرة الحسابات' : 'Try adjusting your search or add a new account'}
                                            />
                                        </td>
                                    </tr>
                                ) : [...filteredAccounts].sort((a, b) => a.code.localeCompare(b.code)).map(account => {
                                    const bal = balanceByCode.get(account.code) ?? 0;
                                    return (
                                        <tr key={account.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                            <td className="p-3"><span className="font-bold text-secondary">{highlightMatch(account.code)}</span></td>
                                            <td className="p-3"><span className="font-black text-textPrimary">{highlightMatch(language === 'ar' ? account.nameAr : account.nameEn)}</span></td>
                                            <td className="p-3 text-center">
                                                <span className={`px-3 py-1 rounded-lg text-xs font-black ${getTypeColor(account.type)}`}>
                                                    {getTypeName(account.type)}
                                                </span>
                                            </td>
                                            <td className="p-3 text-center"><span className="font-bold text-secondary">{account.level}</span></td>
                                            <td className="p-3 text-left">
                                                <span className={`font-black tabular-nums ${bal < 0 ? 'text-red-500' : bal > 0 ? 'text-textPrimary' : 'text-secondary'}`}>
                                                    {bal.toLocaleString()} {currency}
                                                </span>
                                            </td>
                                            <td className="p-3">
                                                <div className="flex justify-center gap-2">
                                                    {allowed('chart_of_accounts', 'update') && <button onClick={() => openEditModal(account)} className="p-2.5 bg-background border border-cardAccent text-primary rounded-lg hover:bg-primary hover:text-white transition-all"><Edit3 size={14} /></button>}
                                                    {allowed('chart_of_accounts', 'delete') && <button onClick={() => handleDelete(account.id)} className="p-2.5 bg-background border border-cardAccent text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={14} /></button>}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Modal */}
            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-3 sm:p-5 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-black text-textPrimary">
                                {editingAccount ? (language === 'ar' ? 'تعديل الحساب' : 'Edit Account') : (language === 'ar' ? 'إضافة حساب جديد' : 'Add New Account')}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'كود الحساب' : 'Account Code'} *
                                    </label>
                                    <input
                                        className={`w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none ${editingAccount && isProtectedCode(editingAccount.code) ? 'opacity-60 cursor-not-allowed' : ''}`}
                                        value={formData.code}
                                        disabled={Boolean(editingAccount && isProtectedCode(editingAccount.code))}
                                        onChange={e => setFormData({ ...formData, code: e.target.value })}
                                        placeholder="1110"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'نوع الحساب' : 'Account Type'} *
                                    </label>
                                    <Select
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.type}
                                        placeholder={language === 'ar' ? 'اختر نوع الحساب...' : 'Select account type...'}
                                        onChange={e => setFormData({ ...formData, type: e.target.value as Account['type'] })}
                                    >
                                        <option value="asset">{language === 'ar' ? 'أصول' : 'Asset'}</option>
                                        <option value="liability">{language === 'ar' ? 'خصوم' : 'Liability'}</option>
                                        <option value="equity">{language === 'ar' ? 'حقوق ملكية' : 'Equity'}</option>
                                        <option value="revenue">{language === 'ar' ? 'إيرادات' : 'Revenue'}</option>
                                        <option value="expense">{language === 'ar' ? 'مصروفات' : 'Expense'}</option>
                                    </Select>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'اسم الحساب (عربي)' : 'Account Name (Arabic)'} *
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.nameAr}
                                    onChange={e => setFormData({ ...formData, nameAr: e.target.value })}
                                    placeholder={language === 'ar' ? 'أدخل اسم الحساب بالعربية...' : 'Enter Arabic account name...'}
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'اسم الحساب (إنجليزي)' : 'Account Name (English)'}
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.nameEn}
                                    onChange={e => setFormData({ ...formData, nameEn: e.target.value })}
                                    placeholder={language === 'ar' ? 'أدخل اسم الحساب بالإنجليزية...' : 'Enter English account name...'}
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الحساب الأب' : 'Parent Account'}
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.parentId || ''}
                                    placeholder={language === 'ar' ? 'اختر الحساب الأب...' : 'Select parent account...'}
                                    onChange={e => setFormData({ ...formData, parentId: e.target.value || null })}
                                >
                                    <option value="">{language === 'ar' ? 'حساب رئيسي (بدون أب)' : 'Main Account (No Parent)'}</option>
                                    {accounts.filter(a => a.id !== editingAccount?.id).map(a => (
                                        <option key={a.id} value={a.id}>{a.code} - {language === 'ar' ? a.nameAr : a.nameEn}</option>
                                    ))}
                                </Select>
                            </div>

                            <button
                                onClick={editingAccount ? handleEdit : handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {editingAccount ? (language === 'ar' ? 'حفظ التعديلات' : 'Save Changes') : (language === 'ar' ? 'إضافة الحساب' : 'Add Account')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ChartOfAccounts;

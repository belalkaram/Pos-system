// فريق المبيعات - أهداف المندوبين
// تعريف وإدارة الأهداف الشهرية للمندوبين

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { agentMonthSales } from '../../services/salesTeam';
import { useData } from '../../context/DataContext';
import {
    Target, Search, Plus, XCircle, Trash2, Edit3,
    TrendingUp, User
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { MonthInput, Select, NumberInput } from '../../components/ui/fields';

interface SalesTarget {
    id: string;
    agentId: string;
    agentName: string;
    month: string;
    targetAmount: number;
    achievedAmount: number;
    notes?: string;
}

const SalesTargets: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const { settings, orders } = useData();
    const agentsList: { id: string; name: string; isActive?: boolean }[] = useMemo(
        () => (JSON.parse(localStorage.getItem('sales_agents_list') || '[]') as any[]).filter(a => a.isActive !== false),
        []
    );
    // achieved is computed from the agent's real orders in the target month, not typed
    const achievedOf = (target: { agentId?: string; agentName: string; month: string }) =>
        agentMonthSales(orders as any, target.agentName, target.month, target.agentId || undefined);
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [targets, setTargets] = useState<SalesTarget[]>(() => {
        const saved = localStorage.getItem('sales_targets');
        return saved ? JSON.parse(saved) : [];
    });

    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
    const [editingTarget, setEditingTarget] = useState<SalesTarget | null>(null);
    const [formData, setFormData] = useState({
        agentId: '',
        agentName: '',
        month: new Date().toISOString().slice(0, 7),
        targetAmount: 0,
        notes: ''
    });

    const saveTargets = (data: SalesTarget[]) => {
        localStorage.setItem('sales_targets', JSON.stringify(data));
        setTargets(data);
    };

    const filteredTargets = targets.filter(t => {
        const matchesSearch = t.agentName.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesMonth = !selectedMonth || t.month === selectedMonth;
        return matchesSearch && matchesMonth;
    });

    const resolveAgent = () => {
        return agentsList.find(a => a.id === formData.agentId)
            || agentsList.find(a => a.name.trim().toLowerCase() === formData.agentName.trim().toLowerCase());
    };

    const handleAdd = () => {
        const agent = resolveAgent();
        const agentName = agent?.name || formData.agentName.trim();
        if (!agentName || formData.targetAmount <= 0) {
            showAlert(language === 'ar' ? 'يرجى اختيار المندوب وإدخال الهدف' : 'Please select agent and enter target');
            return;
        }

        const newTarget: SalesTarget = {
            id: Date.now().toString(),
            agentId: agent?.id || formData.agentId || '',
            agentName,
            month: formData.month,
            targetAmount: formData.targetAmount,
            achievedAmount: 0,
            notes: formData.notes
        };

        saveTargets([...targets, newTarget]);
        closeModal();
    };

    const handleEdit = () => {
        if (!editingTarget) return;
        const agent = resolveAgent();
        const agentName = agent?.name || formData.agentName.trim();
        if (!agentName || formData.targetAmount <= 0) {
            showAlert(language === 'ar' ? 'يرجى اختيار المندوب وإدخال الهدف' : 'Please select agent and enter target');
            return;
        }

        saveTargets(targets.map(t => t.id === editingTarget.id ? {
            ...t,
            agentId: agent?.id || formData.agentId || t.agentId || '',
            agentName,
            month: formData.month,
            targetAmount: formData.targetAmount,
            notes: formData.notes
        } : t));
        closeModal();
    };

    const openEditModal = (target: SalesTarget) => {
        const matched = agentsList.find(a => a.id === target.agentId)
            || agentsList.find(a => a.name.trim().toLowerCase() === target.agentName.trim().toLowerCase());
        setEditingTarget(target);
        setFormData({
            agentId: target.agentId || matched?.id || '',
            agentName: target.agentName,
            month: target.month,
            targetAmount: target.targetAmount,
            notes: target.notes || ''
        });
        setShowModal(true);
    };

    const closeModal = () => {
        setShowModal(false);
        setEditingTarget(null);
        setFormData({ agentId: '', agentName: '', month: new Date().toISOString().slice(0, 7), targetAmount: 0, notes: '' });
    };

    const handleDelete = async (id: string) => {
        if (await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا الهدف؟' : 'Delete this target?')) {
            saveTargets(targets.filter(t => t.id !== id));
        }
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'أهداف المندوبين' : 'Agent Targets'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'تعريف وإدارة الأهداف الشهرية' : 'Define and manage monthly targets'}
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

                    <MonthInput
                        value={selectedMonth}
                        onChange={(e) => setSelectedMonth(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    />

                    {allowed('agent_targets', 'create') && <button aria-label={language === 'ar' ? 'هدف جديد' : 'New Target'} onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        <span className="toolbar-label">{language === 'ar' ? 'هدف جديد' : 'New Target'}</span>
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <Target className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عدد الأهداف' : 'Total Targets'}</p>
                            <p className="text-xl font-black text-textPrimary">{filteredTargets.length}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي الأهداف' : 'Total Amount'}</p>
                            <p className="text-xl font-black text-accentBlue">
                                {filteredTargets.reduce((sum, t) => sum + t.targetAmount, 0).toLocaleString()} {currency}
                            </p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <User className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'المندوبين' : 'Agents'}</p>
                            <p className="text-xl font-black text-accentGreen">
                                {new Set(filteredTargets.map(t => t.agentId || t.agentName)).size}
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Targets Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المندوب' : 'Agent'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الشهر' : 'Month'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الهدف' : 'Target'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'المحقق' : 'Achieved'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'النسبة' : 'Rate'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredTargets.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="p-4 sm:p-6 text-center">
                                    <Target size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد أهداف' : 'No targets found'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredTargets.map(target => {
                                const achieved = achievedOf(target);
                                const rate = target.targetAmount > 0 ? (achieved / target.targetAmount) * 100 : 0;
                                return (
                                    <tr key={target.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                        <td className="p-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center font-black text-primary">
                                                    {target.agentName.charAt(0)}
                                                </div>
                                                <span className="font-black text-textPrimary">{target.agentName}</span>
                                            </div>
                                        </td>
                                        <td className="p-3"><span className="text-secondary font-bold">{target.month}</span></td>
                                        <td className="p-3"><span className="font-black text-textPrimary">{target.targetAmount.toLocaleString()} {currency}</span></td>
                                        <td className="p-3"><span className="font-black text-accentGreen">{achieved.toLocaleString()} {currency}</span></td>
                                        <td className="p-3 text-center">
                                            <span className={`px-3 py-1 rounded-lg text-xs font-black ${rate >= 100 ? 'bg-accentGreen/10 text-accentGreen' : rate >= 70 ? 'bg-primary/10 text-primary' : 'bg-red-500/10 text-red-500'}`}>
                                                {rate.toFixed(0)}%
                                            </span>
                                        </td>
                                        <td className="p-3">
                                            <div className="flex justify-center gap-2">
                                                {allowed('agent_targets', 'update') && <button onClick={() => openEditModal(target)} className="p-2 bg-primary/10 text-primary rounded-lg hover:bg-primary hover:text-white transition-all"><Edit3 size={14} /></button>}
                                                {allowed('agent_targets', 'delete') && <button onClick={() => handleDelete(target.id)} className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={14} /></button>}
                                            </div>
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
                                {editingTarget ? (language === 'ar' ? 'تعديل الهدف' : 'Edit Target') : (language === 'ar' ? 'هدف جديد' : 'New Target')}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'المندوب' : 'Agent'} *
                                </label>
                                {agentsList.length > 0 ? (
                                    <Select
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.agentId}
                                        placeholder={language === 'ar' ? 'اختر المندوب...' : 'Select agent...'}
                                        onChange={e => {
                                            const agent = agentsList.find(a => a.id === e.target.value);
                                            setFormData({ ...formData, agentId: e.target.value, agentName: agent?.name || '' });
                                        }}
                                    >
                                        <option value="">{language === 'ar' ? 'اختر المندوب...' : 'Select agent...'}</option>
                                        {agentsList.map(a => (
                                            <option key={a.id} value={a.id}>{a.name}</option>
                                        ))}
                                    </Select>
                                ) : (
                                    <input
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.agentName}
                                        onChange={e => setFormData({ ...formData, agentName: e.target.value })}
                                        placeholder={language === 'ar' ? 'أدخل اسم المندوب...' : 'Enter agent name...'}
                                    />
                                )}
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'الشهر' : 'Month'}
                                    </label>
                                    <MonthInput
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.month}
                                        placeholder={language === 'ar' ? 'اختر الشهر' : 'Pick month'}
                                        onChange={e => setFormData({ ...formData, month: e.target.value })}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'قيمة الهدف' : 'Target Amount'} *
                                    </label>
                                    <NumberInput
                                        type="number"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.targetAmount || ''}
                                        onChange={e => setFormData({ ...formData, targetAmount: Number(e.target.value) })}
                                        placeholder="0.00"
                                    />
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'ملاحظات' : 'Notes'}
                                </label>
                                <input
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.notes}
                                    onChange={e => setFormData({ ...formData, notes: e.target.value })}
                                    placeholder={language === 'ar' ? 'ملاحظات إضافية...' : 'Additional notes...'}
                                />
                            </div>

                            <button
                                onClick={editingTarget ? handleEdit : handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {editingTarget ? (language === 'ar' ? 'حفظ التعديلات' : 'Save Changes') : (language === 'ar' ? 'إضافة الهدف' : 'Add Target')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SalesTargets;

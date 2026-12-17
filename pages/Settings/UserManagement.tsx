// الإعدادات - إدارة المستخدمين (سطح المكتب)
import { usePermissions } from '../../security/usePermissions';
import React, { useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { Plus, Search, XCircle, Edit3, Trash2, KeyRound } from 'lucide-react';
import { confirmDialog } from '../../store/dialogStore';
import { useToastStore } from '../../store/toastStore';
import { Select } from '../../components/ui/fields';
import { saveEmployeeCredentials } from '../../security/authClient';
import { Employee } from '../../types';

const ROLES = [
    { id: 'admin', nameAr: 'مدير النظام', nameEn: 'Admin' },
    { id: 'manager', nameAr: 'مدير', nameEn: 'Manager' },
    { id: 'accountant', nameAr: 'محاسب', nameEn: 'Accountant' },
    { id: 'cashier', nameAr: 'كاشير', nameEn: 'Cashier' },
    { id: 'chef', nameAr: 'شيف', nameEn: 'Chef' },
];

const UserManagement: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const { employees, addEmployee, updateEmployee, deleteEmployee, settings } = useData();
    const { addToast } = useToastStore();

    const [showModal, setShowModal] = useState(false);
    const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [saving, setSaving] = useState(false);
    const [formData, setFormData] = useState({
        nameAr: '',
        nameEn: '',
        phone: '',
        username: '',
        role: 'cashier',
        password: '',
    });

    const openAdd = () => {
        setEditingEmp(null);
        setFormData({ nameAr: '', nameEn: '', phone: '', username: '', role: 'cashier', password: '' });
        setShowModal(true);
    };

    const openEdit = (emp: Employee) => {
        setEditingEmp(emp);
        setFormData({
            nameAr: emp.nameAr || '',
            nameEn: emp.nameEn || '',
            phone: emp.phone || '',
            username: emp.username || '',
            role: emp.role || 'cashier',
            password: '',
        });
        setShowModal(true);
    };

    const handleSave = async () => {
        const nameAr = formData.nameAr.trim();
        const username = formData.username.trim().toLowerCase();
        const password = formData.password;

        if (nameAr.length < 2) {
            addToast(ar ? 'يرجى إدخال اسم المستخدم (حرفان على الأقل)' : 'Name is required (min 2 chars)', 'error');
            return;
        }
        if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
            addToast(ar ? 'اسم الدخول يجب أن يكون 3-32 حرفاً إنجليزياً صغيراً أو أرقاماً أو (. _ -)' : 'Username must be 3-32 lowercase alphanumeric / ._- chars', 'error');
            return;
        }

        const adminUser = (settings.adminUsername || 'admin').trim().toLowerCase();
        const duplicate =
            username === adminUser ||
            employees.some((e) => e.id !== editingEmp?.id && (e.username || '').trim().toLowerCase() === username);
        if (duplicate) {
            addToast(ar ? 'اسم الدخول مستخدم بالفعل، اختر اسماً آخر' : 'Username is already taken', 'error');
            return;
        }

        const isNewCred = !editingEmp || !editingEmp.username;
        if ((isNewCred && !password) || (password && password.length < 8)) {
            addToast(ar ? 'كلمة المرور يجب ألا تقل عن 8 أحرف' : 'Password must be at least 8 characters', 'error');
            return;
        }

        setSaving(true);
        try {
            const cred = await saveEmployeeCredentials({
                username,
                password: password || undefined,
                previousUsername: editingEmp?.username || undefined,
            });
            if (!cred.ok) {
                addToast(cred.reason || (ar ? 'تعذر حفظ بيانات الدخول' : 'Failed to save credentials'), 'error');
                return;
            }

            if (editingEmp) {
                updateEmployee({
                    ...editingEmp,
                    nameAr,
                    nameEn: formData.nameEn.trim() || nameAr,
                    phone: formData.phone.trim(),
                    role: formData.role,
                    username,
                    password: cred.keepPlain && password ? password : cred.keepPlain ? editingEmp.password : '',
                });
                addToast(ar ? 'تم تحديث بيانات المستخدم' : 'User updated', 'success');
            } else {
                const now = new Date();
                const joinDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                addEmployee({
                    id: Date.now().toString(),
                    nameAr,
                    nameEn: formData.nameEn.trim() || nameAr,
                    role: formData.role,
                    baseSalary: 0,
                    penaltyDays: 0,
                    absenceDays: 0,
                    bonuses: 0,
                    insurance: 0,
                    status: 'active',
                    joinDate,
                    shiftStart: '09:00',
                    shiftEnd: '17:00',
                    phone: formData.phone.trim(),
                    username,
                    password: cred.keepPlain ? password : '',
                });
                addToast(ar ? 'تم إضافة المستخدم بنجاح' : 'User created', 'success');
            }
            setShowModal(false);
        } finally {
            setSaving(false);
        }
    };

    const toggleActive = (emp: Employee) => {
        updateEmployee({ ...emp, status: emp.status === 'active' ? 'inactive' : 'active' });
    };

    const handleDelete = async (emp: Employee) => {
        if (await confirmDialog(ar ? `حذف المستخدم «${emp.nameAr}»؟` : `Delete user "${emp.nameEn}"?`)) {
            deleteEmployee(emp.id);
            addToast(ar ? 'تم حذف المستخدم' : 'User deleted', 'success');
        }
    };

    const filtered = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return employees;
        return employees.filter((e) =>
            (e.nameAr || '').toLowerCase().includes(q) ||
            (e.nameEn || '').toLowerCase().includes(q) ||
            (e.username || '').toLowerCase().includes(q) ||
            (e.phone || '').includes(q)
        );
    }, [employees, searchQuery]);

    const stats = useMemo(
        () => ({
            total: employees.length,
            active: employees.filter((e) => e.status === 'active').length,
        }),
        [employees]
    );

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{ar ? 'إدارة المستخدمين' : 'User Management'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{ar ? 'ربط حسابات الموظفين وتحديث بيانات الدخول والأدوار' : 'Manage staff login credentials, roles, and activation status'}</p>
                </div>
                <div className="flex gap-3">
                    <div className="relative">
                        <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                        <input
                            type="text"
                            placeholder={ar ? 'بحث...' : 'Search...'}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-12 text-sm font-bold text-textPrimary w-56"
                        />
                    </div>
                    {allowed('users', 'create') && <button onClick={openAdd} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl glow-primary font-black text-sm">
                        <Plus size={20} />{ar ? 'مستخدم جديد' : 'New User'}
                    </button>}
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{ar ? 'إجمالي المستخدمين' : 'Total Users'}</p><p className="text-xl font-black text-textPrimary">{stats.total}</p></div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent"><p className="text-secondary text-xs font-bold">{ar ? 'المستخدمون النشطون' : 'Active Users'}</p><p className="text-xl font-black text-accentGreen">{stats.active}</p></div>
            </div>

            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase">{ar ? 'الاسم' : 'Name'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase">{ar ? 'اسم الدخول' : 'Username'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase">{ar ? 'الصلاحية' : 'Role'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase">{ar ? 'الحالة' : 'Status'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase">{ar ? 'إجراءات' : 'Actions'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filtered.length === 0 ? (
                            <tr><td colSpan={5} className="p-6 text-center text-secondary font-bold">{ar ? 'لا يوجد مستخدمون' : 'No users'}</td></tr>
                        ) : (
                            filtered.map((u) => (
                                <tr key={u.id} className="border-b border-cardAccent/50 hover:bg-background/30">
                                    <td className="p-3">
                                        <p className="font-black text-textPrimary">{ar ? u.nameAr : u.nameEn}</p>
                                        {u.phone && <p className="text-xs text-secondary font-bold" dir="ltr">{u.phone}</p>}
                                    </td>
                                    <td className="p-3 text-secondary font-mono font-bold" dir="ltr">{u.username || '—'}</td>
                                    <td className="p-3 text-center">
                                        <span className="px-3 py-1 rounded-lg text-xs font-black bg-primary/10 text-primary">
                                            {ROLES.find((r) => r.id === u.role)?.[ar ? 'nameAr' : 'nameEn'] || u.role}
                                        </span>
                                    </td>
                                    <td className="p-3 text-center">
                                        <button disabled={!allowed('users', 'update')}
                                            onClick={() => toggleActive(u)}
                                            className={`px-3 py-1 rounded-lg text-xs font-black ${u.status === 'active' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}
                                        >
                                            {u.status === 'active' ? (ar ? 'نشط' : 'Active') : (ar ? 'معطل' : 'Inactive')}
                                        </button>
                                    </td>
                                    <td className="p-3 text-center">
                                        <div className="flex justify-center gap-2">
                                            {allowed('users', 'update') && <button onClick={() => openEdit(u)} title={ar ? 'تعديل / كلمة المرور' : 'Edit / Password'} className="p-2 bg-primary/10 text-primary rounded-lg hover:bg-primary hover:text-background transition-all">
                                                {u.username ? <Edit3 size={14} /> : <KeyRound size={14} />}
                                            </button>}
                                            {allowed('users', 'delete') && <button onClick={() => handleDelete(u)} className="p-2 bg-red-500/10 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all">
                                                <Trash2 size={14} />
                                            </button>}
                                        </div>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>

            {showModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-lg shadow-2xl p-4 sm:p-6 space-y-4">
                        <div className="flex justify-between items-center">
                            <h3 className="text-xl font-black text-textPrimary">{editingEmp ? (ar ? 'تعديل بيانات المستخدم' : 'Edit User') : (ar ? 'مستخدم جديد' : 'New User')}</h3>
                            <button onClick={() => setShowModal(false)} className="text-secondary"><XCircle size={22} /></button>
                        </div>
                        <div className="space-y-3">
                            <div>
                                <label className="text-xs font-black text-secondary block mb-1">{ar ? 'الاسم *' : 'Name *'}</label>
                                <input placeholder={language === 'ar' ? "مثال: أحمد محمد" : "e.g. Ahmed Mohamed"} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.nameAr} onChange={e => setFormData({ ...formData, nameAr: e.target.value })} />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs font-black text-secondary block mb-1">{ar ? 'اسم الدخول *' : 'Username *'}</label>
                                    <input dir="ltr" autoComplete="off" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-mono font-bold" value={formData.username} onChange={e => setFormData({ ...formData, username: e.target.value })} placeholder="cashier1" />
                                </div>
                                <div>
                                    <label className="text-xs font-black text-secondary block mb-1">{ar ? 'الهاتف' : 'Phone'}</label>
                                    <input placeholder={language === 'ar' ? "مثال: 0500000000" : "e.g. 0500000000"} dir="ltr" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value })} />
                                </div>
                            </div>
                            <div>
                                <label className="text-xs font-black text-secondary block mb-1">{editingEmp?.username ? (ar ? 'كلمة مرور جديدة (اتركه فارغاً للإبقاء على الحالية)' : 'New Password (optional)') : (ar ? 'كلمة المرور (8 أحرف على الأقل) *' : 'Password (min 8 chars) *')}</label>
                                <input placeholder={language === 'ar' ? "كلمة المرور (8 أحرف على الأقل)" : "Password (min 8 characters)"} type="password" autoComplete="new-password" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.password} onChange={e => setFormData({ ...formData, password: e.target.value })} />
                            </div>
                            <div>
                                <label className="text-xs font-black text-secondary block mb-1">{ar ? 'الدور / الصلاحية' : 'Role'}</label>
                                <Select className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.role} onChange={e => setFormData({ ...formData, role: e.target.value })}>
                                    {ROLES.map(r => <option key={r.id} value={r.id}>{ar ? r.nameAr : r.nameEn}</option>)}
                                </Select>
                            </div>
                            <button disabled={saving} onClick={handleSave} className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary disabled:opacity-50">
                                {saving ? '...' : editingEmp ? (ar ? 'حفظ التغييرات' : 'Save Changes') : (ar ? 'إضافة' : 'Add')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default UserManagement;

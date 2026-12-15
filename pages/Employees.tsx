
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { saveEmployeeCredentials } from '../security/authClient';
import { isWebRuntime } from '../services/web/runtime';

// web: sign-in accounts are server users (Settings → Users & roles); an HR record carries no credentials
const WEB_ACCOUNTS = isWebRuntime();
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import {
  UserPlus, Clock, XCircle, Edit3, Trash2, Wallet, Plus,
  CalendarPlus, FileText, Phone, Eye, ShieldCheck,
  User as UserIcon, Lock, Check, ShieldAlert, Key, Shield,
  LayoutGrid, List
} from 'lucide-react';
import { Employee, Loan, AttendanceRecord, UserRole } from '../types';
import { EmptyState } from '../components/ui/Atoms';
import { showAlert } from '../store/toastStore';
import { usePermissions } from '../security/usePermissions';

type Tab = 'list' | 'attendance' | 'loans' | 'payroll';

// Role definitions with Arabic and English labels
const EMPLOYEE_ROLES = [
  { value: 'admin', labelAr: 'مدير النظام', labelEn: 'Admin', icon: ShieldAlert, color: '#EA5455' },
  { value: 'manager', labelAr: 'مدير', labelEn: 'Manager', icon: Shield, color: '#FF9F43' },
  { value: 'accountant', labelAr: 'محاسب', labelEn: 'Accountant', icon: FileText, color: '#00CFDE' },
  { value: 'cashier', labelAr: 'كاشير', labelEn: 'Cashier', icon: Wallet, color: '#28C76F' },
  { value: 'chef', labelAr: 'شيف', labelEn: 'Chef', icon: UserIcon, color: '#7367F0' },
];

const Employees: React.FC = () => {
  const navigate = useNavigate();
  const { employees, addEmployee, updateEmployee, deleteEmployee, settings } = useData();
  const { t, language } = useLanguage();
  const perms = usePermissions();
  const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showAddModal, setShowAddModal] = useState(false);
  const [isEdit, setIsEdit] = useState(false);

  const [formEmployee, setFormEmployee] = useState<Partial<Employee>>({
    nameAr: '',
    nameEn: '',
    role: 'cashier',
    baseSalary: 0,
    phone: '',
    status: 'active',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    username: '',
    password: ''
  });

  const handleOpenAdd = () => {
    setFormEmployee({
      nameAr: '', nameEn: '', role: 'cashier', baseSalary: 0, phone: '',
      status: 'active', shiftStart: '09:00', shiftEnd: '17:00',
      username: '', password: ''
    });
    setIsEdit(false);
    setShowAddModal(true);
  };

  const handleOpenEdit = (emp: Employee) => {
    setOriginalUsername(emp.username || '');
    setFormEmployee({ ...emp, password: '' });
    setIsEdit(true);
    setShowAddModal(true);
  };

  const [originalUsername, setOriginalUsername] = useState('');

  const handleSaveEmployee = async () => {
    if (!formEmployee.nameAr || !formEmployee.role) {
      showAlert(language === 'ar' ? 'يرجى إكمال البيانات الأساسية' : 'Please complete basic info');
      return;
    }

    // Password is mandatory for new employees; when editing, blank = keep the current one.
    if (!WEB_ACCOUNTS && (!formEmployee.username || (!isEdit && !formEmployee.password))) {
      showAlert(language === 'ar' ? 'يرجى إدخال بيانات الدخول (اسم المستخدم وكلمة المرور)' : 'Please enter login credentials');
      return;
    }

    // Credentials are hashed in the main process; the employee record never keeps the password.
    const cred = WEB_ACCOUNTS ? { ok: true, keepPlain: false, reason: undefined } : await saveEmployeeCredentials({
      username: formEmployee.username,
      password: formEmployee.password || undefined,
      previousUsername: isEdit ? originalUsername : undefined,
    });
    if (!cred.ok) {
      showAlert(cred.reason || (language === 'ar' ? 'تعذر حفظ بيانات الدخول' : 'Failed to save credentials'));
      return;
    }
    if (!cred.keepPlain) formEmployee.password = '';

    if (isEdit && formEmployee.id) {
      updateEmployee(formEmployee as Employee);
    } else {
      const newEmp: Employee = {
        ...formEmployee as Employee,
        id: Date.now().toString(),
        nameEn: formEmployee.nameEn || formEmployee.nameAr!,
        penaltyDays: 0,
        absenceDays: 0,
        bonuses: 0,
        insurance: 0,
        status: 'active',
        joinDate: new Date().toISOString().split('T')[0]
      };
      addEmployee(newEmp);
    }

    setShowAddModal(false);
  };

  // Get role info helper
  const getRoleInfo = (roleValue: string) => {
    return EMPLOYEE_ROLES.find(r => r.value === roleValue) || EMPLOYEE_ROLES[3]; // default to cashier
  };

  return (
    <div className="space-y-4 font-cairo">
      <div className="flex flex-col md:flex-row justify-between items-center gap-3 no-print">
        <div>
          <h2 className="text-xl sm:text-xl font-black text-textPrimary">{t('employees')}</h2>
          <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'إدارة الكادر الوظيفي وبيانات الدخول' : 'Manage staff and login credentials'}</p>
        </div>

        <div className="flex gap-2 bg-surface p-1.5 rounded-2xl border border-cardAccent overflow-x-auto max-w-full shadow-sm">
          {[
            { id: 'list', label: t('employees'), route: null },
            { id: 'attendance', label: language === 'ar' ? 'الحضور' : 'Attendance', route: '/hr/attendance' },
            { id: 'loans', label: language === 'ar' ? 'السلف' : 'Loans', route: '/hr/loans' },
            { id: 'payroll', label: language === 'ar' ? 'الرواتب' : 'Payroll', route: '/hr/payroll' }
          ].filter(tab => !tab.route || perms.canAccessPath(tab.route)).map(tab => (
            <button
              key={tab.id}
              onClick={() => { if (tab.route) navigate(tab.route); }}
              className={`px-6 py-2.5 rounded-xl text-xs font-black whitespace-nowrap transition-all duration-300 ${tab.id === 'list' ? 'bg-primary text-background glow-primary' : 'text-secondary hover:text-textPrimary'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          {/* View Mode Toggle */}
          <div className="flex bg-surface rounded-xl border border-cardAccent p-1">
            <button
              onClick={() => setViewMode('grid')}
              className={`p-2.5 rounded-lg transition-all ${viewMode === 'grid' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
              title={language === 'ar' ? 'عرض شبكي' : 'Grid View'}
            >
              <LayoutGrid size={18} />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`p-2.5 rounded-lg transition-all ${viewMode === 'list' ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}
              title={language === 'ar' ? 'عرض قائمة' : 'List View'}
            >
              <List size={18} />
            </button>
          </div>

          <button
            onClick={handleOpenAdd}
            className="flex items-center gap-2 bg-primary text-background px-5 py-3.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm"
          >
            <UserPlus size={18} /> {t('add')}
          </button>
        </div>
      </div>

        { employees.length === 0 && (
          <div className="bg-surface rounded-3xl border border-cardAccent">
            <EmptyState
              icon={UserPlus}
              title={language === 'ar' ? 'لا يوجد موظفون بعد' : 'No employees yet'}
              description={language === 'ar' ? 'أضف أول موظف لإدارة الصلاحيات والرواتب والحضور' : 'Add your first employee to manage roles, payroll, and attendance'}
              actionLabel={t('add')}
              onAction={handleOpenAdd}
            />
          </div>
        )}

      {employees.length > 0 && viewMode === 'grid' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 animate-in fade-in duration-500">
          {employees.map(emp => {
            const roleInfo = getRoleInfo(emp.role);
            const RoleIcon = roleInfo.icon;
            return (
              <div key={emp.id} className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent hover:border-primary/40 transition-all group relative overflow-hidden flex flex-col justify-between">
                <div className="flex items-start gap-5 relative z-10">
                  <div className="w-14 h-14 rounded-2xl bg-background flex items-center justify-center font-black text-2xl text-primary border border-cardAccent group-hover:scale-110 transition-transform shadow-inner">
                    {emp.nameEn.charAt(0)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-black text-textPrimary text-xl mb-1 truncate">{language === 'ar' ? emp.nameAr : emp.nameEn}</h3>

                    {/* Role Badge */}
                    <div
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black mt-1"
                      style={{
                        backgroundColor: `${roleInfo.color}15`,
                        color: roleInfo.color,
                        border: `1px solid ${roleInfo.color}30`
                      }}
                    >
                      <RoleIcon size={14} />
                      {language === 'ar' ? roleInfo.labelAr : roleInfo.labelEn}
                    </div>

                    <div className="flex items-center gap-2 px-3 py-1.5 bg-background rounded-xl w-fit border border-cardAccent mt-3">
                      <div className={`w-2 h-2 rounded-full ${emp.status === 'active' ? 'bg-accentGreen glow-primary' : 'bg-red-500'}`} />
                      <span className="text-xs font-black text-textPrimary uppercase">{emp.status === 'active' ? t('active') : t('inactive')}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex justify-between items-center text-secondary border-t border-cardAccent pt-6">
                  <div className="flex flex-col">
                    <span className="text-xs uppercase font-black tracking-widest mb-1">{language === 'ar' ? 'الراتب الأساسي' : 'Base Salary'}</span>
                    <span className="text-textPrimary font-black text-lg">{emp.baseSalary.toLocaleString()} <span className="text-xs text-secondary">{currency}</span></span>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => handleOpenEdit(emp)} className="p-3 bg-background border border-cardAccent text-accentBlue rounded-xl hover:bg-accentBlue hover:text-white transition-all shadow-sm"><Edit3 size={16} /></button>
                    <button onClick={() => deleteEmployee(emp.id)} className="p-3 bg-background border border-cardAccent text-red-500 rounded-xl hover:bg-red-500 hover:text-white transition-all shadow-sm"><Trash2 size={16} /></button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

        { employees.length > 0 && viewMode === 'list' && (
          <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden animate-in fade-in duration-500">
            <table className="w-full">
              <thead>
                <tr className="border-b border-cardAccent bg-background/50">
                  <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الموظف' : 'Employee'}</th>
                  <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الوظيفة' : 'Role'}</th>
                  <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الراتب' : 'Salary'}</th>
                  <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الهاتف' : 'Phone'}</th>
                  <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {employees.map(emp => {
                  const roleInfo = getRoleInfo(emp.role);
                  const RoleIcon = roleInfo.icon;
                  return (
                    <tr key={emp.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                      <td className="p-3">
                        <div className="flex items-center gap-4">
                          <div className="w-12 h-12 rounded-xl bg-background flex items-center justify-center font-black text-lg text-primary border border-cardAccent">
                            {emp.nameEn.charAt(0)}
                          </div>
                          <div>
                            <p className="font-black text-textPrimary">{language === 'ar' ? emp.nameAr : emp.nameEn}</p>
                            <p className="text-xs text-secondary">{emp.username}</p>
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <div
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black"
                          style={{
                            backgroundColor: `${roleInfo.color}15`,
                            color: roleInfo.color,
                            border: `1px solid ${roleInfo.color}30`
                          }}
                        >
                          <RoleIcon size={14} />
                          {language === 'ar' ? roleInfo.labelAr : roleInfo.labelEn}
                        </div>
                      </td>
                      <td className="p-3">
                        <span className="font-black text-textPrimary">{emp.baseSalary.toLocaleString()}</span>
                        <span className="text-xs text-secondary mr-1">{currency}</span>
                      </td>
                      <td className="p-3">
                        <span className="text-secondary font-bold">{emp.phone || '-'}</span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <div className={`w-2 h-2 rounded-full ${emp.status === 'active' ? 'bg-accentGreen' : 'bg-red-500'}`} />
                          <span className="text-xs font-black text-textPrimary">{emp.status === 'active' ? t('active') : t('inactive')}</span>
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="flex justify-center gap-2">
                          <button onClick={() => handleOpenEdit(emp)} className="p-2.5 bg-background border border-cardAccent text-accentBlue rounded-lg hover:bg-accentBlue hover:text-white transition-all"><Edit3 size={14} /></button>
                          <button onClick={() => deleteEmployee(emp.id)} className="p-2.5 bg-background border border-cardAccent text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-all"><Trash2 size={14} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

      {showAddModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-xl shadow-2xl p-4 sm:p-5 animate-in fade-in zoom-in duration-300">
            <div className="flex justify-between items-center mb-5">
              <div>
                <h3 className="text-xl font-black text-textPrimary">{isEdit ? (language === 'ar' ? 'تعديل بيانات الموظف' : 'Edit Employee') : t('addEmployee')}</h3>
                <p className="text-xs text-secondary font-bold mt-1">{language === 'ar' ? 'تحديث البيانات الأساسية ومعلومات الدخول' : 'Update basic info and login credentials'}</p>
              </div>
              <button onClick={() => setShowAddModal(false)} className="text-secondary hover:text-textPrimary transition-colors bg-background/50 p-2 rounded-xl"><XCircle size={22} /></button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('nameAr')}</label>
                  <input className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formEmployee.nameAr} placeholder={language === 'ar' ? 'أدخل الاسم بالعربية...' : 'Enter Arabic name...'} onChange={e => setFormEmployee({ ...formEmployee, nameAr: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('nameEn')}</label>
                  <input className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formEmployee.nameEn} onChange={e => setFormEmployee({ ...formEmployee, nameEn: e.target.value })} placeholder={language === 'ar' ? 'الاسم بالإنجليزي (اختياري)' : 'English name (optional)'} />
                </div>
              </div>

              {/* Role Selection */}
              <div className="space-y-3">
                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2 flex items-center gap-2">
                  <Shield size={14} /> {language === 'ar' ? 'نوع الصلاحية / الوظيفة' : 'Role / Permissions'}
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {EMPLOYEE_ROLES.map(role => {
                    const RoleIcon = role.icon;
                    const isSelected = formEmployee.role === role.value;
                    return (
                      <button
                        key={role.value}
                        type="button"
                        onClick={() => setFormEmployee({ ...formEmployee, role: role.value })}
                        className={`relative p-2 rounded-xl border transition-all flex flex-col items-center gap-1 ${isSelected
                          ? 'border-primary bg-primary/10 '
                          : 'border-cardAccent hover:border-primary/50 bg-background'
                          }`}
                        style={isSelected ? { borderColor: role.color, backgroundColor: `${role.color}15` } : {}}
                      >
                        <div
                          className="w-8 h-8 rounded-lg flex items-center justify-center"
                          style={{ backgroundColor: `${role.color}20`, color: role.color }}
                        >
                          <RoleIcon size={20} />
                        </div>
                        <span className="text-xs font-black text-textPrimary">{language === 'ar' ? role.labelAr : role.labelEn}</span>
                        {isSelected && (
                          <div className="absolute top-2 right-2">
                            <Check size={16} style={{ color: role.color }} />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('salary')}</label>
                  <input type="number" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black" value={formEmployee.baseSalary} placeholder="0.00" onChange={e => setFormEmployee({ ...formEmployee, baseSalary: Number(e.target.value) })} />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('phone')}</label>
                  <input className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formEmployee.phone} placeholder="05xxxxxxxx" onChange={e => setFormEmployee({ ...formEmployee, phone: e.target.value })} />
                </div>
              </div>

              {WEB_ACCOUNTS ? (
                <p className="p-4 bg-primary/5 rounded-3xl border border-primary/20 text-xs text-secondary text-center font-bold">
                  <Key size={14} className="inline ml-1 text-primary" />
                  {language === 'ar' ? 'حسابات الدخول وصلاحياتها تُدار من: الإعدادات ← المستخدمون والصلاحيات' : 'Login accounts and permissions are managed in: Settings → Users & Roles'}
                </p>
              ) : (
                <div className="p-4 bg-primary/5 rounded-3xl border border-primary/20">
                  <h4 className="text-xs font-black text-primary uppercase tracking-[0.2em] flex items-center gap-2 mb-4">
                    <Key size={14} /> {language === 'ar' ? 'بيانات الدخول للنظام (إلزامية)' : 'System Login Credentials (Required)'}
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'اسم المستخدم' : 'Username'}</label>
                      <input
                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                        value={formEmployee.username}
                        onChange={e => setFormEmployee({ ...formEmployee, username: e.target.value.toLowerCase().replace(/\s/g, '') })}
                        placeholder={language === 'ar' ? 'مثال: ahmed123' : 'e.g. ahmed123'}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{language === 'ar' ? 'كلمة المرور' : 'Password'}</label>
                      <input
                        type="password"
                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                        value={formEmployee.password}
                        onChange={e => setFormEmployee({ ...formEmployee, password: e.target.value })}
                        placeholder={isEdit ? (language === 'ar' ? 'اتركه فارغاً للإبقاء على كلمة المرور الحالية' : 'Leave blank to keep current password') : (language === 'ar' ? '8 أحرف على الأقل' : 'At least 8 characters')}
                        autoComplete="new-password"
                      />
                    </div>
                  </div>
                  <p className="text-xs text-secondary mt-4 text-center">
                    {language === 'ar'
                      ? `سيستخدم الموظف هذه البيانات لتسجيل الدخول للنظام بصلاحيات ${getRoleInfo(formEmployee.role || 'cashier').labelAr}`
                      : `The employee will use these credentials to log in with ${getRoleInfo(formEmployee.role || 'cashier').labelEn} permissions`}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-12 flex gap-4">
              <button
                onClick={() => setShowAddModal(false)}
                className="flex-1 bg-cardAccent text-secondary py-3 rounded-2xl font-black text-lg"
              >
                {t('cancel')}
              </button>
              <button
                onClick={handleSaveEmployee}
                className="flex-[2] bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary shadow-xl"
              >
                {t('save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Employees;

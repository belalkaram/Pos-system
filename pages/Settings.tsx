import React, { useEffect, useState } from 'react';
import { saveAdminCredentials } from '../security/authClient';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useToastStore } from '../store/toastStore';
import { createBackup, restoreBackup } from '../utils/backup';
import { Save, Printer, Database, Building2, Download, Upload, ShieldCheck, Lock, UserCog, MapPin, Phone, Hash, Store, Calculator, Loader2 } from 'lucide-react';
import { confirmDialog } from '../store/dialogStore';
import { Select } from '../components/ui/fields';
import { isWebRuntime } from '../services/web/runtime';
import { INITIAL_SETTINGS } from '../constants';

const Settings: React.FC = () => {
    const { settings, updateSettings, restoreData, flushNow } = useData();
    const { t, language } = useLanguage();
    const ar = language === 'ar';
    const { addToast } = useToastStore();
    const web = isWebRuntime();

    const [formData, setFormData] = useState(settings);
    const [isBackingUp, setIsBackingUp] = useState(false);
    const [isRestoring, setIsRestoring] = useState(false);
    const [securityForm, setSecurityForm] = useState({
        currentPassword: '',
        newUsername: settings.adminUsername || 'admin',
        newPassword: '',
        confirmPassword: ''
    });

    useEffect(() => {
        setFormData(settings);
    }, [settings]);

    useEffect(() => {
        setSecurityForm(prev => ({ ...prev, newUsername: settings.adminUsername || 'admin' }));
    }, [settings.adminUsername]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        // @ts-ignore
        const val = type === 'number' ? parseFloat(value) : (type === 'checkbox' ? e.target.checked : value);
        setFormData(prev => ({ ...prev, [name]: val }));
    };

    const handleSecurityChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setSecurityForm({ ...securityForm, [e.target.name]: e.target.value });
    };

    const handleSaveSecurity = async () => {
        if (securityForm.newPassword !== securityForm.confirmPassword) {
            addToast(ar ? 'كلمات المرور غير متطابقة' : 'Passwords do not match', 'error');
            return;
        }
        if (!securityForm.currentPassword) {
            addToast(ar ? 'أدخل كلمة المرور الحالية' : 'Enter current password', 'error');
            return;
        }

        // Verified and hashed in the main process; the password is never stored in settings.
        const r = await saveAdminCredentials({
            currentPassword: securityForm.currentPassword,
            username: securityForm.newUsername,
            newPassword: securityForm.newPassword || undefined,
        });
        if (!r.ok) {
            addToast(r.reason || (ar ? 'تعذر تحديث بيانات الأمان' : 'Failed to update security settings'), 'error');
            return;
        }

        const updatedSettings = { ...formData, adminUsername: securityForm.newUsername, adminPassword: '' };
        updateSettings(updatedSettings);
        setFormData(updatedSettings);
        addToast(ar ? 'تم تحديث بيانات الأمان بنجاح' : 'Security settings updated', 'success');
        setSecurityForm({ ...securityForm, currentPassword: '', newPassword: '', confirmPassword: '' });
    };

    const handleSaveGeneral = () => {
        const clampedTax = Math.max(0, Math.min(1, Number(formData.taxRate) || 0));
        const clampedService = Math.max(0, Math.min(1, Number(formData.serviceRate) || 0));
        const next = { ...settings, ...formData, taxRate: clampedTax, serviceRate: clampedService };
        updateSettings(next);
        setFormData(next);
        addToast(t('success'), 'success');
    };

    const handleExportBackup = async () => {
        setIsBackingUp(true);
        try {
            const result = await createBackup();
            if (result) {
                addToast(ar ? 'تم تصدير النسخة الاحتياطية بنجاح' : 'Backup exported successfully', 'success');
            } else {
                addToast(ar ? 'تم إلغاء التصدير' : 'Export cancelled', 'info');
            }
        } catch (error) {
            addToast(ar ? 'فشل في تصدير النسخة الاحتياطية' : 'Failed to export backup', 'error');
        } finally {
            setIsBackingUp(false);
        }
    };

    const handleRestoreBackup = async () => {
        if (!(await confirmDialog(ar ? 'هل أنت متأكد؟ سيتم استبدال البيانات الحالية بالنسخة الاحتياطية.' : 'Are you sure? Current data will be replaced by the backup.'))) {
            return;
        }
        setIsRestoring(true);
        try {
            const result = await restoreBackup();
            if (result) {
                addToast(ar ? 'تم استعادة النسخة الاحتياطية بنجاح. يرجى إعادة تشغيل التطبيق.' : 'Backup restored successfully. Please restart the app.', 'success');
                setTimeout(() => window.location.reload(), 2000);
            } else {
                addToast(ar ? 'تم إلغاء الاستعادة' : 'Restore cancelled', 'info');
            }
        } catch (error) {
            addToast(ar ? 'فشل في استعادة النسخة الاحتياطية' : 'Failed to restore backup', 'error');
        } finally {
            setIsRestoring(false);
        }
    };

    return (
        <div className="space-y-4 pb-6 font-cairo max-w-5xl mx-auto animate-in fade-in duration-500">
            <div className="flex flex-wrap gap-3 justify-between items-center">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{t('settings')}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">{ar ? 'تخصيص النظام وتعديل بيانات المنشأة والأمان' : 'Customize system, business identity, and security settings'}</p>
                </div>
                <button onClick={handleSaveGeneral} className="bg-primary text-background px-5 py-2.5 rounded-2xl font-black text-sm shadow-xl glow-primary active:scale-95 transition-all">
                    {t('save')}
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Company Details */}
                <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent space-y-4 shadow-sm">
                    <h3 className="text-lg font-black text-textPrimary flex items-center gap-3">
                        <Building2 className="text-primary" /> {ar ? 'هوية المنشأة (تظهر بالفاتورة)' : 'Business Identity (Shown on Receipt)'}
                    </h3>
                    <div className="space-y-4">
                        <div className="grid grid-cols-1 gap-4">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1"><Store size={14} /> {ar ? 'اسم المطعم (عربي)' : 'Business Name (Arabic)'}</label>
                                <input name="restaurantNameAr" value={formData.restaurantNameAr} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1"><Store size={14} /> {ar ? 'اسم المطعم (إنجليزي)' : 'Business Name (English)'}</label>
                                <input name="restaurantNameEn" value={formData.restaurantNameEn} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1"><Hash size={14} /> {ar ? 'الرقم الضريبي' : 'Tax ID'}</label>
                                <input name="taxId" value={formData.taxId} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" placeholder="000-000-000" />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1"><Store size={14} /> {ar ? 'نوع/اسم الفرع' : 'Branch Name'}</label>
                                <input name="branchNameAr" value={formData.branchNameAr} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" placeholder={ar ? 'مثلاً: الفرع الرئيسي' : 'e.g. Main Branch'} />
                            </div>
                        </div>
                        <div className="space-y-2">
                            <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1"><MapPin size={14} /> {ar ? 'العنوان التفصيلي' : 'Address'}</label>
                            <input name="addressAr" value={formData.addressAr} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" placeholder={ar ? 'المدينة، الحي، الشارع' : 'City, District, Street'} />
                        </div>
                        <div className="space-y-2">
                            <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1"><Phone size={14} /> {ar ? 'رقم التواصل' : 'Contact Phone'}</label>
                            <input name="phone" value={formData.phone} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" placeholder="01XXXXXXXXX" />
                        </div>
                    </div>
                </div>

                {/* Tax & Services Settings */}
                <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent space-y-4 shadow-sm">
                    <h3 className="text-lg font-black text-textPrimary flex items-center gap-3">
                        <Calculator className="text-primary" /> {ar ? 'إعدادات الضرائب والخدمة' : 'Tax & Service Settings'}
                    </h3>
                    <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{t('tax')} (%)</label>
                                <input type="number" step="0.5" min="0" max="100" name="taxRate" value={Math.round((Number(formData.taxRate) || 0) * 10000) / 100} onChange={e => setFormData({ ...formData, taxRate: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100 })} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{ar ? 'رسوم الخدمة (%)' : 'Service Charge (%)'}</label>
                                <input type="number" step="0.5" min="0" max="100" name="serviceRate" value={Math.round((Number(formData.serviceRate) || 0) * 10000) / 100} onChange={e => setFormData({ ...formData, serviceRate: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100 })} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{ar ? 'العملة (عربي)' : 'Currency (Arabic)'}</label>
                                <input name="currencyAr" value={formData.currencyAr} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2">{ar ? 'العملة (EN)' : 'Currency (English)'}</label>
                                <input name="currencyEn" value={formData.currencyEn} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" />
                            </div>
                        </div>
                    </div>
                </div>

                {/* Security Settings */}
                {!web && (
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-primary/20 space-y-4 shadow-2xl shadow-primary/5 relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-20 h-20 bg-primary/5 rounded-full blur-3xl -mr-16 -mt-16" />
                        <h3 className="text-lg font-black text-primary flex items-center gap-3 relative z-10">
                            <ShieldCheck /> {ar ? 'إعدادات الأمان والدخول' : 'Security & Login Settings'}
                        </h3>
                        <div className="space-y-4 relative z-10">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1">
                                    <Lock size={14} /> {ar ? 'كلمة المرور الحالية' : 'Current Password'}
                                </label>
                                <input
                                    type="password"
                                    name="currentPassword"
                                    autoComplete="current-password"
                                    value={securityForm.currentPassword}
                                    onChange={handleSecurityChange}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1">
                                    <UserCog size={14} /> {ar ? 'اسم مستخدم المدير الجديد' : 'New Admin Username'}
                                </label>
                                <input
                                    name="newUsername"
                                    value={securityForm.newUsername}
                                    onChange={handleSecurityChange}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black"
                                />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1">
                                    <Lock size={14} /> {ar ? 'كلمة مرور المدير الجديدة' : 'New Admin Password'}
                                </label>
                                <input
                                    type="password"
                                    name="newPassword"
                                    placeholder={ar ? 'اتركه فارغاً للحفاظ على القديمة' : 'Leave blank to keep current'}
                                    value={securityForm.newPassword}
                                    onChange={handleSecurityChange}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest mr-2 flex items-center gap-1">
                                    {ar ? 'تأكيد كلمة المرور' : 'Confirm Password'}
                                </label>
                                <input
                                    type="password"
                                    name="confirmPassword"
                                    value={securityForm.confirmPassword}
                                    onChange={handleSecurityChange}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                />
                            </div>
                            <button
                                onClick={handleSaveSecurity}
                                className="w-full py-2.5 bg-primary/10 text-primary border border-primary/30 rounded-2xl font-black text-xs hover:bg-primary hover:text-background transition-all"
                            >
                                {ar ? 'تحديث بيانات الدخول' : 'Update Login Credentials'}
                            </button>
                        </div>
                    </div>
                )}

                {/* Backup & Printers */}
                <div className="space-y-4">
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent space-y-4">
                        <h3 className="text-lg font-black text-textPrimary flex items-center gap-3">
                            <Database className="text-primary" /> {t('backup')}
                        </h3>
                        <div className="flex gap-4">
                            <button
                                onClick={handleExportBackup}
                                disabled={isBackingUp}
                                className="flex-1 flex items-center justify-center gap-2 bg-background p-4 rounded-2xl text-xs font-black text-textPrimary border border-cardAccent hover:border-primary/50 transition-all disabled:opacity-50"
                            >
                                {isBackingUp ? <Loader2 size={16} className="text-primary animate-spin" /> : <Download size={16} className="text-primary" />}
                                {isBackingUp ? (ar ? 'جاري التصدير...' : 'Exporting...') : (ar ? 'تصدير نسخة' : 'Export Backup')}
                            </button>
                            {!web && (
                                <button
                                    onClick={handleRestoreBackup}
                                    disabled={isRestoring}
                                    className="flex-1 flex items-center justify-center gap-2 bg-background p-4 rounded-2xl text-xs font-black text-textPrimary border border-cardAccent hover:border-accentBlue/50 transition-all disabled:opacity-50"
                                >
                                    {isRestoring ? <Loader2 size={16} className="text-accentBlue animate-spin" /> : <Upload size={16} className="text-accentBlue" />}
                                    {isRestoring ? (ar ? 'جاري الاستعادة...' : 'Restoring...') : (ar ? 'استعادة نسخة' : 'Restore Backup')}
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent space-y-4">
                        <h3 className="text-lg font-black text-textPrimary flex items-center gap-3">
                            <Printer className="text-primary" /> {ar ? 'خيارات الطباعة' : 'Printing Options'}
                        </h3>
                        <div className="space-y-4">
                            <Select name="printFormat" value={formData.printFormat} onChange={handleChange} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold">
                                <option value="thermal">{t('thermal')}</option>
                                <option value="a4">{t('a4')}</option>
                            </Select>
                        </div>
                    </div>
                </div>
            </div>

            {/* Factory Reset Zone */}
            <div className="md:col-span-2 bg-red-500/5 p-3 sm:p-5 rounded-3xl border border-red-500/20 space-y-4 flex flex-col md:flex-row items-center justify-between gap-3">
                <div>
                    <h3 className="text-lg font-black text-red-500 flex items-center gap-3 mb-2">
                        {ar ? 'منطقة الخطر (Factory Reset)' : 'Danger Zone (Factory Reset)'}
                    </h3>
                    <p className="text-xs text-secondary font-bold max-w-xl leading-relaxed">
                        {web
                            ? (ar ? 'إعادة الضبط المصنعي غير متاحة في نسخة الويب السحابية حفاظاً على بيانات الخادم. يرجى التواصل مع إدارة المنصة لإعادة تهيئة المتجر.' : 'Factory reset is unavailable in the cloud web version to protect server data. Contact platform admin to reset the store.')
                            : (ar ? 'هذا الإجراء سيقوم بمسح جميع البيانات المحفوظة (المبيعات، المنتجات، الإعدادات، الموظفين) وإعادة التطبيق لحالته الأصلية. لا يمكن التراجع عن هذا الإجراء!' : 'This action will erase all saved data (sales, products, settings, staff) and restore the app to its initial state. This cannot be undone!')}
                    </p>
                </div>
                <button
                    disabled={web}
                    onClick={async () => {
                        if (web) {
                            addToast(ar ? 'إعادة الضبط المصنعي غير متاحة في نسخة الويب' : 'Factory reset is not available in the web version', 'warning');
                            return;
                        }
                        if (await confirmDialog(ar ? 'تحذير هام جداً!\n\nهل أنت متأكد تماماً أنك تريد مسح جميع البيانات؟\nلن تتمكن من استرجاع البيانات بعد هذا الإجراء.' : 'Critical Warning!\n\nAre you sure you want to erase all data?\nYou will not be able to recover any data afterwards.')) {
                            if (await confirmDialog(ar ? 'تأكيد نهائي: هل تريد حقاً تصفير النظام بالكامل؟' : 'Final Confirmation: Reset the entire system?')) {
                                restoreData({
                                    categories: [],
                                    menuItems: [],
                                    orders: [],
                                    tables: [],
                                    nextOrderNumber: 1,
                                    inventory: [],
                                    warehouses: [{ id: 'WH-MAIN', name: ar ? 'المخزن الرئيسي' : 'Main Warehouse', location: '' }],
                                    stockMovements: [],
                                    customers: [],
                                    suppliers: [],
                                    treasury: [],
                                    employees: [],
                                    attendance: [],
                                    loans: [],
                                    purchases: [],
                                    settings: INITIAL_SETTINGS,
                                    notifications: [],
                                    activeShift: null,
                                    shiftHistory: [],
                                });
                                await flushNow();
                                localStorage.clear();
                                window.location.reload();
                            }
                        }
                    }}
                    className="bg-red-500 hover:bg-red-600 disabled:opacity-50 disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-2xl font-black text-sm shadow-lg shadow-red-500/20 transition-all active:scale-95 whitespace-nowrap"
                >
                    {ar ? 'مسح كافة البيانات (Reset)' : 'Erase All Data (Reset)'}
                </button>
            </div>
        </div>
    );
};

export default Settings;

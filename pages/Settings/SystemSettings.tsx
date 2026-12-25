// الإعدادات - إعدادات النظام
import { usePermissions } from '../../security/usePermissions';
import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { Globe, Palette, Printer, Save, ShieldCheck, Lock, UserCog, Warehouse, AlertTriangle } from 'lucide-react';
import { useToastStore } from '../../store/toastStore';
import { Select, NumberInput } from '../../components/ui/fields';
import { isValidSaudiVat, normalizeVatNumber } from '../../services/zatca/vat';
import { isVehicleWarehouse } from '../../services/mobileSales';
import { DEFAULT_SCALE_CONFIG } from '../../services/pos/barcode';
import { isWebRuntime } from '../../services/web/runtime';
import { saveAdminCredentials } from '../../security/authClient';
import { AppSettings } from '../../types';
import { applyCountry, applyCurrency, COUNTRIES, CURRENCIES, findCurrency, selectedCountryCode } from '../../services/currencies';

const clampPct = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0);

const SystemSettings: React.FC = () => {
    const perms = usePermissions();
    const allowed = perms.can;
    const { language } = useLanguage();
    const ar = language === 'ar';
    const { settings, updateSettings, warehouses } = useData();
    const { addToast } = useToastStore();
    const web = isWebRuntime();

    const [formData, setFormData] = useState<AppSettings>(settings);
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
        setSecurityForm((prev) => ({ ...prev, newUsername: settings.adminUsername || 'admin' }));
    }, [settings.adminUsername]);

    const salesWarehouses = useMemo(
        () => warehouses.filter((w) => !isVehicleWarehouse(w.id)),
        [warehouses]
    );

    const countryValue = selectedCountryCode(formData);
    const currencyValue = (formData.currencyEn || '').toUpperCase();
    const taxPct = Math.round((Number(formData.taxRate) || 0) * 10000) / 100;
    const servicePct = Math.round((Number(formData.serviceRate) || 0) * 10000) / 100;

    const vatDigits = normalizeVatNumber(formData.taxId || '');
    const showVatWarning = vatDigits.length > 0 && !isValidSaudiVat(vatDigits);

    const handleSave = () => {
        const clampedTax = clampPct((Number(formData.taxRate) || 0) * 100) / 100;
        const clampedService = clampPct((Number(formData.serviceRate) || 0) * 100) / 100;
        const next: AppSettings = {
            ...settings,
            ...formData,
            taxId: vatDigits || formData.taxId || '',
            taxRate: clampedTax,
            serviceRate: clampedService,
            printFormat: formData.printFormat === 'a4' ? 'a4' : 'thermal',
            allowNegativeStock: !!formData.allowNegativeStock,
        };
        updateSettings(next);
        setFormData(next);
        addToast(ar ? 'تم حفظ الإعدادات بنجاح' : 'Settings saved successfully', 'success');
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
        if (!securityForm.newUsername.trim()) {
            addToast(ar ? 'أدخل اسم مستخدم المدير' : 'Enter admin username', 'error');
            return;
        }
        if (securityForm.newPassword && securityForm.newPassword.length < 8) {
            addToast(ar ? 'كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف' : 'New password must be at least 8 characters', 'error');
            return;
        }

        const r = await saveAdminCredentials({
            currentPassword: securityForm.currentPassword,
            username: securityForm.newUsername.trim(),
            newPassword: securityForm.newPassword || undefined,
        });
        if (!r.ok) {
            addToast(r.reason || (ar ? 'تعذر تحديث بيانات الأمان' : 'Failed to update credentials'), 'error');
            return;
        }

        const updatedSettings = { ...formData, adminUsername: securityForm.newUsername.trim(), adminPassword: '' };
        updateSettings(updatedSettings);
        setFormData(updatedSettings);
        setSecurityForm((prev) => ({ ...prev, currentPassword: '', newPassword: '', confirmPassword: '' }));
        addToast(ar ? 'تم تحديث بيانات الأمان بنجاح' : 'Security credentials updated', 'success');
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-wrap gap-3 justify-between items-center">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{ar ? 'إعدادات المنشأة والنظام' : 'System Settings'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{ar ? 'ضبط بيانات المنشأة والضريبة والمخزن والطباعة وإعدادات الأمان' : 'Configure business profile, tax, warehouse, printing, and security'}</p>
                </div>
                <button disabled={!allowed('system_settings', 'update')} onClick={handleSave} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-5 py-2.5 rounded-2xl glow-primary font-black text-sm">
                    <Save size={18} />{ar ? 'حفظ الإعدادات' : 'Save'}
                </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Business Profile */}
                <div className="bg-surface p-4 sm:p-5 rounded-3xl border border-cardAccent space-y-4">
                    <h3 className="font-black text-textPrimary flex items-center gap-2"><Globe size={20} className="text-primary" />{ar ? 'بيانات المنشأة والضريبة' : 'Business Info & Tax ID'}</h3>
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'اسم المنشأة (عربي)' : 'Business Name (AR)'}</label>
                                <input placeholder={language === 'ar' ? "مثال: مطعم الأمل" : "e.g. Al Amal Restaurant"} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.restaurantNameAr || ''} onChange={e => setFormData({ ...formData, restaurantNameAr: e.target.value })} />
                            </div>
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'اسم المنشأة (إنجليزي)' : 'Business Name (EN)'}</label>
                                <input placeholder={language === 'ar' ? "مثال: Al Amal Restaurant" : "e.g. Al Amal Restaurant"} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.restaurantNameEn || ''} onChange={e => setFormData({ ...formData, restaurantNameEn: e.target.value })} />
                            </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'اسم الفرع' : 'Branch Name'}</label>
                                <input className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.branchNameAr || ''} onChange={e => setFormData({ ...formData, branchNameAr: e.target.value })} placeholder={ar ? 'الفرع الرئيسي' : 'Main Branch'} />
                            </div>
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'الرقم الضريبي (15 رقماً)' : 'VAT / Tax ID (15 digits)'}</label>
                                <input dir="ltr" maxLength={19} className={`w-full px-3 py-2 bg-background border rounded-2xl text-textPrimary font-bold ${showVatWarning ? 'border-amber-500' : 'border-cardAccent'}`} value={formData.taxId || ''} onChange={e => setFormData({ ...formData, taxId: e.target.value })} placeholder="300000000000003" />
                            </div>
                        </div>
                        {showVatWarning && (
                            <p className="text-xs font-bold text-amber-500 flex items-center gap-1.5 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                                <AlertTriangle size={14} className="shrink-0" />
                                {ar ? 'تنبيه: الرقم الضريبي السعودي الصحيح يتكون من 15 رقماً ويبدأ وينتهي بالرقم 3.' : 'Warning: Valid Saudi VAT must be 15 digits starting and ending with 3.'}
                            </p>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'رقم الهاتف' : 'Phone'}</label>
                                <input placeholder={language === 'ar' ? "مثال: 0500000000" : "e.g. 0500000000"} dir="ltr" className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.phone || ''} onChange={e => setFormData({ ...formData, phone: e.target.value })} />
                            </div>
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'العنوان' : 'Address'}</label>
                                <input placeholder={language === 'ar' ? "مثال: شارع الملك فهد، الرياض" : "e.g. King Fahd Road, Riyadh"} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold" value={formData.addressAr || ''} onChange={e => setFormData({ ...formData, addressAr: e.target.value })} />
                            </div>
                        </div>
                    </div>
                </div>

                {/* Currency, Tax & Operations */}
                <div className="bg-surface p-4 sm:p-5 rounded-3xl border border-cardAccent space-y-4">
                    <h3 className="font-black text-textPrimary flex items-center gap-2"><Palette size={20} className="text-primary" />{ar ? 'العملة والضريبة والمخزون' : 'Currency, Tax & Stock'}</h3>
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'الدولة' : 'Country'}</label>
                                <Select
                                    value={countryValue}
                                    onChange={e => { const patch = applyCountry(e.target.value); if (patch) setFormData({ ...formData, ...patch }); }}
                                    placeholder={ar ? 'اختر الدولة' : 'Select country'}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                >
                                    {COUNTRIES.map(c => (
                                        <option key={c.code} value={c.code}>{ar ? c.nameAr : c.nameEn}</option>
                                    ))}
                                </Select>
                            </div>
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'العملة' : 'Currency'}</label>
                                <Select
                                    value={currencyValue}
                                    onChange={e => { const patch = applyCurrency(e.target.value, formData.countryCode); if (patch) setFormData({ ...formData, ...patch }); }}
                                    placeholder={ar ? 'اختر العملة' : 'Select currency'}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                >
                                    {!findCurrency(currencyValue) && currencyValue && (
                                        <option value={currencyValue}>{formData.currencyAr || currencyValue} ({currencyValue})</option>
                                    )}
                                    {CURRENCIES.map(c => (
                                        <option key={c.code} value={c.code}>{ar ? c.nameAr : c.nameEn} ({c.code} · {c.symbolAr})</option>
                                    ))}
                                </Select>
                            </div>
                        </div>
                        <p className="text-xs text-secondary font-bold -mt-1">{ar ? 'تغيير العملة يطبَّق على كل الشاشات والفواتير والتقارير بعد الحفظ.' : 'The currency applies to every screen, invoice and report after saving.'}</p>
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'نسبة الضريبة (%)' : 'Tax Rate (%)'}</label>
                                <NumberInput placeholder={language === 'ar' ? "مثال: 15" : "e.g. 15"}
                                    type="number"
                                    step="0.5"
                                    min={0}
                                    max={100}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                    value={taxPct}
                                    onChange={e => setFormData({ ...formData, taxRate: clampPct(Number(e.target.value) || 0) / 100 })}
                                />
                            </div>
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'رسوم الخدمة (%)' : 'Service Charge (%)'}</label>
                                <NumberInput placeholder={language === 'ar' ? "مثال: 0" : "e.g. 0"}
                                    type="number"
                                    step="0.5"
                                    min={0}
                                    max={100}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                    value={servicePct}
                                    onChange={e => setFormData({ ...formData, serviceRate: clampPct(Number(e.target.value) || 0) / 100 })}
                                />
                            </div>
                        </div>
                        <div>
                            <label className="text-secondary text-xs font-bold mb-1.5 flex items-center gap-1.5"><Warehouse size={14} />{ar ? 'مخزن المبيعات الافتراضي' : 'Default Sales Warehouse'}</label>
                            <Select
                                value={formData.salesWarehouseId || ''}
                                onChange={e => setFormData({ ...formData, salesWarehouseId: e.target.value || undefined })}
                                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                            >
                                <option value="">{ar ? 'تلقائي (أول مخزن متاح)' : 'Auto (First available warehouse)'}</option>
                                {salesWarehouses.map(w => (
                                    <option key={w.id} value={w.id}>{w.name}</option>
                                ))}
                            </Select>
                        </div>
                        <label className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-background border border-cardAccent cursor-pointer">
                            <div>
                                <p className="text-sm font-black text-textPrimary">{ar ? 'السماح بالبيع بالسالب' : 'Allow Negative Stock'}</p>
                                <p className="text-xs text-secondary font-bold">{ar ? 'السماح بإتمام البيع حتى لو كان الرصيد المخزني صفراً' : 'Allow completing sales even when stock balance is zero'}</p>
                            </div>
                            <input
                                type="checkbox"
                                className="w-5 h-5 accent-primary shrink-0"
                                checked={!!formData.allowNegativeStock}
                                onChange={e => setFormData({ ...formData, allowNegativeStock: e.target.checked })}
                            />
                        </label>
                        {perms.hasModule('order-display') && (
                            <label className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-background border border-cardAccent cursor-pointer">
                                <div>
                                    <p className="text-sm font-black text-textPrimary">{ar ? 'طلبات التوصيل على شاشة العرض' : 'Delivery orders on the order display'}</p>
                                    <p className="text-xs text-secondary font-bold">{ar ? 'طلبات السفري تظهر دائماً، وفعّل هذا لإظهار التوصيل أيضاً' : 'Takeaway is always shown; turn this on to show delivery too'}</p>
                                </div>
                                <input
                                    type="checkbox"
                                    className="w-5 h-5 accent-primary shrink-0"
                                    checked={!!formData.orderDisplayDelivery}
                                    onChange={e => setFormData({ ...formData, orderDisplayDelivery: e.target.checked })}
                                />
                            </label>
                        )}
                    </div>
                </div>

                {/* Print Settings */}
                <div className={`bg-surface p-4 sm:p-5 rounded-3xl border border-cardAccent space-y-4 ${web ? 'lg:col-span-2' : ''}`}>
                    <h3 className="font-black text-textPrimary flex items-center gap-2"><Printer size={20} className="text-primary" />{ar ? 'إعدادات الطباعة والفواتير' : 'Print Settings'}</h3>
                    <div className="space-y-3">
                        <div>
                            <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'تنسيق الطباعة' : 'Print Format'}</label>
                            <Select
                                value={formData.printFormat || 'thermal'}
                                onChange={e => setFormData({ ...formData, printFormat: e.target.value as 'thermal' | 'a4' })}
                                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                            >
                                <option value="thermal">{ar ? 'حراري (80mm)' : 'Thermal (80mm)'}</option>
                                <option value="a4">{ar ? 'ورق A4' : 'A4 Paper'}</option>
                            </Select>
                        </div>
                        <div>
                            <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'تذييل الفاتورة' : 'Receipt Footer'}</label>
                            <textarea
                                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold h-24"
                                value={formData.receiptFooter || ''}
                                onChange={e => setFormData({ ...formData, receiptFooter: e.target.value })}
                                placeholder={ar ? 'شكراً لزيارتكم...' : 'Thank you for visiting...'}
                            />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-cardAccent">
                            <label className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-background border border-cardAccent cursor-pointer">
                                <span className="text-xs font-black text-textPrimary">{ar ? 'طباعة تلقائية بعد الدفع' : 'Auto Print Receipt'}</span>
                                <input
                                    type="checkbox"
                                    className="w-4 h-4 accent-primary shrink-0"
                                    checked={!!formData.defaultAutoPrint}
                                    onChange={e => setFormData({ ...formData, defaultAutoPrint: e.target.checked })}
                                />
                            </label>
                            <label className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-background border border-cardAccent cursor-pointer">
                                <span className="text-xs font-black text-textPrimary">{ar ? 'عرض مضغوط للكاشير' : 'Compact POS View'}</span>
                                <input
                                    type="checkbox"
                                    className="w-4 h-4 accent-primary shrink-0"
                                    checked={!!formData.defaultCompactView}
                                    onChange={e => setFormData({ ...formData, defaultCompactView: e.target.checked })}
                                />
                            </label>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-cardAccent">
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'بادئات باركود الميزان (مفصولة بفاصلة)' : 'Scale Barcode Prefixes'}</label>
                                <input
                                    dir="ltr"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold text-sm"
                                    value={(formData.scaleBarcode?.prefixes ?? DEFAULT_SCALE_CONFIG.prefixes).join(',')}
                                    onChange={e => {
                                        const prefixes = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
                                        const cur = formData.scaleBarcode ?? DEFAULT_SCALE_CONFIG;
                                        setFormData({ ...formData, scaleBarcode: { ...cur, prefixes: prefixes.length ? prefixes : DEFAULT_SCALE_CONFIG.prefixes } });
                                    }}
                                    placeholder="20,21,22,23,24,25,26,27,28,29"
                                />
                            </div>
                            <div>
                                <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'وضع باركود الميزان' : 'Scale Barcode Mode'}</label>
                                <Select
                                    value={formData.scaleBarcode?.mode ?? DEFAULT_SCALE_CONFIG.mode}
                                    onChange={e => {
                                        const cur = formData.scaleBarcode ?? DEFAULT_SCALE_CONFIG;
                                        setFormData({ ...formData, scaleBarcode: { ...cur, mode: e.target.value === 'price' ? 'price' : 'weight' } });
                                    }}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                >
                                    <option value="weight">{ar ? 'بالوزن (جرام)' : 'Weight (grams)'}</option>
                                    <option value="price">{ar ? 'بالسعر (هللة)' : 'Price (halalas)'}</option>
                                </Select>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Desktop Admin Credentials */}
                {!web && (
                    <div className="bg-surface p-4 sm:p-5 rounded-3xl border border-primary/20 space-y-4">
                        <h3 className="font-black text-primary flex items-center gap-2"><ShieldCheck size={20} />{ar ? 'بيانات دخول مدير النظام (سطح المكتب)' : 'Desktop Admin Credentials'}</h3>
                        <div className="space-y-3">
                            <div>
                                <label className="text-secondary text-xs font-bold mb-1.5 flex items-center gap-1"><Lock size={13} />{ar ? 'كلمة المرور الحالية' : 'Current Password'}</label>
                                <input placeholder={language === 'ar' ? "كلمة المرور الحالية" : "Current password"}
                                    type="password"
                                    autoComplete="current-password"
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                    value={securityForm.currentPassword}
                                    onChange={e => setSecurityForm({ ...securityForm, currentPassword: e.target.value })}
                                />
                            </div>
                            <div>
                                <label className="text-secondary text-xs font-bold mb-1.5 flex items-center gap-1"><UserCog size={13} />{ar ? 'اسم مستخدم المدير' : 'Admin Username'}</label>
                                <input placeholder={language === 'ar' ? "مثال: admin" : "e.g. admin"}
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-black"
                                    value={securityForm.newUsername}
                                    onChange={e => setSecurityForm({ ...securityForm, newUsername: e.target.value })}
                                />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'كلمة المرور الجديدة' : 'New Password'}</label>
                                    <input
                                        type="password"
                                        autoComplete="new-password"
                                        placeholder={ar ? 'اتركه فارغاً للإبقاء على الحالية' : 'Leave blank to keep'}
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                        value={securityForm.newPassword}
                                        onChange={e => setSecurityForm({ ...securityForm, newPassword: e.target.value })}
                                    />
                                </div>
                                <div>
                                    <label className="text-secondary text-xs font-bold block mb-1.5">{ar ? 'تأكيد كلمة المرور' : 'Confirm Password'}</label>
                                    <input placeholder={language === 'ar' ? "أعد كتابة كلمة المرور" : "Re-enter password"}
                                        type="password"
                                        autoComplete="new-password"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold"
                                        value={securityForm.confirmPassword}
                                        onChange={e => setSecurityForm({ ...securityForm, confirmPassword: e.target.value })}
                                    />
                                </div>
                            </div>
                            <button
                                type="button" disabled={!allowed('system_settings', 'update')}
                                onClick={handleSaveSecurity}
                                className="w-full py-2.5 bg-primary/10 text-primary border border-primary/30 rounded-2xl font-black text-xs hover:bg-primary hover:text-background transition-all"
                            >
                                {ar ? 'تحديث بيانات الدخول' : 'Update Credentials'}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default SystemSettings;

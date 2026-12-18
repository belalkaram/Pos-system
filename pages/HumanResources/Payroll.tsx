// الموارد البشرية - المرتبات
// إعداد وإدارة مرتبات الموظفين

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { fromMinor, toMinor } from '../../services/money';
import {
    Wallet, Search, Calculator, User,
    TrendingUp, CheckCircle, Clock
} from 'lucide-react';
import { showAlert } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { MonthInput, Select, NumberInput } from '../../components/ui/fields';

interface PayrollRecord {
    id: string;
    employeeId: string;
    employeeName: string;
    month: string;
    baseSalary: number;
    allowances: number;
    absenceDays?: number;
    absenceDeduction?: number;
    loanDeduction?: number;
    deductions: number;
    netSalary: number;
    status: 'pending' | 'paid';
    paidDate?: string;
}

const Payroll: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { employees, attendance, settings, postHrCash } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;

    const [payroll, setPayroll] = useState<PayrollRecord[]>(() => {
        try {
            const saved = localStorage.getItem('payroll_records');
            return saved ? JSON.parse(saved) : [];
        } catch {
            return [];
        }
    });

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
    const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank'>('cash');

    const savePayroll = (data: PayrollRecord[]) => {
        localStorage.setItem('payroll_records', JSON.stringify(data));
        setPayroll(data);
    };

    const filteredPayroll = payroll.filter(p => {
        const matchesSearch = p.employeeName.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesMonth = p.month === selectedMonth;
        return matchesSearch && matchesMonth;
    });

    const readActiveLoans = () => {
        try {
            return JSON.parse(localStorage.getItem('employee_loans') || '[]') as any[];
        } catch {
            return [];
        }
    };

    // monthly loan deduction = installments of the employee's active advances (capped by what is still owed)
    const loanDeduction = (employeeId: string): number => {
        const loans = readActiveLoans();
        return fromMinor(
            loans
                .filter(l => l.employeeId === employeeId && l.status === 'active')
                .reduce((sum: number, l: any) => sum + Math.min(toMinor(l.monthlyInstallment), toMinor(l.remainingAmount)), 0)
        );
    };

    const liveLoanRemainingMinor = (employeeId: string): number => {
        const loans = readActiveLoans();
        return loans
            .filter(l => l.employeeId === employeeId && l.status === 'active')
            .reduce((sum: number, l: any) => sum + Math.max(0, toMinor(l.remainingAmount)), 0);
    };

    // apply the recovered installments to the employee's advances (updates remaining / completes them)
    const applyLoanRecovery = (employeeId: string, amount: number, date: string) => {
        let leftMinor = toMinor(amount);
        const loans = readActiveLoans().map((l: any) => {
            if (l.employeeId !== employeeId || l.status !== 'active' || leftMinor <= 0) return l;
            const payMinor = Math.min(toMinor(l.monthlyInstallment), toMinor(l.remainingAmount), leftMinor);
            if (payMinor <= 0) return l;
            leftMinor -= payMinor;
            const remaining = fromMinor(Math.max(0, toMinor(l.remainingAmount) - payMinor));
            return {
                ...l,
                remainingAmount: remaining,
                status: remaining <= 0 ? 'completed' : 'active',
                payments: [...(l.payments || []), { date: date.split('T')[0], amount: fromMinor(payMinor) }],
            };
        });
        localStorage.setItem('employee_loans', JSON.stringify(loans));
    };

    // records a salary in treasury + journal; returns updated paid record when posted, or null when blocked
    const paySalaryRecord = (p: PayrollRecord, date: string): PayrollRecord | null => {
        if (toMinor(p.netSalary) < 0) {
            showAlert(language === 'ar' ? `لا يمكن صرف راتب سالب للموظف ${p.employeeName}` : `Cannot pay negative net salary for ${p.employeeName}`);
            return null;
        }

        // Re-read live employee_loans remainingAmount so stale p.deductions never over-credits 1160
        const liveRemainingMinor = liveLoanRemainingMinor(p.employeeId);
        const recordedLoanMinor = toMinor(p.loanDeduction ?? p.deductions);
        const cappedLoanMinor = Math.min(recordedLoanMinor, toMinor(p.deductions), liveRemainingMinor);
        const otherDeductionMinor = Math.max(0, toMinor(p.deductions) - recordedLoanMinor);

        const grossMinor = toMinor(p.baseSalary) + toMinor(p.allowances) - otherDeductionMinor;
        const netMinor = grossMinor - cappedLoanMinor;
        if (netMinor < 0 || grossMinor <= 0) {
            showAlert(language === 'ar' ? `صافي الراتب غير صالح للصرف للموظف ${p.employeeName}` : `Invalid salary amount for ${p.employeeName}`);
            return null;
        }

        const advancesRecovered = fromMinor(cappedLoanMinor);
        const res = postHrCash({
            kind: 'salary',
            id: p.id,
            employeeName: p.employeeName,
            gross: fromMinor(grossMinor),
            advancesRecovered,
            paymentMethod,
            date,
        });
        if (!res.ok) {
            showAlert(res.message || (language === 'ar' ? 'تعذر صرف الراتب' : 'Failed to pay salary'));
            return null;
        }
        if (cappedLoanMinor > 0) applyLoanRecovery(p.employeeId, advancesRecovered, date);

        return {
            ...p,
            loanDeduction: advancesRecovered,
            deductions: fromMinor(otherDeductionMinor + cappedLoanMinor),
            netSalary: fromMinor(netMinor),
            status: 'paid',
            paidDate: date.split('T')[0],
        };
    };

    const generatePayroll = () => {
        const existingIds = new Set(payroll.filter(p => p.month === selectedMonth).map(p => p.employeeId));
        const newRecords: PayrollRecord[] = employees
            .filter(e => e.status === 'active' && !existingIds.has(e.id))
            .map(e => {
                const baseSalary = e.baseSalary || 0;
                const hasMonthAttendance = (attendance || []).some(
                    a => a.employeeId === e.id && a.date?.startsWith(selectedMonth)
                );
                const monthAbsences = (attendance || []).filter(
                    a => a.employeeId === e.id && a.date?.startsWith(selectedMonth) && a.status === 'absent'
                ).length;
                const absenceDays = hasMonthAttendance ? monthAbsences : (e.absenceDays || 0);
                const absenceDeduction = absenceDays > 0 && baseSalary > 0
                    ? fromMinor(Math.round((toMinor(baseSalary) / 30) * absenceDays))
                    : 0;
                const loanDed = loanDeduction(e.id);
                const deductions = fromMinor(toMinor(absenceDeduction) + toMinor(loanDed));
                const netSalary = fromMinor(toMinor(baseSalary) - toMinor(deductions));
                return {
                    id: `${e.id}-${selectedMonth}`,
                    employeeId: e.id,
                    employeeName: language === 'ar' ? e.nameAr : (e.nameEn || e.nameAr),
                    month: selectedMonth,
                    baseSalary,
                    allowances: 0,
                    absenceDays,
                    absenceDeduction,
                    loanDeduction: loanDed,
                    deductions,
                    netSalary,
                    status: 'pending' as const,
                };
            });

        if (newRecords.length === 0) {
            showAlert(language === 'ar' ? 'تم إعداد مرتبات جميع الموظفين لهذا الشهر' : 'Payroll already generated for all employees');
            return;
        }

        savePayroll([...payroll, ...newRecords]);
    };

    const updatePendingField = (id: string, field: 'allowances' | 'deductions', rawValue: number) => {
        const val = Math.max(0, Number.isFinite(rawValue) ? rawValue : 0);
        savePayroll(payroll.map(r => {
            if (r.id !== id || r.status !== 'pending') return r;
            const allowances = field === 'allowances' ? val : r.allowances;
            const deductions = field === 'deductions' ? val : r.deductions;
            const netSalary = fromMinor(toMinor(r.baseSalary) + toMinor(allowances) - toMinor(deductions));
            return { ...r, allowances, deductions, netSalary };
        }));
    };

    const markAsPaid = async (id: string) => {
        const rec = payroll.find(p => p.id === id);
        if (!rec || rec.status === 'paid') return;
        const viaLabel = paymentMethod === 'bank'
            ? (language === 'ar' ? 'التحويل البنكي (WPS)' : 'Bank Transfer (WPS)')
            : (language === 'ar' ? 'الصندوق النقدي' : 'Cash');
        const ok = await confirmDialog(
            language === 'ar'
                ? `تأكيد صرف راتب "${rec.employeeName}" بمبلغ ${rec.netSalary.toLocaleString()} ${currency} عبر ${viaLabel}؟`
                : `Confirm salary payout for "${rec.employeeName}" of ${rec.netSalary.toLocaleString()} ${currency} via ${viaLabel}?`,
            { title: language === 'ar' ? 'تأكيد صرف الراتب' : 'Confirm Salary Payment' }
        );
        if (!ok) return;
        const paidRec = paySalaryRecord(rec, new Date().toISOString());
        if (!paidRec) return;
        savePayroll(payroll.map(p => (p.id === id ? paidRec : p)));
        showAlert(language === 'ar' ? `تم صرف راتب ${rec.employeeName}` : `Paid salary for ${rec.employeeName}`);
    };

    const payAll = async () => {
        const pendingRows = payroll.filter(p => p.month === selectedMonth && p.status === 'pending' && toMinor(p.netSalary) >= 0);
        if (pendingRows.length === 0) {
            showAlert(language === 'ar' ? 'لا توجد مرتبات معلقة صالحة للصرف' : 'No eligible pending payroll records');
            return;
        }
        const totalPending = fromMinor(pendingRows.reduce((s, p) => s + toMinor(p.netSalary), 0));
        const viaLabel = paymentMethod === 'bank'
            ? (language === 'ar' ? 'التحويل البنكي (WPS)' : 'Bank Transfer (WPS)')
            : (language === 'ar' ? 'الصندوق النقدي' : 'Cash');
        const ok = await confirmDialog(
            language === 'ar'
                ? `تأكيد صرف مرتبات ${pendingRows.length} موظفاً بإجمالي ${totalPending.toLocaleString()} ${currency} عبر ${viaLabel}؟`
                : `Confirm payout for ${pendingRows.length} employees totaling ${totalPending.toLocaleString()} ${currency} via ${viaLabel}?`,
            { title: language === 'ar' ? 'تأكيد صرف الرواتب' : 'Confirm Batch Payout' }
        );
        if (!ok) return;
        const now = new Date().toISOString();
        const updatedMap = new Map<string, PayrollRecord>();
        pendingRows.forEach(p => {
            const paidRec = paySalaryRecord(p, now);
            if (paidRec) updatedMap.set(p.id, paidRec);
        });
        if (updatedMap.size > 0) {
            savePayroll(payroll.map(p => updatedMap.get(p.id) ?? p));
            showAlert(language === 'ar' ? `تم صرف ${updatedMap.size} راتب بنجاح` : `Paid ${updatedMap.size} salaries`);
        }
    };

    const stats = useMemo(() => ({
        totalEmployees: filteredPayroll.length,
        totalSalaries: fromMinor(filteredPayroll.reduce((sum, p) => sum + toMinor(p.netSalary), 0)),
        pending: fromMinor(filteredPayroll.filter(p => p.status === 'pending').reduce((sum, p) => sum + toMinor(p.netSalary), 0)),
        paid: fromMinor(filteredPayroll.filter(p => p.status === 'paid').reduce((sum, p) => sum + toMinor(p.netSalary), 0)),
    }), [filteredPayroll]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'المرتبات' : 'Payroll'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'إعداد وصرف مرتبات الموظفين' : 'Prepare and pay employee salaries'}
                    </p>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                    <MonthInput
                        value={selectedMonth}
                        onChange={(e) => setSelectedMonth(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    />

                    <Select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'bank')}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    >
                        <option value="cash">{language === 'ar' ? 'صرف نقدي (الصندوق)' : 'Cash Drawer'}</option>
                        <option value="bank">{language === 'ar' ? 'تحويل بنكي (WPS)' : 'Bank Transfer (WPS)'}</option>
                    </Select>

                    {allowed('payroll', 'create') && <button onClick={generatePayroll} className="flex items-center gap-2 bg-accentBlue text-white px-5 py-2.5 rounded-2xl hover:scale-105 transition-all font-black text-sm">
                        <Calculator size={18} />
                        {language === 'ar' ? 'إعداد المرتبات' : 'Generate'}
                    </button>}

                    {allowed('payroll', 'approve') && <button onClick={() => void payAll()} className="flex items-center gap-2 bg-accentGreen text-white px-5 py-2.5 rounded-2xl hover:scale-105 transition-all font-black text-sm">
                        <Wallet size={18} />
                        {language === 'ar' ? 'صرف الكل' : 'Pay All'}
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <User className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'عدد الموظفين' : 'Employees'}</p>
                            <p className="text-xl font-black text-textPrimary">{stats.totalEmployees}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <TrendingUp className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'إجمالي المرتبات' : 'Total Salaries'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.totalSalaries.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <Clock className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'قيد الانتظار' : 'Pending'}</p>
                            <p className="text-xl font-black text-red-500">{stats.pending.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <CheckCircle className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'تم الصرف' : 'Paid'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.paid.toLocaleString()} {currency}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Payroll Table */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <div className="p-4 border-b border-cardAccent bg-background/30 flex justify-between items-center">
                    <h3 className="font-black text-textPrimary text-lg">
                        {language === 'ar' ? 'كشف المرتبات' : 'Payroll Sheet'} - {selectedMonth}
                    </h3>
                    <div className="relative">
                        <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary" size={16} />
                        <input
                            type="text"
                            placeholder={language === 'ar' ? 'بحث...' : 'Search...'}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="bg-background border border-cardAccent rounded-xl py-2 pr-10 pl-3 text-sm font-bold text-textPrimary placeholder:text-secondary/50 w-48"
                        />
                    </div>
                </div>
                <div className="overflow-x-auto">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الموظف' : 'Employee'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الراتب الأساسي' : 'Base'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'البدلات' : 'Allowances'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الخصومات' : 'Deductions'}</th>
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الصافي' : 'Net'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'صرف' : 'Pay'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredPayroll.length === 0 ? (
                            <tr>
                                <td colSpan={7} className="p-4 sm:p-6 text-center">
                                    <Wallet size={48} className="mx-auto text-secondary/30 mb-4" />
                                    <p className="text-secondary font-bold">{language === 'ar' ? 'لا توجد مرتبات لهذا الشهر' : 'No payroll for this month'}</p>
                                    <p className="text-secondary/60 text-sm mt-2">{language === 'ar' ? 'اضغط "إعداد المرتبات" لإنشاء كشف المرتبات' : 'Click "Generate" to create payroll'}</p>
                                </td>
                            </tr>
                        ) : (
                            filteredPayroll.map(record => (
                                <tr key={record.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors">
                                    <td className="p-3">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center font-black text-primary">
                                                {record.employeeName.charAt(0)}
                                            </div>
                                            <div>
                                                <span className="font-black text-textPrimary block">{record.employeeName}</span>
                                                {(record.absenceDays ?? 0) > 0 && (
                                                    <span className="text-xs text-red-400 font-bold">
                                                        {language === 'ar' ? `غياب: ${record.absenceDays} يوم` : `Absent: ${record.absenceDays}d`}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </td>
                                    <td className="p-3"><span className="font-bold text-textPrimary">{record.baseSalary.toLocaleString()}</span></td>
                                    <td className="p-3">
                                        {record.status === 'pending' ? (
                                            <NumberInput placeholder={language === 'ar' ? "0.00" : "0.00"}
                                                type="number"
                                                min={0}
                                                value={record.allowances}
                                                onChange={e => updatePendingField(record.id, 'allowances', Number(e.target.value))}
                                                className="w-24 px-2 py-1 bg-background border border-cardAccent rounded-lg text-accentGreen font-bold text-sm"
                                            />
                                        ) : (
                                            <span className="font-bold text-accentGreen">+{record.allowances.toLocaleString()}</span>
                                        )}
                                    </td>
                                    <td className="p-3">
                                        {record.status === 'pending' ? (
                                            <NumberInput placeholder={language === 'ar' ? "0.00" : "0.00"}
                                                type="number"
                                                min={0}
                                                value={record.deductions}
                                                onChange={e => updatePendingField(record.id, 'deductions', Number(e.target.value))}
                                                className="w-24 px-2 py-1 bg-background border border-cardAccent rounded-lg text-red-500 font-bold text-sm"
                                            />
                                        ) : (
                                            <span className="font-bold text-red-500">-{record.deductions.toLocaleString()}</span>
                                        )}
                                    </td>
                                    <td className="p-3">
                                        <span className={`font-black text-lg ${record.netSalary < 0 ? 'text-red-500' : 'text-primary'}`}>
                                            {record.netSalary.toLocaleString()} {currency}
                                        </span>
                                    </td>
                                    <td className="p-3 text-center">
                                        <span className={`px-3 py-1 rounded-lg text-xs font-black ${record.status === 'paid' ? 'bg-accentGreen/10 text-accentGreen' : 'bg-red-500/10 text-red-500'}`}>
                                            {record.status === 'paid' ? (language === 'ar' ? 'مصروف' : 'Paid') : (language === 'ar' ? 'معلق' : 'Pending')}
                                        </span>
                                    </td>
                                    <td className="p-3 text-center">
                                        {record.status === 'pending' ? (
                                            (allowed('payroll', 'approve') && <button
                                                onClick={() => void markAsPaid(record.id)}
                                                disabled={record.netSalary < 0}
                                                className={`px-4 py-2 rounded-xl text-sm font-bold transition-all ${record.netSalary < 0
                                                    ? 'bg-cardAccent text-secondary cursor-not-allowed'
                                                    : 'bg-accentGreen/10 text-accentGreen hover:bg-accentGreen hover:text-white'
                                                    }`}
                                            >
                                                {language === 'ar' ? 'صرف' : 'Pay'}
                                            </button>)
                                        ) : (
                                            <span className="text-xs text-secondary">{record.paidDate}</span>
                                        )}
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
                </div>
            </div>
        </div>
    );
};

export default Payroll;

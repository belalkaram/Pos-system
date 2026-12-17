// الموارد البشرية - الحضور والانصراف
// متابعة مواعيد العمل والانضباط

import { usePermissions } from '../../security/usePermissions';
import React, { useState, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { AttendanceRecord } from '../../types';
import {
    Plus, XCircle, Calendar,
    CheckCircle, XIcon, AlertCircle, Clock
} from 'lucide-react';
import { EmptyState } from '../../components/ui/Atoms';
import { showAlert } from '../../store/toastStore';
import { Select, DateInput } from '../../components/ui/fields';

const localToday = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const computeHours = (checkInStr: string, checkOutStr: string): number => {
    if (!checkInStr || !checkOutStr) return 0;
    if (checkInStr.includes('T') || checkOutStr.includes('T')) {
        const ms = new Date(checkOutStr).getTime() - new Date(checkInStr).getTime();
        return ms > 0 ? parseFloat((ms / (1000 * 60 * 60)).toFixed(2)) : 0;
    }
    const [h1, m1] = checkInStr.split(':').map(Number);
    const [h2, m2] = checkOutStr.split(':').map(Number);
    if ([h1, m1, h2, m2].some(Number.isNaN)) return 0;
    const diff = (h2 * 60 + m2) - (h1 * 60 + m1);
    return diff > 0 ? parseFloat((diff / 60).toFixed(2)) : 0;
};

const Attendance: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { employees, attendance, setAttendance, checkIn, checkOut, addManualAttendance } = useData();
    const { language } = useLanguage();
    const dateLocale = language === 'ar' ? 'ar-EG' : 'en-US';

    const [showModal, setShowModal] = useState(false);
    const [selectedDate, setSelectedDate] = useState(localToday);
    const [formData, setFormData] = useState({
        employeeId: '',
        checkIn: '',
        checkOut: '',
        status: 'present' as AttendanceRecord['status'],
    });

    // حضور اليوم المحدد
    const todayAttendance = useMemo(() => {
        return attendance.filter(a => a.date === selectedDate);
    }, [attendance, selectedDate]);

    // الموظفون الذين لم يسجل لهم سجل في هذا اليوم
    const unrecordedEmployees = useMemo(() => {
        const recordedIds = new Set(todayAttendance.map(a => a.employeeId));
        return employees.filter(e => !recordedIds.has(e.id));
    }, [employees, todayAttendance]);

    // إحصائيات اليوم
    const stats = useMemo(() => ({
        present: todayAttendance.filter(a => a.status === 'present').length,
        late: todayAttendance.filter(a => a.status === 'late').length,
        absent: todayAttendance.filter(a => a.status === 'absent').length + unrecordedEmployees.length,
        totalHours: parseFloat(todayAttendance.reduce((s, a) => s + (a.hoursWorked || 0), 0).toFixed(2)),
    }), [todayAttendance, unrecordedEmployees]);

    // تسجيل حضور يدوي عبر DataContext
    const handleAdd = () => {
        if (!formData.employeeId) {
            showAlert(language === 'ar' ? 'يرجى اختيار الموظف' : 'Please select employee');
            return;
        }

        const exists = attendance.some(a =>
            a.employeeId === formData.employeeId && a.date === selectedDate
        );
        if (exists) {
            showAlert(language === 'ar' ? 'تم تسجيل حضور هذا الموظف مسبقاً' : 'This employee already has attendance record for this date');
            return;
        }

        const hoursWorked = formData.status === 'absent'
            ? 0
            : computeHours(formData.checkIn, formData.checkOut);

        const newRecord: AttendanceRecord = {
            id: Date.now().toString(),
            employeeId: formData.employeeId,
            date: selectedDate,
            checkIn: formData.status === 'absent' ? '' : (formData.checkIn || new Date().toISOString()),
            checkOut: formData.status === 'absent' ? undefined : (formData.checkOut || undefined),
            hoursWorked,
            status: formData.status,
        };

        addManualAttendance(newRecord);
        closeModal();
    };

    // تسجيل حضور سريع
    const quickCheckIn = (employeeId: string) => {
        if (selectedDate === localToday()) {
            checkIn(employeeId);
            return;
        }
        addManualAttendance({
            id: Date.now().toString(),
            employeeId,
            date: selectedDate,
            checkIn: new Date().toISOString(),
            hoursWorked: 0,
            status: 'present',
        });
    };

    // تسجيل انصراف
    const quickCheckOut = (record: AttendanceRecord) => {
        if (selectedDate === localToday()) {
            checkOut(record.employeeId);
            return;
        }
        const nowIso = new Date().toISOString();
        const hoursWorked = computeHours(record.checkIn, nowIso);
        setAttendance(prev =>
            prev.map(a => (a.id === record.id ? { ...a, checkOut: nowIso, hoursWorked } : a))
        );
    };

    const closeModal = () => {
        setShowModal(false);
        setFormData({ employeeId: '', checkIn: '', checkOut: '', status: 'present' });
    };

    const getEmployeeDisplayName = (employee: any) => {
        if (!employee) return '-';
        return language === 'ar'
            ? (employee.nameAr || employee.nameEn || employee.name || '-')
            : (employee.nameEn || employee.nameAr || employee.name || '-');
    };

    const getEmployeeName = (id: string) => {
        const emp = employees.find(e => e.id === id);
        return getEmployeeDisplayName(emp);
    };

    const formatTimeValue = (val?: string) => {
        if (!val) return '-';
        if (val.includes('T') && !Number.isNaN(Date.parse(val))) {
            return new Date(val).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' });
        }
        return val;
    };

    const getStatusColor = (status: AttendanceRecord['status']) => {
        switch (status) {
            case 'present': return 'bg-accentGreen/10 text-accentGreen';
            case 'late': return 'bg-primary/10 text-primary';
            case 'absent': return 'bg-red-500/10 text-red-500';
            default: return 'bg-secondary/10 text-secondary';
        }
    };

    const getStatusName = (status: AttendanceRecord['status']) => {
        const names: Record<AttendanceRecord['status'], string> = {
            present: language === 'ar' ? 'حاضر' : 'Present',
            late: language === 'ar' ? 'متأخر' : 'Late',
            absent: language === 'ar' ? 'غائب' : 'Absent',
        };
        return names[status];
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">
                        {language === 'ar' ? 'الحضور والانصراف' : 'Attendance'}
                    </h2>
                    <p className="text-secondary text-xs mt-1 font-bold">
                        {language === 'ar' ? 'متابعة مواعيد العمل والانضباط' : 'Track work schedules and punctuality'}
                    </p>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                    <DateInput
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 text-sm font-bold text-textPrimary"
                    />

                    {allowed('attendance', 'create') && <button onClick={() => setShowModal(true)} className="flex items-center whitespace-nowrap gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl hover:scale-105 transition-all glow-primary font-black text-sm">
                        <Plus size={20} />
                        {language === 'ar' ? 'تسجيل حضور' : 'Record Attendance'}
                    </button>}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentGreen/10 rounded-2xl flex items-center justify-center">
                            <CheckCircle className="text-accentGreen" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'حاضرين' : 'Present'}</p>
                            <p className="text-xl font-black text-accentGreen">{stats.present}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-primary/10 rounded-2xl flex items-center justify-center">
                            <AlertCircle className="text-primary" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'متأخرين' : 'Late'}</p>
                            <p className="text-xl font-black text-primary">{stats.late}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-red-500/10 rounded-2xl flex items-center justify-center">
                            <XIcon className="text-red-500" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'غائبين' : 'Absent'}</p>
                            <p className="text-xl font-black text-red-500">{stats.absent}</p>
                        </div>
                    </div>
                </div>
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent">
                    <div className="flex items-center gap-4">
                        <div className="w-11 h-11 bg-accentBlue/10 rounded-2xl flex items-center justify-center">
                            <Clock className="text-accentBlue" size={24} />
                        </div>
                        <div>
                            <p className="text-secondary text-xs font-bold">{language === 'ar' ? 'ساعات العمل' : 'Hours Worked'}</p>
                            <p className="text-xl font-black text-accentBlue">{stats.totalHours}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* سجل الحضور اليوم */}
            <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden">
                <div className="p-4 border-b border-cardAccent bg-background/30 flex justify-between items-center">
                    <h3 className="font-black text-textPrimary text-lg">
                        {language === 'ar' ? 'سجل الحضور' : 'Attendance Record'} - {new Date(selectedDate + 'T00:00:00').toLocaleDateString(dateLocale)}
                    </h3>
                    <span className="text-secondary text-sm font-bold">
                        {employees.length} {language === 'ar' ? 'موظف' : 'employees'}
                    </span>
                </div>
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-cardAccent bg-background/50">
                            <th className="text-right p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الموظف' : 'Employee'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحضور' : 'Check In'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الانصراف' : 'Check Out'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الساعات' : 'Hours'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                            <th className="text-center p-3 text-xs font-black text-secondary uppercase tracking-widest">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {todayAttendance.length === 0 && unrecordedEmployees.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="p-2">
                                    <EmptyState
                                        compact
                                        icon={Calendar}
                                        title={language === 'ar' ? 'لا توجد سجلات حضور أو موظفون نشطون' : 'No attendance records or active employees'}
                                        description={language === 'ar' ? 'أضف موظفين أولاً لتتمكن من تسجيل حضورهم وانصرافهم' : 'Add employees first to record their attendance'}
                                    />
                                </td>
                            </tr>
                        ) : (
                            <>
                                {todayAttendance.map(record => (
                                    <tr key={record.id} className={`border-b border-cardAccent/50 hover:bg-background/30 transition-colors ${record.status === 'absent' ? 'bg-red-500/5' : ''}`}>
                                        <td className="p-3">
                                            <div className="flex items-center gap-4">
                                                <div className={`w-12 h-12 rounded-xl flex items-center justify-center font-black text-lg border ${record.status === 'absent' ? 'bg-red-500/10 text-red-500 border-red-500/20' : 'bg-accentGreen/10 text-accentGreen border-accentGreen/20'}`}>
                                                    {getEmployeeName(record.employeeId).charAt(0)}
                                                </div>
                                                <span className="font-black text-textPrimary">{getEmployeeName(record.employeeId)}</span>
                                            </div>
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className="font-bold text-accentGreen">{formatTimeValue(record.checkIn)}</span>
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className="font-bold text-red-400">{formatTimeValue(record.checkOut)}</span>
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className="font-bold text-secondary">{record.hoursWorked > 0 ? record.hoursWorked : '-'}</span>
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className={`px-3 py-1 rounded-lg text-xs font-black ${getStatusColor(record.status)}`}>
                                                {getStatusName(record.status)}
                                            </span>
                                        </td>
                                        <td className="p-3 text-center">
                                            {record.status !== 'absent' && !record.checkOut && (
                                                (allowed('attendance', 'update') && <button
                                                    onClick={() => quickCheckOut(record)}
                                                    className="px-4 py-2 bg-red-500/10 text-red-500 rounded-xl text-sm font-bold hover:bg-red-500 hover:text-white transition-all"
                                                >
                                                    {language === 'ar' ? 'تسجيل انصراف' : 'Check Out'}
                                                </button>)
                                            )}
                                        </td>
                                    </tr>
                                ))}

                                {unrecordedEmployees.map(emp => (
                                    <tr key={emp.id} className="border-b border-cardAccent/50 hover:bg-background/30 transition-colors bg-red-500/5">
                                        <td className="p-3">
                                            <div className="flex items-center gap-4">
                                                <div className="w-12 h-12 rounded-xl bg-red-500/10 flex items-center justify-center font-black text-lg text-red-500 border border-red-500/20">
                                                    {getEmployeeDisplayName(emp).charAt(0)}
                                                </div>
                                                <span className="font-black text-textPrimary">{getEmployeeDisplayName(emp)}</span>
                                            </div>
                                        </td>
                                        <td className="p-3 text-center"><span className="text-secondary">-</span></td>
                                        <td className="p-3 text-center"><span className="text-secondary">-</span></td>
                                        <td className="p-3 text-center"><span className="text-secondary">-</span></td>
                                        <td className="p-3 text-center">
                                            <span className="px-3 py-1 rounded-lg text-xs font-black bg-red-500/10 text-red-500">
                                                {language === 'ar' ? 'غائب' : 'Absent'}
                                            </span>
                                        </td>
                                        <td className="p-3 text-center">
                                            {allowed('attendance', 'create') && <button
                                                onClick={() => quickCheckIn(emp.id)}
                                                className="px-4 py-2 bg-accentGreen/10 text-accentGreen rounded-xl text-sm font-bold hover:bg-accentGreen hover:text-white transition-all"
                                            >
                                                {language === 'ar' ? 'تسجيل حضور' : 'Check In'}
                                            </button>}
                                        </td>
                                    </tr>
                                ))}
                            </>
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
                                {language === 'ar' ? 'تسجيل حضور' : 'Record Attendance'}
                            </h3>
                            <button onClick={closeModal} className="text-secondary hover:text-textPrimary transition-colors">
                                <XCircle size={22} />
                            </button>
                        </div>

                        <div className="space-y-5">
                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الموظف' : 'Employee'} *
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.employeeId}
                                    placeholder={language === 'ar' ? 'اختر الموظف...' : 'Select Employee...'}
                                    onChange={e => setFormData({ ...formData, employeeId: e.target.value })}
                                >
                                    <option value="">{language === 'ar' ? 'اختر الموظف...' : 'Select Employee...'}</option>
                                    {unrecordedEmployees.map(emp => (
                                        <option key={emp.id} value={emp.id}>{getEmployeeDisplayName(emp)}</option>
                                    ))}
                                </Select>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'وقت الحضور' : 'Check In'}
                                    </label>
                                    <input
                                        type="time"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.checkIn}
                                        placeholder="09:00"
                                        onChange={e => setFormData({ ...formData, checkIn: e.target.value })}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                        {language === 'ar' ? 'وقت الانصراف' : 'Check Out'}
                                    </label>
                                    <input
                                        type="time"
                                        className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                        value={formData.checkOut}
                                        placeholder="17:00"
                                        onChange={e => setFormData({ ...formData, checkOut: e.target.value })}
                                    />
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
                                    {language === 'ar' ? 'الحالة' : 'Status'}
                                </label>
                                <Select
                                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-textPrimary font-bold focus:border-primary outline-none"
                                    value={formData.status}
                                    placeholder={language === 'ar' ? 'اختر الحالة...' : 'Select Status...'}
                                    onChange={e => setFormData({ ...formData, status: e.target.value as AttendanceRecord['status'] })}
                                >
                                    <option value="present">{language === 'ar' ? 'حاضر' : 'Present'}</option>
                                    <option value="late">{language === 'ar' ? 'متأخر' : 'Late'}</option>
                                    <option value="absent">{language === 'ar' ? 'غائب' : 'Absent'}</option>
                                </Select>
                            </div>

                            <button
                                onClick={handleAdd}
                                className="w-full bg-primary text-background py-3 rounded-2xl font-black text-sm glow-primary mt-4 hover:scale-[1.02] transition-transform"
                            >
                                {language === 'ar' ? 'تسجيل الحضور' : 'Record Attendance'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Attendance;

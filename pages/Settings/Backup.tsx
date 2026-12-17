// الإعدادات - النسخ الاحتياطي
import { usePermissions } from '../../security/usePermissions';
import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Download, Upload, Clock, AlertCircle, ShieldCheck, RefreshCw } from 'lucide-react';
import { createBackupDetailed, restoreBackupDetailed, runAutoBackupNow, listBackups, BackupFileInfo } from '../../utils/backup';
import { confirmDialog } from '../../store/dialogStore';
import { isWebRuntime } from '../../services/web/runtime';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';

const Backup: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const [backing, setBacking] = useState(false);
    const [restoring, setRestoring] = useState(false);
    const [autoRunning, setAutoRunning] = useState(false);
    const [files, setFiles] = useState<BackupFileInfo[]>([]);
    const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
    const isDesktop = !isWebRuntime();

    const refresh = async () => {
        if (!isDesktop) return;
        setFiles(await listBackups());
    };
    useEffect(() => { void refresh(); }, [isDesktop]);

    const lastAuto = files.find(f => f.name.startsWith('auto_backup_'));

    const handleBackup = async () => {
        setBacking(true);
        setMessage(null);
        const r = await createBackupDetailed();
        setBacking(false);
        if (r.ok) setMessage({ type: 'ok', text: (ar ? 'تم حفظ النسخة: ' : 'Backup saved: ') + (r.path || '') });
        else if (!r.canceled) setMessage({ type: 'error', text: (ar ? 'فشل النسخ الاحتياطي: ' : 'Backup failed: ') + (r.error || '') });
        void refresh();
    };

    const handleRestore = async () => {
        if (!(await confirmDialog(ar ? 'سيتم استبدال جميع البيانات الحالية بالنسخة المختارة (مع حفظ نسخة أمان تلقائياً). متابعة؟' : 'All current data will be replaced by the selected backup (a safety copy is taken first). Continue?'))) return;
        setRestoring(true);
        setMessage(null);
        const r = await restoreBackupDetailed();
        if (r.ok) {
            setMessage({ type: 'ok', text: ar ? 'تمت الاستعادة بنجاح. سيتم إعادة تحميل التطبيق...' : 'Restored. Reloading...' });
            setTimeout(() => window.location.reload(), 1200);
            return; // keep spinner until reload
        }
        setRestoring(false);
        if (!r.canceled) setMessage({ type: 'error', text: (ar ? 'فشلت الاستعادة (لم تتغير البيانات): ' : 'Restore failed (data unchanged): ') + (r.error || '') });
    };

    const handleAutoNow = async () => {
        setAutoRunning(true);
        const r = await runAutoBackupNow();
        setAutoRunning(false);
        setMessage(r.ok ? { type: 'ok', text: (ar ? 'تم إنشاء نسخة تلقائية: ' : 'Automatic backup created: ') + (r.path || '') } : { type: 'error', text: r.error || '' });
        void refresh();
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div><h2 className="text-xl sm:text-xl font-black text-textPrimary">{ar ? 'النسخ الاحتياطي' : 'Backup'}</h2><p className="text-secondary text-xs mt-1 font-bold">{ar ? 'حماية بياناتك' : 'Protect your data'}</p></div>

            {lastAuto && <div className="bg-accentGreen/10 border border-accentGreen/20 rounded-2xl p-4 flex items-center gap-3"><Clock size={20} className="text-accentGreen" /><span className="text-accentGreen font-bold">{ar ? 'آخر نسخة تلقائية:' : 'Last automatic backup:'} {new Date(lastAuto.mtime).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US')}</span></div>}
            {message && <div className={`rounded-2xl p-4 text-sm font-bold break-all ${message.type === 'ok' ? 'bg-accentGreen/10 text-accentGreen border border-accentGreen/20' : 'bg-red-500/10 text-red-500 border border-red-500/20'}`}>{message.text}</div>}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent text-center">
                    <div className="w-14 h-14 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4"><Download size={32} className="text-primary" /></div>
                    <h3 className="font-black text-xl text-textPrimary mb-2">{ar ? 'إنشاء نسخة احتياطية' : 'Create Backup'}</h3>
                    <p className="text-secondary text-sm mb-4">{ar ? 'ملف يحتوي على جميع الجداول والبيانات' : 'A file with all tables and data'}</p>
                    {allowed('backup', 'create') && <button onClick={handleBackup} disabled={backing} className="w-full bg-primary text-background py-2.5 rounded-2xl font-black glow-primary disabled:opacity-50 flex items-center justify-center gap-2">
                        {backing ? <><div className="w-5 h-5 border-2 border-background border-t-transparent rounded-full animate-spin" />{ar ? 'جاري...' : 'Creating...'}</> : <><Download size={20} />{ar ? 'حفظ النسخة' : 'Save Backup'}</>}
                    </button>}
                </div>

                {isDesktop ? (
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent text-center">
                        <div className="w-14 h-14 bg-accentBlue/10 rounded-full flex items-center justify-center mx-auto mb-4"><Upload size={32} className="text-accentBlue" /></div>
                        <h3 className="font-black text-xl text-textPrimary mb-2">{ar ? 'استعادة البيانات' : 'Restore Data'}</h3>
                        <p className="text-secondary text-sm mb-4">{ar ? 'استعادة من نسخة سابقة (يتم التحقق من الملف أولاً)' : 'Restore from a previous backup (validated first)'}</p>
                        {allowed('backup', 'manage') && <button onClick={handleRestore} disabled={restoring} className={`w-full bg-accentBlue text-white py-2.5 rounded-2xl font-black flex items-center justify-center gap-2 ${restoring ? 'opacity-50' : ''}`}>
                            {restoring ? <><div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />{ar ? 'جاري...' : 'Restoring...'}</> : <><Upload size={20} />{ar ? 'اختر ملف النسخة' : 'Select Backup File'}</>}
                        </button>}
                    </div>
                ) : (
                    <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent text-center flex flex-col justify-center">
                        <div className="w-14 h-14 bg-accentGreen/10 rounded-full flex items-center justify-center mx-auto mb-4"><ShieldCheck size={32} className="text-accentGreen" /></div>
                        <h3 className="font-black text-xl text-textPrimary mb-2">{ar ? 'النسخ التلقائي والاستعادة السحابية' : 'Cloud Backup & Restore'}</h3>
                        <p className="text-secondary text-sm">{ar ? 'يتم حفظ النسخ الاحتياطية التلقائية وإدارة الاستعادة مركزياً على الخادم من لوحة إدارة المنصة.' : 'Automatic backups and restore are managed centrally on the server via the Platform console.'}</p>
                    </div>
                )}
            </div>

            {isDesktop && (
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent space-y-4">
                    <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3"><ShieldCheck size={22} className="text-accentGreen" /><div><h3 className="font-black text-textPrimary">{ar ? 'النسخ التلقائي' : 'Automatic backups'}</h3><p className="text-secondary text-xs">{ar ? 'عند التشغيل، كل 6 ساعات، وعند الإغلاق - يتم الاحتفاظ بآخر 10 نسخ' : 'On start, every 6 h and on quit - the last 10 are kept'}</p></div></div>
                        {allowed('backup', 'create') && <button onClick={handleAutoNow} disabled={autoRunning} className="px-4 py-2 rounded-xl bg-primary/10 text-primary font-black text-sm flex items-center gap-2 disabled:opacity-50"><RefreshCw size={16} className={autoRunning ? 'animate-spin' : ''} />{ar ? 'نسخ الآن' : 'Run now'}</button>}
                    </div>
                    {files.length > 0 && <ul className="divide-y divide-cardAccent text-sm">{files.slice(0, 10).map(f => <li key={f.path} className="py-2 flex justify-between gap-4"><span className="font-mono text-xs text-textPrimary break-all">{f.name}</span><span className="text-secondary text-xs whitespace-nowrap">{(f.size / 1024).toFixed(0)} KB</span></li>)}</ul>}
                </div>
            )}

            <div className="bg-red-500/5 border border-red-500/20 rounded-2xl p-4 flex items-start gap-3"><AlertCircle size={20} className="text-red-500 shrink-0 mt-0.5" /><div><p className="text-red-500 font-bold">{ar ? 'تحذير' : 'Warning'}</p><p className="text-secondary text-sm">{ar ? 'استعادة البيانات ستستبدل جميع البيانات الحالية' : 'Restoring data will replace all current data'}</p></div></div>
        </div>
    );
};

export default Backup;

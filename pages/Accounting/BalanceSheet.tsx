// المحاسبة - الميزانية العمومية
import React, { useMemo, useState } from 'react';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { PieChart, TrendingUp, TrendingDown, DollarSign, Calendar, CheckCircle2, AlertTriangle } from 'lucide-react';
import { EmptyState } from '../../components/ui/Atoms';
import { DateInput } from '../../components/ui/fields';
import { useLedger } from '../../services/useLedger';
import { balanceSheet } from '../../services/accounting/reports';
import { dateOnly } from '../../services/accounting/journal';
import { ACC } from '../../services/accounting/chart';

const BalanceSheet: React.FC = () => {
    const { settings } = useData();
    const { language } = useLanguage();
    const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
    const [asOf, setAsOf] = useState<string>('');

    // الميزانية من القيود المرحّلة فقط: الأصول = الخصوم + حقوق الملكية (شاملة أرباح الفترة غير المقفلة)
    const ledger = useLedger();
    const postedInScope = useMemo(
        () => ledger.entries.filter(e => e.status === 'posted' && (!asOf || dateOnly(e.date) <= asOf)),
        [ledger.entries, asOf]
    );
    const balanceData = useMemo(() => {
        const r = balanceSheet(ledger.accounts, ledger.entries, asOf || undefined);
        const amt = (code: string) => r.assets.find(l => l.code === code)?.amount ?? 0;
        const cashBalance = amt(ACC.CASH), bankBalance = amt(ACC.BANK), receivables = amt(ACC.AR), inventoryValue = amt(ACC.INVENTORY);
        const payables = r.liabilities.find(l => l.code === ACC.AP)?.amount ?? 0;
        return {
            assetLines: r.assets, liabilityLines: r.liabilities, equityLines: r.equity, currentEarnings: r.currentEarnings,
            inventoryValue, receivables, cashBalance, bankBalance,
            totalCurrentAssets: r.totalAssets, totalAssets: r.totalAssets,
            payables, totalCurrentLiabilities: r.totalLiabilities, totalLiabilities: r.totalLiabilities,
            equity: r.totalEquity, isBalanced: r.isBalanced,
        };
    }, [ledger, asOf]);

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-col xl:flex-row xl:justify-between xl:items-center gap-4">
                <div>
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'الميزانية العمومية' : 'Balance Sheet'}</h2>
                        <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-black ${
                                balanceData.isBalanced
                                    ? 'bg-accentGreen/10 border-accentGreen/20 text-accentGreen'
                                    : 'bg-red-500/10 border-red-500/20 text-red-500'
                            }`}
                        >
                            {balanceData.isBalanced ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                            {balanceData.isBalanced
                                ? (language === 'ar' ? 'متوازنة ✓' : 'Balanced ✓')
                                : (language === 'ar' ? 'غير متوازنة' : 'Unbalanced')}
                        </span>
                    </div>
                    <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'المركز المالي للمنشأة' : 'Financial position statement'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Calendar size={18} className="text-secondary" />
                    <span className="text-xs font-black text-secondary">{language === 'ar' ? 'كما في تاريخ:' : 'As of:'}</span>
                    <DateInput
                        value={asOf}
                        onChange={e => setAsOf(e.target.value)}
                        placeholder={language === 'ar' ? 'حتى تاريخ اليوم (الكل)' : 'All dates'}
                        className="bg-surface border border-cardAccent rounded-2xl py-2.5 px-4 font-bold text-textPrimary"
                    />
                </div>
            </div>

            {postedInScope.length === 0 ? (
                <div className="bg-surface rounded-3xl border border-cardAccent">
                    <EmptyState
                        icon={PieChart}
                        title={language === 'ar' ? 'لا توجد قيود مرحّلة بعد' : 'No posted entries yet'}
                        description={language === 'ar' ? 'ستظهر بنود الميزانية العمومية تلقائياً فور تسجيل وترحيل أول قيد محاسبي أو فاتورة' : 'Balance sheet lines will appear once accounting entries are posted'}
                    />
                </div>
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* الأصول */}
                    <div className="bg-surface rounded-3xl border border-cardAccent p-3 sm:p-5">
                        <h3 className="text-xl font-black text-accentGreen mb-4 flex items-center gap-3"><TrendingUp size={24} />{language === 'ar' ? 'الأصول' : 'Assets'}</h3>

                        <div className="space-y-4">
                            <div>
                                <h4 className="text-sm font-bold text-secondary mb-3">{language === 'ar' ? 'الأصول المتداولة' : 'Current Assets'}</h4>
                                <div className="space-y-3 bg-background rounded-2xl p-4">
                                    {balanceData.assetLines.filter(l => l.code < '1200').map(l => (
                                        <div key={l.code} className="flex justify-between"><span className="text-textPrimary">{language === 'ar' ? l.nameAr : l.nameEn}</span><span className="font-bold">{l.amount.toLocaleString()}</span></div>
                                    ))}
                                    <div className="border-t border-cardAccent pt-3 flex justify-between font-black">
                                        <span>{language === 'ar' ? 'إجمالي الأصول المتداولة' : 'Total Current Assets'}</span>
                                        <span className="text-accentGreen">{balanceData.assetLines.filter(l => l.code < '1200').reduce((s, l) => s + l.amount, 0).toLocaleString()}</span>
                                    </div>
                                </div>
                            </div>

                            {balanceData.assetLines.some(l => l.code >= '1200') && (
                                <div>
                                    <h4 className="text-sm font-bold text-secondary mb-3">{language === 'ar' ? 'الأصول الثابتة (بعد الإهلاك)' : 'Fixed Assets (net)'}</h4>
                                    <div className="space-y-3 bg-background rounded-2xl p-4">
                                        {balanceData.assetLines.filter(l => l.code >= '1200').map(l => (
                                            <div key={l.code} className="flex justify-between"><span className="text-textPrimary">{language === 'ar' ? l.nameAr : l.nameEn}</span><span className="font-bold">{l.amount.toLocaleString()}</span></div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div className="bg-accentGreen/10 rounded-2xl p-4 border border-accentGreen/20">
                                <div className="flex justify-between font-black text-lg">
                                    <span className="text-accentGreen">{language === 'ar' ? 'إجمالي الأصول' : 'Total Assets'}</span>
                                    <span className="text-accentGreen">{balanceData.totalAssets.toLocaleString()} {currency}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* الالتزامات وحقوق الملكية */}
                    <div className="bg-surface rounded-3xl border border-cardAccent p-3 sm:p-5">
                        <div className="space-y-4">
                            {/* الالتزامات */}
                            <div>
                                <h3 className="text-xl font-black text-red-500 mb-4 flex items-center gap-3"><TrendingDown size={24} />{language === 'ar' ? 'الالتزامات' : 'Liabilities'}</h3>
                                <div className="space-y-3 bg-background rounded-2xl p-4">
                                    <h4 className="text-sm font-bold text-secondary">{language === 'ar' ? 'الالتزامات المتداولة' : 'Current Liabilities'}</h4>
                                    {balanceData.liabilityLines.map(l => (
                                        <div key={l.code} className="flex justify-between"><span className="text-textPrimary">{language === 'ar' ? l.nameAr : l.nameEn}</span><span className="font-bold">{l.amount.toLocaleString()}</span></div>
                                    ))}
                                    <div className="border-t border-cardAccent pt-3 flex justify-between font-black">
                                        <span>{language === 'ar' ? 'إجمالي الالتزامات' : 'Total Liabilities'}</span>
                                        <span className="text-red-500">{balanceData.totalLiabilities.toLocaleString()}</span>
                                    </div>
                                </div>
                            </div>

                            {/* حقوق الملكية */}
                            <div>
                                <h3 className="text-xl font-black text-primary mb-4 flex items-center gap-3"><DollarSign size={24} />{language === 'ar' ? 'حقوق الملكية' : 'Equity'}</h3>
                                <div className="bg-background rounded-2xl p-4 space-y-3">
                                    {balanceData.equityLines.map(l => (
                                        <div key={l.code} className="flex justify-between"><span className="text-textPrimary">{language === 'ar' ? l.nameAr : l.nameEn}</span><span className="font-bold">{l.amount.toLocaleString()}</span></div>
                                    ))}
                                    <div className="flex justify-between"><span className="text-textPrimary">{language === 'ar' ? 'أرباح الفترة' : 'Current earnings'}</span><span className="font-bold">{balanceData.currentEarnings.toLocaleString()}</span></div>
                                    <div className="border-t border-cardAccent pt-3 flex justify-between font-black">
                                        <span>{language === 'ar' ? 'صافي حقوق الملكية' : 'Net Equity'}</span>
                                        <span className="text-primary">{balanceData.equity.toLocaleString()}</span>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-primary/10 rounded-2xl p-4 border border-primary/20">
                                <div className="flex justify-between font-black text-lg">
                                    <span className="text-primary">{language === 'ar' ? 'إجمالي الالتزامات وحقوق الملكية' : 'Total Liabilities & Equity'}</span>
                                    <span className="text-primary">{(balanceData.totalLiabilities + balanceData.equity).toLocaleString()} {currency}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BalanceSheet;

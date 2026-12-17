
import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useData } from '../context/DataContext';
import { useLedger } from '../services/useLedger';
import { incomeStatement } from '../services/accounting/reports';
import { useLanguage } from '../context/LanguageContext';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { fromMinor } from '../services/money';
import { computeStockShortage } from '../services/inventoryShortage';
import { usePermissions } from '../security/usePermissions';
import { RangeFilter } from '../components/dashboard/RangeFilter';
import { RangeSpec, RangePreset, ResolvedRange, ledgerBounds, isWholeDays, localDateKey, resolveSpec } from '../services/dashboard/range';
import {
  kpiSummary, paymentSplit, categoryDistribution, topProducts, salesSeries, ordersInRange, orderNetMinor,
} from '../services/dashboard/aggregates';
import {
  TrendingUp, ShoppingBag, AlertTriangle, DollarSign,
  PieChart as PieIcon, Zap, Package, CheckCircle2,
  Trophy, BarChart3, Circle, X, Banknote, CreditCard, Wallet, Percent, TrendingDown, Receipt, RotateCcw,
  type LucideIcon,
} from 'lucide-react';

interface StatCardProps {
  title: string;
  value: React.ReactNode;
  icon: LucideIcon;
  colorClass: string;
  subtitle?: string;
  /** route of the page the figure comes from; the whole card becomes a link */
  to?: string;
  linkLabel?: string;
}

const StatCard: React.FC<StatCardProps> = ({ title, value, icon: Icon, colorClass, subtitle, to, linkLabel }) => {
  const body = (
    <div className="bg-surface p-4 rounded-3xl border border-cardAccent relative overflow-hidden group shadow-sm h-full hover:shadow-md transition-all duration-300">
      <div className="flex justify-between items-start relative z-10">
        <div className="space-y-2">
          <p className="text-secondary text-xs font-black uppercase tracking-widest">{title}</p>
          <h3 className={`text-xl font-black ${colorClass}`}>{value}</h3>
          {subtitle && <p className="text-xs text-secondary font-bold">{subtitle}</p>}
        </div>
        <div className={`p-4 rounded-2xl bg-background border border-cardAccent ${colorClass.replace('text-', 'text-opacity-20 ')} group-hover:scale-110 transition-transform`}>
          <Icon size={24} />
        </div>
      </div>
      {to && linkLabel && (
        <p className="relative z-10 mt-3 text-[11px] font-black text-primary opacity-0 group-hover:opacity-100 transition-opacity">{linkLabel} ←</p>
      )}
      <div className={`absolute -bottom-4 -left-4 w-14 h-14 rounded-full blur-2xl opacity-[0.05] ${colorClass.replace('text-', 'bg-')}`} />
    </div>
  );
  if (!to) return body;
  return (
    <Link
      to={to}
      aria-label={`${title}: ${typeof value === 'string' || typeof value === 'number' ? value : ''}`}
      className="block rounded-3xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 hover:-translate-y-0.5 transition-transform"
    >
      {body}
    </Link>
  );
};

const CHECKLIST_KEY = 'dashboardSetupChecklistDismissed';

const presetSpec = (preset: RangePreset): RangeSpec => {
  const today = localDateKey(new Date());
  return { preset, custom: { fromDate: today, fromTime: '00:00', toDate: today, toTime: '23:59' } };
};

/**
 * Resolves a filter to bounds. While a custom range is invalid the previous valid bounds stay in use,
 * so the figures never jump to another period behind the error message.
 */
function useResolvedRange(spec: RangeSpec) {
  const resolved = useMemo(() => resolveSpec(spec, new Date()), [spec]);
  const lastValid = useRef<ResolvedRange>(resolved.range);
  if (!resolved.error) lastValid.current = resolved.range;
  return { range: resolved.error ? lastValid.current : resolved.range, error: resolved.error };
}

const Dashboard: React.FC = () => {
  const { orders, inventory, settings, categories, warehouses, activeShift } = useData();
  const { t, language } = useLanguage();
  const ar = language === 'ar';
  const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
  const ledger = useLedger();
  const perms = usePermissions();
  const locale = ar ? 'ar-EG' : 'en-US';

  // one filter per section, so each part of the page is read for its own period
  const [kpiSpec, setKpiSpec] = useState<RangeSpec>(() => presetSpec('all'));
  const [salesSpec, setSalesSpec] = useState<RangeSpec>(() => presetSpec('last7'));
  const [catSpec, setCatSpec] = useState<RangeSpec>(() => presetSpec('all'));
  const [prodSpec, setProdSpec] = useState<RangeSpec>(() => presetSpec('all'));
  const [paySpec, setPaySpec] = useState<RangeSpec>(() => presetSpec('all'));

  const kpi = useResolvedRange(kpiSpec);
  const salesR = useResolvedRange(salesSpec);
  const catR = useResolvedRange(catSpec);
  const prodR = useResolvedRange(prodSpec);
  const payR = useResolvedRange(paySpec);

  const [checklistDismissed, setChecklistDismissed] = useState<boolean>(() => {
    try { return localStorage.getItem(CHECKLIST_KEY) === '1'; } catch { return false; }
  });
  const dismissChecklist = () => {
    try { localStorage.setItem(CHECKLIST_KEY, '1'); } catch { /* ignore */ }
    setChecklistDismissed(true);
  };

  const summary = useMemo(() => kpiSummary(orders, kpi.range), [orders, kpi.range]);
  const kpiOrders = useMemo(() => ordersInRange(orders, kpi.range), [orders, kpi.range]);
  // the ledger is dated by day, so profit and expenses are exact for whole days only
  const fin = useMemo(
    () => incomeStatement(ledger.accounts, ledger.entries, ledgerBounds(kpi.range)),
    [ledger, kpi.range],
  );
  const dayNote = isWholeDays(kpi.range) ? undefined : (ar ? 'محسوب بالأيام الكاملة' : 'Counted by whole days');

  const split = useMemo(() => paymentSplit(orders, payR.range), [orders, payR.range]);
  const series = useMemo(() => salesSeries(orders, salesR.range, locale), [orders, salesR.range, locale]);
  const categoryDistributionData = useMemo(
    () => categoryDistribution(orders, catR.range, categories, language),
    [orders, catR.range, categories, language],
  );
  const topProductsData = useMemo(() => topProducts(orders, prodR.range, language), [orders, prodR.range, language]);

  const setupSteps = useMemo(() => [
    { id: 'settings', done: !!(settings.restaurantNameAr || '').trim() && !!(settings.taxId || '').trim(), labelAr: 'إعداد بيانات المنشأة والضريبة', labelEn: 'Configure business & tax settings', to: '/settings/system' },
    { id: 'warehouses', done: warehouses.length > 0, labelAr: 'إضافة المخازن', labelEn: 'Set up warehouses', to: '/basic-data/branches' },
    { id: 'items', done: categories.length > 0 && inventory.length > 0, labelAr: 'إضافة الأقسام والأصناف', labelEn: 'Add categories & items', to: '/basic-data/categories' },
    { id: 'shift', done: !!activeShift || orders.some(o => !!o.shiftId), labelAr: 'فتح وردية', labelEn: 'Open a shift', to: '/pos/shifts' },
    { id: 'sale', done: orders.length > 0, labelAr: 'إجراء أول عملية بيع', labelEn: 'Make the first sale', to: '/pos' },
  ], [settings, warehouses, categories, inventory, activeShift, orders]);
  const setupDone = setupSteps.filter(s => s.done).length;
  const showChecklist = !checklistDismissed && inventory.length === 0 && setupDone < setupSteps.length;

  const shortageSummary = useMemo(() => computeStockShortage(inventory), [inventory]);
  const lowStockItems = shortageSummary.items.length;

  const money = (minor: number) => `${fromMinor(minor).toLocaleString()} ${currency}`;
  const avgInvoice = fromMinor(summary.avgInvoiceMinor).toFixed(1);

  const kpiCards: StatCardProps[] = [
    { title: t('totalSales'), value: money(summary.salesMinor), icon: DollarSign, colorClass: 'text-accentGreen', subtitle: ar ? 'إجمالي الدخل بعد المرتجعات' : 'Total revenue after returns', to: '/invoices/sales' },
    { title: ar ? 'صافي الربح' : 'Net Profit', value: `${fin.netIncome.toLocaleString()} ${currency}`, icon: Wallet, colorClass: fin.netIncome >= 0 ? 'text-accentGreen' : 'text-red-500', subtitle: dayNote ?? (ar ? 'من دفتر الأستاذ' : 'From the ledger'), to: '/accounting/income-statement' },
    { title: ar ? 'مجمل الربح' : 'Gross Profit', value: `${fin.grossProfit.toLocaleString()} ${currency}`, icon: Percent, colorClass: 'text-accentBlue', subtitle: dayNote ?? (ar ? 'الإيرادات ناقص تكلفة المبيعات' : 'Revenue minus cost of sales'), to: '/accounting/income-statement' },
    { title: ar ? 'المصروفات' : 'Expenses', value: `${fin.totalExpenses.toLocaleString()} ${currency}`, icon: TrendingDown, colorClass: 'text-orange-500', subtitle: dayNote ?? (ar ? 'من دفتر الأستاذ' : 'From the ledger'), to: '/accounting/income-statement' },
    { title: t('totalOrders'), value: summary.invoices, icon: ShoppingBag, colorClass: 'text-primary', subtitle: ar ? 'عدد الفواتير' : 'Invoices count', to: '/invoices/reports' },
    { title: ar ? 'متوسط الفاتورة' : 'Avg. Invoice', value: `${avgInvoice} ${currency}`, icon: Receipt, colorClass: 'text-accentBlue', subtitle: ar ? 'معدل صرف العميل' : 'Customer avg. spend', to: '/invoices/reports' },
    { title: ar ? 'المرتجعات' : 'Refunds', value: money(summary.refundsMinor), icon: RotateCcw, colorClass: 'text-red-500', subtitle: `${summary.refundsCount} ${ar ? 'فاتورة مرتجعة' : 'refunded invoices'}`, to: '/invoices/sales-returns' },
    { title: t('lowStock'), value: lowStockItems, icon: AlertTriangle, colorClass: 'text-red-500', subtitle: ar ? 'لقطة حالية (ليست حسب الفترة)' : 'Current snapshot (not period-based)', to: '/inventory/shortage' },
  ].map((c) => ({ ...c, to: c.to && perms.canAccessPath(c.to) ? c.to : undefined, linkLabel: ar ? 'عرض التفاصيل' : 'View details' }));

  const chartData = series.map(p => ({ name: p.label, total: p.total }));

  return (
    <div className="space-y-4 pb-6 animate-in fade-in duration-700 font-cairo">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="text-xl sm:text-xl font-black text-textPrimary">{t('dashboard')}</h2>
          <p className="text-secondary text-xs mt-1 font-bold">{ar ? 'تحليلات الأداء المالي والعمليات المباشرة' : 'Financial performance & live operations'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RangeFilter value={kpiSpec} onChange={setKpiSpec} language={language} label={ar ? 'فلتر المؤشرات' : 'Indicators filter'} />
          <div className="flex items-center gap-2 px-4 py-2 bg-accentGreen/10 border border-accentGreen/20 rounded-2xl text-accentGreen text-xs font-black uppercase">
            <Zap size={14} className="animate-pulse" /> {ar ? 'مباشر' : 'Live'}
          </div>
        </div>
      </div>

      {showChecklist && (
        <div className="bg-surface p-4 sm:p-5 rounded-3xl border border-primary/30 shadow-sm">
          <div className="flex justify-between items-start mb-3">
            <div>
              <h3 className="text-lg font-black text-textPrimary">{ar ? 'ابدأ بإعداد نظامك' : 'Get your system ready'}</h3>
              <p className="text-xs text-secondary font-bold mt-1">{ar ? `${setupDone} من ${setupSteps.length} خطوات مكتملة` : `${setupDone} of ${setupSteps.length} steps complete`}</p>
            </div>
            <button onClick={dismissChecklist} aria-label={ar ? 'إخفاء' : 'Dismiss'} className="p-2 rounded-xl text-secondary hover:text-textPrimary hover:bg-background"><X size={16} /></button>
          </div>
          <ol className="grid grid-cols-1 md:grid-cols-5 gap-2">
            {setupSteps.map((s, i) => (
              <li key={s.id}>
                <Link to={s.to} className={`flex items-center gap-2 p-3 rounded-2xl border text-xs font-black transition-all ${s.done ? 'border-accentGreen/30 bg-accentGreen/10 text-accentGreen' : 'border-cardAccent bg-background text-textPrimary hover:border-primary/40'}`}>
                  {s.done ? <CheckCircle2 size={16} className="shrink-0" /> : <Circle size={16} className="shrink-0 text-secondary" />}
                  <span>{i + 1}. {ar ? s.labelAr : s.labelEn}</span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
      )}

      {kpi.error && (
        <p role="alert" className="text-xs font-black text-red-500">
          {ar ? 'الفترة المختارة غير صحيحة؛ تُعرض آخر فترة صحيحة.' : 'The selected period is invalid; the last valid period is shown.'}
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {kpiCards.map((c) => <StatCard key={c.title} {...c} />)}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* شارت المبيعات */}
        <div className="lg:col-span-8 bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
          <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
            <h3 className="text-lg font-black text-textPrimary flex items-center gap-3"><TrendingUp className="text-primary" /> {ar ? 'المبيعات' : 'Sales'}</h3>
            <RangeFilter value={salesSpec} onChange={setSalesSpec} language={language} label={ar ? 'فلتر المبيعات' : 'Sales filter'} />
          </div>
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="colorTotal" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ff9f43" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#ff9f43" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.2)" vertical={false} />
                <XAxis dataKey="name" interval={chartData.length <= 14 ? 0 : 'preserveStartEnd'} minTickGap={4} axisLine={false} tickLine={false} tick={{ fill: 'var(--color-secondary, #8a8a8a)', fontSize: 10, fontWeight: 'bold' }} />
                <YAxis hide />
                <Tooltip contentStyle={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-card-accent, rgba(128,128,128,0.3))', borderRadius: '16px', color: 'var(--color-text-primary)', fontSize: '12px' }} />
                <Area type="monotone" dataKey="total" stroke="#ff9f43" fillOpacity={1} fill="url(#colorTotal)" strokeWidth={4} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          {salesR.error && <p role="alert" className="text-xs font-black text-red-500 mt-2">{ar ? 'تُعرض آخر فترة صحيحة' : 'Showing the last valid period'}</p>}
        </div>

        {/* توزيع الأقسام */}
        <div className="lg:col-span-4 bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
          <div className="flex flex-col gap-3 mb-4">
            <h3 className="text-lg font-black text-textPrimary flex items-center gap-3"><PieIcon className="text-primary" /> {ar ? 'توزيع الأقسام' : 'Category Distribution'}</h3>
            <RangeFilter value={catSpec} onChange={setCatSpec} language={language} label={ar ? 'فلتر الأقسام' : 'Categories filter'} />
          </div>
          {categoryDistributionData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-secondary/60 text-xs font-black py-10">{ar ? 'لا توجد بيانات في هذه الفترة' : 'No data in this period'}</div>
          ) : (
            <div className="flex flex-col items-center">
              <div className="relative w-40 h-40 mb-4 flex items-center justify-center shrink-0">
                <svg viewBox="0 0 36 36" className="w-full h-full transform -rotate-90">
                  {categoryDistributionData.map((item, i) => {
                    const offset = categoryDistributionData.slice(0, i).reduce((sum, it) => sum + it.percentage, 0);
                    return (
                      <circle key={item.name + i} cx="18" cy="18" r="15.9" fill="none" stroke={item.color} strokeWidth="3.5" strokeDasharray={`${item.percentage} 100`} strokeDashoffset={-offset} className="transition-all duration-1000" />
                    );
                  })}
                </svg>
                <div className="absolute flex flex-col items-center">
                  <span className="text-xl font-black text-textPrimary">{categoryDistributionData[0].percentage}%</span>
                  <span className="text-xs font-black text-secondary uppercase tracking-tighter truncate max-w-[60px]">{categoryDistributionData[0].name}</span>
                </div>
              </div>
              <div className="w-full space-y-2 max-h-[140px] overflow-y-auto no-scrollbar">
                {categoryDistributionData.map((item, idx) => (
                  <div key={idx} className="flex justify-between items-center text-xs font-bold bg-background/40 p-2.5 rounded-xl border border-cardAccent">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                      <span className="text-textPrimary font-black truncate">{item.name}</span>
                    </div>
                    <span className="font-black text-primary">{item.percentage}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* الأصناف الأكثر طلباً */}
        <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
          <div className="flex flex-col gap-3 mb-4">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-black text-textPrimary flex items-center gap-3"><Trophy className="text-yellow-500" /> {ar ? 'الأصناف الأكثر طلباً' : 'Top Selling Items'}</h3>
              <BarChart3 size={18} className="text-secondary opacity-30" />
            </div>
            <RangeFilter value={prodSpec} onChange={setProdSpec} language={language} label={ar ? 'فلتر الأصناف' : 'Items filter'} />
          </div>
          <div className="space-y-4">
            {topProductsData.length === 0 ? (
              <p className="text-center py-10 text-secondary text-xs italic font-bold">{ar ? 'لا توجد عمليات بيع في هذه الفترة' : 'No sales in this period'}</p>
            ) : topProductsData.map((prod, idx) => (
              <div key={prod.id} className="space-y-2">
                <div className="flex justify-between items-end">
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-black text-secondary bg-background w-6 h-6 flex items-center justify-center rounded-lg border border-cardAccent">#{idx + 1}</span>
                    <span className="text-sm font-black text-textPrimary">{prod.name}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-black text-textPrimary">{prod.qty} <span className="text-xs text-secondary font-bold">{ar ? 'طلب' : 'orders'}</span></span>
                  </div>
                </div>
                <div className="h-2 w-full bg-background rounded-full overflow-hidden border border-cardAccent">
                  <div className="h-full bg-gradient-to-l from-primary to-primary/40 rounded-full transition-all duration-1000 ease-out" style={{ width: `${prod.percentage}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* تنبيهات النواقص + طرق الدفع */}
        <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm space-y-4">
          <div className="flex flex-col gap-3">
            <h3 className="text-lg font-black text-textPrimary flex items-center gap-3"><Banknote className="text-accentGreen" /> {ar ? 'طرق الدفع' : 'Payment Methods'}</h3>
            <RangeFilter value={paySpec} onChange={setPaySpec} language={language} label={ar ? 'فلتر طرق الدفع' : 'Payments filter'} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {([['cash', ar ? 'نقدي' : 'Cash', Banknote, split.cashMinor], ['card', ar ? 'بطاقة' : 'Card', CreditCard, split.cardMinor], ['credit', ar ? 'آجل' : 'Credit', Wallet, split.creditMinor]] as const).map(([k, label, Ico, v]) => (
              <div key={k} className="bg-background/50 p-3 rounded-2xl border border-cardAccent flex items-center gap-3">
                <Ico size={18} className="text-primary shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs text-secondary font-black">{label}</p>
                  <p className="text-sm font-black text-textPrimary truncate">{money(v)}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-cardAccent space-y-3">
            <h3 className="text-base font-black text-textPrimary flex items-center gap-3"><Package className="text-red-500" /> {ar ? 'حالة المخزون (تحذيرات)' : 'Inventory Status (Alerts)'}</h3>
            {shortageSummary.items.slice(0, 4).map(({ item, quantity, minStock }) => (
              <div key={item.id} className="flex justify-between items-center p-3 bg-background/50 rounded-2xl border border-red-500/10 hover:border-red-500/30 transition-all">
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]"></div>
                  <span className="text-sm font-black text-textPrimary">{language === 'ar' ? item.nameAr : item.nameEn}</span>
                </div>
                <div className="text-left">
                  <p className="text-xs font-black text-red-500">{ar ? 'المتبقي:' : 'Remaining:'} {quantity} {item.unit}</p>
                  <p className="text-xs text-secondary font-bold">{ar ? 'حد الأمان:' : 'Min Level:'} {minStock}</p>
                </div>
              </div>
            ))}
            {inventory.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-6 text-secondary">
                <Package size={36} className="mb-2 opacity-40" />
                <p className="text-xs font-black">{ar ? 'لم تتم إضافة أصناف بعد' : 'No items added yet'}</p>
              </div>
            ) : lowStockItems === 0 && (
              <div className="flex flex-col items-center justify-center py-6 opacity-60">
                <CheckCircle2 size={36} className="text-accentGreen mb-2" />
                <p className="text-xs font-black text-textPrimary">{ar ? 'المخزون في حالة ممتازة' : 'Inventory is in great shape'}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* آخر العمليات (حسب فلتر المؤشرات) */}
      <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
        <h3 className="text-lg font-black text-textPrimary mb-4 flex items-center gap-3"><CheckCircle2 className="text-accentGreen" /> {ar ? 'سجل العمليات الأخيرة' : 'Recent Operations'}</h3>
        {kpiOrders.length === 0 && (
          <p className="text-center py-8 text-secondary text-xs font-bold">{ar ? 'لا توجد عمليات في هذه الفترة' : 'No operations in this period'}</p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {kpiOrders.slice(0, 3).map(order => (
            <div key={order.id} className="flex justify-between items-center p-3 bg-background/50 rounded-2xl border border-cardAccent group hover:border-primary/20 transition-all">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary group-hover:bg-primary group-hover:text-background transition-all">
                  <ShoppingBag size={18} />
                </div>
                <div>
                  <p className="text-xs font-black text-secondary">{ar ? 'فاتورة' : 'Invoice'} #{order.id.slice(-4)}</p>
                  <p className="text-xs font-black text-textPrimary">{new Date(order.createdAt).toLocaleString(locale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                </div>
              </div>
              <div className="text-left">
                <p className="text-sm font-black text-accentGreen">{money(orderNetMinor(order))}</p>
                <span className="text-xs px-2 py-0.5 bg-accentGreen/10 text-accentGreen rounded-md font-black">{t(order.paymentMethod as any)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;

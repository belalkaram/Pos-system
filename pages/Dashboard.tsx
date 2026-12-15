
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useData } from '../context/DataContext';
import { useLedger } from '../services/useLedger';
import { incomeStatement } from '../services/accounting/reports';
import { useLanguage } from '../context/LanguageContext';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Order } from '../types';
import { fromMinor, toMinor } from '../services/money';
import { 
  TrendingUp, ShoppingBag, AlertTriangle, DollarSign, 
  PieChart as PieIcon, Zap, Package, CheckCircle2,
  Trophy, ArrowUpRight, BarChart3, Circle, X, Banknote, CreditCard, Wallet
} from 'lucide-react';

const localDateKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const orderNetTotal = (o: Order): number => {
  const refunded = (o as Order & { refunded?: { total?: number } }).refunded?.total ?? 0;
  return Math.max(0, fromMinor(toMinor(o.total) - toMinor(refunded)));
};

const netOrderItemQty = (order: Order, item: Order['items'][number], usedReturned: Record<string, number>): number => {
  const returnedMap = (order as Order & { returnedQty?: Record<string, number> }).returnedQty;
  if (!returnedMap || !returnedMap[item.id]) return item.quantity;
  const alreadyDeducted = usedReturned[item.id] ?? 0;
  const remainingReturn = Math.max(0, returnedMap[item.id] - alreadyDeducted);
  const deductedHere = Math.min(item.quantity, remainingReturn);
  usedReturned[item.id] = alreadyDeducted + deductedHere;
  return Math.max(0, item.quantity - deductedHere);
};

// Palette mapping for consistent visualization
const CHART_COLORS = ['#FF9F43', '#00CFDE', '#28C76F', '#EA5455', '#7367F0', '#F1C40F'];

const StatCard = ({ title, value, icon: Icon, colorClass, subtitle }: any) => (
  <div className="bg-surface p-4 rounded-3xl border border-cardAccent relative overflow-hidden group shadow-sm hover:shadow-md transition-all duration-300">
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
    <div className={`absolute -bottom-4 -left-4 w-14 h-14 rounded-full blur-2xl opacity-[0.05] ${colorClass.replace('text-', 'bg-')}`} />
  </div>
);

type Timeframe = 'all' | 'today' | 'month';
const CHECKLIST_KEY = 'dashboardSetupChecklistDismissed';

const Dashboard: React.FC = () => {
  const { orders, inventory, settings, categories, warehouses, activeShift } = useData();
  const { t, language } = useLanguage();
  const ar = language === 'ar';
  const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
  const ledger = useLedger();
  const [timeframe, setTimeframe] = useState<Timeframe>('all');
  const [checklistDismissed, setChecklistDismissed] = useState<boolean>(() => {
    try { return localStorage.getItem(CHECKLIST_KEY) === '1'; } catch { return false; }
  });
  const dismissChecklist = () => {
    try { localStorage.setItem(CHECKLIST_KEY, '1'); } catch { /* ignore */ }
    setChecklistDismissed(true);
  };

  const range = useMemo(() => {
    const now = new Date();
    if (timeframe === 'today') { const k = localDateKey(now); return { from: k, to: k }; }
    if (timeframe === 'month') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from: localDateKey(first), to: localDateKey(now) };
    }
    return {} as { from?: string; to?: string };
  }, [timeframe]);

  const activeOrders = useMemo(() => orders.filter(o => {
    if (o.status === 'cancelled') return false;
    if (!range.from) return true;
    const d = new Date(o.createdAt);
    const key = isNaN(d.getTime()) ? String(o.createdAt || '').slice(0, 10) : localDateKey(d);
    return key >= range.from && key <= (range.to as string);
  }), [orders, range]);

  const netProfit = useMemo(() => incomeStatement(ledger.accounts, ledger.entries, range).netIncome, [ledger, range]);

  const paymentSplit = useMemo(() => {
    let cash = 0, card = 0, credit = 0;
    for (const o of activeOrders) {
      const net = toMinor(orderNetTotal(o));
      if (o.paymentMethod === 'cash') cash += net;
      else if (o.paymentMethod === 'card') card += net;
      else if (o.paymentMethod === 'credit') credit += net;
      else if (o.paymentMethod === 'split' && o.splitPayment) {
        const c = toMinor(o.splitPayment.cash || 0);
        const k = toMinor(o.splitPayment.card || 0);
        cash += Math.min(c, net);
        card += Math.max(0, Math.min(k, net - Math.min(c, net)));
      } else cash += net;
    }
    return { cash: fromMinor(cash), card: fromMinor(card), credit: fromMinor(credit) };
  }, [activeOrders]);

  const setupSteps = useMemo(() => [
    { id: 'settings', done: !!(settings.restaurantNameAr || '').trim() && !!(settings.taxId || '').trim(), labelAr: 'إعداد بيانات المنشأة والضريبة', labelEn: 'Configure business & tax settings', to: '/settings/system' },
    { id: 'warehouses', done: warehouses.length > 0, labelAr: 'إضافة المخازن', labelEn: 'Set up warehouses', to: '/basic-data/branches' },
    { id: 'items', done: categories.length > 0 && inventory.length > 0, labelAr: 'إضافة الأقسام والأصناف', labelEn: 'Add categories & items', to: '/basic-data/categories' },
    { id: 'shift', done: !!activeShift || orders.some(o => !!o.shiftId), labelAr: 'فتح وردية', labelEn: 'Open a shift', to: '/pos/shifts' },
    { id: 'sale', done: orders.length > 0, labelAr: 'إجراء أول عملية بيع', labelEn: 'Make the first sale', to: '/pos' },
  ], [settings, warehouses, categories, inventory, activeShift, orders]);
  const setupDone = setupSteps.filter(s => s.done).length;
  const showChecklist = !checklistDismissed && inventory.length === 0 && setupDone < setupSteps.length;
  const totalSales = useMemo(
    () => fromMinor(activeOrders.reduce((sum: number, o: Order) => sum + toMinor(orderNetTotal(o)), 0)),
    [activeOrders]
  );
  const ordersCount = activeOrders.length;
  
  const lowStockItems = useMemo(() => inventory.filter(i => {
    const totalQty = Object.values(i.warehouseQuantities || {}).reduce((a: number, b: number) => a + b, 0);
    return totalQty <= i.minLevel;
  }).length, [inventory]);

  const salesData = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      return { dateObj: d, key: localDateKey(d) };
    });

    const totalsByDay = new Map<string, number>();
    for (const o of activeOrders) {
      const parsed = new Date(o.createdAt);
      const key = isNaN(parsed.getTime()) ? String(o.createdAt || '').slice(0, 10) : localDateKey(parsed);
      totalsByDay.set(key, (totalsByDay.get(key) ?? 0) + toMinor(orderNetTotal(o)));
    }

    return days.map(({ dateObj, key }) => ({
      name: dateObj.toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US', { weekday: 'short' }),
      total: fromMinor(totalsByDay.get(key) ?? 0),
    }));
  }, [activeOrders, language]);

  // تحليل توزيع الأقسام
  const categoryDistribution = useMemo(() => {
    if (activeOrders.length === 0) return [];
    const stats: Record<string, number> = {};
    let grandTotal = 0;

    activeOrders.forEach(order => {
      const usedReturned: Record<string, number> = {};
      const hasReturnedQty = !!(order as Order & { returnedQty?: Record<string, number> }).returnedQty;
      const refundScale = !hasReturnedQty && order.total > 0 ? orderNetTotal(order) / order.total : 1;
      order.items.forEach(item => {
        const netQty = netOrderItemQty(order, item, usedReturned);
        if (netQty <= 0) return;
        const cat = categories.find(c => c.id === item.categoryId);
        const catName = cat ? (language === 'ar' ? cat.nameAr : cat.nameEn) : (language === 'ar' ? 'أخرى' : 'Other');
        const itemTotal = item.totalItemPrice * netQty * refundScale;
        stats[catName] = (stats[catName] || 0) + itemTotal;
        grandTotal += itemTotal;
      });
    });

    return Object.entries(stats)
      .map(([name, value], idx) => ({
        name,
        value,
        percentage: grandTotal > 0 ? Math.round((value / grandTotal) * 100) : 0,
        color: CHART_COLORS[idx % CHART_COLORS.length]
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [activeOrders, categories, language]);

  // تحليل الأصناف الأكثر مبيعاً (Top Selling Products)
  const topProducts = useMemo(() => {
    if (activeOrders.length === 0) return [];
    const productStats: Record<string, { name: string, qty: number, revenue: number }> = {};
    
    activeOrders.forEach(order => {
        const usedReturned: Record<string, number> = {};
        const hasReturnedQty = !!(order as Order & { returnedQty?: Record<string, number> }).returnedQty;
        const refundScale = !hasReturnedQty && order.total > 0 ? orderNetTotal(order) / order.total : 1;
        order.items.forEach(item => {
            const netQty = netOrderItemQty(order, item, usedReturned);
            if (netQty <= 0) return;
            const key = item.id;
            if (!productStats[key]) {
                productStats[key] = { 
                    name: language === 'ar' ? item.nameAr : item.nameEn, 
                    qty: 0, 
                    revenue: 0 
                };
            }
            productStats[key].qty += netQty;
            productStats[key].revenue += item.totalItemPrice * netQty * refundScale;
        });
    });

    const sorted = Object.values(productStats).sort((a, b) => b.qty - a.qty).slice(0, 5);
    const maxQty = sorted[0]?.qty || 1;
    
    return sorted.map(p => ({ ...p, percentage: Math.round((p.qty / maxQty) * 100) }));
  }, [activeOrders, language]);

  return (
    <div className="space-y-4 pb-6 animate-in fade-in duration-700 font-cairo">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="text-xl sm:text-xl font-black text-textPrimary">{t('dashboard')}</h2>
          <p className="text-secondary text-xs mt-1 font-bold">{ar ? 'تحليلات الأداء المالي والعمليات المباشرة' : 'Financial performance & live operations'}</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex bg-surface border border-cardAccent rounded-2xl p-1" role="group">
            {([['all', 'الكل', 'All'], ['today', 'اليوم', 'Today'], ['month', 'هذا الشهر', 'This Month']] as [Timeframe, string, string][]).map(([k, a, e]) => (
              <button key={k} onClick={() => setTimeframe(k)} className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${timeframe === k ? 'bg-primary text-background' : 'text-secondary hover:text-textPrimary'}`}>{ar ? a : e}</button>
            ))}
          </div>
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

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard title={t('totalSales')} value={`${totalSales.toLocaleString()} ${currency}`} icon={DollarSign} colorClass="text-accentGreen" subtitle={ar ? 'إجمالي الدخل' : 'Total revenue'} />
        <StatCard title={ar ? 'صافي الربح' : 'Net Profit'} value={`${netProfit.toLocaleString()} ${currency}`} icon={Wallet} colorClass={netProfit >= 0 ? 'text-accentGreen' : 'text-red-500'} subtitle={ar ? 'من دفتر الأستاذ' : 'From the ledger'} />
        <StatCard title={t('totalOrders')} value={ordersCount} icon={ShoppingBag} colorClass="text-primary" subtitle={ar ? 'عدد الفواتير' : 'Invoices count'} />
        <StatCard title={t('lowStock')} value={lowStockItems} icon={AlertTriangle} colorClass="text-red-500" subtitle={ar ? 'أصناف النواقص' : 'Low stock items'} />
        <StatCard title={ar ? 'متوسط الفاتورة' : 'Avg. Invoice'} value={`${ordersCount > 0 ? (totalSales / ordersCount).toFixed(1) : '0'} ${currency}`} icon={TrendingUp} colorClass="text-accentBlue" subtitle={ar ? 'معدل صرف العميل' : 'Customer avg. spend'} />
      </div>

      <div className="grid grid-cols-3 gap-3">
        {([['cash', ar ? 'نقدي' : 'Cash', Banknote, paymentSplit.cash], ['card', ar ? 'بطاقة' : 'Card', CreditCard, paymentSplit.card], ['credit', ar ? 'آجل' : 'Credit', Wallet, paymentSplit.credit]] as const).map(([k, label, Ico, v]) => (
          <div key={k} className="bg-surface p-3 rounded-2xl border border-cardAccent flex items-center gap-3">
            <Ico size={18} className="text-primary shrink-0" />
            <div className="min-w-0">
              <p className="text-xs text-secondary font-black">{label}</p>
              <p className="text-sm font-black text-textPrimary truncate">{v.toLocaleString()} {currency}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* شارت المبيعات الرئيسي */}
        <div className="lg:col-span-8 bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-lg font-black text-textPrimary flex items-center gap-3"><TrendingUp className="text-primary" /> {ar ? 'مبيعات آخر ٧ أيام' : 'Last 7 Days Sales'}</h3>
          </div>
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={salesData}>
                <defs>
                  <linearGradient id="colorTotal" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ff9f43" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#ff9f43" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.2)" vertical={false} />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--color-secondary, #8a8a8a)', fontSize: 10, fontWeight: 'bold' }} />
                <YAxis hide />
                <Tooltip contentStyle={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-card-accent, rgba(128,128,128,0.3))', borderRadius: '16px', color: 'var(--color-text-primary)', fontSize: '12px' }} />
                <Area type="monotone" dataKey="total" stroke="#ff9f43" fillOpacity={1} fill="url(#colorTotal)" strokeWidth={4} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* توزيع الأقسام مبيعاً */}
        <div className="lg:col-span-4 bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
          <h3 className="text-lg font-black text-textPrimary mb-4 flex items-center gap-3"><PieIcon className="text-primary" /> {ar ? 'توزيع الأقسام' : 'Category Distribution'}</h3>
          {categoryDistribution.length === 0 ? (
            <div className="h-full flex items-center justify-center text-secondary/30 text-xs font-black py-10">{ar ? 'لا توجد بيانات' : 'No data available'}</div>
          ) : (
            <div className="flex flex-col items-center">
                <div className="relative w-40 h-40 mb-4 flex items-center justify-center shrink-0">
                    <svg viewBox="0 0 36 36" className="w-full h-full transform -rotate-90">
                      {categoryDistribution.reduce((acc: any, item: any, i: number) => {
                          const strokeDash = (item.percentage * 100) / 100;
                          const offset = categoryDistribution.slice(0, i).reduce((sum, it) => sum + it.percentage, 0);
                          acc.push(
                            <circle key={i} cx="18" cy="18" r="15.9" fill="none" stroke={item.color} strokeWidth="3.5" strokeDasharray={`${strokeDash} 100`} strokeDashoffset={-offset} className="transition-all duration-1000" />
                          );
                          return acc;
                      }, [])}
                    </svg>
                    <div className="absolute flex flex-col items-center">
                        <span className="text-xl font-black text-textPrimary">{categoryDistribution[0].percentage}%</span>
                        <span className="text-xs font-black text-secondary uppercase tracking-tighter truncate max-w-[60px]">{categoryDistribution[0].name}</span>
                    </div>
                </div>
                <div className="w-full space-y-2 max-h-[140px] overflow-y-auto no-scrollbar">
                    {categoryDistribution.map((item, idx) => (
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
        {/* الأصناف الأكثر مبيعاً - تصميم جديد بالكامل */}
        <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
           <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-black text-textPrimary flex items-center gap-3"><Trophy className="text-yellow-500" /> {ar ? 'الأصناف الأكثر طلباً' : 'Top Selling Items'}</h3>
              <BarChart3 size={18} className="text-secondary opacity-30" />
           </div>
           
           <div className="space-y-4">
              {topProducts.length === 0 ? (
                  <p className="text-center py-10 text-secondary text-xs italic font-bold">{ar ? 'لا توجد عمليات بيع مسجلة' : 'No recorded sales yet'}</p>
              ) : topProducts.map((prod, idx) => (
                  <div key={idx} className="space-y-2">
                      <div className="flex justify-between items-end">
                          <div className="flex items-center gap-3">
                              <span className="text-xs font-black text-secondary bg-background w-6 h-6 flex items-center justify-center rounded-lg border border-cardAccent">#{idx+1}</span>
                              <span className="text-sm font-black text-textPrimary">{prod.name}</span>
                          </div>
                          <div className="text-right">
                              <span className="text-xs font-black text-textPrimary">{prod.qty} <span className="text-xs text-secondary font-bold">{ar ? 'طلب' : 'orders'}</span></span>
                          </div>
                      </div>
                      <div className="h-2 w-full bg-background rounded-full overflow-hidden border border-cardAccent">
                          <div 
                            className="h-full bg-gradient-to-l from-primary to-primary/40 rounded-full transition-all duration-1000 ease-out" 
                            style={{ width: `${prod.percentage}%` }}
                          />
                      </div>
                  </div>
              ))}
           </div>
        </div>

        {/* تنبيهات النواقص السريعة */}
        <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
           <h3 className="text-lg font-black text-textPrimary mb-4 flex items-center gap-3"><Package className="text-red-500" /> {ar ? 'حالة المخزون (تحذيرات)' : 'Inventory Status (Alerts)'}</h3>
           <div className="space-y-3">
              {inventory.filter(i => Object.values(i.warehouseQuantities || {}).reduce((a: number, b: number) => a + b, 0) <= i.minLevel).slice(0, 4).map(item => (
                <div key={item.id} className="flex justify-between items-center p-4 bg-background/50 rounded-2xl border border-red-500/10 hover:border-red-500/30 transition-all">
                   <div className="flex items-center gap-3">
                      <div className="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]"></div>
                      <span className="text-sm font-black text-textPrimary">{language === 'ar' ? item.nameAr : item.nameEn}</span>
                   </div>
                   <div className="text-left">
                       <p className="text-xs font-black text-red-500">{ar ? 'المتبقي:' : 'Remaining:'} {Object.values(item.warehouseQuantities || {}).reduce((a: number, b: number) => a + b, 0)} {item.unit}</p>
                       <p className="text-xs text-secondary font-bold">{ar ? 'حد الأمان:' : 'Min Level:'} {item.minLevel}</p>
                   </div>
                </div>
              ))}
              {inventory.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-secondary">
                    <Package size={40} className="mb-2 opacity-40" />
                    <p className="text-xs font-black">{ar ? 'لم تتم إضافة أصناف بعد' : 'No items added yet'}</p>
                </div>
              ) : lowStockItems === 0 && (
                <div className="flex flex-col items-center justify-center py-10 opacity-60">
                    <CheckCircle2 size={40} className="text-accentGreen mb-2" />
                    <p className="text-xs font-black text-textPrimary">{ar ? 'المخزون في حالة ممتازة' : 'Inventory is in great shape'}</p>
                </div>
              )}
           </div>
        </div>
      </div>

      {/* آخر العمليات المالية */}
      <div className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-sm">
           <h3 className="text-lg font-black text-textPrimary mb-4 flex items-center gap-3"><CheckCircle2 className="text-accentGreen" /> {ar ? 'سجل العمليات الأخيرة' : 'Recent Operations'}</h3>
           {activeOrders.length === 0 && (
             <p className="text-center py-8 text-secondary text-xs font-bold">{ar ? 'لا توجد عمليات حديثة' : 'No recent operations'}</p>
           )}
           <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {activeOrders.slice(0, 3).map(order => (
                <div key={order.id} className="flex justify-between items-center p-3 bg-background/50 rounded-2xl border border-cardAccent group hover:border-primary/20 transition-all">
                   <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary group-hover:bg-primary group-hover:text-background transition-all">
                         <ShoppingBag size={18} />
                      </div>
                      <div>
                         <p className="text-xs font-black text-secondary">{ar ? 'فاتورة' : 'Invoice'} #{order.id.slice(-4)}</p>
                         <p className="text-xs font-black text-textPrimary">{new Date(order.createdAt).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</p>
                      </div>
                   </div>
                   <div className="text-left">
                       <p className="text-sm font-black text-accentGreen">{orderNetTotal(order).toLocaleString()} {currency}</p>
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


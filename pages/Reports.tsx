import React, { useState, useMemo } from 'react';
import { usePermissions } from '../security/usePermissions';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useLedger } from '../services/useLedger';
import { incomeStatement, vatReturnReport, cashFlowStatement, partyAgingReport, AgingDoc } from '../services/accounting/reports';
import { fromMinor, toMinor } from '../services/money';
import {
  FileText, TrendingDown, DollarSign, Truck, Landmark,
  ArrowRightLeft, Package, Calendar,
  XCircle, Printer, Download, Eye, TrendingUp, Zap
} from 'lucide-react';
import { Order, Purchase, TreasuryTransaction, InventoryItem } from '../types';
import { printTable, printFinancialReport } from '../utils/printService';
import { DateInput } from '../components/ui/fields';
import { AR_GREGORIAN_LOCALE } from '../utils/dateFormat';

type OrderWithRefund = Order & {
  refunded?: { total?: number };
  returnedQty?: Record<string, number>;
};

type PurchaseWithStatus = Purchase & {
  status?: 'active' | 'cancelled';
  refunded?: number;
};

const netOrderTotal = (o: OrderWithRefund): number =>
  fromMinor(Math.max(0, toMinor(o.total || 0) - toMinor(o.refunded?.total ?? 0)));

const netOrderQty = (o: OrderWithRefund): number =>
  (o.items || []).reduce((iq, i) => iq + Math.max(0, i.quantity - (o.returnedQty?.[i.id] ?? 0)), 0);

export const resolveReportTitle = (name: string | undefined, ar: boolean): string =>
  name || (ar ? 'تقرير' : 'Report');

const netPurchaseTotal = (p: PurchaseWithStatus): number =>
  fromMinor(Math.max(0, toMinor(p.totalAmount || 0) - toMinor(p.refunded ?? 0)));

const Reports: React.FC = () => {
    const { can: allowed } = usePermissions();
  const { orders, purchases, treasury, inventory, settings, customers, suppliers } = useData();
  const { t, language } = useLanguage();
  const ledger = useLedger();

  const [dateRange, setDateRange] = useState({
    start: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0],
    end: new Date().toISOString().split('T')[0]
  });

  const [selectedReport, setSelectedReport] = useState<string | null>(null);
  const [isViewOpen, setIsViewOpen] = useState(false);

  const currency = language === 'ar' ? settings.currencyAr : settings.currencyEn;
  const dateLocale = language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US';
  const ar = language === 'ar';

  const pnl = useMemo(
    () => incomeStatement(ledger.accounts, ledger.entries, { from: dateRange.start, to: dateRange.end }),
    [ledger.accounts, ledger.entries, dateRange.start, dateRange.end]
  );

  const vat = useMemo(
    () => vatReturnReport(ledger.entries, { from: dateRange.start, to: dateRange.end }),
    [ledger.entries, dateRange.start, dateRange.end]
  );
  const cash = useMemo(
    () => cashFlowStatement(ledger.accounts, ledger.entries, { from: dateRange.start, to: dateRange.end }),
    [ledger.accounts, ledger.entries, dateRange.start, dateRange.end]
  );
  const arAging = useMemo(() => {
    const docs: AgingDoc[] = (orders as OrderWithRefund[]).map(o => ({
      id: o.id, partyId: o.customerId, date: o.createdAt, total: o.total || 0,
      refunded: o.refunded?.total ?? 0, status: o.status, paymentMethod: o.paymentMethod,
    }));
    return partyAgingReport(docs, (customers || []).map(c => ({ id: c.id, name: c.name, balance: c.balance || 0 })), dateRange.end);
  }, [orders, customers, dateRange.end]);
  const apAging = useMemo(() => {
    const docs: AgingDoc[] = (purchases as PurchaseWithStatus[]).map(p => ({
      id: p.id, partyId: p.supplierId, date: p.date, dueDate: p.dueDate, total: p.totalAmount || 0,
      refunded: p.refunded ?? 0, status: p.status, paymentMethod: p.paymentMethod,
    }));
    return partyAgingReport(docs, (suppliers || []).map(s => ({ id: s.id, name: s.name, balance: s.balance || 0 })), dateRange.end);
  }, [purchases, suppliers, dateRange.end]);
  const extra = { vat, cash, arAging, apAging };

  // دوال تحديد الفترات السريعة
  const setQuickRange = (range: 'today' | 'week' | 'month' | 'year') => {
    const end = new Date().toISOString().split('T')[0];
    let start = new Date();

    if (range === 'today') {
      start = new Date();
    } else if (range === 'week') {
      start.setDate(start.getDate() - 7);
    } else if (range === 'month') {
      start = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    } else if (range === 'year') {
      start = new Date(new Date().getFullYear(), 0, 1);
    }

    setDateRange({ start: start.toISOString().split('T')[0], end });
  };

  const filterByDate = <T extends Record<string, any>>(items: T[], dateField: string = 'createdAt'): T[] => {
    return items.filter(item => {
      const itemDate = String(item[dateField] || '').split('T')[0];
      return itemDate >= dateRange.start && itemDate <= dateRange.end;
    });
  };

  const activeOrders = useMemo(
    () => (orders as OrderWithRefund[]).filter(o => o.status !== 'cancelled'),
    [orders]
  );

  const activePurchases = useMemo(
    () => (purchases as PurchaseWithStatus[]).filter(p => p.status !== 'cancelled'),
    [purchases]
  );

  const reportTypes = [
    { id: 'sales', name: t('totalSales'), icon: FileText, color: 'text-primary', bg: 'bg-primary/10', desc: ar ? 'تقرير مفصل لعمليات البيع والتحصيل.' : 'Detailed report of sales and collections.' },
    { id: 'purchases', name: t('purchasesReport'), icon: Truck, color: 'text-accentBlue', bg: 'bg-accentBlue/10', desc: ar ? 'تتبع المشتريات من الموردين وتكاليف التوريد.' : 'Track supplier purchases and supply costs.' },
    { id: 'treasury', name: t('treasuryReport'), icon: Landmark, color: 'text-accentGreen', bg: 'bg-accentGreen/10', desc: ar ? 'سجل حركات الخزينة الواردة والصادرة.' : 'Log of incoming and outgoing treasury movements.' },
    { id: 'profit_loss', name: t('profitAndLoss'), icon: DollarSign, color: 'text-purple-500', bg: 'bg-purple-500/10', desc: ar ? 'تحليل الأداء المالي وصافي الأرباح.' : 'Financial performance and net profit analysis.' },
    { id: 'inventory', name: t('inventory'), icon: Package, color: 'text-orange-400', bg: 'bg-orange-400/10', desc: ar ? 'جرد المخزون الحالي وقيمته المالية.' : 'Current inventory count and financial valuation.' },
    { id: 'expenses', name: t('expensesReport'), icon: TrendingDown, color: 'text-red-500', bg: 'bg-red-500/10', desc: ar ? 'تحليل المصروفات الإدارية والتشغيلية.' : 'Administrative and operating expenses analysis.' },
    { id: 'vat_return', name: language === 'ar' ? 'إقرار ضريبة القيمة المضافة' : 'VAT Return', icon: FileText, color: 'text-accentBlue', bg: 'bg-accentBlue/10', desc: language === 'ar' ? 'ملخص المبيعات الخاضعة والضريبة المستحقة للفترة.' : 'Taxable sales, input/output VAT and net payable.' },
    { id: 'cash_flow', name: language === 'ar' ? 'قائمة التدفقات النقدية' : 'Cash Flow Statement', icon: Landmark, color: 'text-accentGreen', bg: 'bg-accentGreen/10', desc: language === 'ar' ? 'حركة النقدية والبنوك: تشغيلية واستثمارية وتمويلية.' : 'Cash & bank movement: operating, investing, financing.' },
    { id: 'aging', name: language === 'ar' ? 'أعمار الديون (عملاء وموردون)' : 'Aging (Customers & Suppliers)', icon: Calendar, color: 'text-orange-400', bg: 'bg-orange-400/10', desc: language === 'ar' ? 'تحليل أعمار الذمم المدينة والدائنة حتى تاريخ نهاية الفترة.' : 'Receivables and payables aging as of period end.' },
  ];

  const exportToCSV = (data: any[], filename: string) => {
    if (data.length === 0) return;
    const headers = Object.keys(data[0]).join(',');
    const rows = data.map(obj => Object.values(obj).map(val => `"${val}"`).join(',')).join('\n');
    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + headers + '\n' + rows;
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `${filename}_${dateRange.start}_${dateRange.end}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenReport = (id: string) => {
    setSelectedReport(id);
    setIsViewOpen(true);
  };

  // طباعة التقرير بشكل صحيح
  const handlePrintReport = () => {
    if (!selectedReport) return;

    const filteredOrders = filterByDate(activeOrders, 'createdAt');
    const filteredPurchases = filterByDate(activePurchases, 'date');
    const filteredTreasury = filterByDate(treasury, 'date');

    const reportName = resolveReportTitle(reportTypes.find(r => r.id === selectedReport)?.name, ar);
    const periodSubtitle = ar ? `الفترة: ${dateRange.start} - ${dateRange.end}` : `Period: ${dateRange.start} - ${dateRange.end}`;

    if (selectedReport === 'sales') {
      const totalNetSales = fromMinor(filteredOrders.reduce((s, o) => s + toMinor(netOrderTotal(o)), 0));
      printTable({
        title: reportName,
        subtitle: periodSubtitle,
        settings,
        headers: ar ? ['رقم الطلب', 'التاريخ', 'النوع', 'الدفع', 'الصافي'] : ['Order #', 'Date', 'Type', 'Payment', 'Net'],
        rows: filteredOrders.map((o) => [
          `#${o.id}`,
          new Date(o.createdAt).toLocaleDateString(dateLocale),
          o.type === 'dine-in' ? ar ? 'داخلي' : 'Dine-in' : o.type === 'takeaway' ? ar ? 'تيك أواي' : 'Takeaway' : ar ? 'توصيل' : 'Delivery',
          o.paymentMethod === 'cash' ? ar ? 'نقدي' : 'Cash' : o.paymentMethod === 'card' ? ar ? 'بطاقة' : 'Card' : ar ? 'آجل' : 'Credit',
          `${netOrderTotal(o).toLocaleString(dateLocale)} ${currency}`
        ]),
        summary: [
          { label: ar ? 'عدد الطلبات' : 'Orders Count', value: filteredOrders.length },
          { label: ar ? 'صافي المبيعات' : 'Net Sales', value: `${totalNetSales.toLocaleString(dateLocale)} ${currency}` }
        ]
      });
    } else if (selectedReport === 'purchases') {
      const totalNetPurchases = fromMinor(filteredPurchases.reduce((s, p) => s + toMinor(netPurchaseTotal(p)), 0));
      printTable({
        title: reportName,
        subtitle: periodSubtitle,
        settings,
        headers: ar ? ['التاريخ', 'المورد', 'رقم الفاتورة', 'الصافي'] : ['Date', 'Supplier', 'Invoice #', 'Net'],
        rows: filteredPurchases.map((p) => [
          p.date,
          p.supplierName || '-',
          p.invoiceNumber || '-',
          `${netPurchaseTotal(p).toLocaleString(dateLocale)} ${currency}`
        ]),
        summary: [
          { label: ar ? 'عدد الفواتير' : 'Invoices Count', value: filteredPurchases.length },
          { label: ar ? 'صافي المشتريات' : 'Net Purchases', value: `${totalNetPurchases.toLocaleString(dateLocale)} ${currency}` }
        ]
      });
    } else if (selectedReport === 'treasury') {
      const income = filteredTreasury.filter((t: TreasuryTransaction) => t.type === 'income');
      const expense = filteredTreasury.filter((t: TreasuryTransaction) => t.type === 'expense');
      printTable({
        title: reportName,
        subtitle: periodSubtitle,
        settings,
        headers: ar ? ['التاريخ', 'النوع', 'البيان', 'المبلغ'] : ['Date', 'Type', 'Description', 'Amount'],
        rows: filteredTreasury.map((t: TreasuryTransaction) => [
          new Date(t.date).toLocaleDateString(dateLocale),
          t.type === 'income' ? ar ? 'إيداع' : 'Inflow' : ar ? 'صرف' : 'Outflow',
          t.description,
          `${t.amount.toLocaleString(dateLocale)} ${currency}`
        ]),
        summary: [
          { label: ar ? 'إجمالي المقبوضات' : 'Total Inflows', value: `${fromMinor(income.reduce((s, t) => s + toMinor(t.amount), 0)).toLocaleString(dateLocale)} ${currency}` },
          { label: ar ? 'إجمالي المدفوعات' : 'Total Outflows', value: `${fromMinor(expense.reduce((s, t) => s + toMinor(t.amount), 0)).toLocaleString(dateLocale)} ${currency}` }
        ]
      });
    } else if (selectedReport === 'inventory') {
      printTable({
        title: reportName,
        subtitle: new Date().toLocaleDateString(dateLocale),
        settings,
        headers: ar ? ['الصنف', 'الكمية', 'الوحدة', 'التكلفة', 'القيمة'] : ['Item', 'Qty', 'Unit', 'Cost', 'Value'],
        rows: inventory.map((item: InventoryItem) => {
          const qty = Object.values(item.warehouseQuantities).reduce((a: number, b: number) => a + b, 0);
          return [
            language === 'ar' ? item.nameAr : item.nameEn,
            qty,
            item.unit,
            item.costPerUnit,
            `${(qty * item.costPerUnit).toLocaleString(dateLocale)} ${currency}`
          ];
        }),
        summary: [
          { label: ar ? 'عدد الأصناف' : 'Items Count', value: inventory.length },
          {
            label: ar ? 'إجمالي قيمة المخزون' : 'Total Inventory Value', value: `${inventory.reduce((s: number, item: InventoryItem) => {
              const qty = Object.values(item.warehouseQuantities).reduce((a: number, b: number) => a + b, 0);
              return s + (qty * item.costPerUnit);
            }, 0).toLocaleString(dateLocale)} ${currency}`
          }
        ]
      });
    } else if (selectedReport === 'expenses') {
      const expenses = filteredTreasury.filter((t: TreasuryTransaction) => t.type === 'expense');
      printTable({
        title: reportName,
        subtitle: periodSubtitle,
        settings,
        headers: ar ? ['التاريخ', 'البيان', 'المبلغ'] : ['Date', 'Description', 'Amount'],
        rows: expenses.map((e: TreasuryTransaction) => [
          new Date(e.date).toLocaleDateString(dateLocale),
          e.description,
          `${e.amount.toLocaleString(dateLocale)} ${currency}`
        ]),
        summary: [
          { label: ar ? 'إجمالي المصروفات' : 'Total Expenses', value: `${fromMinor(expenses.reduce((s, t) => s + toMinor(t.amount), 0)).toLocaleString(dateLocale)} ${currency}` }
        ]
      });
    } else if (selectedReport === 'vat_return') {
      printTable({
        title: reportName,
        subtitle: `${dateRange.start} - ${dateRange.end}`,
        settings,
        headers: ar ? ['البند', 'المبلغ'] : ['Item', 'Amount'],
        rows: [
          [ar ? 'المبيعات الخاضعة (صافي)' : 'Standard-rated sales (net)', vat.standardSalesNet],
          [ar ? 'مردودات المبيعات' : 'Sales returns', vat.salesReturnsNet],
          [ar ? 'صافي المبيعات الخاضعة' : 'Net taxable sales', vat.netTaxableSales],
          [ar ? 'ضريبة المخرجات' : 'Output VAT', vat.outputVat],
          [ar ? 'صافي المشتريات (تقديري)' : 'Purchases net (estimated)', vat.estimatedPurchasesNet],
          [ar ? 'ضريبة المدخلات' : 'Input VAT', vat.purchasesVatInput],
        ].map(([k, v]) => [k, `${Number(v).toLocaleString(dateLocale)} ${currency}`]),
        summary: [{ label: ar ? 'صافي الضريبة المستحقة' : 'Net VAT Payable', value: `${vat.netVatPayable.toLocaleString(dateLocale)} ${currency}` }]
      });
    } else if (selectedReport === 'cash_flow') {
      printTable({
        title: reportName,
        subtitle: `${dateRange.start} - ${dateRange.end}`,
        settings,
        headers: ar ? ['البند', 'المبلغ'] : ['Item', 'Amount'],
        rows: [
          [ar ? 'الرصيد الافتتاحي' : 'Opening cash', cash.openingCash],
          [ar ? 'التدفقات التشغيلية' : 'Operating cash flow', cash.operatingCash],
          [ar ? 'التدفقات الاستثمارية' : 'Investing cash flow', cash.investingCash],
          [ar ? 'التدفقات التمويلية' : 'Financing cash flow', cash.financingCash],
        ].map(([k, v]) => [k, `${Number(v).toLocaleString(dateLocale)} ${currency}`]),
        summary: [
          { label: ar ? 'صافي التغير النقدي' : 'Net cash change', value: `${cash.netCashChange.toLocaleString(dateLocale)} ${currency}` },
          { label: ar ? 'الرصيد الختامي' : 'Closing cash', value: `${cash.closingCash.toLocaleString(dateLocale)} ${currency}` }
        ]
      });
    } else if (selectedReport === 'aging') {
      const toRows = (side: string, r: typeof arAging) => r.rows.map(x => [side, x.partyName, x.current, x.days31_60, x.days61_90, x.over90, x.total]);
      printTable({
        title: reportName,
        subtitle: `${language === 'ar' ? 'حتى' : 'As of'} ${dateRange.end}`,
        settings,
        headers: ar ? ['النوع', 'الطرف', '0-30', '31-60', '61-90', '+90', 'الإجمالي'] : ['Type', 'Party', '0-30', '31-60', '61-90', '+90', 'Total'],
        rows: [...toRows(ar ? 'عميل' : 'Customer', arAging), ...toRows(ar ? 'مورد' : 'Supplier', apAging)],
        summary: [
          { label: ar ? 'إجمالي الذمم المدينة' : 'Total Receivables', value: `${arAging.totals.total.toLocaleString(dateLocale)} ${currency}` },
          { label: ar ? 'إجمالي الذمم الدائنة' : 'Total Payables', value: `${apAging.totals.total.toLocaleString(dateLocale)} ${currency}` }
        ]
      });
    } else if (selectedReport === 'profit_loss') {
      printFinancialReport({
        title: reportName,
        dateFrom: dateRange.start,
        dateTo: dateRange.end,
        income: pnl.revenue.length > 0
          ? pnl.revenue.map(l => ({ label: language === 'ar' ? l.nameAr : l.nameEn, value: l.amount }))
          : [{ label: language === 'ar' ? 'الإيرادات' : 'Revenue', value: 0 }],
        expenses: pnl.expenses.length > 0
          ? pnl.expenses.map(l => ({ label: language === 'ar' ? l.nameAr : l.nameEn, value: l.amount }))
          : [{ label: language === 'ar' ? 'المصروفات' : 'Expenses', value: 0 }],
        currency,
        settings
      });
    }
  };

  return (
    <div className="space-y-5 pb-6 font-cairo no-print animate-in fade-in duration-700">
      {/* Modern Filter Header */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 bg-surface/40 p-4 md:p-5 rounded-3xl border border-cardAccent backdrop-blur-md shadow-2xl relative overflow-hidden">
        <div className="relative z-10">
          <h2 className="text-2xl font-black text-textPrimary tracking-tight">{t('reports')}</h2>
          <p className="text-secondary text-sm mt-2 font-bold flex items-center gap-2">
            <Zap size={14} className="text-primary" /> {ar ? 'تحليلات ذكية لأداء منشأتك المالية' : 'Smart analytics for your business financial performance'}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-3 w-full xl:w-auto relative z-10">
          {/* Quick Range Selector */}
          <div className="flex bg-background/60 p-1.5 rounded-2xl border border-cardAccent w-full sm:w-auto">
            {[
              { id: 'today', label: ar ? 'اليوم' : 'Today' },
              { id: 'week', label: ar ? 'الأسبوع' : 'Week' },
              { id: 'month', label: ar ? 'الشهر' : 'Month' },
              { id: 'year', label: ar ? 'العام' : 'Year' }
            ].map((r) => (
              <button
                key={r.id}
                onClick={() => setQuickRange(r.id as any)}
                className="flex-1 sm:px-4 py-2 text-xs font-black text-secondary hover:text-textPrimary rounded-xl transition-all hover:bg-cardAccent/40 active:scale-95"
              >
                {r.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-4 bg-background/80 px-6 py-2.5 rounded-2xl border border-cardAccent shadow-inner group hover:border-primary/30 transition-all w-full sm:w-auto">
            <div className="flex flex-col">
              <span className="text-xs font-black text-primary uppercase mb-1">{ar ? 'من تاريخ' : 'From Date'}</span>
              <DateInput
                className="bg-transparent text-sm font-black text-textPrimary border-none outline-none focus:ring-0 p-0 cursor-pointer"
                value={dateRange.start}
                onChange={e => setDateRange({ ...dateRange, start: e.target.value })}
              />
            </div>
            <div className="h-8 w-px bg-cardAccent mx-2" />
            <div className="flex flex-col">
              <span className="text-xs font-black text-primary uppercase mb-1">{ar ? 'إلى تاريخ' : 'To Date'}</span>
              <DateInput
                className="bg-transparent text-sm font-black text-textPrimary border-none outline-none focus:ring-0 p-0 cursor-pointer"
                value={dateRange.end}
                onChange={e => setDateRange({ ...dateRange, end: e.target.value })}
              />
            </div>
            <Calendar size={20} className="text-secondary group-hover:text-primary transition-colors ml-4" />
          </div>
        </div>
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary/5 rounded-full blur-[100px] -mr-32 -mt-32" />
      </div>

      {/* Reports Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {reportTypes.map(report => (
          <div
            key={report.id}
            onClick={() => handleOpenReport(report.id)}
            className="bg-surface p-3 sm:p-5 rounded-3xl border border-cardAccent hover:border-primary/40 transition-all group cursor-pointer relative overflow-hidden active:scale-95 shadow-xl hover:shadow-primary/5"
          >
            <div className={`w-14 h-14 rounded-3xl ${report.bg} ${report.color} flex items-center justify-center mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-500 shadow-lg`}>
              <report.icon size={36} />
            </div>
            <h3 className="text-xl font-black text-textPrimary mb-3">{report.name}</h3>
            <p className="text-sm text-secondary font-bold leading-relaxed mb-4 opacity-80">{report.desc}</p>

            <div className="flex items-center justify-between pt-6 border-t border-cardAccent">
              <div className="flex items-center gap-3 text-primary text-xs font-black uppercase tracking-widest">
                {ar ? 'فتح التقرير' : 'Open Report'} <ArrowRightLeft size={16} className="rotate-180 group-hover:translate-x-1 transition-transform" />
              </div>
              <div className="p-3 bg-background rounded-2xl border border-cardAccent text-secondary opacity-40 group-hover:opacity-100 group-hover:text-primary transition-all">
                <Eye size={18} />
              </div>
            </div>

            <div className={`absolute -bottom-10 -right-10 w-40 h-40 rounded-full opacity-[0.03] blur-3xl ${report.color.replace('text', 'bg')} group-hover:opacity-[0.08] transition-opacity`} />
          </div>
        ))}
      </div>

      {/* Report Modal Viewer */}
      {isViewOpen && selectedReport && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 md:p-6">
          <div className="bg-surface w-full max-w-7xl h-full max-h-[92dvh] rounded-3xl border border-cardAccent shadow-[0_0_100px_rgba(0,0,0,0.5)] overflow-hidden flex flex-col animate-in zoom-in fade-in duration-500">
            {/* Modal Header */}
            <div className="p-3 sm:p-5 border-b border-cardAccent flex flex-col md:flex-row justify-between items-center gap-3 bg-background/30 backdrop-blur-md">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-primary/10 text-primary rounded-2xl shadow-inner">
                  {reportTypes.find(r => r.id === selectedReport)?.icon && React.createElement(reportTypes.find(r => r.id === selectedReport)!.icon, { size: 32 })}
                </div>
                <div>
                  <h3 className="text-xl sm:text-xl font-black text-textPrimary">{reportTypes.find(r => r.id === selectedReport)?.name}</h3>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="text-xs text-secondary font-bold">{ar ? 'تحليل الفترة من' : 'Period from'}</span>
                    <span className="px-3 py-1 bg-cardAccent/40 rounded-lg text-xs font-black text-textPrimary">{dateRange.start}</span>
                    <span className="text-xs text-secondary font-bold">{ar ? 'إلى' : 'to'}</span>
                    <span className="px-3 py-1 bg-cardAccent/40 rounded-lg text-xs font-black text-textPrimary">{dateRange.end}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-4">
                {allowed('reports', 'print') && <button onClick={handlePrintReport} className="flex items-center gap-3 bg-surface text-textPrimary border border-cardAccent px-5 py-2.5 rounded-2xl font-black text-sm hover:bg-cardAccent/40 active:scale-95 transition-all"><Printer size={18} /> {t('print')}</button>}
                {allowed('reports', 'export') && <button
                  onClick={() => {
                    const data = generateReportData(selectedReport, activeOrders, activePurchases, treasury, inventory, filterByDate, pnl, extra, language);
                    exportToCSV(data, selectedReport);
                  }}
                  className="flex items-center gap-3 bg-primary text-background px-5 py-2.5 rounded-2xl font-black text-sm glow-primary active:scale-95 transition-all"
                >
                  <Download size={18} /> {t('export')} CSV
                </button>}
                <button onClick={() => setIsViewOpen(false)} className="p-4 bg-red-500/10 text-red-500 rounded-2xl hover:bg-red-500 hover:text-textPrimary transition-all shadow-lg active:rotate-90"><XCircle size={24} /></button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-5 custom-scrollbar bg-background/20">
              <ReportContent
                type={selectedReport}
                orders={activeOrders}
                purchases={activePurchases}
                treasury={treasury}
                inventory={inventory}
                pnl={pnl}
                extra={extra}
                filterByDate={filterByDate}
                currency={currency}
                language={language}
              />
            </div>
          </div>
        </div>
      )}

      {/* Hidden Print Area */}
      <div className="hidden print:block bg-white text-black p-4 sm:p-6">
        <div className="text-center mb-5 border-b-2 border-black pb-8">
          <h1 className="text-2xl font-black mb-2">{ar ? settings.restaurantNameAr : (settings.restaurantNameEn || settings.restaurantNameAr)}</h1>
          <h2 className="text-xl font-bold text-gray-700">{reportTypes.find(r => r.id === selectedReport)?.name}</h2>
          <p className="text-lg mt-2">{ar ? `نطاق التقرير: من ${dateRange.start} إلى ${dateRange.end}` : `Report period: ${dateRange.start} to ${dateRange.end}`}</p>
        </div>
        {selectedReport && (
          <ReportContent
            type={selectedReport}
            orders={activeOrders}
            purchases={activePurchases}
            treasury={treasury}
            inventory={inventory}
            pnl={pnl}
            extra={extra}
            filterByDate={filterByDate}
            currency={currency}
            language={language}
            isPrint={true}
          />
        )}
      </div>
    </div>
  );
};

// مكون عرض محتوى التقرير
const KeyValueTable = ({ rows, isPrint, currency, locale }: { rows: { label: string; value: number; bold?: boolean }[]; isPrint: boolean; currency: string; locale: string }) => (
  <div className={`rounded-3xl overflow-x-auto border ${isPrint ? 'border-black' : 'border-cardAccent bg-surface/20'}`}>
    <table className="w-full text-sm text-right">
      <tbody className={isPrint ? '' : 'divide-y divide-cardAccent'}>
        {rows.map(r => (
          <tr key={r.label}>
            <td className={`px-6 py-3 ${r.bold ? 'font-black' : 'font-bold'}`}>{r.label}</td>
            <td className={`px-6 py-3 text-left font-black ${r.value < 0 ? 'text-red-500' : ''}`}>{r.value.toLocaleString(locale)} {currency}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const AgingTable = ({ title, report, isPrint, currency, locale }: { title: string; report: any; isPrint: boolean; currency: string; locale: string }) => (
  <div className="space-y-3">
    <h4 className="font-black text-textPrimary">{title}</h4>
    <div className={`rounded-3xl overflow-x-auto border ${isPrint ? 'border-black' : 'border-cardAccent bg-surface/20'}`}>
      <table className="w-full text-sm text-right">
        <thead className={isPrint ? 'border-b-2 border-black bg-gray-100' : 'bg-background/50 border-b border-cardAccent'}>
          <tr>
            <th className="px-4 py-3">{locale === AR_GREGORIAN_LOCALE ? 'الطرف' : 'Party'}</th>
            <th className="px-4 py-3 text-center">0-30</th>
            <th className="px-4 py-3 text-center">31-60</th>
            <th className="px-4 py-3 text-center">61-90</th>
            <th className="px-4 py-3 text-center">90+</th>
            <th className="px-4 py-3 text-left">{locale === AR_GREGORIAN_LOCALE ? 'الإجمالي' : 'Total'}</th>
          </tr>
        </thead>
        <tbody className={isPrint ? '' : 'divide-y divide-cardAccent'}>
          {report.rows.map((x: any) => (
            <tr key={x.partyId}>
              <td className="px-4 py-3 font-bold">{x.partyName}</td>
              <td className="px-4 py-3 text-center">{x.current.toLocaleString(locale)}</td>
              <td className="px-4 py-3 text-center">{x.days31_60.toLocaleString(locale)}</td>
              <td className="px-4 py-3 text-center">{x.days61_90.toLocaleString(locale)}</td>
              <td className="px-4 py-3 text-center text-red-500">{x.over90.toLocaleString(locale)}</td>
              <td className="px-4 py-3 text-left font-black">{x.total.toLocaleString(locale)} {currency}</td>
            </tr>
          ))}
          <tr className="font-black">
            <td className="px-4 py-3">{locale === AR_GREGORIAN_LOCALE ? 'الإجمالي' : 'Total'}</td>
            <td className="px-4 py-3 text-center">{report.totals.current.toLocaleString(locale)}</td>
            <td className="px-4 py-3 text-center">{report.totals.days31_60.toLocaleString(locale)}</td>
            <td className="px-4 py-3 text-center">{report.totals.days61_90.toLocaleString(locale)}</td>
            <td className="px-4 py-3 text-center">{report.totals.over90.toLocaleString(locale)}</td>
            <td className="px-4 py-3 text-left">{report.totals.total.toLocaleString(locale)} {currency}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
);

const ReportContent = ({ type, orders, purchases, treasury, inventory, pnl, extra, filterByDate, currency, language, isPrint = false }: any) => {
  const locale = language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US';
  const ar = language === 'ar';
  if (type === 'vat_return' && extra) {
    const v = extra.vat;
    return (
      <KeyValueTable isPrint={isPrint} currency={currency} locale={locale} rows={[
        { label: ar ? 'المبيعات الخاضعة (صافي)' : 'Standard-rated sales (net)', value: v.standardSalesNet },
        { label: ar ? 'مردودات المبيعات' : 'Sales returns', value: v.salesReturnsNet },
        { label: ar ? 'صافي المبيعات الخاضعة' : 'Net taxable sales', value: v.netTaxableSales, bold: true },
        { label: ar ? 'ضريبة المخرجات' : 'Output VAT', value: v.outputVat },
        { label: ar ? 'صافي المشتريات (تقديري)' : 'Purchases net (estimated)', value: v.estimatedPurchasesNet },
        { label: ar ? 'ضريبة المدخلات' : 'Input VAT', value: v.purchasesVatInput },
        { label: ar ? 'صافي الضريبة المستحقة' : 'Net VAT payable', value: v.netVatPayable, bold: true },
      ]} />
    );
  }
  if (type === 'cash_flow' && extra) {
    const c = extra.cash;
    return (
      <div className="space-y-5">
        <KeyValueTable isPrint={isPrint} currency={currency} locale={locale} rows={[
          { label: ar ? 'الرصيد الافتتاحي' : 'Opening cash', value: c.openingCash },
          { label: ar ? 'التدفقات التشغيلية' : 'Operating cash flow', value: c.operatingCash },
          { label: ar ? 'التدفقات الاستثمارية' : 'Investing cash flow', value: c.investingCash },
          { label: ar ? 'التدفقات التمويلية' : 'Financing cash flow', value: c.financingCash },
          { label: ar ? 'صافي التغير النقدي' : 'Net cash change', value: c.netCashChange, bold: true },
          { label: ar ? 'الرصيد الختامي' : 'Closing cash', value: c.closingCash, bold: true },
        ]} />
        {!isPrint && c.operatingLines.length > 0 && (
          <KeyValueTable isPrint={false} currency={currency} locale={locale}
            rows={c.operatingLines.map((l: any) => ({ label: `${l.entryNumber} · ${l.description}`, value: l.amount }))} />
        )}
      </div>
    );
  }
  if (type === 'aging' && extra) {
    return (
      <div className="space-y-6">
        <AgingTable title={ar ? 'أعمار ديون العملاء' : 'Customer receivables aging'} report={extra.arAging} isPrint={isPrint} currency={currency} locale={locale} />
        <AgingTable title={ar ? 'أعمار ديون الموردين' : 'Supplier payables aging'} report={extra.apAging} isPrint={isPrint} currency={currency} locale={locale} />
      </div>
    );
  }
  const filteredOrders: OrderWithRefund[] = filterByDate(orders, 'createdAt');
  const filteredPurchases: PurchaseWithStatus[] = filterByDate(purchases, 'date');
  const filteredTreasury: TreasuryTransaction[] = filterByDate(treasury, 'date');

  if (type === 'sales') {
    const totalSales = fromMinor(filteredOrders.reduce((s, o) => s + toMinor(netOrderTotal(o)), 0));
    const totalQty = filteredOrders.reduce((s, o) => s + netOrderQty(o), 0);

    return (
      <div className="space-y-5">
        {!isPrint && (
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <SummaryCard title={ar ? 'صافي المبيعات' : 'Net Sales'} value={totalSales} currency={currency} color="text-primary" />
            <SummaryCard title={ar ? 'عدد الطلبات' : 'Orders Count'} value={filteredOrders.length} currency="" color="text-accentBlue" />
            <SummaryCard title={ar ? 'كمية الأصناف المباعة' : 'Items Sold Qty'} value={totalQty} currency="" color="text-accentGreen" />
            <SummaryCard title={ar ? 'متوسط الفاتورة' : 'Avg. Invoice'} value={filteredOrders.length ? fromMinor(Math.round(toMinor(totalSales) / filteredOrders.length)) : 0} currency={currency} color="text-purple-500" />
          </div>
        )}
        <div className={`rounded-3xl overflow-hidden border ${isPrint ? 'border-black' : 'border-cardAccent bg-surface/20'}`}>
          <table className={`w-full text-sm text-right border-collapse ${isPrint ? 'text-black' : 'text-textPrimary'}`}>
            <thead className={isPrint ? 'border-b-2 border-black bg-gray-100' : 'bg-background/50 border-b border-cardAccent'}>
              <tr>
                <th className="px-6 py-3">{ar ? 'رقم الطلب' : 'Order #'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'التاريخ' : 'Date'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'النوع' : 'Type'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'الدفع' : 'Payment'}</th>
                <th className="px-6 py-3 text-left">{ar ? 'الصافي' : 'Net'}</th>
              </tr>
            </thead>
            <tbody className={isPrint ? '' : 'divide-y divide-cardAccent'}>
              {filteredOrders.map((o) => (
                <tr key={o.id} className={isPrint ? 'border-b border-gray-200' : 'hover:bg-cardAccent/40 transition-colors'}>
                  <td className="px-6 py-3 font-bold">#{o.id}</td>
                  <td className="px-6 py-3 text-center text-xs opacity-70">{new Date(o.createdAt).toLocaleString(locale)}</td>
                  <td className="px-6 py-3 text-center text-xs font-black">{o.type}</td>
                  <td className="px-6 py-3 text-center text-xs">{o.paymentMethod}</td>
                  <td className="px-6 py-3 text-left font-black text-primary">{netOrderTotal(o).toLocaleString()} {currency}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (type === 'purchases') {
    const totalPurchases = fromMinor(filteredPurchases.reduce((s, p) => s + toMinor(netPurchaseTotal(p)), 0));
    return (
      <div className="space-y-5">
        {!isPrint && <SummaryCard title={ar ? 'صافي المشتريات' : 'Net Purchases'} value={totalPurchases} currency={currency} color="text-accentBlue" />}
        <div className={`rounded-3xl overflow-hidden border ${isPrint ? 'border-black' : 'border-cardAccent bg-surface/20'}`}>
          <table className="w-full text-sm text-right">
            <thead className={isPrint ? 'border-b-2 border-black bg-gray-100' : 'bg-background/50 border-b border-cardAccent'}>
              <tr>
                <th className="px-6 py-3">{ar ? 'تاريخ الفاتورة' : 'Invoice Date'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'المورد' : 'Supplier'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'رقم المرجع' : 'Reference #'}</th>
                <th className="px-6 py-3 text-left">{ar ? 'الصافي' : 'Net'}</th>
              </tr>
            </thead>
            <tbody className={isPrint ? '' : 'divide-y divide-cardAccent'}>
              {filteredPurchases.map((p) => (
                <tr key={p.id} className={isPrint ? 'border-b' : 'hover:bg-cardAccent/40 transition-colors'}>
                  <td className="px-6 py-3">{p.date}</td>
                  <td className="px-6 py-3 text-center font-bold text-accentBlue">{p.supplierName}</td>
                  <td className="px-6 py-3 text-center opacity-60">#{p.invoiceNumber}</td>
                  <td className="px-6 py-3 text-left font-black text-red-400">{netPurchaseTotal(p).toLocaleString()} {currency}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (type === 'treasury') {
    const income = fromMinor(filteredTreasury.filter(t => t.type === 'income').reduce((s, t) => s + toMinor(t.amount), 0));
    const expense = fromMinor(filteredTreasury.filter(t => t.type === 'expense').reduce((s, t) => s + toMinor(t.amount), 0));
    return (
      <div className="space-y-5">
        {!isPrint && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <SummaryCard title={ar ? 'إجمالي المقبوضات' : 'Total Inflows'} value={income} currency={currency} color="text-accentGreen" />
            <SummaryCard title={ar ? 'إجمالي المدفوعات' : 'Total Outflows'} value={expense} currency={currency} color="text-red-500" />
            <SummaryCard title={ar ? 'صافي حركة الصندوق' : 'Net Cash Movement'} value={fromMinor(toMinor(income) - toMinor(expense))} currency={currency} color="text-primary" />
          </div>
        )}
        <div className={`rounded-3xl overflow-hidden border ${isPrint ? 'border-black' : 'border-cardAccent bg-surface/20'}`}>
          <table className="w-full text-sm text-right">
            <thead className={isPrint ? 'border-b-2 border-black bg-gray-100' : 'bg-background/50 border-b border-cardAccent'}>
              <tr>
                <th className="px-6 py-3">{ar ? 'التاريخ' : 'Date'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'النوع' : 'Type'}</th>
                <th className="px-6 py-3">{ar ? 'البيان' : 'Description'}</th>
                <th className="px-6 py-3 text-left">{ar ? 'المبلغ' : 'Amount'}</th>
              </tr>
            </thead>
            <tbody className={isPrint ? '' : 'divide-y divide-cardAccent'}>
              {filteredTreasury.map((t) => (
                <tr key={t.id} className={isPrint ? 'border-b' : 'hover:bg-cardAccent/40 transition-colors'}>
                  <td className="px-6 py-3 text-xs opacity-60">{new Date(t.date).toLocaleDateString(locale)}</td>
                  <td className={`px-6 py-3 text-center font-black ${t.type === 'income' ? 'text-accentGreen' : 'text-red-500'}`}>
                    <span className={`px-3 py-1 rounded-lg text-xs ${t.type === 'income' ? 'bg-accentGreen/10' : 'bg-red-500/10'}`}>
                      {t.type === 'income' ? ar ? 'إيداع' : 'Inflow' : ar ? 'صرف' : 'Outflow'}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-xs font-bold">{t.description}</td>
                  <td className={`px-6 py-3 text-left font-black ${t.type === 'income' ? 'text-accentGreen' : 'text-red-500'}`}>{t.amount.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (type === 'profit_loss') {
    const netProfit: number = pnl?.netIncome ?? 0;
    const totalRevenue: number = pnl?.totalRevenue ?? 0;
    const totalExpenses: number = pnl?.totalExpenses ?? 0;
    const grossProfit: number = pnl?.grossProfit ?? 0;
    const revLines: { code: string; nameAr: string; nameEn: string; amount: number }[] = pnl?.revenue ?? [];
    const expLines: { code: string; nameAr: string; nameEn: string; amount: number }[] = pnl?.expenses ?? [];

    return (
      <div className="space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className={`p-3 sm:p-5 rounded-3xl border ${isPrint ? 'border-black' : 'bg-background/40 border-cardAccent'}`}>
            <h4 className="text-xs font-black text-secondary uppercase tracking-[0.2em] mb-5 border-b border-cardAccent pb-4">
              {language === 'ar' ? 'الإيرادات (من دفتر الأستاذ - بدون ضريبة)' : 'Revenues (Ledger ex-VAT)'}
            </h4>
            {revLines.length === 0 ? (
              <p className="text-secondary text-sm">{language === 'ar' ? 'لا توجد إيرادات مرحّلة في الفترة' : 'No posted revenues in period'}</p>
            ) : (
              <div className="space-y-3">
                {revLines.map(line => (
                  <div key={line.code} className="flex justify-between items-center">
                    <span className="font-bold text-textPrimary">{line.code} - {language === 'ar' ? line.nameAr : line.nameEn}</span>
                    <span className="text-lg font-black text-accentGreen">{line.amount.toLocaleString()} <span className="text-xs">{currency}</span></span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-between items-center mt-4 pt-4 border-t border-cardAccent">
              <span className="font-black text-textPrimary">{language === 'ar' ? 'إجمالي الإيرادات' : 'Total Revenue'}</span>
              <span className="text-xl font-black text-accentGreen">{totalRevenue.toLocaleString()} <span className="text-xs">{currency}</span></span>
            </div>
          </div>

          <div className={`p-3 sm:p-5 rounded-3xl border ${isPrint ? 'border-black' : 'bg-background/40 border-cardAccent'}`}>
            <h4 className="text-xs font-black text-secondary uppercase tracking-[0.2em] mb-5 border-b border-cardAccent pb-4">
              {language === 'ar' ? 'التكاليف والمصروفات (من دفتر الأستاذ)' : 'COGS & Expenses (Ledger)'}
            </h4>
            {expLines.length === 0 ? (
              <p className="text-secondary text-sm">{language === 'ar' ? 'لا توجد مصروفات مرحّلة في الفترة' : 'No posted expenses in period'}</p>
            ) : (
              <div className="space-y-3">
                {expLines.map(line => (
                  <div key={line.code} className="flex justify-between items-center">
                    <span className="font-bold text-textPrimary">{line.code} - {language === 'ar' ? line.nameAr : line.nameEn}</span>
                    <span className="text-lg font-black text-red-400">{line.amount.toLocaleString()} <span className="text-xs">{currency}</span></span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-between items-center mt-4 pt-4 border-t border-cardAccent">
              <span className="font-black text-textPrimary">{language === 'ar' ? 'إجمالي المصروفات والتكاليف' : 'Total Expenses'}</span>
              <span className="text-xl font-black text-red-400">{totalExpenses.toLocaleString()} <span className="text-xs">{currency}</span></span>
            </div>
          </div>
        </div>

        <div className={`p-4 rounded-2xl border flex justify-between items-center ${isPrint ? 'border-black' : 'bg-accentBlue/10 border-accentBlue/20'}`}>
          <span className="font-black text-accentBlue">{language === 'ar' ? 'إجمالي الربح (Gross Profit)' : 'Gross Profit'}</span>
          <span className="text-2xl font-black text-accentBlue">{grossProfit.toLocaleString()} {currency}</span>
        </div>

        <div className={`p-8 rounded-3xl text-center border-2 relative overflow-hidden ${netProfit >= 0 ? 'border-accentGreen/30 bg-accentGreen/5' : 'border-red-500/30 bg-red-500/5'}`}>
          <h3 className="text-xl font-black text-secondary mb-4 relative z-10">{ar ? 'صافي الربح / الخسارة للفترة المختارة' : 'Net Profit / Loss for Selected Period'}</h3>
          <div className={`text-7xl font-black relative z-10 ${netProfit >= 0 ? 'text-accentGreen' : 'text-red-500'} ${netProfit >= 0 ? 'glow-primary' : ''}`}>
            {netProfit.toLocaleString()} <span className="text-2xl font-bold">{currency}</span>
          </div>
          {netProfit >= 0 ? (
            <TrendingUp size={120} className="absolute -bottom-4 -left-4 text-accentGreen opacity-[0.05] -rotate-12" />
          ) : (
            <TrendingDown size={120} className="absolute -bottom-4 -left-4 text-red-500 opacity-[0.05] -rotate-12" />
          )}
        </div>
      </div>
    );
  }

  if (type === 'inventory') {
    const totalInventoryValue = inventory.reduce((s: number, item: any) => {
      const qty = Object.values(item.warehouseQuantities).reduce((a: any, b: any) => a + b, 0);
      return s + (qty as number * item.costPerUnit);
    }, 0);
    return (
      <div className="space-y-5">
        {!isPrint && <SummaryCard title={ar ? 'إجمالي القيمة المالية للمخزون' : 'Total Inventory Value'} value={totalInventoryValue} currency={currency} color="text-orange-400" />}
        <div className={`rounded-3xl overflow-hidden border ${isPrint ? 'border-black' : 'border-cardAccent bg-surface/20'}`}>
          <table className="w-full text-sm text-right">
            <thead className={isPrint ? 'border-b-2 border-black bg-gray-100' : 'bg-background/50 border-b border-cardAccent'}>
              <tr>
                <th className="px-6 py-3">{ar ? 'الصنف' : 'Item'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'الكمية الحالية' : 'Current Qty'}</th>
                <th className="px-6 py-3 text-center">{ar ? 'سعر التكلفة' : 'Unit Cost'}</th>
                <th className="px-6 py-3 text-left">{ar ? 'قيمة المخزون' : 'Inventory Value'}</th>
              </tr>
            </thead>
            <tbody className={isPrint ? '' : 'divide-y divide-cardAccent'}>
              {inventory.map((item: any) => {
                const qty = Object.values(item.warehouseQuantities).reduce((a: any, b: any) => a + b, 0) as number;
                return (
                  <tr key={item.id} className={isPrint ? 'border-b' : 'hover:bg-cardAccent/40 transition-colors'}>
                    <td className="px-6 py-3 font-bold">{language === 'ar' ? item.nameAr : item.nameEn}</td>
                    <td className="px-6 py-3 text-center font-black">{qty} <span className="text-xs text-secondary">{item.unit}</span></td>
                    <td className="px-6 py-3 text-center text-xs opacity-70">{item.costPerUnit}</td>
                    <td className="px-6 py-3 text-left font-black text-orange-400">{(qty * item.costPerUnit).toLocaleString()} {currency}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (type === 'expenses') {
    const expenses = filteredTreasury.filter(t => t.type === 'expense');
    const totalExpenses = fromMinor(expenses.reduce((s, t) => s + toMinor(t.amount), 0));
    return (
      <div className="space-y-5">
        {!isPrint && <SummaryCard title={ar ? 'إجمالي المصاريف' : 'Total Expenses'} value={totalExpenses} currency={currency} color="text-red-500" />}
        <div className={`rounded-3xl overflow-hidden border ${isPrint ? 'border-black' : 'border-cardAccent bg-surface/20'}`}>
          <table className="w-full text-sm text-right">
            <thead className={isPrint ? 'border-b-2 border-black bg-gray-100' : 'bg-background/50 border-b border-cardAccent'}>
              <tr>
                <th className="px-6 py-3">{ar ? 'التاريخ' : 'Date'}</th>
                <th className="px-6 py-3">{ar ? 'البند / البيان' : 'Description'}</th>
                <th className="px-6 py-3 text-left">{ar ? 'المبلغ' : 'Amount'}</th>
              </tr>
            </thead>
            <tbody className={isPrint ? '' : 'divide-y divide-cardAccent'}>
              {expenses.map((e) => (
                <tr key={e.id} className={isPrint ? 'border-b' : 'hover:bg-cardAccent/40 transition-colors'}>
                  <td className="px-6 py-3 text-xs opacity-60">{new Date(e.date).toLocaleDateString(locale)}</td>
                  <td className="px-6 py-3 font-bold text-textPrimary">{e.description}</td>
                  <td className="px-6 py-3 text-left font-black text-red-500">{e.amount.toLocaleString()} {currency}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return <div className="p-8 text-center text-secondary italic font-bold">{ar ? 'لا توجد بيانات متاحة لهذا التقرير في هذه الفترة.' : 'No data available for this report in this period.'}</div>;
};

const SummaryCard = ({ title, value, currency, color }: any) => (
  <div className="bg-background/40 p-3 sm:p-5 rounded-3xl border border-cardAccent shadow-inner">
    <p className="text-xs font-black text-secondary uppercase tracking-widest mb-3">{title}</p>
    <h4 className={`text-2xl font-black ${color}`}>
      {typeof value === 'number' ? value.toLocaleString() : value}
      <span className="text-xs ml-1 opacity-50">{currency}</span>
    </h4>
  </div>
);

const generateReportData = (type: string, orders: OrderWithRefund[], purchases: PurchaseWithStatus[], treasury: any[], inventory: any[], filterFn: any, pnl?: any, extra?: any, language: 'ar' | 'en' = 'ar') => {
  switch (type) {
    case 'vat_return':
      return extra ? Object.entries(extra.vat).map(([k, v]) => ({ Item: k, Amount: v })) : [];
    case 'cash_flow':
      return extra ? [
        { Item: 'openingCash', Amount: extra.cash.openingCash },
        { Item: 'operatingCash', Amount: extra.cash.operatingCash },
        { Item: 'investingCash', Amount: extra.cash.investingCash },
        { Item: 'financingCash', Amount: extra.cash.financingCash },
        { Item: 'netCashChange', Amount: extra.cash.netCashChange },
        { Item: 'closingCash', Amount: extra.cash.closingCash },
      ] : [];
    case 'aging':
      return extra ? [
        ...extra.arAging.rows.map((r: any) => ({ Side: 'Customer', Party: r.partyName, '0-30': r.current, '31-60': r.days31_60, '61-90': r.days61_90, '90+': r.over90, Total: r.total })),
        ...extra.apAging.rows.map((r: any) => ({ Side: 'Supplier', Party: r.partyName, '0-30': r.current, '31-60': r.days31_60, '61-90': r.days61_90, '90+': r.over90, Total: r.total })),
      ] : [];
    case 'sales':
      return filterFn(orders, 'createdAt').map((o: OrderWithRefund) => ({
        ID: o.id,
        Date: o.createdAt,
        Type: o.type,
        Payment: o.paymentMethod,
        Total: netOrderTotal(o)
      }));
    case 'purchases':
      return filterFn(purchases, 'date').map((p: PurchaseWithStatus) => ({
        Date: p.date,
        Supplier: p.supplierName,
        Invoice: p.invoiceNumber,
        Amount: netPurchaseTotal(p)
      }));
    case 'treasury':
      return filterFn(treasury, 'date').map((t: any) => ({
        Date: t.date,
        Type: t.type,
        Description: t.description,
        Amount: t.amount
      }));
    case 'profit_loss':
      if (!pnl) return [];
      return [
        ...pnl.revenue.map((r: any) => ({ Section: 'Revenue', Code: r.code, Account: language === 'ar' ? r.nameAr : r.nameEn, Amount: r.amount })),
        ...pnl.expenses.map((e: any) => ({ Section: 'Expense', Code: e.code, Account: language === 'ar' ? e.nameAr : e.nameEn, Amount: -e.amount })),
        { Section: 'Summary', Code: '', Account: 'Net Income', Amount: pnl.netIncome },
      ];
    case 'inventory':
      return inventory.map((i: any) => ({
        Name: language === 'ar' ? i.nameAr : i.nameEn,
        Unit: i.unit,
        Qty: Object.values(i.warehouseQuantities).reduce((a: any, b: any) => a + b, 0),
        Cost: i.costPerUnit
      }));
    default:
      return [];
  }
};

export default Reports;

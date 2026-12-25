import { OutstandingCashNotice } from '../features/delivery/OutstandingCashNotice';
import React, { useMemo, useState } from 'react';
import { NumberInput } from '../components/ui/fields';
import { usePermissions } from '../security/usePermissions';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import {
  User, Clock, AlertTriangle, CheckCircle2, TrendingUp,
  DoorOpen, DoorClosed, Banknote, CreditCard, Receipt, RotateCcw, ArrowDownLeft, ArrowUpRight, Printer,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { Button } from '../components/ui/Atoms';
import { useToastStore } from '../store/toastStore';
import type { SaleOrder } from '../services/business';
import { fromMinor, round2, toMinor } from '../services/money';
import { printShiftZReport } from '../utils/printService';
import { AR_GREGORIAN_LOCALE } from '../utils/dateFormat';

const Shifts: React.FC = () => {
    const { can: allowed } = usePermissions();
  const { activeShift, shiftHistory, openShift, closeShift, orders, treasury, settings } = useData();
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { user } = useAuth();
  const { addToast } = useToastStore();
  const currency = ar ? settings.currencyAr : settings.currencyEn;

  const [showOpenModal, setShowOpenModal] = useState(false);
  const [startBalanceInput, setStartBalanceInput] = useState('0');
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [endBalanceInput, setEndBalanceInput] = useState('');

  // Live breakdown for the active shift (mirrors DataContext.closeShift exactly)
  const activeBreakdown = useMemo(() => {
    if (!activeShift) return null;
    const shiftOrders = (orders as SaleOrder[]).filter(o => o.shiftId === activeShift.id);
    const netOf = (o: SaleOrder) => Math.max(0, toMinor(o.total) - toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0)));
    const cashOrders = shiftOrders.filter(o => o.paymentMethod === 'cash');
    const cashSales = fromMinor(cashOrders.reduce((s, o) => s + toMinor(o.total), 0));
    const cashRefunds = fromMinor(cashOrders.reduce((s, o) => s + toMinor(o.status === 'cancelled' ? o.total : (o.refunded?.total ?? 0)), 0));
    const cardSales = fromMinor(shiftOrders.filter(o => o.paymentMethod === 'card').reduce((s, o) => s + netOf(o), 0));
    const creditSales = fromMinor(shiftOrders.filter(o => o.paymentMethod === 'credit').reduce((s, o) => s + netOf(o), 0));
    const shiftCashTx = treasury.filter(t =>
      !t.id.startsWith('TX-S-')
      && !t.id.startsWith('TX-R-')
      && t.paymentMethod !== 'bank'
      && (t.date || '') >= activeShift.startTime
    );
    const cashReceipts = fromMinor(shiftCashTx.filter(t => t.type === 'income').reduce((s, t) => s + toMinor(t.amount), 0));
    const cashExpenses = fromMinor(shiftCashTx.filter(t => t.type === 'expense').reduce((s, t) => s + toMinor(t.amount), 0));
    const expectedBalance = fromMinor(
      toMinor(activeShift.startBalance) + toMinor(cashSales) - toMinor(cashRefunds) + toMinor(cashReceipts) - toMinor(cashExpenses)
    );
    return { cashSales, cardSales, creditSales, cashRefunds, cashExpenses, cashReceipts, expectedBalance };
  }, [activeShift, orders, treasury]);

  const handleConfirmOpen = () => {
    const val = round2(Number(startBalanceInput) || 0);
    if (val < 0) {
      addToast(ar ? 'رصيد البداية لا يمكن أن يكون بالسالب' : 'Opening balance cannot be negative', 'error');
      return;
    }
    openShift(user || 'user', user || (ar ? 'المستخدم' : 'User'), val);
    setShowOpenModal(false);
    setStartBalanceInput('0');
    addToast(ar ? 'تم فتح الوردية بنجاح' : 'Shift opened successfully', 'success');
  };

  const handleOpenCloseModal = () => {
    setEndBalanceInput('');
    setShowCloseModal(true);
  };

  const handleConfirmClose = () => {
    if (!activeShift) return;
    const val = round2(Number(endBalanceInput));
    if (!Number.isFinite(val) || val < 0) {
      addToast(ar ? 'أدخل الرصيد الفعلي في الدرج بشكل صحيح' : 'Enter a valid actual drawer balance', 'error');
      return;
    }
    closeShift(val);
    setShowCloseModal(false);
    setEndBalanceInput('');
    addToast(ar ? 'تم إغلاق الوردية وترحيلها للسجل' : 'Shift closed and archived', 'success');
  };

  const previewVariance = activeBreakdown
    ? round2((Number(endBalanceInput) || 0) - activeBreakdown.expectedBalance)
    : 0;

  return (
    <div className="space-y-4 pb-6 font-cairo animate-in fade-in duration-500">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="text-xl sm:text-xl font-black text-textPrimary">{language === 'ar' ? 'سجل الورديات' : 'Shifts Register'}</h2>
          <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'فتح وإغلاق الورديات ومراجعة أداء الكاشيرات ومطابقة النقدية' : 'Open/close shifts, review cashier performance and drawer reconciliation'}</p>
        </div>
        {!activeShift ? (
          (allowed('shifts', 'create') && <Button onClick={() => setShowOpenModal(true)} className="gap-2">
            <DoorOpen size={18} /> {language === 'ar' ? 'فتح وردية جديدة' : 'Open Shift'}
          </Button>)
        ) : (
          (allowed('shifts', 'create') && <Button variant="danger" onClick={handleOpenCloseModal} className="gap-2">
            <DoorClosed size={18} /> {language === 'ar' ? 'إغلاق الوردية الحالية' : 'Close Current Shift'}
          </Button>)
        )}
      </div>

      {/* Active Shift Card */}
      {activeShift && activeBreakdown && (
        <div className="bg-surface rounded-3xl border border-primary/30 p-4 sm:p-5 shadow-2xl space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-primary/15 text-primary flex items-center justify-center border border-primary/20">
                <Clock size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black text-textPrimary">{ar ? 'الوردية المفتوحة الآن' : 'Active Shift'}</h3>
                  <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-accentGreen/15 text-accentGreen">{ar ? 'مفتوحة' : 'Open'}</span>
                </div>
                <p className="text-xs text-secondary font-bold">
                  {ar ? 'المستخدم:' : 'User:'} {activeShift.userName} · {ar ? 'بدأ في' : 'Started'} {new Date(activeShift.startTime).toLocaleString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US')}
                </p>
              </div>
            </div>
            <div className="text-left">
              <p className="text-xs font-bold text-secondary">{ar ? 'الرصيد المتوقع بالدرج' : 'Expected Drawer Balance'}</p>
              <p className="text-2xl font-black text-primary">{activeBreakdown.expectedBalance.toLocaleString()} <span className="text-xs">{currency}</span></p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            <div className="bg-background/60 p-3 rounded-2xl border border-cardAccent">
              <p className="text-[11px] text-secondary font-bold">{ar ? 'رصيد البداية' : 'Opening Balance'}</p>
              <p className="text-sm font-black text-textPrimary mt-1">{activeShift.startBalance.toLocaleString()} {currency}</p>
            </div>
            <div className="bg-background/60 p-3 rounded-2xl border border-cardAccent">
              <p className="text-[11px] text-secondary font-bold flex items-center gap-1"><Banknote size={12} className="text-accentGreen" /> {ar ? 'مبيعات نقدي' : 'Cash Sales'}</p>
              <p className="text-sm font-black text-accentGreen mt-1">{activeBreakdown.cashSales.toLocaleString()} {currency}</p>
            </div>
            <div className="bg-background/60 p-3 rounded-2xl border border-cardAccent">
              <p className="text-[11px] text-secondary font-bold flex items-center gap-1"><CreditCard size={12} className="text-accentBlue" /> {ar ? 'مبيعات بطاقة' : 'Card Sales'}</p>
              <p className="text-sm font-black text-accentBlue mt-1">{activeBreakdown.cardSales.toLocaleString()} {currency}</p>
            </div>
            <div className="bg-background/60 p-3 rounded-2xl border border-cardAccent">
              <p className="text-[11px] text-secondary font-bold flex items-center gap-1"><Receipt size={12} className="text-primary" /> {ar ? 'مبيعات آجل' : 'Credit Sales'}</p>
              <p className="text-sm font-black text-primary mt-1">{activeBreakdown.creditSales.toLocaleString()} {currency}</p>
            </div>
            <div className="bg-background/60 p-3 rounded-2xl border border-cardAccent">
              <p className="text-[11px] text-secondary font-bold flex items-center gap-1"><RotateCcw size={12} className="text-red-500" /> {ar ? 'مرتجعات نقدي' : 'Cash Refunds'}</p>
              <p className="text-sm font-black text-red-500 mt-1">{activeBreakdown.cashRefunds.toLocaleString()} {currency}</p>
            </div>
            <div className="bg-background/60 p-3 rounded-2xl border border-cardAccent">
              <p className="text-[11px] text-secondary font-bold flex items-center gap-1"><ArrowDownLeft size={12} className="text-accentGreen" /> {ar ? 'مقبوضات نقدية' : 'Cash Receipts'}</p>
              <p className="text-sm font-black text-accentGreen mt-1">{activeBreakdown.cashReceipts.toLocaleString()} {currency}</p>
            </div>
            <div className="bg-background/60 p-3 rounded-2xl border border-cardAccent">
              <p className="text-[11px] text-secondary font-bold flex items-center gap-1"><ArrowUpRight size={12} className="text-amber-500" /> {ar ? 'مصروفات نقدية' : 'Cash Expenses'}</p>
              <p className="text-sm font-black text-amber-500 mt-1">{activeBreakdown.cashExpenses.toLocaleString()} {currency}</p>
            </div>
            <div className="bg-background/60 p-3 rounded-2xl border border-primary/20">
              <p className="text-[11px] text-secondary font-bold">{ar ? 'المتوقع بالدرج' : 'Expected Drawer'}</p>
              <p className="text-sm font-black text-primary mt-1">{activeBreakdown.expectedBalance.toLocaleString()} {currency}</p>
            </div>
          </div>
        </div>
      )}

      {/* Historical Shifts Table */}
      <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden shadow-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="text-xs text-secondary uppercase bg-background/50 border-b border-cardAccent">
              <tr>
                <th className="px-4 py-3 font-black tracking-widest">{ar ? 'التاريخ / المستخدم' : 'Date / User'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'الفتح / الإغلاق' : 'Open / Close'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'افتتاحي' : 'Opening'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'نقدي' : 'Cash'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'بطاقة' : 'Card'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'آجل' : 'Credit'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'مرتجع نقدي' : 'Cash Refund'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'مقبوضات' : 'Receipts'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'مصروفات' : 'Expenses'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'المتوقع' : 'Expected'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'الفعلي' : 'Actual'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-left">{ar ? 'الفرق (العجز/الزيادة)' : 'Variance'}</th>
                <th className="px-4 py-3 font-black tracking-widest text-center">{ar ? 'تقرير Z' : 'Z-Report'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cardAccent">
              {shiftHistory.length === 0 ? (
                <tr>
                  <td colSpan={13} className="text-center py-12 text-secondary opacity-40 italic font-black">{ar ? 'لا توجد ورديات مغلقة مسجلة حالياً' : 'No closed shifts recorded yet'}</td>
                </tr>
              ) : (
                shiftHistory.map(shift => {
                  const expected = shift.expectedBalance ?? shift.startBalance;
                  const endBal = shift.endBalance ?? 0;
                  const diff = shift.variance ?? round2(endBal - expected);
                  const isShortage = diff < 0;

                  return (
                    <tr key={shift.id} className="hover:bg-background/40 transition-colors group">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-background flex items-center justify-center text-primary border border-cardAccent">
                            <User size={18} />
                          </div>
                          <div>
                            <p className="font-black text-textPrimary">{shift.userName}</p>
                            <p className="text-xs text-secondary font-bold">{new Date(shift.startTime).toLocaleDateString(ar ? AR_GREGORIAN_LOCALE : 'en-US')}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex flex-col gap-1">
                          <span className="text-xs bg-background px-2 py-0.5 rounded border border-cardAccent text-secondary font-black">{ar ? 'فتح:' : 'Open:'} {new Date(shift.startTime).toLocaleTimeString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US', { hour: '2-digit', minute: '2-digit' })}</span>
                          <span className="text-xs bg-background px-2 py-0.5 rounded border border-cardAccent text-secondary font-black">{ar ? 'قفل:' : 'Close:'} {shift.endTime ? new Date(shift.endTime).toLocaleTimeString(language === 'ar' ? AR_GREGORIAN_LOCALE : 'en-US', { hour: '2-digit', minute: '2-digit' }) : '--:--'}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center font-bold text-textPrimary">{shift.startBalance.toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-black text-accentGreen">{(shift.cashSales ?? 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-black text-accentBlue">{(shift.cardSales ?? 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-black text-primary">{(shift.creditSales ?? 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-bold text-red-500">{(shift.cashRefunds ?? 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-bold text-accentGreen">{(shift.cashReceipts ?? 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-bold text-amber-500">{(shift.cashExpenses ?? 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-bold text-textPrimary">{expected.toLocaleString()}</td>
                      <td className="px-4 py-3 text-center font-black text-textPrimary">{endBal.toLocaleString()}</td>
                      <td className="px-4 py-3 text-left">
                        {diff === 0 ? (
                          <span className="inline-flex items-center gap-1.5 text-accentGreen font-black text-xs">
                            <CheckCircle2 size={14} /> {ar ? 'متطابق' : 'Matched'}
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 font-black text-xs ${isShortage ? 'text-red-500' : 'text-accentBlue'}`}>
                            {isShortage ? <AlertTriangle size={14} /> : <TrendingUp size={14} />}
                            {isShortage ? (ar ? 'عجز: ' : 'Short: ') : (ar ? 'زيادة: ' : 'Over: ')} {Math.abs(diff).toLocaleString()} {currency}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {allowed('shifts', 'print') && <button
                          onClick={() => printShiftZReport({ shift, settings, currency, language })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-background border border-cardAccent text-xs font-black text-primary hover:bg-primary hover:text-white transition-all whitespace-nowrap"
                          title={language === 'ar' ? 'طباعة تقرير Z' : 'Print Z-Report'}
                        >
                          <Printer size={14} /> {language === 'ar' ? 'تقرير Z' : 'Z-Report'}
                        </button>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Open Shift Modal */}
      {showOpenModal && (
        <Modal isOpen={showOpenModal} onClose={() => setShowOpenModal(false)}>
          <Modal.Header title={ar ? 'فتح وردية جديدة' : 'Open New Shift'} subtitle={ar ? `المستخدم: ${user || 'المستخدم'}` : `User: ${user || 'User'}`} />
          <Modal.Body>
            <div className="space-y-3">
              <label htmlFor="shift-start-bal" className="text-xs font-black text-secondary uppercase tracking-widest block">
                {ar ? `الرصيد الافتتاحي للدرج (${currency})` : `Opening Drawer Balance (${currency})`}
              </label>
              <NumberInput placeholder={language === 'ar' ? "0.00" : "0.00"}
                id="shift-start-bal"
                type="number"
                min={0}
                step="any"
                autoFocus
                className="w-full px-3 py-2.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-black text-xl text-center outline-none"
                value={startBalanceInput}
                onChange={e => setStartBalanceInput(e.target.value)}
              />
            </div>
          </Modal.Body>
          <Modal.Footer>
            <div className="grid grid-cols-2 gap-2 w-full">
              <Button variant="outline" onClick={() => setShowOpenModal(false)}>{ar ? 'إلغاء' : 'Cancel'}</Button>
              <Button onClick={handleConfirmOpen}>{ar ? 'تأكيد فتح الوردية' : 'Confirm Open Shift'}</Button>
            </div>
          </Modal.Footer>
        </Modal>
      )}

      {/* Close Shift Modal */}
      {showCloseModal && activeShift && activeBreakdown && (
        <Modal isOpen={showCloseModal} onClose={() => setShowCloseModal(false)}>
          <Modal.Header title={ar ? 'إغلاق الوردية' : 'Close Shift'} subtitle={ar ? `المستخدم: ${activeShift.userName}` : `User: ${activeShift.userName}`} />
          <Modal.Body>
            <div className="space-y-4">
              <div className="bg-background/60 rounded-2xl p-3 border border-cardAccent space-y-1.5 text-xs font-bold">
                <div className="flex justify-between"><span className="text-secondary">{ar ? 'الرصيد الافتتاحي' : 'Opening Balance'}</span><span className="text-textPrimary">{activeShift.startBalance.toLocaleString()} {currency}</span></div>
                <div className="flex justify-between"><span className="text-secondary">{ar ? 'مبيعات نقدي' : 'Cash Sales'}</span><span className="text-accentGreen">+{activeBreakdown.cashSales.toLocaleString()} {currency}</span></div>
                <div className="flex justify-between"><span className="text-secondary">{ar ? 'مرتجعات نقدي' : 'Cash Refunds'}</span><span className="text-red-500">-{activeBreakdown.cashRefunds.toLocaleString()} {currency}</span></div>
                <div className="flex justify-between"><span className="text-secondary">{ar ? 'مقبوضات نقدية' : 'Cash Receipts'}</span><span className="text-accentGreen">+{activeBreakdown.cashReceipts.toLocaleString()} {currency}</span></div>
                <div className="flex justify-between"><span className="text-secondary">{ar ? 'مصروفات نقدية' : 'Cash Expenses'}</span><span className="text-amber-500">-{activeBreakdown.cashExpenses.toLocaleString()} {currency}</span></div>
                <div className="flex justify-between pt-2 border-t border-cardAccent text-sm font-black">
                  <span className="text-textPrimary">{ar ? 'الرصيد المتوقع بالدرج' : 'Expected Drawer Balance'}</span>
                  <span className="text-primary">{activeBreakdown.expectedBalance.toLocaleString()} {currency}</span>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="shift-end-bal" className="text-xs font-black text-secondary uppercase tracking-widest block">
                  {ar ? `الرصيد الفعلي المعدود (${currency})` : `Actual Counted Balance (${currency})`}
                </label>
                <NumberInput placeholder={language === 'ar' ? "0.00" : "0.00"}
                  id="shift-end-bal"
                  type="number"
                  min={0}
                  step="any"
                  autoFocus
                  className="w-full px-3 py-2.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-black text-xl text-center outline-none"
                  value={endBalanceInput}
                  onChange={e => setEndBalanceInput(e.target.value)}
                />
              </div>

              <div className="flex justify-between items-center px-3 py-2 rounded-xl bg-background/40 border border-cardAccent text-xs font-black">
                <span className="text-secondary">{ar ? 'الفرق (العجز / الزيادة)' : 'Variance (Short / Over)'}</span>
                <span className={previewVariance === 0 ? 'text-accentGreen' : previewVariance < 0 ? 'text-red-500' : 'text-accentBlue'}>
                  {previewVariance === 0 ? (ar ? 'متطابق (0)' : 'Matched (0)') : `${previewVariance < 0 ? (ar ? 'عجز' : 'Short') : (ar ? 'زيادة' : 'Over')} ${Math.abs(previewVariance).toLocaleString()} ${currency}`}
                </span>
              </div>
            </div>
            <OutstandingCashNotice currency={currency} />
          </Modal.Body>
          <Modal.Footer>
            <div className="grid grid-cols-2 gap-2 w-full">
              <Button variant="outline" onClick={() => setShowCloseModal(false)}>{ar ? 'إلغاء' : 'Cancel'}</Button>
              <Button variant="danger" onClick={handleConfirmClose}>{ar ? 'تأكيد إغلاق الوردية' : 'Confirm Close Shift'}</Button>
            </div>
          </Modal.Footer>
        </Modal>
      )}
    </div>
  );
};

export default Shifts;

// Table reservations, one day at a time (module `reservations`, web edition).
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, ChevronLeft, ChevronRight, Phone, Plus, Users, Utensils } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { usePermissions } from '../security/usePermissions';
import { useToastStore } from '../store/toastStore';
import { confirmDialog } from '../store/dialogStore';
import { api } from '../services/web/apiClient';
import { Button, EmptyState } from '../components/ui/Atoms';
import { Modal } from '../components/ui/Modal';
import { DateInput, NumberInput, Select } from '../components/ui/fields';
import { localToday } from '../services/pos/promotions';
import { RESERVATION_STATUS_LABELS, timeLabel, type Reservation, type ReservationStatus } from '../services/pos/reservations';

const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
const DURATIONS = [30, 60, 90, 120, 180, 240];
const at = (day: string, time: string) => new Date(`${day}T${time}:00`);
const shiftDay = (day: string, by: number) => { const d = at(day, '12:00'); d.setDate(d.getDate() + by); return localToday(d); };

interface Form { id?: string; version?: number; name: string; phone: string; guests: string; tableId: string; day: string; time: string; duration: number; note: string }

const STATUS_STYLE: Record<ReservationStatus, string> = {
  booked: 'bg-primary/15 text-primary', seated: 'bg-accentGreen/15 text-accentGreen', cancelled: 'bg-red-500/10 text-red-500', no_show: 'bg-amber-500/10 text-amber-500',
};
const field = 'w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold';

const Reservations: React.FC = () => {
  const { tables } = useData();
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { can: allowed } = usePermissions();
  const { addToast } = useToastStore();
  const navigate = useNavigate();
  const [day, setDay] = useState(() => localToday());
  const [list, setList] = useState<Reservation[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const from = at(day, '00:00');
    const to = new Date(from); to.setDate(to.getDate() + 1);
    try {
      const r = await api<{ data: Reservation[] }>('GET', `/api/pos/reservations?from=${from.toISOString()}&to=${to.toISOString()}`);
      setList(r.data); setError('');
    } catch (e) { setList([]); setError((e as Error).message); }
  }, [day]);
  useEffect(() => { setList(null); void load(); const t = setInterval(() => { void load(); }, 60_000); return () => clearInterval(t); }, [load]);

  const tableName = (id: string) => tables.find((t) => t.id === id)?.name ?? (ar ? 'بدون طاولة' : 'No table');

  const openNew = () => setForm({ name: '', phone: '', guests: '2', tableId: '', day, time: '20:00', duration: 90, note: '' });
  const openEdit = (r: Reservation) => setForm({
    id: r.id, version: r.version, name: r.name, phone: r.phone, guests: String(r.guests), tableId: r.tableId,
    day: localToday(new Date(r.startsAt)), time: timeLabel(r.startsAt), duration: r.durationMinutes, note: r.note,
  });

  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    try { await fn(); await load(); return true; }
    catch (e) { addToast((e as Error).message, 'error'); return false; }
    finally { setBusy(false); }
  };

  const save = async () => {
    if (!form) return;
    if (!form.name.trim()) { addToast(ar ? 'اكتب اسم صاحب الحجز' : 'Enter the guest name', 'error'); return; }
    const body = {
      name: form.name, phone: form.phone, guests: Number(form.guests) || 1, tableId: form.tableId,
      startsAt: at(form.day, form.time).toISOString(), durationMinutes: form.duration, note: form.note, version: form.version,
    };
    if (await run(() => (form.id ? api('PATCH', `/api/pos/reservations/${form.id}`, body) : api('POST', '/api/pos/reservations', body)))) {
      setDay(form.day); setForm(null);
      addToast(ar ? 'تم حفظ الحجز' : 'Reservation saved', 'success');
    }
  };

  const setStatus = (r: Reservation, status: ReservationStatus) => run(() => api('PATCH', `/api/pos/reservations/${r.id}`, { status, version: r.version }));

  /** The guest is here: mark the booking and open the table in the sales screen. */
  const arrived = async (r: Reservation) => {
    if (!r.tableId) { addToast(ar ? 'حدد طاولة للحجز أولاً' : 'Choose a table for this booking first', 'warning'); openEdit(r); return; }
    if (!(await setStatus(r, 'seated'))) return;
    localStorage.setItem('selectedTableId', r.tableId); // one-time hand-over to the POS, same as the hall screen
    navigate('/pos');
  };

  const cancel = async (r: Reservation) => {
    if (await confirmDialog(ar ? `إلغاء حجز ${r.name}؟` : `Cancel ${r.name}'s booking?`, { title: ar ? 'إلغاء الحجز' : 'Cancel booking', danger: true })) await setStatus(r, 'cancelled');
  };

  const statusButton = 'px-3 py-1.5 rounded-xl border border-cardAccent bg-background text-xs font-black text-secondary hover:text-textPrimary disabled:opacity-50';

  return (
    <div className="space-y-4 pb-6 font-cairo">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="text-xl font-black text-textPrimary">{ar ? 'الحجوزات' : 'Reservations'}</h2>
          <p className="text-secondary text-xs mt-1 font-bold">{ar ? 'حجوزات الطاولات ليوم واحد. الحجز ينبّه الكاشير ولا يمنعه.' : 'Table bookings for one day. A booking warns the cashier, it does not block.'}</p>
        </div>
        {allowed('reservations', 'create') && <Button onClick={openNew} className="gap-2"><Plus size={18} /> {ar ? 'حجز جديد' : 'New booking'}</Button>}
      </div>

      <div className="flex items-center gap-2">
        <button className={statusButton} aria-label={ar ? 'اليوم السابق' : 'Previous day'} onClick={() => setDay(shiftDay(day, -1))}>{ar ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}</button>
        <div className="w-48"><DateInput value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className={field} aria-label={ar ? 'اليوم' : 'Day'} /></div>
        <button className={statusButton} aria-label={ar ? 'اليوم التالي' : 'Next day'} onClick={() => setDay(shiftDay(day, 1))}>{ar ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}</button>
        <button className={statusButton} onClick={() => setDay(localToday())}>{ar ? 'اليوم' : 'Today'}</button>
      </div>

      {error && <p role="alert" className="text-sm font-black text-red-500">{error}</p>}
      {list === null ? (
        <p className="text-secondary font-bold text-sm">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>
      ) : list.length === 0 ? (
        !error && <div className="bg-surface rounded-3xl border border-cardAccent"><EmptyState icon={CalendarClock} title={ar ? 'لا توجد حجوزات في هذا اليوم' : 'No bookings on this day'} /></div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((r) => (
            <li key={r.id} className="bg-surface rounded-2xl border border-cardAccent p-3 space-y-2">
              <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                  <p className="text-lg font-black text-textPrimary" dir="ltr">{timeLabel(r.startsAt)}</p>
                  <p className="font-black text-textPrimary break-words">{r.name}</p>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-black shrink-0 ${STATUS_STYLE[r.status]}`}>{RESERVATION_STATUS_LABELS[r.status][ar ? 'ar' : 'en']}</span>
              </div>
              <div className="flex flex-wrap gap-3 text-xs font-bold text-secondary">
                <span className="flex items-center gap-1"><Utensils size={13} /> {tableName(r.tableId)}</span>
                <span className="flex items-center gap-1"><Users size={13} /> {r.guests}</span>
                <span>{r.durationMinutes} {ar ? 'دقيقة' : 'min'}</span>
                {r.phone && <a href={`tel:${r.phone}`} className="flex items-center gap-1" dir="ltr"><Phone size={13} /> {r.phone}</a>}
              </div>
              {r.note && <p className="text-xs text-secondary break-words">{r.note}</p>}
              {allowed('reservations', 'update') && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {r.status === 'booked' && <>
                    <Button size="sm" disabled={busy} onClick={() => { void arrived(r); }}>{ar ? 'وصل العميل' : 'Guest arrived'}</Button>
                    <button className={statusButton} disabled={busy} onClick={() => openEdit(r)}>{ar ? 'تعديل' : 'Edit'}</button>
                    <button className={statusButton} disabled={busy} onClick={() => { void setStatus(r, 'no_show'); }}>{ar ? 'لم يحضر' : 'No show'}</button>
                    <button className={statusButton} disabled={busy} onClick={() => { void cancel(r); }}>{ar ? 'إلغاء' : 'Cancel'}</button>
                  </>}
                  {r.status !== 'booked' && <button className={statusButton} disabled={busy} onClick={() => { void setStatus(r, 'booked'); }}>{ar ? 'إرجاع إلى محجوز' : 'Back to booked'}</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {form && (
        <Modal isOpen onClose={() => setForm(null)}>
          <Modal.Header title={form.id ? (ar ? 'تعديل الحجز' : 'Edit booking') : (ar ? 'حجز جديد' : 'New booking')} />
          <Modal.Body>
            <div className="grid grid-cols-2 gap-3 text-xs font-black text-secondary">
              <label className="col-span-2 space-y-1">{ar ? 'اسم صاحب الحجز' : 'Guest name'}
                <input autoFocus className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="space-y-1">{ar ? 'الجوال' : 'Phone'}
                <input className={field} inputMode="tel" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
              <label className="space-y-1">{ar ? 'عدد الأشخاص' : 'Guests'}
                <NumberInput className={field} min={1} value={form.guests} onChange={(e) => setForm({ ...form, guests: e.target.value })} />
              </label>
              <div className="col-span-2 space-y-1">{ar ? 'الطاولة' : 'Table'}
                <Select className={field} value={form.tableId} onChange={(e) => setForm({ ...form, tableId: e.target.value })} aria-label={ar ? 'الطاولة' : 'Table'}>
                  <option value="">{ar ? 'بدون طاولة محددة' : 'No specific table'}</option>
                  {tables.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.capacity})</option>)}
                </Select>
              </div>
              <div className="space-y-1">{ar ? 'التاريخ' : 'Date'}
                <DateInput className={field} value={form.day} onChange={(e) => e.target.value && setForm({ ...form, day: e.target.value })} aria-label={ar ? 'التاريخ' : 'Date'} />
              </div>
              <div className="space-y-1">{ar ? 'الوقت' : 'Time'}
                <Select className={field} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} aria-label={ar ? 'الوقت' : 'Time'}>
                  {(TIMES.includes(form.time) ? TIMES : [form.time, ...TIMES]).map((t) => <option key={t} value={t}>{t}</option>)}
                </Select>
              </div>
              <div className="col-span-2 space-y-1">{ar ? 'المدة' : 'Duration'}
                <Select className={field} value={form.duration} onChange={(e) => setForm({ ...form, duration: Number(e.target.value) })} aria-label={ar ? 'المدة' : 'Duration'}>
                  {(DURATIONS.includes(form.duration) ? DURATIONS : [form.duration, ...DURATIONS]).map((m) => <option key={m} value={m}>{m} {ar ? 'دقيقة' : 'min'}</option>)}
                </Select>
              </div>
              <label className="col-span-2 space-y-1">{ar ? 'ملاحظة' : 'Note'}
                <input className={field} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              </label>
            </div>
          </Modal.Body>
          <Modal.Footer>
            <div className="grid grid-cols-2 gap-2 w-full">
              <Button variant="outline" onClick={() => setForm(null)}>{ar ? 'إلغاء' : 'Close'}</Button>
              <Button disabled={busy} onClick={() => { void save(); }}>{ar ? 'حفظ' : 'Save'}</Button>
            </div>
          </Modal.Footer>
        </Modal>
      )}
    </div>
  );
};

export default Reservations;

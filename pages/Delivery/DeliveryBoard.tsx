// Delivery orders: assign a driver and follow each order until it is delivered (web edition).
import React, { useCallback, useEffect, useState } from 'react';
import { Bike, MapPin, Phone } from 'lucide-react';
import { Button, EmptyState } from '../../components/ui/Atoms';
import { Select } from '../../components/ui/fields';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { usePermissions } from '../../security/usePermissions';
import { useToastStore } from '../../store/toastStore';
import { api } from '../../services/web/apiClient';
import { useDeliveryOptions } from '../../features/delivery/useDeliveryOptions';
import { DELIVERY_STATUS_LABELS, type DeliveryStatus } from '../../services/delivery';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';
import type { DeliveryRow } from '../../server/restaurant/delivery';

const COLUMNS: DeliveryStatus[] = ['pending', 'assigned', 'out', 'delivered', 'returned'];

const DeliveryBoard: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { settings } = useData();
  const currency = ar ? settings.currencyAr : settings.currencyEn;
  const { can: allowed } = usePermissions();
  const { addToast } = useToastStore();
  const { drivers } = useDeliveryOptions();
  const [list, setList] = useState<DeliveryRow[] | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setList((await api<{ data: DeliveryRow[] }>('GET', '/api/pos/delivery')).data); setError(''); }
    catch (e) { setList((l) => l ?? []); setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, 30_000); return () => clearInterval(t); }, [load]);

  const move = async (d: DeliveryRow, status: DeliveryStatus, driverId?: string) => {
    try { await api('PATCH', `/api/pos/delivery/${d.id}`, { status, driverId, version: d.version }); }
    catch (e) { addToast((e as Error).message, 'error'); }
    await load();
  };
  const canUpdate = allowed('deliveries', 'update');

  return (
    <div className="space-y-4 animate-in fade-in duration-500">
      <div>
        <h1 className="text-2xl font-black text-textPrimary">{ar ? 'طلبات التوصيل' : 'Delivery Orders'}</h1>
        <p className="text-secondary text-xs font-bold mt-1">{ar ? 'المرتجع من الطريق: ألغِ الفاتورة من شاشة المبيعات وسيظهر هنا «مرتجع»' : 'Returned from the road: cancel the invoice on the Sales screen and it shows here as returned'}</p>
      </div>
      {error && <p role="alert" className="text-sm font-black text-red-500">{error}</p>}
      {list === null ? <p className="text-secondary font-bold">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
        : list.length === 0 ? <EmptyState icon={Bike} title={ar ? 'لا توجد طلبات توصيل' : 'No delivery orders'} />
          : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {COLUMNS.map((status) => {
                const rows = list.filter((d) => d.status === status);
                return (
                  <section key={status} className="bg-surface border border-cardAccent rounded-2xl p-3 space-y-2">
                    <h2 className="text-sm font-black text-textPrimary">{DELIVERY_STATUS_LABELS[status][language]} ({rows.length})</h2>
                    {rows.map((d) => (
                      <article key={d.id} className="bg-background border border-cardAccent rounded-xl p-3 space-y-1.5 text-xs font-bold text-secondary">
                        <div className="flex justify-between gap-2 text-textPrimary font-black">
                          <span>{d.orderNumber}</span>
                          <span>{new Date(d.createdAt).toLocaleTimeString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <p className="text-textPrimary">{d.name}</p>
                        {d.phone && <a href={`tel:${d.phone}`} dir="ltr" className="flex items-center gap-1 text-primary"><Phone size={12} /> {d.phone}</a>}
                        <p className="flex gap-1"><MapPin size={12} className="shrink-0 mt-0.5" /> <span className="break-words min-w-0">{d.zoneName ? `${d.zoneName} · ` : ''}{d.address}</span></p>
                        {d.note && <p className="text-amber-500">{d.note}</p>}
                        {d.cashDue > 0 && <p className="text-textPrimary">{ar ? 'نقدي مع السائق' : 'Cash to collect'}: {d.cashDue.toFixed(2)} {currency}{d.settledAt ? (ar ? ' · تمت التسوية' : ' · settled') : ''}</p>}
                        {d.driverName && <p>{ar ? 'السائق' : 'Driver'}: {d.driverName}</p>}
                        {canUpdate && (d.status === 'pending' || d.status === 'assigned') && (
                          <Select aria-label={ar ? 'السائق' : 'Driver'} className="w-full px-2 py-1.5 bg-surface border border-cardAccent rounded-lg text-textPrimary font-bold"
                            value={picked[d.id] ?? d.driverId} onChange={(e) => {
                              const id = e.target.value;
                              setPicked((p) => ({ ...p, [d.id]: id }));
                              if (id && id !== d.driverId) void move(d, 'assigned', id);
                            }}>
                            <option value="">{ar ? 'اختر السائق' : 'Choose driver'}</option>
                            {drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </Select>
                        )}
                        {canUpdate && d.status === 'assigned' && (
                          <div className="flex gap-1">
                            <Button size="sm" onClick={() => move(d, 'out')}>{ar ? 'خرج للتوصيل' : 'Out'}</Button>
                            <Button size="sm" variant="outline" onClick={() => { setPicked((p) => ({ ...p, [d.id]: '' })); void move(d, 'pending'); }}>{ar ? 'سحب من السائق' : 'Unassign'}</Button>
                          </div>
                        )}
                        {canUpdate && d.status === 'out' && <Button size="sm" variant="success" onClick={() => move(d, 'delivered')}>{ar ? 'تم التسليم' : 'Delivered'}</Button>}
                      </article>
                    ))}
                  </section>
                );
              })}
            </div>
          )}
    </div>
  );
};

export default DeliveryBoard;

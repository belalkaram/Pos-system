// Cash the drivers hand in. The money is already in the books from the invoice; this records that it arrived.
import React, { useCallback, useEffect, useState } from 'react';
import { Banknote } from 'lucide-react';
import { Button, EmptyState } from '../../components/ui/Atoms';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { usePermissions } from '../../security/usePermissions';
import { useToastStore } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { api } from '../../services/web/apiClient';
import { fromMinor, toMinor } from '../../services/money';
import type { DeliveryRow } from '../../server/restaurant/delivery';

const sum = (rows: DeliveryRow[]) => fromMinor(rows.reduce((s, r) => s + toMinor(r.cashDue), 0));

const DriverSettlement: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { settings } = useData();
  const currency = ar ? settings.currencyAr : settings.currencyEn;
  const { can: allowed } = usePermissions();
  const { addToast } = useToastStore();
  const [list, setList] = useState<DeliveryRow[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setList((await api<{ data: DeliveryRow[] }>('GET', '/api/pos/delivery?scope=open')).data); }
    catch (e) { setList([]); addToast((e as Error).message, 'error'); }
  }, [addToast]);
  useEffect(() => { void load(); }, [load]);

  const owed = (list ?? []).filter((d) => d.cashDue > 0 && !d.settledAt && d.status !== 'returned');
  const drivers = [...new Set(owed.map((d) => d.driverName))];

  const settle = async (name: string, rows: DeliveryRow[]) => {
    const amount = sum(rows).toFixed(2);
    const ok = await confirmDialog(ar ? `استلمت ${amount} ${currency} من ${name}؟` : `Received ${amount} ${currency} from ${name}?`, { title: ar ? 'تسوية نقدية' : 'Settle cash' });
    if (!ok) return;
    setBusy(true);
    try { await api('POST', '/api/pos/delivery/settle', { ids: rows.map((r) => r.id) }); addToast(ar ? 'تمت التسوية' : 'Settled', 'success'); }
    catch (e) { addToast((e as Error).message, 'error'); }
    await load();
    setBusy(false);
  };

  return (
    <div className="space-y-4 animate-in fade-in duration-500">
      <div>
        <h1 className="text-2xl font-black text-textPrimary">{ar ? 'تسوية نقدية السائقين' : 'Driver Cash Settlement'}</h1>
        <p className="text-secondary text-xs font-bold mt-1">{ar ? `إجمالي غير المسوّى: ${sum(owed).toFixed(2)} ${currency}` : `Not handed in: ${sum(owed).toFixed(2)} ${currency}`}</p>
      </div>
      {list === null ? <p className="text-secondary font-bold">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
        : owed.length === 0 ? <EmptyState icon={Banknote} title={ar ? 'لا توجد نقدية مع السائقين' : 'No cash with drivers'} />
          : drivers.map((name) => {
            const mine = owed.filter((d) => d.driverName === name);
            const ready = mine.filter((d) => d.status === 'delivered');
            return (
              <section key={name} className="bg-surface border border-cardAccent rounded-2xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-black text-textPrimary">{name || (ar ? 'بدون سائق' : 'No driver yet')} · {sum(mine).toFixed(2)} {currency}</h2>
                  {allowed('delivery_settlement', 'create') && ready.length > 0 && (
                    <Button size="sm" disabled={busy} onClick={() => settle(name, ready)}>{ar ? `استلام ${sum(ready).toFixed(2)}` : `Receive ${sum(ready).toFixed(2)}`}</Button>
                  )}
                </div>
                {mine.map((d) => (
                  <div key={d.id} className="flex justify-between gap-2 text-xs font-bold text-secondary border-t border-cardAccent pt-2">
                    <span className="min-w-0 truncate">{d.orderNumber} · {d.name}</span>
                    <span className="shrink-0">{d.cashDue.toFixed(2)}{d.status !== 'delivered' && <em className="not-italic text-amber-500"> · {ar ? 'لم يُسلَّم بعد' : 'not delivered yet'}</em>}</span>
                  </div>
                ))}
              </section>
            );
          })}
    </div>
  );
};

export default DriverSettlement;

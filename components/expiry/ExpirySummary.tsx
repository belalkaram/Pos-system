import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useAsync } from '../dynamic/useAsync';
import { api } from '../../services/web/apiClient';
import { Select } from '../ui/fields';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';
import type { ExpiryRow, ExpirySummary as Summary } from '../../server/pos/expiry';

/** Expired and soon-to-expire stock: what is left of each batch after sales, and what it is worth at cost. */
export const ExpirySummary: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const [days, setDays] = useState(30);
  const s = useAsync(() => api<{ data: Summary }>('GET', `/api/pos/expiry-summary?days=${days}`).then((r) => r.data), [days]);
  const money = (n: number) => `${n.toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${ar ? 'ر.س' : 'SAR'}`;

  const panel = (cls: string, title: string, rows: ExpiryRow[], value: number | undefined) => (
    <div className={`rounded-2xl border p-3 min-w-0 ${cls}`}>
      <p className="font-black text-sm">{title}: {rows.length}</p>
      {value !== undefined && <p className="text-xs font-bold">{ar ? 'القيمة بالتكلفة' : 'Value at cost'}: {money(value)}</p>}
      <ul className="mt-2 max-h-64 overflow-y-auto custom-scrollbar divide-y divide-current/10">
        {rows.map((b) => (
          <li key={b.batchId} className="py-1.5 text-xs font-bold">
            <p className="break-words">{ar ? b.nameAr : b.nameEn}{b.batchNo ? ` (${b.batchNo})` : ''}</p>
            <p className="opacity-80 flex flex-wrap gap-x-3">
              <span dir="ltr">{b.expiresOn}</span>
              <span>{ar ? 'المتبقي' : 'Left'} {b.quantity}</span>
              {b.value !== undefined && <span>{money(b.value)}</span>}
            </p>
          </li>
        ))}
        {!rows.length && <li className="py-1.5 text-xs font-bold opacity-70">{ar ? 'لا يوجد' : 'None'}</li>}
      </ul>
    </div>
  );

  return (
    <div className="space-y-2" role="status">
      <div className="flex items-center gap-2">
        <Select aria-label={ar ? 'المدة' : 'Period'} value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-xl border border-cardAccent bg-card px-3 py-2 text-xs font-bold text-textPrimary">
          {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{ar ? `خلال ${d} يوماً` : `Within ${d} days`}</option>)}
        </Select>
        <button type="button" onClick={s.reload} aria-label={ar ? 'تحديث' : 'Refresh'} className="p-2 rounded-xl border border-cardAccent text-secondary hover:text-textPrimary">
          <RefreshCw size={16} />
        </button>
      </div>
      {s.error && <p className="text-xs font-bold text-red-400">{s.error}</p>}
      {s.data && (
        <div className="grid gap-3 md:grid-cols-2">
          {panel('border-red-500/30 bg-red-500/10 text-red-400', ar ? 'منتهية الصلاحية (تُتلف أو تُرجع للمورد)' : 'Expired (dispose or return)', s.data.rows.filter((r) => r.expired), s.data.expiredValue)}
          {panel('border-amber-500/30 bg-amber-500/10 text-amber-500', ar ? `تنتهي خلال ${s.data.days} يوماً` : `Expiring within ${s.data.days} days`, s.data.rows.filter((r) => !r.expired), s.data.soonValue)}
        </div>
      )}
      {s.data && s.data.total > s.data.rows.length && (
        <p className="text-xs font-bold text-amber-500">{ar ? `تظهر أول ${s.data.rows.length} دفعة من ${s.data.total}` : `Showing the first ${s.data.rows.length} of ${s.data.total} batches`}</p>
      )}
    </div>
  );
};

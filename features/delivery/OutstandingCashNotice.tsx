// Warning shown while closing a shift when drivers still hold cash (or orders are still on the road).
import React, { useEffect, useState } from 'react';
import { Bike } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { api } from '../../services/web/apiClient';
import { isWebRuntime } from '../../services/web/runtime';

export const OutstandingCashNotice: React.FC<{ currency: string }> = ({ currency }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const [data, setData] = useState<{ open: number; unsettled: number; amount: number } | null>(null);
  useEffect(() => {
    if (!isWebRuntime()) return;
    let live = true;
    api<{ data: { open: number; unsettled: number; amount: number } }>('GET', '/api/pos/delivery/outstanding')
      .then((r) => { if (live) setData(r.data); }).catch(() => { /* a warning only: closing never depends on it */ });
    return () => { live = false; };
  }, []);
  if (!data || (!data.open && !data.unsettled)) return null;
  return (
    <div role="alert" className="flex items-start gap-2 p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-500 text-xs font-black">
      <Bike size={16} className="shrink-0" />
      <span>
        {ar
          ? `نقدية مع السائقين لم تُسوَّ: ${data.amount.toFixed(2)} ${currency} (${data.unsettled} طلب)، وطلبات لم تُسلَّم: ${data.open}. الرصيد المتوقع بالدرج يشمل هذه النقدية.`
          : `Cash still with drivers: ${data.amount.toFixed(2)} ${currency} (${data.unsettled} orders), not delivered yet: ${data.open}. The expected drawer balance includes this cash.`}
      </span>
    </div>
  );
};

import React from 'react';
import { CalendarClock } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { timeLabel, upcomingFor } from '../../services/pos/reservations';
import { useUpcomingReservations } from './useUpcoming';

/** A warning, never a block: the cashier may still use a table that is booked soon. */
export const ReservationNotice: React.FC<{ tableId: string | null | undefined }> = ({ tableId }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { list, now } = useUpcomingReservations();
  const r = tableId ? upcomingFor(list, tableId, now) : null;
  if (!r) return null;
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs font-black text-amber-500 bg-amber-500/10 border border-amber-500/30 rounded-xl px-2 py-1.5">
      <CalendarClock size={14} className="shrink-0" />
      <span className="min-w-0 break-words">
        {ar ? `الطاولة محجوزة ${timeLabel(r.startsAt)} باسم ${r.name} (${r.guests} أشخاص)` : `Table booked at ${timeLabel(r.startsAt)} for ${r.name} (${r.guests} guests)`}
      </span>
    </p>
  );
};

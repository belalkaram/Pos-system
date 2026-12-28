// Table reservations (restaurant): pure rules shared by the server, the reservations page, the hall and the POS.

export type ReservationStatus = 'booked' | 'seated' | 'cancelled' | 'no_show';

export interface Reservation {
  id: string;
  name: string;
  phone: string;
  guests: number;
  tableId: string;
  /** ISO timestamp */
  startsAt: string;
  durationMinutes: number;
  status: ReservationStatus;
  note: string;
  version: number;
}

export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, { ar: string; en: string }> = {
  booked: { ar: 'محجوز', en: 'Booked' },
  seated: { ar: 'وصل العميل', en: 'Seated' },
  cancelled: { ar: 'ملغى', en: 'Cancelled' },
  no_show: { ar: 'لم يحضر', en: 'No show' },
};

/** A booking that was never touched can still be closed, and a mistake can be put back to booked. */
const NEXT: Record<ReservationStatus, readonly ReservationStatus[]> = {
  booked: ['seated', 'cancelled', 'no_show'],
  seated: ['booked'],
  cancelled: ['booked'],
  no_show: ['booked', 'seated'],
};
export const canChangeReservation = (from: ReservationStatus, to: ReservationStatus) => NEXT[from]?.includes(to) ?? false;

/** A booking that still holds its table. */
export const holdsTable = (s: ReservationStatus) => s === 'booked' || s === 'seated';

export const endsAtMs = (r: Pick<Reservation, 'startsAt' | 'durationMinutes'>) => Date.parse(r.startsAt) + r.durationMinutes * 60_000;

/** Back-to-back bookings (one ends when the next starts) do not overlap. */
export const overlaps = (a: Pick<Reservation, 'startsAt' | 'durationMinutes'>, b: Pick<Reservation, 'startsAt' | 'durationMinutes'>) =>
  Date.parse(a.startsAt) < endsAtMs(b) && Date.parse(b.startsAt) < endsAtMs(a);

/** How long before its time a booking is announced on the hall screen and in the POS. */
export const NOTICE_MINUTES = 180;

/** The booking to warn about for a table right now: still waiting for the guest, starting soon or already due. */
export function upcomingFor(list: readonly Reservation[], tableId: string, now: number, leadMinutes = NOTICE_MINUTES): Reservation | null {
  let best: Reservation | null = null;
  for (const r of list) {
    if (r.status !== 'booked' || r.tableId !== tableId) continue;
    if (now < Date.parse(r.startsAt) - leadMinutes * 60_000 || now >= endsAtMs(r)) continue;
    if (!best || r.startsAt < best.startsAt) best = r;
  }
  return best;
}

export const timeLabel = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

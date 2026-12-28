// Today's waiting bookings, for the hall badge and the POS warning. Empty when the module / page is off,
// on the desktop edition, or while the server cannot be reached.
import { useEffect, useState } from 'react';
import { api } from '../../services/web/apiClient';
import { isWebRuntime } from '../../services/web/runtime';
import { usePermissions } from '../../security/usePermissions';
import { NOTICE_MINUTES, type Reservation } from '../../services/pos/reservations';

export function useUpcomingReservations(): { list: Reservation[]; now: number } {
  const perms = usePermissions();
  const on = isWebRuntime() && perms.hasPage('reservations.list');
  const [state, setState] = useState<{ list: Reservation[]; now: number }>(() => ({ list: [], now: Date.now() }));
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () => {
      const now = Date.now();
      const qs = new URLSearchParams({ from: new Date(now - 12 * 3600_000).toISOString(), to: new Date(now + (NOTICE_MINUTES + 1) * 60_000).toISOString() });
      api<{ data: Reservation[] }>('GET', `/api/pos/reservations?${qs}`)
        .then((r) => { if (live) setState({ list: r.data ?? [], now }); })
        .catch(() => { if (live) setState((s) => ({ ...s, now })); });
    };
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [on]);
  return state;
}

// Zones and drivers for the till and the board. `enabled: false` (module off, desktop, server unreachable
// before the first answer) keeps "delivery" a plain order type.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/web/apiClient';
import { isWebRuntime } from '../../services/web/runtime';

export interface DeliveryOptions {
  enabled: boolean;
  zones: { id: string; name: string; fee: number }[];
  drivers: { id: string; name: string; phone: string }[];
}
const OFF: DeliveryOptions = { enabled: false, zones: [], drivers: [] };

export function useDeliveryOptions(active = true): DeliveryOptions {
  const [options, setOptions] = useState<DeliveryOptions>(OFF);
  const load = useCallback(() => {
    if (!active || !isWebRuntime()) return;
    api<{ data: DeliveryOptions }>('GET', '/api/pos/delivery/options').then((r) => setOptions(r.data)).catch(() => { /* keep the last answer */ });
  }, [active]);
  useEffect(load, [load]);
  return options;
}

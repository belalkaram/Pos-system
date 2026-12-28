import { useEffect, useState } from 'react';
import { NO_MODIFIERS, type ModifierConfig } from '../../../services/pos/modifiers';
import { isWebRuntime } from '../../../services/web/runtime';
import { api } from '../../../services/web/apiClient';

const REFRESH_MS = 5 * 60_000;
/** kept for the session, so leaving the sales screen or losing the connection does not lose the groups */
let cache: ModifierConfig = NO_MODIFIERS;
let cacheOwner = '';

/** Modifier groups from the server (web); none on the desktop build. */
export function useModifiers(storeId: string): ModifierConfig {
  const [config, setConfig] = useState<ModifierConfig>(() => (cacheOwner === storeId ? cache : NO_MODIFIERS));
  useEffect(() => {
    if (!isWebRuntime()) return;
    let stopped = false;
    const load = () => api<{ data: ModifierConfig }>('GET', '/api/pos/modifiers')
      .then((r) => { if (!stopped) { cache = r.data; cacheOwner = storeId; setConfig(r.data); } })
      .catch(() => { /* keep what we have; an item without groups sells as before */ });
    void load();
    const t = setInterval(load, REFRESH_MS);
    return () => { stopped = true; clearInterval(t); };
  }, [storeId]);
  return config;
}

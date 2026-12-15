// Per-device identity & persistent server-assigned device code (J1).
// Zero runtime imports to avoid circular initialization with services/web/runtime.ts -> webBridge.ts.

export const DESKTOP_DEVICE_CODE = '00';
export const DEVICE_ID_KEY = 'pos_device_id';
export const DEVICE_CODES_KEY = 'pos_device_codes';
export const DEVICE_COUNTERS_KEY = 'pos_device_counters';
export const DUPLICATE_PRINTED_ORDERS_KEY = 'duplicate_printed_orders';

let activeTenantId: string | null = null;

export function setActiveDeviceTenant(tenantId: string | null): void {
  activeTenantId = tenantId;
}

export function getActiveDeviceTenant(): string | null {
  return activeTenantId;
}

export function getOrCreateDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_KEY);
      if (existing && /^[a-z0-9-]{8,64}$/.test(existing)) return existing;
      const rnd =
        typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
          ? globalThis.crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      const id = `dev-${rnd}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64);
      localStorage.setItem(DEVICE_ID_KEY, id);
      return id;
    }
  } catch { /* ignore */ }
  return 'dev-local-fallback';
}

function readCodesMap(): Record<string, string> {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DEVICE_CODES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, string>;
      }
    }
  } catch { /* ignore */ }
  return {};
}

export function getDeviceCodeForTenant(tenantId: string | null | undefined): string | undefined {
  if (!tenantId) return undefined;
  const code = readCodesMap()[tenantId];
  return typeof code === 'string' && code.length > 0 ? code : undefined;
}

export function setDeviceCodeForTenant(tenantId: string, code: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const map = readCodesMap();
      map[tenantId] = code;
      localStorage.setItem(DEVICE_CODES_KEY, JSON.stringify(map));
    }
  } catch { /* ignore */ }
}

/** Active device code for document numbering: '00' on desktop, server-assigned '01'/'02'... on web. */
export function getActiveDeviceCode(): string | undefined {
  const isWeb = typeof window !== 'undefined' && Boolean((window as any).ipcRenderer?.isWeb);
  if (!isWeb) return DESKTOP_DEVICE_CODE;
  return getDeviceCodeForTenant(activeTenantId);
}

export type DeviceCounterMap = Record<string, number>;

export function mergeCountersMax(...maps: Array<DeviceCounterMap | null | undefined>): DeviceCounterMap {
  const out: DeviceCounterMap = {};
  for (const m of maps) {
    if (!m || typeof m !== 'object') continue;
    for (const [k, raw] of Object.entries(m)) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > (out[k] ?? 0)) out[k] = n;
    }
  }
  return out;
}

function readAllDeviceCounters(): Record<string, DeviceCounterMap> {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DEVICE_COUNTERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, DeviceCounterMap>;
        }
      }
    }
  } catch { /* ignore */ }
  return {};
}

export function loadDeviceCounters(tenantId: string | null = activeTenantId): DeviceCounterMap {
  const scope = tenantId || '_desktop';
  return { ...(readAllDeviceCounters()[scope] ?? {}) };
}

export function saveDeviceCounters(counters: DeviceCounterMap, tenantId: string | null = activeTenantId): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const scope = tenantId || '_desktop';
      const all = readAllDeviceCounters();
      all[scope] = mergeCountersMax(all[scope], counters);
      localStorage.setItem(DEVICE_COUNTERS_KEY, JSON.stringify(all));
    }
  } catch { /* ignore */ }
}

const PREFIX_TO_TYPE: Record<string, string> = {
  INV: 'sale',
  PUR: 'purchase',
  SRT: 'sale_return',
  PRT: 'purchase_return',
  CN: 'credit_note',
  DN: 'debit_note',
  JE: 'journal',
};

export function maxSeqFromDocs(
  docs: { orders?: any[]; purchases?: any[]; entries?: any[] },
  deviceCode?: string,
): DeviceCounterMap {
  if (!deviceCode) return {};
  const out: DeviceCounterMap = {};
  const re = new RegExp(`^(INV|PUR|SRT|PRT|CN|DN|JE)-${deviceCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
  const scan = (val: unknown) => {
    if (typeof val !== 'string') return;
    const m = re.exec(val.trim());
    if (!m) return;
    const docType = PREFIX_TO_TYPE[m[1]];
    const seq = parseInt(m[2], 10);
    if (docType && Number.isFinite(seq)) {
      const key = `${deviceCode}:${docType}`;
      if (seq > (out[key] ?? 0)) out[key] = seq;
    }
  };
  for (const o of docs.orders ?? []) scan(o?.invoiceNumber);
  for (const p of docs.purchases ?? []) scan(p?.invoiceNumber ?? p?.purchaseNumber);
  for (const e of docs.entries ?? []) scan(e?.entryNumber);
  return out;
}

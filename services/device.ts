// Per-device identity & persistent server-assigned device code (J1).
// Zero runtime imports to avoid circular initialization with services/web/runtime.ts -> webBridge.ts.

export const DESKTOP_DEVICE_CODE = '00';
export const DEVICE_ID_KEY = 'pos_device_id';
export const DEVICE_CODES_KEY = 'pos_device_codes';
export const DUPLICATE_PRINTED_ORDERS_KEY = 'duplicate_printed_orders';

let activeTenantId: string | null = null;

export function setActiveDeviceTenant(tenantId: string | null): void {
  activeTenantId = tenantId;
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

// Minimal JSON client for the API server (same origin; the session lives in an httpOnly cookie).
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

/** Arabic text for transport failures (the server already sends Arabic messages for its own errors). */
export const NETWORK_ERROR = 'تعذر الاتصال بالخادم؛ تحقق من الاتصال بالإنترنت ثم أعد المحاولة';

let clientId: string | null = null;
/** One id per browser tab: the change feed uses it to skip the tab's own writes. */
export function tabClientId(): string {
  if (!clientId) {
    const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
    clientId = `web-${rnd}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64);
  }
  return clientId;
}

let expectedSession: string | null = null;
let sessionChangedHandled = false;
/**
 * The store + user this tab works for ("<tenantId>:<userId>"). Sent with every tenant request: if another tab
 * signs in to another store/user (the cookie is shared), the server answers 409 SESSION_CHANGED instead of letting
 * this tab write into the other store. null = no expectation (signed out / before /api/me).
 */
export function setExpectedSession(v: string | null) { expectedSession = v; sessionChangedHandled = false; }
export function getExpectedSession() { return expectedSession; }
const onSessionChanged = () => {
  if (sessionChangedHandled || typeof window === 'undefined') return;
  sessionChangedHandled = true;
  expectedSession = null;
  // start over with whatever session the browser now holds (its data comes from the server, nothing is mixed)
  window.location.hash = '#/';
  window.location.reload();
};

export interface ApiOptions { signal?: AbortSignal; base?: string; /** default true for tenant paths */ expectSession?: boolean }

export async function api<T = any>(method: string, path: string, body?: unknown, opts: ApiOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch((opts.base ?? '') + path, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        'x-client-id': tabClientId(),
        ...(expectedSession && opts.expectSession !== false && !path.startsWith('/api/auth/') && !path.startsWith('/api/platform') ? { 'x-expect-session': expectedSession } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', NETWORK_ERROR);
  }
  if (res.status === 204) return undefined as T;
  let data: any = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    const err = data?.error;
    if (err?.code === 'SESSION_CHANGED') onSessionChanged();
    throw new ApiError(res.status, err?.code ?? `HTTP_${res.status}`, err?.message ?? 'حدث خطأ غير متوقع، حاول مرة أخرى', err?.fields);
  }
  return data as T;
}

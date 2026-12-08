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

export interface ApiOptions { signal?: AbortSignal; base?: string }

export async function api<T = any>(method: string, path: string, body?: unknown, opts: ApiOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch((opts.base ?? '') + path, {
      method,
      credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), 'x-client-id': tabClientId() },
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
    throw new ApiError(res.status, err?.code ?? `HTTP_${res.status}`, err?.message ?? 'حدث خطأ غير متوقع، حاول مرة أخرى', err?.fields);
  }
  return data as T;
}

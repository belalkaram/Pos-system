// Typed data API (/api/data/:resource): permission-enforced CRUD with field-level projection on the server.
import { api } from './apiClient';

export interface ListResult<T = Record<string, unknown>> { data: T[]; total: number; limit: number; offset: number }
export interface ListParams { q?: string; limit?: number; offset?: number; sort?: string; dir?: 'asc' | 'desc' }

const path = (resource: string, id?: string) => `/api/data/${encodeURIComponent(resource)}${id ? `/${encodeURIComponent(id)}` : ''}`;

export const dataApi = {
  list: <T = Record<string, unknown>>(resource: string, p: ListParams = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return api<ListResult<T>>('GET', `${path(resource)}${qs.size ? `?${qs}` : ''}`);
  },
  /** Every record, page after page: pickers must not stop at the first page of a big catalogue. */
  listAll: async <T = Record<string, unknown>>(resource: string, p: Omit<ListParams, 'limit' | 'offset'> = {}): Promise<T[]> => {
    const out: T[] = [];
    for (;;) {
      const page = await dataApi.list<T>(resource, { ...p, limit: 1000, offset: out.length });
      out.push(...page.data);
      if (!page.data.length || out.length >= page.total) return out;
    }
  },
  get: <T = Record<string, unknown>>(resource: string, id: string) => api<{ data: T }>('GET', path(resource, id)).then((r) => r.data),
  create: <T = Record<string, unknown>>(resource: string, body: Record<string, unknown>) => api<{ data: T }>('POST', path(resource), body).then((r) => r.data),
  update: <T = Record<string, unknown>>(resource: string, id: string, body: Record<string, unknown>) => api<{ data: T }>('PATCH', path(resource, id), body).then((r) => r.data),
  remove: (resource: string, id: string) => api('DELETE', path(resource, id)),
};

import { expect, it, vi } from 'vitest';

const total = 2300;
const api = vi.hoisted(() => vi.fn());
vi.mock('./apiClient', () => ({ api }));
import { dataApi } from './dataApi';

it('listAll reads every page of a big catalogue, and stops', async () => {
  api.mockImplementation(async (_m: string, url: string) => {
    const q = new URL(url, 'http://x').searchParams;
    const offset = Number(q.get('offset') ?? 0), limit = Number(q.get('limit'));
    const n = Math.max(0, Math.min(limit, total - offset));
    return { data: Array.from({ length: n }, (_, i) => ({ id: offset + i })), total, limit, offset };
  });
  const rows = await dataApi.listAll<{ id: number }>('items');
  expect(new Set(rows.map((r) => r.id)).size).toBe(total);
  expect(api).toHaveBeenCalledTimes(3);
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebBridge } from './webBridge';

class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

class StubStorageEvent extends Event {
  readonly key: string | null;
  readonly newValue: string | null;
  constructor(type: string, init?: { key?: string | null; newValue?: string | null }) {
    super(type);
    this.key = init?.key ?? null;
    this.newValue = init?.newValue ?? null;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as unknown as Response;
}

describe('webBridge featuresVersion reload (R2-4)', () => {
  const origWindow = (globalThis as any).window;
  const origStorageEvent = (globalThis as any).StorageEvent;
  const origLocalStorage = (globalThis as any).localStorage;
  const origFetch = globalThis.fetch;

  let winTarget: EventTarget;
  let storage: MemStorage;

  beforeEach(() => {
    winTarget = new EventTarget();
    storage = new MemStorage();
    (globalThis as any).window = {
      addEventListener: winTarget.addEventListener.bind(winTarget),
      removeEventListener: winTarget.removeEventListener.bind(winTarget),
      dispatchEvent: winTarget.dispatchEvent.bind(winTarget),
      location: { hash: '', reload: vi.fn() },
    };
    (globalThis as any).StorageEvent = StubStorageEvent;
    (globalThis as any).localStorage = storage;
  });

  afterEach(() => {
    (globalThis as any).window = origWindow;
    (globalThis as any).StorageEvent = origStorageEvent;
    (globalThis as any).localStorage = origLocalStorage;
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('reloads state, kv, and session on featuresVersion change so newly enabled collections become writable', async () => {
    let phase: 'v1' | 'v2' = 'v1';
    const syncCalls: any[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url === '/api/me') {
        return jsonResponse({
          user: { id: 'u1', username: 'owner', displayName: 'Owner', isOwner: true, mustChangePassword: false, roles: ['owner'] },
          tenant: { id: 't1', name: 'Store', slug: 'store1', vertical: 'supermarket', posMode: 'retail', status: 'active' },
          modules: phase === 'v1' ? ['pos'] : ['pos', 'purchases'],
          disabledPages: phase === 'v1' ? ['purchases'] : [],
          capabilities: [],
          featuresVersion: phase,
          permissions: {},
        });
      }

      if (url === '/api/bridge/state') {
        if (phase === 'v1') {
          return jsonResponse({
            rev: 1,
            collections: { categories: [] },
            values: {},
            access: { read: ['categories'], write: ['categories'] },
          });
        }
        return jsonResponse({
          rev: 2,
          collections: {
            categories: [],
            purchases: [{ id: 'p-srv-1', seq: 1, data: { id: 'p-srv-1', total: 100 } }],
          },
          values: {},
          access: { read: ['categories', 'purchases'], write: ['categories', 'purchases'] },
        });
      }

      if (url.startsWith('/api/bridge/changes')) {
        return jsonResponse({
          rev: 2,
          collections: {},
          values: {},
          featuresVersion: 'v2',
        });
      }

      if (url === '/api/bridge/kv' && method === 'GET') {
        return jsonResponse({
          data: { journal_entries: JSON.stringify([{ id: 'je-1' }]) },
        });
      }

      if (url === '/api/bridge/sync' && method === 'POST') {
        const parsed = JSON.parse(String(init?.body ?? '{}'));
        syncCalls.push(parsed);
        return jsonResponse({ denied: [], rejected: [], rev: 3 });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as any;

    const bridge = createWebBridge();
    await bridge.invoke('auth-session');
    await bridge.invoke('db-read');

    const sessionEvents: any[] = [];
    const storageEvents: Array<{ key: string | null; newValue: string | null }> = [];
    winTarget.addEventListener('auth-session-updated', (e: Event) => {
      sessionEvents.push((e as CustomEvent).detail);
    });
    winTarget.addEventListener('storage', (e: Event) => {
      const se = e as StubStorageEvent;
      storageEvents.push({ key: se.key, newValue: se.newValue });
    });

    phase = 'v2';
    await bridge.invoke('db-changes');

    expect(sessionEvents).toHaveLength(1);
    expect(sessionEvents[0].access.modules).toContain('purchases');
    expect(storageEvents.some((e) => e.key === 'purchases' && e.newValue === JSON.stringify([{ id: 'p-srv-1', total: 100 }]))).toBe(true);

    const ok = await bridge.invoke('db-write', {
      purchases: [
        { id: 'p-srv-1', total: 100 },
        { id: 'p-new-1', total: 250 },
      ],
    });
    expect(ok).toBe(true);
    expect(syncCalls).toHaveLength(1);
    expect(syncCalls[0].collections.purchases.upsert).toEqual([
      expect.objectContaining({ id: 'p-new-1', data: { id: 'p-new-1', total: 250 } }),
    ]);
  });

  it('preserves pendingRetryData, pendingKvOps, and online retry listener across featuresVersion reload', async () => {
    let phase: 'v1' | 'v2' = 'v1';
    let allowSync = false;
    let allowKvPut = false;
    const syncCalls: any[] = [];
    const kvPutCalls: Array<{ url: string; body: any }> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url === '/api/me') {
        return jsonResponse({
          user: { id: 'u1', username: 'owner', displayName: 'Owner', isOwner: true, mustChangePassword: false, roles: ['owner'] },
          tenant: { id: 't1', name: 'Store', slug: 'store1', vertical: 'supermarket', posMode: 'retail', status: 'active' },
          modules: ['pos'],
          disabledPages: [],
          capabilities: [],
          featuresVersion: phase,
          permissions: {},
        });
      }

      if (url === '/api/bridge/state') {
        return jsonResponse({
          rev: phase === 'v1' ? 1 : 2,
          collections: { categories: [] },
          values: {},
          access: { read: ['categories'], write: ['categories'] },
        });
      }

      if (url.startsWith('/api/bridge/changes')) {
        return jsonResponse({
          rev: 2,
          collections: {},
          values: {},
          featuresVersion: 'v2',
        });
      }

      if (url === '/api/bridge/kv' && method === 'GET') {
        return jsonResponse({
          data: { pending_key: 'stale_server_val', other_key: 'fresh_val' },
        });
      }

      if (url === '/api/bridge/sync' && method === 'POST') {
        if (!allowSync) return jsonResponse({ error: { code: 'SERVER_ERROR', message: 'fail' } }, 500);
        syncCalls.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ denied: [], rejected: [], rev: 3 });
      }

      if (url.startsWith('/api/bridge/kv/') && method === 'PUT') {
        if (!allowKvPut) return jsonResponse({ error: { code: 'SERVER_ERROR', message: 'fail' } }, 500);
        kvPutCalls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
        return jsonResponse({ ok: true });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }) as any;

    const bridge = createWebBridge();
    await bridge.invoke('auth-session');
    await bridge.invoke('db-read');

    // Simulate offline/500 failure for both collection write and kv write
    const wrote = await bridge.invoke('db-write', { categories: [{ id: 'c1', name: 'Cat 1' }] });
    expect(wrote).toBe(false);

    storage.setItem('pending_key', 'pending_val');
    await expect(bridge.invoke('db-kv-set', 'pending_key', 'pending_val')).rejects.toThrow();

    // Trigger featuresVersion change while pending retries exist
    phase = 'v2';
    await bridge.invoke('db-changes');

    // Fresh server KV loaded, but pending_key was not overwritten
    expect(storage.getItem('other_key')).toBe('fresh_val');
    expect(storage.getItem('pending_key')).toBe('pending_val');

    // Now come back online and verify pendingRetryData + pendingKvOps still retry
    allowSync = true;
    allowKvPut = true;
    winTarget.dispatchEvent(new Event('online'));

    await vi.waitFor(() => {
      expect(syncCalls).toHaveLength(1);
      expect(kvPutCalls).toHaveLength(1);
    });
    expect(syncCalls[0].collections.categories.upsert).toEqual([
      expect.objectContaining({ id: 'c1', data: { id: 'c1', name: 'Cat 1' } }),
    ]);
    expect(kvPutCalls[0]).toEqual({
      url: '/api/bridge/kv/pending_key',
      body: { value: 'pending_val' },
    });
  });
});

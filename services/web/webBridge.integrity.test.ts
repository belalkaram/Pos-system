// R6 on the browser side: one operation = one batch, nothing reported as saved before it is, no resend loops,
// and a cashier's pending sales are never sent under another cashier.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebBridge } from './webBridge';
import { buildDefaultChart } from '../accounting/chart';
import { diffCollection, keepMerged, mergeRemote, snapshotFrom } from './sync';
import { loadOutbox, outboxSummary } from './outbox';
import { deleteDraftEntry, getMemoryJournal, loadLedger, saveLedger } from '../store';

class MemStorage {
  full = false;
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.full) throw new Error('QuotaExceededError'); this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) }) as unknown as Response;
const entry = (id: string, extra = {}) => ({ id, entryNumber: id, date: '2026-12-20', description: '', status: 'posted' as const, createdAt: new Date().toISOString(), lines: [], ...extra });

describe('web bridge integrity', () => {
  const g = globalThis as any;
  const saved = { window: g.window, localStorage: g.localStorage, fetch: g.fetch };
  let storage: MemStorage;
  let user: string;
  let journal: any[];
  let orders: any[];
  let sent: { user: string; body: any }[];
  let onSync: (body: any) => Response;

  beforeEach(() => {
    storage = new MemStorage(); user = 'u1'; journal = []; orders = []; sent = [];
    onSync = () => reply({ denied: [], rejected: [], rev: 2 });
    const t = new EventTarget();
    g.window = { addEventListener: t.addEventListener.bind(t), removeEventListener: t.removeEventListener.bind(t), dispatchEvent: t.dispatchEvent.bind(t) };
    g.localStorage = storage;
    g.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/me') return reply({ user: { id: user, username: user, displayName: `موظف ${user}`, isOwner: false, mustChangePassword: false, roles: [] }, tenant: { id: 't1', name: 's', slug: 's', vertical: 'cafe', posMode: 'x', status: 'active' }, modules: [], permissions: {} });
      if (url === '/api/bridge/state') return reply({ rev: 1, collections: { orders }, values: {}, access: { read: ['orders', 'treasury'], write: ['orders', 'treasury'] } });
      if (url === '/api/bridge/kv') return reply({ data: { journal_entries: JSON.stringify(journal) } });
      if (url.startsWith('/api/bridge/changes')) return reply({ rev: 2, collections: {}, values: {}, journalEntries: [], journalDeletes: ['d-remote'] });
      if (url === '/api/bridge/sync') { const body = JSON.parse(String(init!.body)); sent.push({ user, body }); return onSync(body); }
      return reply({ data: {} });
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => { g.window = saved.window; g.localStorage = saved.localStorage; g.fetch = saved.fetch; vi.restoreAllMocks(); vi.useRealTimers(); });

  const start = async () => {
    const b = createWebBridge();
    await b.invoke('auth-session');
    await b.invoke('db-read');
    await b.invoke('db-kv-bootstrap');
    return b;
  };
  const post = (...entries: any[]) => { const l = loadLedger(); saveLedger({ ...l, entries: [...l.entries, ...entries] }); };

  it('an entry waits for its sale: both leave in one batch', async () => {
    const b = await start();
    post(entry('je-1', { sourceType: 'sale', sourceId: 'o1' }));
    await b.invoke('db-write', { orders: [] }); // a save that ran before React rendered the sale
    expect(sent).toHaveLength(0);
    await b.invoke('db-write', { orders: [{ id: 'o1', total: 5 }], treasury: [{ id: 'TX-S-o1', referenceId: 'o1' }] });
    expect(sent).toHaveLength(1);
    expect(sent[0].body.journalEntries.map((e: any) => e.id)).toEqual(['je-1']);
    expect(Object.keys(sent[0].body.collections).sort()).toEqual(['orders', 'treasury']);
  });

  it('reports a sale as not saved when the device storage is full, and saves it on retry', async () => {
    const b = await start();
    const data = { orders: [{ id: 'o1', total: 5 }] };
    storage.full = true;
    expect(await b.invoke('db-save-local', data)).toBe(false);
    expect(sent).toHaveLength(0);
    storage.full = false;
    onSync = () => reply({ error: { code: 'X', message: 'x' } }, 500);
    expect(await b.invoke('db-save-local', data)).toBe(true); // offline: safe on the device is enough
    expect(loadOutbox('t1')).toHaveLength(1);
  });

  it('a refused invoice is sent once, never again', async () => {
    const b = await start();
    onSync = () => reply({ denied: [], rejected: [{ collection: 'orders', id: 'o1', code: 'ORDER_TOTALS_MISMATCH', reason: 'x' }], rev: 2 });
    await b.invoke('db-write', { orders: [{ id: 'o1', invoiceNumber: 'INV-1', total: 5 }] });
    expect(loadOutbox('t1')).toHaveLength(0);
    onSync = () => reply({ denied: [], rejected: [], rev: 2 });
    await b.invoke('db-changes');
    await b.invoke('db-write', { orders: [] });
    expect(sent).toHaveLength(1);
  });

  it('a batch the server cannot accept does not hold the ones after it', async () => {
    const b = await start();
    onSync = (body) => (body.collections.orders.upsert[0].id === 'big' ? reply({ error: { code: 'RECORD_TOO_LARGE', message: 'كبير' } }, 413) : reply({ denied: [], rejected: [], rev: 2 }));
    await b.invoke('db-write', { orders: [{ id: 'big' }] });
    await b.invoke('db-write', { orders: [{ id: 'big' }, { id: 'o2' }] });
    expect(sent.map((s) => s.body.collections.orders.upsert.map((u: any) => u.id))).toEqual([['big'], ['o2']]);
    expect(outboxSummary('t1')).toMatchObject({ total: 1, blocked: 1, blockedReason: 'كبير' });
  });

  it('pending sales of one cashier wait for that cashier', async () => {
    let b = await start();
    onSync = () => reply({ error: { code: 'X', message: 'x' } }, 500);
    await b.invoke('db-write', { orders: [{ id: 'o1' }] });
    onSync = () => reply({ denied: [], rejected: [], rev: 2 });
    sent = [];
    user = 'u2';
    b = await start();
    await b.invoke('db-write', { orders: [{ id: 'o9' }] });
    await b.invoke('db-changes');
    expect(sent.map((s) => s.body.collections.orders.upsert.map((u: any) => u.id))).toEqual([['o9']]);
    expect(outboxSummary('t1').others).toEqual([{ userName: 'موظف u1', count: 1 }]);
    user = 'u1';
    b = await start();
    await b.invoke('db-changes');
    expect(sent.at(-1)).toMatchObject({ user: 'u1' });
    expect(sent.at(-1)!.body.collections.orders.upsert[0].id).toBe('o1');
    expect(loadOutbox('t1')).toHaveLength(0);
  });

  it('keeps the journal in memory, not in localStorage, and tells the server about a deleted draft', async () => {
    journal = [entry('p1'), entry('d1', { status: 'draft' }), entry('d-remote', { status: 'draft' })];
    const b = await start();
    expect(getMemoryJournal()).toHaveLength(3);
    expect(deleteDraftEntry('p1')).toBe(false);
    expect(deleteDraftEntry('d1')).toBe(true);
    await b.invoke('db-write', {});
    expect(sent).toHaveLength(1);
    expect(sent[0].body.journalDeletes).toEqual(['d1']);
    await b.invoke('db-changes');
    expect(getMemoryJournal()!.map((e) => e.id)).toEqual(['p1']);
    post(entry('p2'));
    expect(storage.getItem('journal_entries')).toBeNull();
  });

  it('stores the chart of accounts only once it differs from the standard one', async () => {
    const b = await start();
    const chart = buildDefaultChart();
    const puts = () => (g.fetch as any).mock.calls.filter(([url, init]: any[]) => String(url).includes('/kv/chart_of_accounts') && init?.method === 'PUT').length;
    await b.invoke('db-kv-set', 'chart_of_accounts', JSON.stringify(chart));
    expect(puts()).toBe(0);
    await b.invoke('db-kv-set', 'chart_of_accounts', JSON.stringify([{ ...chart[0], nameAr: 'اسم جديد' }, ...chart.slice(1)]));
    expect(puts()).toBe(1);
    // back to the standard chart: a stored one exists, so it is replaced
    await b.invoke('db-kv-set', 'chart_of_accounts', JSON.stringify(chart));
    expect(puts()).toBe(2);
  });

  it('a screen that loaded the journal earlier does not drop entries that arrived since', async () => {
    journal = [entry('p1')];
    await start();
    const old = loadLedger();
    post(entry('p2'));
    saveLedger({ ...old, entries: [...old.entries, entry('p3')] });
    expect(getMemoryJournal()!.map((e) => e.id).sort()).toEqual(['p1', 'p2', 'p3']);
  });
});

describe('a copy taken just before a remote merge', () => {
  it('neither deletes the new record nor sends the old version back', () => {
    const snap = snapshotFrom([{ id: 'a', seq: 1, data: { id: 'a', v: 1 } }]);
    const old = [{ id: 'a', v: 1 }];
    const { snapshot } = mergeRemote(old, { upsert: [{ id: 'a', seq: 1, data: { id: 'a', v: 2 } }, { id: 'b', seq: 2, data: { id: 'b' } }] }, snap);
    const merged = new Map([['a', '{"id":"a","v":1}'], ['b', undefined]]);
    const r = keepMerged(diffCollection(snapshot, old), snapshot, merged);
    expect(r.diff).toEqual({});
    expect(r.next).toEqual(snapshot);
    // a real edit still goes
    const edited = keepMerged(diffCollection(snapshot, [{ id: 'a', v: 3 }, { id: 'b' }]), snapshot, merged);
    expect(edited.diff.upsert?.map((u) => u.id)).toEqual(['a']);
  });
});

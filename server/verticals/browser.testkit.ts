// A minimal "POS browser" for server tests: loads the bridge state like the web app does, runs the pure functions
// of services/business.ts, and sends only the changed records plus the new journal entries to /api/bridge/sync.
import type { Client } from '../testing/harness';
import { buildDefaultChart } from '../../services/accounting/chart';
import type { BusinessOptions, BusinessState, Result } from '../../services/business';

const KEYS = ['inventory', 'stockMovements', 'treasury', 'customers', 'suppliers', 'orders', 'purchases'] as const;

export interface Browser {
  state: BusinessState;
  client: Client;
  /** Reload everything from the server (a page refresh). */
  load(): Promise<void>;
  options(extra?: Partial<BusinessOptions>): BusinessOptions;
  /** Apply a business result and sync the diff. Throws if the function or the server rejected anything. */
  commit(r: Result, values?: Record<string, unknown>): Promise<void>;
  send(body: unknown): Promise<any>;
  menuItems: any[];
  warehouses: any[];
}

export function createBrowser(client: Client, deviceCode: string): Browser {
  const seqs = new Map<string, number>();
  let nextSeq = 1;
  const seqOf = (key: string, id: string) => {
    const k = `${key}:${id}`;
    if (!seqs.has(k)) seqs.set(k, nextSeq++);
    return seqs.get(k)!;
  };

  const b: Browser = {
    client,
    menuItems: [],
    warehouses: [],
    state: null as unknown as BusinessState,
    async load() {
      const res = await client.request('GET', '/api/bridge/state');
      if (res.status !== 200) throw new Error(`state ${res.status} ${JSON.stringify(res.body)}`);
      const kv = (await client.request('GET', '/api/bridge/kv')).body.data as Record<string, string>;
      const list = (name: string) => {
        const rows = (res.body.collections[name] ?? []) as { id: string; seq: number; data: any }[];
        for (const r of rows) { seqs.set(`${name}:${r.id}`, Number(r.seq)); nextSeq = Math.max(nextSeq, Number(r.seq) + 1); }
        return rows.map((r) => r.data);
      };
      b.menuItems = list('menuItems');
      b.warehouses = list('warehouses');
      const entries = JSON.parse(kv.journal_entries ?? '[]');
      b.state = {
        inventory: list('inventory'), stockMovements: list('stockMovements'), treasury: list('treasury'),
        customers: list('customers'), suppliers: list('suppliers'), orders: list('orders'), purchases: list('purchases'),
        counters: b.state?.counters ?? {},
        ledger: { accounts: buildDefaultChart(), entries, lock: {} },
        cancelled: b.state?.cancelled ?? [],
      } as BusinessState;
    },
    options(extra = {}) {
      return {
        menuItems: b.menuItems, warehouseId: b.warehouses[0]?.id ?? '', warehouseIds: b.warehouses.map((w) => w.id),
        allowNegativeStock: false, now: new Date().toISOString(), deviceCode, ...extra,
      };
    },
    async send(body) {
      const res = await client.request('POST', '/api/bridge/sync', body);
      if (res.status !== 200) throw new Error(`sync ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    },
    async commit(r, values) {
      if (r.ok === false) throw new Error(`business: ${(r as { error: string }).error} ${(r as { message: string }).message}`);
      const before = b.state;
      const after = r.state;
      const collections: Record<string, any> = {};
      for (const key of KEYS) {
        const old = new Map((before[key] as { id: string }[]).map((x) => [x.id, JSON.stringify(x)]));
        const upsert = (after[key] as { id: string }[])
          .filter((x) => old.get(x.id) !== JSON.stringify(x))
          .map((x) => ({ id: x.id, seq: seqOf(key, x.id), data: x }));
        const ids = new Set((after[key] as { id: string }[]).map((x) => x.id));
        const del = [...old.keys()].filter((id) => !ids.has(id));
        if (upsert.length || del.length) collections[key] = { upsert, delete: del };
      }
      const known = new Set(before.ledger.entries.map((e) => e.id));
      const journalEntries = after.ledger.entries.filter((e) => !known.has(e.id));
      const body = await b.send({ collections, values, journalEntries });
      if (body.rejected?.length || body.denied?.length) {
        throw new Error(`server rejected: ${JSON.stringify({ rejected: body.rejected, denied: body.denied })}`);
      }
      b.state = after;
    },
  };
  return b;
}

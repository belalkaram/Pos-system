import { beforeEach, describe, expect, it } from 'vitest';
import {
  OUTBOX_KEY,
  diffJournalEntries,
  enqueueOutboxBatch,
  getPendingOutboxCount,
  loadOutbox,
  overlayOutboxOnCollections,
  overlayOutboxOnJournalEntries,
  removeOutboxBatch,
} from './outbox';
import { LOCAL_ONLY_KEYS } from '../../utils/kvBridge';

function createMemStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

describe('R5-2: persistent tenant-scoped outbox', () => {
  beforeEach(() => {
    (globalThis as any).localStorage = createMemStorage();
  });

  it('persists batches in LOCAL_ONLY_KEYS and isolates by tenantId', async () => {
    expect(LOCAL_ONLY_KEYS.has(OUTBOX_KEY)).toBe(true);

    await enqueueOutboxBatch('tenant-A', {
      id: 'ob-1',
      tenantId: 'tenant-A',
      createdAt: '2026-12-15T10:00:00Z',
      collections: { orders: { upsert: [{ id: 'ord-1', seq: 1, data: { id: 'ord-1', invoiceNumber: 'INV-01-000001' } }] } },
      values: {},
      journalEntries: [{ id: 'je-1', entryNumber: 'JE-01-000001' }],
    });

    expect(getPendingOutboxCount('tenant-A')).toBe(1);
    expect(getPendingOutboxCount('tenant-B')).toBe(0);
    expect(loadOutbox('tenant-B')).toEqual([]);

    const overlaidCols = overlayOutboxOnCollections({ orders: [] }, loadOutbox('tenant-A'));
    expect(overlaidCols.orders).toHaveLength(1);
    expect(overlaidCols.orders[0].invoiceNumber).toBe('INV-01-000001');

    const overlaidJe = overlayOutboxOnJournalEntries([], loadOutbox('tenant-A'));
    expect(overlaidJe).toHaveLength(1);
    expect(overlaidJe[0].id).toBe('je-1');

    await removeOutboxBatch('tenant-A', 'ob-1');
    expect(getPendingOutboxCount('tenant-A')).toBe(0);
  });

  it('diffs only new or changed journal entries', () => {
    const base = [{ id: 'je-1', entryNumber: 'JE-1', date: '2026-12-15', description: 'a', status: 'posted', lines: [] }];
    const first = diffJournalEntries(new Map(), base);
    expect(first.delta).toHaveLength(1);

    const second = diffJournalEntries(first.nextFingerprints, [
      ...base,
      { id: 'je-2', entryNumber: 'JE-2', date: '2026-12-15', description: 'b', status: 'posted', lines: [] },
    ]);
    expect(second.delta.map((e) => e.id)).toEqual(['je-2']);
  });
});

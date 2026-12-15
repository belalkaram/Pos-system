import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEVICE_COUNTERS_KEY,
  maxSeqFromDocs,
  mergeCountersMax,
  setActiveDeviceTenant,
} from '../services/device';
import { loadCounters, saveCounters, KEYS } from '../services/store';
import { LOCAL_ONLY_KEYS } from '../utils/kvBridge';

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

describe('R5-3: monotonic device counters that survive session clear', () => {
  beforeEach(() => {
    (globalThis as any).localStorage = createMemStorage();
    setActiveDeviceTenant('tenant-1');
  });

  it('never decreases a counter when saving a smaller value', () => {
    saveCounters({ '01:sale': 7, '01:journal': 7 });
    saveCounters({ '01:sale': 2, '01:journal': 5, '01:purchase': 1 });

    expect(loadCounters()).toEqual({
      '01:sale': 7,
      '01:journal': 7,
      '01:purchase': 1,
    });
  });

  it('keeps pos_device_counters in LOCAL_ONLY_KEYS and restores max after KV reset', () => {
    expect(LOCAL_ONLY_KEYS.has(DEVICE_COUNTERS_KEY)).toBe(true);

    saveCounters({ '05:sale': 12 });
    // Simulate KV invoice_counters being wiped or rolled back on session reset
    localStorage.setItem(KEYS.counters, JSON.stringify({ '05:sale': 2 }));
    expect(loadCounters()['05:sale']).toBe(12);
  });

  it('computes max sequence from docs and merges with local + server counters', () => {
    const docMax = maxSeqFromDocs(
      {
        orders: [{ invoiceNumber: 'INV-05-000009' }, { invoiceNumber: 'INV-04-000050' }],
        purchases: [{ invoiceNumber: 'PUR-05-000003' }],
        entries: [{ entryNumber: 'JE-05-000011' }],
      },
      '05',
    );
    expect(docMax).toEqual({
      '05:sale': 9,
      '05:purchase': 3,
      '05:journal': 11,
    });

    const merged = mergeCountersMax({ '05:sale': 6 }, { '05:sale': 4, '05:journal': 15 }, docMax);
    expect(merged).toEqual({
      '05:sale': 9,
      '05:journal': 15,
      '05:purchase': 3,
    });
  });
});

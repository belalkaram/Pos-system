import { describe, expect, it } from 'vitest';
import { BRIDGE_COLLECTIONS, SECRET_FIELDS } from '../../core/bridge/collections';
import { MODULES } from '../../core/modules/registry';
import { KV_OWNER } from '../bridge/service';
import {
  DATA_SOURCES,
  EXCLUDED_COLLECTIONS,
  EXCLUDED_KV_KEYS,
  EXCLUDED_RESOURCES,
} from './sources/catalog';

describe('MCP Data Sources Catalog Completeness (§6.4)', () => {
  it('covers every non-platform, non-planned resource in MODULES or lists it in EXCLUDED_RESOURCES with a reason', () => {
    const covered = new Set<string>();
    for (const src of DATA_SOURCES) {
      covered.add(src.resource);
      for (const extra of src.coveredResources ?? []) {
        covered.add(extra);
      }
    }

    const missing: string[] = [];
    for (const mod of MODULES) {
      if (mod.platform || mod.status === 'planned') continue;
      for (const res of mod.resources) {
        if (covered.has(res.id)) continue;
        const reason = EXCLUDED_RESOURCES[res.id];
        if (!reason || !reason.trim()) {
          missing.push(`${mod.id}.${res.id}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it('covers every BRIDGE_COLLECTIONS key or lists it in EXCLUDED_COLLECTIONS with a reason', () => {
    const mappedCollections = new Set<string>();
    for (const src of DATA_SOURCES) {
      if (src.storage === 'bridge_records' || src.storage === 'typed_table') {
        mappedCollections.add(src.storageKey);
        // typed_table 'items' corresponds to BRIDGE_COLLECTIONS 'menuItems'
        if (src.storage === 'typed_table' && src.storageKey === 'items') {
          mappedCollections.add('menuItems');
        }
      }
    }

    const missing: string[] = [];
    for (const key of Object.keys(BRIDGE_COLLECTIONS)) {
      if (mappedCollections.has(key)) continue;
      const reason = EXCLUDED_COLLECTIONS[key];
      if (!reason || !reason.trim()) {
        missing.push(key);
      }
    }

    expect(missing).toEqual([]);
  });

  it('covers every KV_OWNER key or lists it in EXCLUDED_KV_KEYS with a reason', () => {
    const mappedKvKeys = new Set(
      DATA_SOURCES.filter((s) => s.storage === 'bridge_kv').map((s) => s.storageKey),
    );

    const missing: string[] = [];
    for (const key of Object.keys(KV_OWNER)) {
      if (mappedKvKeys.has(key)) continue;
      const reason = EXCLUDED_KV_KEYS[key];
      if (!reason || !reason.trim()) {
        missing.push(key);
      }
    }

    expect(missing).toEqual([]);
  });

  it('never exposes forbidden tables, keys, or SECRET_FIELDS', () => {
    const forbiddenIds = new Set([
      'pos_devices',
      'held_carts',
      'pos_held_orders',
      'smart-pos-cart-storage-v2',
    ]);
    for (const src of DATA_SOURCES) {
      expect(forbiddenIds.has(src.id)).toBe(false);
      expect(forbiddenIds.has(src.storageKey)).toBe(false);
      expect(src.storageKey.startsWith('mcp_')).toBe(false);

      for (const field of src.fields) {
        expect(SECRET_FIELDS.has(field.name)).toBe(false);
        expect(field.name.toLowerCase()).not.toContain('password');
        expect(field.name.toLowerCase()).not.toContain('hash');
        expect(field.name.toLowerCase()).not.toMatch(/\bpin\b/);
      }
    }
  });

  it('enforces erp:hr on all HR sources and valid field references on every source', () => {
    const hrSources = DATA_SOURCES.filter((s) => s.domain === 'hr');
    expect(hrSources.map((s) => s.id).sort()).toEqual(['attendance', 'employees', 'loans', 'payroll']);
    for (const hr of hrSources) {
      expect(hr.requiredScope).toBe('erp:hr');
    }

    for (const src of DATA_SOURCES) {
      const names = new Set(src.fields.map((f) => f.name));
      expect(names.size).toBe(src.fields.length);

      const sortField = src.fields.find((f) => f.name === src.defaultSortField);
      expect(sortField).toBeDefined();
      expect(sortField!.sortable).toBe(true);

      if (src.dateField) {
        expect(names.has(src.dateField)).toBe(true);
        expect(src.dateKind).toBeDefined();
      }
    }
  });
});

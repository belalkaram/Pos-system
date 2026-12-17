import { describe, expect, it } from 'vitest';
import { VERTICAL_IDS } from '../../core/modules/registry';
import { DEMO_DATASETS, DEMO_STORES } from './demoData';

describe('demo data (dev stores)', () => {
  it('has one store and one dataset per vertical', () => {
    expect(DEMO_STORES.map((s) => s.vertical).sort()).toEqual([...VERTICAL_IDS].sort());
    for (const v of VERTICAL_IDS) expect(DEMO_DATASETS[v]).toBeDefined();
    const slugs = DEMO_STORES.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('keeps ids and barcodes unique inside each dataset', () => {
    for (const [v, ds] of Object.entries(DEMO_DATASETS)) {
      const menuIds = ds.menuItems.map((m) => m.id);
      const invIds = ds.inventory.map((i) => i.id);
      const barcodes = ds.products.map((p) => p.barcode);
      expect(new Set(menuIds).size, `${v} menu ids`).toBe(menuIds.length);
      expect(new Set(invIds).size, `${v} inventory ids`).toBe(invIds.length);
      expect(new Set(barcodes).size, `${v} barcodes`).toBe(barcodes.length);
    }
  });

  it('only points at categories, ingredients and warehouses that exist', () => {
    for (const [v, ds] of Object.entries(DEMO_DATASETS)) {
      const cats = new Set(ds.categories.map((c) => c.key));
      const inv = new Set(ds.inventory.map((i) => i.id));
      const warehouses = new Set(ds.warehouses.map((w) => w.id));
      for (const m of ds.menuItems) {
        expect(cats.has(m.categoryKey), `${v} ${m.id} category`).toBe(true);
        for (const r of m.recipe) expect(inv.has(r.inventoryItemId), `${v} ${m.id} recipe ${r.inventoryItemId}`).toBe(true);
      }
      for (const p of ds.products) expect(cats.has(p.categoryKey), `${v} ${p.barcode} category`).toBe(true);
      for (const i of ds.inventory) {
        for (const wh of Object.keys(i.warehouseQuantities)) expect(warehouses.has(wh), `${v} ${i.id} warehouse ${wh}`).toBe(true);
      }
    }
  });

  it('uses non-negative SAR prices and sane stock levels', () => {
    for (const [v, ds] of Object.entries(DEMO_DATASETS)) {
      for (const m of ds.menuItems) {
        expect(m.basePrice, `${v} ${m.id}`).toBeGreaterThan(0);
        expect(m.cost, `${v} ${m.id}`).toBeGreaterThanOrEqual(0);
        for (const a of m.addons) expect(a.price, `${v} addon ${a.id}`).toBeGreaterThanOrEqual(0);
      }
      for (const p of ds.products) {
        expect(p.price, `${v} ${p.barcode}`).toBeGreaterThan(0);
        expect(p.costPrice, `${v} ${p.barcode}`).toBeGreaterThanOrEqual(0);
      }
      for (const i of ds.inventory) {
        for (const q of Object.values(i.warehouseQuantities)) expect(q, `${v} ${i.id}`).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

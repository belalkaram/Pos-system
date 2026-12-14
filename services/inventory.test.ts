import { describe, it, expect } from 'vitest';
import * as inv from './inventory';
import { menu, makeInventory } from './testFixtures';
import { allocateNumber } from './numbering';

describe('numbering', () => {
  it('is sequential and gap-free per type', () => {
    let c = {};
    const nums: string[] = [];
    for (let i = 0; i < 3; i++) { const r = allocateNumber(c, 'sale'); nums.push(r.number); c = r.counters; }
    expect(nums).toEqual(['INV-000001', 'INV-000002', 'INV-000003']);
    expect(allocateNumber(c, 'purchase').number).toBe('PUR-000001');
  });
});

describe('inventory', () => {
  it('aggregates recipe requirements, ignoring items without recipe', () => {
    const r = inv.recipeRequirements([{ id: 'm1', quantity: 2 }, { id: 'm2', quantity: 5 }, { id: 'm3', quantity: 9 }], menu);
    expect(r).toEqual([{ itemId: 'i-meat', quantity: 0.4 }, { itemId: 'i-bun', quantity: 2 }, { itemId: 'i-coffee', quantity: 0.1 }]);
  });
  it('deducts per warehouse and records movements', () => {
    const r = inv.deductForSale(makeInventory(), [{ itemId: 'i-meat', quantity: 0.4 }], 'w1', { allowNegative: false, refId: '7', date: 'd' });
    expect(r.ok).toBe(true);
    expect(r.inventory[0].warehouseQuantities).toEqual({ w1: 9.6, w2: 0 });
    expect(r.movements[0]).toMatchObject({ type: 'sale', quantity: 0.4, warehouseId: 'w1' });
  });
  it('blocks negative stock unless allowed, without partial changes', () => {
    const base = makeInventory();
    const blocked = inv.deductForSale(base, [{ itemId: 'i-bun', quantity: 5 }, { itemId: 'i-meat', quantity: 11 }], 'w1', { allowNegative: false, refId: '1', date: 'd' });
    expect(blocked.ok).toBe(false);
    expect(blocked.shortages).toHaveLength(1);
    expect(blocked.inventory).toBe(base);
    const allowed = inv.deductForSale(base, [{ itemId: 'i-meat', quantity: 11 }], 'w1', { allowNegative: true, refId: '1', date: 'd' });
    expect(allowed.inventory[0].warehouseQuantities.w1).toBe(-1);
  });
  it('transfers between warehouses and rejects invalid ones', () => {
    const o = { allowNegative: false, refId: 'T', date: 'd' };
    const t = inv.transfer(makeInventory(), 'i-meat', 'w1', 'w2', 4, o);
    expect(t.inventory[0].warehouseQuantities).toEqual({ w1: 6, w2: 4 });
    expect(t.movements.map(m => m.type)).toEqual(['transfer_out', 'transfer_in']);
    expect(inv.transfer(makeInventory(), 'i-meat', 'w1', 'w2', 40, o).ok).toBe(false);
    expect(inv.transfer(makeInventory(), 'i-meat', 'w1', 'w1', 1, o).ok).toBe(false);
    expect(inv.transfer(makeInventory(), 'i-meat', 'w1', 'w2', 0, o).ok).toBe(false);
  });

  it('converts compatible weight and volume units and leaves matching/unknown units unchanged', () => {
    expect(inv.convertQty(500, 'g', 'kg')).toBe(0.5);
    expect(inv.convertQty(250, 'جم', 'كجم')).toBe(0.25);
    expect(inv.convertQty(1.5, 'كيلو', 'gm')).toBe(1500);
    expect(inv.convertQty(250, 'مل', 'لتر')).toBe(0.25);
    expect(inv.convertQty(2, 'l', 'ml')).toBe(2000);
    expect(inv.convertQty(3, 'kg', 'kg')).toBe(3);
    expect(inv.convertQty(7, 'pc', 'kg')).toBe(7);
  });

  it('computes weighted-moving-average purchase cost including multiple lines for the same item', () => {
    const base = makeInventory(); // i-meat: 10 kg @ 40
    const updated = inv.applyPurchaseCost(base, [
      { itemId: 'i-meat', quantity: 5, unitCost: 55 },
      { itemId: 'i-meat', quantity: 5, unitCost: 65 },
    ]);
    // (10*40 + 5*55 + 5*65) / 20 = 1000 / 20 = 50
    expect(updated.find(i => i.id === 'i-meat')!.costPerUnit).toBe(50);
  });

  it('falls back to FG-<id> then direct retail item id when inventory is passed and menu item has no recipe', () => {
    const inventory = [
      ...makeInventory(),
      { id: 'FG-m3', nameAr: 'ماء مصنع', nameEn: 'Water FG', unit: 'pc', minLevel: 0, costPerUnit: 1, warehouseQuantities: { w1: 10 } },
      { id: 'm-retail', nameAr: 'عصير', nameEn: 'Juice', unit: 'pc', minLevel: 0, costPerUnit: 3, warehouseQuantities: { w1: 5 } },
    ];
    const extraMenu = [
      ...menu,
      { id: 'm-retail', nameAr: 'عصير', nameEn: 'Juice', basePrice: 5, cost: 3, categoryId: 'c', image: '', available: true, variants: [], addons: [] },
    ];
    expect(inv.recipeRequirements([{ id: 'm3', quantity: 2 }, { id: 'm-retail', quantity: 3 }], extraMenu, inventory))
      .toEqual([{ itemId: 'FG-m3', quantity: 2 }, { itemId: 'm-retail', quantity: 3 }]);
  });
});

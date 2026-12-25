import { describe, expect, it } from 'vitest';
import { modifierDifferences, modifierRestoreLines, selectionProblems, toAddons, toggleOption, groupsForItem, type ModifierConfig } from './modifiers';
import { cancelSale, processSale, returnSaleItems, type BusinessState, type Result } from '../business';
import { makeOrder, makeState, menu, opts } from '../testFixtures';
import type { CartItem, Order } from '../../types';

const config: ModifierConfig = {
  groups: [
    { id: 'g-milk', nameAr: 'الحليب', nameEn: 'Milk', min: 1, max: 1, options: [
      { id: 'o-full', nameAr: 'كامل الدسم', nameEn: 'Full', price: 0 },
      { id: 'o-almond', nameAr: 'لوز', nameEn: 'Almond', price: 3, inventoryItemId: 'i-almond', inventoryQty: 200, inventoryUnit: 'ml' },
    ] },
    { id: 'g-extra', nameAr: 'إضافات', nameEn: 'Extras', min: 0, max: 2, options: [
      { id: 'o-shot', nameAr: 'شوت', nameEn: 'Shot', price: 4, inventoryItemId: 'i-coffee', inventoryQty: 9, inventoryUnit: 'g' },
      { id: 'o-van', nameAr: 'فانيلا', nameEn: 'Vanilla', price: 2 },
      { id: 'o-car', nameAr: 'كراميل', nameEn: 'Caramel', price: 2 },
    ] },
  ],
  items: { m2: ['g-milk', 'g-extra'] },
};
const groups = groupsForItem(config, 'm2');

describe('modifier selection rules', () => {
  it('requires the minimum and limits the maximum', () => {
    expect(selectionProblems(groups, new Set())).toEqual([{ groupId: 'g-milk', problem: 'min' }]);
    expect(selectionProblems(groups, new Set(['o-full']))).toEqual([]);
    expect(selectionProblems(groups, new Set(['o-full', 'o-shot', 'o-van', 'o-car']))).toEqual([{ groupId: 'g-extra', problem: 'max' }]);
  });
  it('a pick-one group swaps and a full group ignores more', () => {
    expect([...toggleOption(groups[0], new Set(['o-full']), 'o-almond')]).toEqual(['o-almond']);
    expect([...toggleOption(groups[1], new Set(['o-shot', 'o-van']), 'o-car')]).toEqual(['o-shot', 'o-van']);
  });
  it('items without linked groups are asked nothing', () => {
    expect(groupsForItem(config, 'm1')).toEqual([]);
  });
});

// coffee stocked in kg at 120, almond milk in litres at 10
const state = (): BusinessState => {
  const s = makeState();
  s.inventory.push({ id: 'i-almond', nameAr: 'حليب لوز', nameEn: 'Almond milk', unit: 'L', minLevel: 0, costPerUnit: 10, warehouseQuantities: { w1: 3 } });
  return s;
};
const coffee = (quantity: number, chosen: string[]): CartItem => {
  const addons = toAddons(groups, new Set(chosen));
  return { ...menu.find((m) => m.id === 'm2')!, quantity, selectedAddons: addons, totalItemPrice: 11.5 + addons.reduce((n, a) => n + a.price, 0) };
};
const order = (items: CartItem[]): Order => {
  const total = items.reduce((n, i) => n + i.totalItemPrice * i.quantity, 0);
  const subtotal = Math.round((total / 1.15) * 100) / 100;
  return { ...makeOrder('o1', [], 'cash'), items, total, subtotal, tax: Math.round((total - subtotal) * 100) / 100 };
};
const ok = (r: Result) => { expect(r.ok, JSON.stringify(r)).toBe(true); return (r as Extract<Result, { ok: true }>).state; };
const qty = (s: BusinessState, id: string) => s.inventory.find((i) => i.id === id)!.warehouseQuantities.w1;

describe('modifiers move stock and cost with the sale', () => {
  // two almond-milk coffees with a shot and one plain coffee
  const sold = () => ok(processSale(state(), order([coffee(2, ['o-almond', 'o-shot']), coffee(1, ['o-full'])]), opts()));

  it('deducts the chosen options and adds their cost to COGS', () => {
    const s = sold();
    expect(qty(s, 'i-almond')).toBe(2.6);
    expect(qty(s, 'i-coffee')).toBe(4.922); // 3 x 20 g recipe + 2 x 9 g shot
    expect(s.orders[0].cogs).toBe(13.36); // 0.078 kg x 120 + 0.4 L x 10
  });

  it('cancelling restores everything, from the snapshot on the invoice', () => {
    const s = ok(cancelSale(sold(), 'o1', 'x', opts()));
    expect(qty(s, 'i-almond')).toBe(3);
    expect(qty(s, 'i-coffee')).toBe(5);
  });

  it('a partial return of merged lines gives back the options in proportion, exactly in the end', () => {
    let s = ok(returnSaleItems(sold(), 'o1', [{ id: 'm2', quantity: 1 }], 'x', opts()));
    expect(qty(s, 'i-almond')).toBe(2.733); // a third of 0.4 L
    expect(qty(s, 'i-coffee')).toBe(4.948); // one recipe (20 g) + a third of 18 g
    s = ok(returnSaleItems(s, 'o1', [{ id: 'm2', quantity: 1 }], 'x', opts()));
    s = ok(returnSaleItems(s, 'o1', [{ id: 'm2', quantity: 1 }], 'x', opts()));
    expect(qty(s, 'i-almond')).toBe(3);
    expect(qty(s, 'i-coffee')).toBe(5);
    expect(s.orders[0].refunded!.cogs).toBe(13.36);
  });

  it('returning one item of a mixed invoice reverses that item\'s cost, not a share of the price', () => {
    // water: price 2, cost from a bun 0.50; coffee with almond milk and a shot: price 18.5, cost 5.48
    const water: CartItem = { ...menu.find((m) => m.id === 'm3')!, quantity: 1, selectedAddons: [], totalItemPrice: 2, recipe: [{ inventoryItemId: 'i-bun', quantity: 1 }] };
    const waterMenu = menu.map((m) => (m.id === 'm3' ? { ...m, recipe: water.recipe } : m));
    const o = opts({ menuItems: waterMenu });
    const first = ok(processSale(state(), order([coffee(1, ['o-almond', 'o-shot']), water]), o));
    const s = ok(returnSaleItems(first, 'o1', [{ id: 'm3', quantity: 1 }], 'x', o));
    expect(s.orders[0].refunded!.cogs).toBe(0.5);
  });

  it('reports choices that differ from the settings', () => {
    expect(modifierDifferences([coffee(1, ['o-full'])], config)).toEqual([]);
    const cheap = coffee(1, ['o-almond']);
    cheap.selectedAddons = [{ ...cheap.selectedAddons[0], price: 0 }];
    expect(modifierDifferences([cheap], config)).toHaveLength(1);
    expect(modifierDifferences([coffee(1, [])], config)).toEqual(['m2: group g-milk min not met']);
  });

  it('restore lines are empty without modifiers', () => {
    expect(modifierRestoreLines([coffee(1, [])], state().inventory, new Map([['m2', 1]]))).toEqual([]);
  });
});

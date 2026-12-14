import { describe, it, expect } from 'vitest';
import { processAssetPurchase, revertAssetPurchase, processDepreciation, processProduction, processSale, BusinessState, Result } from './business';
import { makeState, makeOrder, opts } from './testFixtures';
import { accountBalance, trialBalance } from './accounting/reports';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const bal = (s: BusinessState, c: string) => accountBalance(s.ledger.accounts, s.ledger.entries, c);

describe('fixed assets', () => {
  it('purchase posts Dr Fixed assets / Cr Cash and a treasury row', () => {
    const s = ok(processAssetPurchase(makeState(), { id: 'a1', name: 'فرن', value: 12000 }, opts()));
    expect(bal(s, '1210')).toBe(12000);
    expect(bal(s, '1110')).toBe(-12000);
    expect(s.treasury[0]).toMatchObject({ type: 'expense', amount: 12000 });
  });
  it('depreciation posts once per asset+period', () => {
    let s = ok(processAssetPurchase(makeState(), { id: 'a1', name: 'فرن', value: 12000 }, opts()));
    s = ok(processDepreciation(s, { assetId: 'a1', name: 'فرن', amount: 100, period: '2026-12' }, opts()));
    expect(bal(s, '5700')).toBe(100);
    expect(Math.abs(bal(s, '1220'))).toBe(100); // contra-asset (credit-normal)
    expect(processDepreciation(s, { assetId: 'a1', name: 'فرن', amount: 100, period: '2026-12' }, opts()).ok).toBe(false);
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });
  it('revertAssetPurchase reverses asset without depreciation and rejects if depreciation exists', () => {
    let s = ok(processAssetPurchase(makeState(), { id: 'a1', name: 'فرن', value: 12000 }, opts()));
    s = ok(revertAssetPurchase(s, 'a1', opts()));
    expect(s.treasury.some(t => t.id === 'ASSET-a1')).toBe(false);
    expect(bal(s, '1210')).toBe(0);
    expect(bal(s, '1110')).toBe(0);

    let withDep = ok(processAssetPurchase(makeState(), { id: 'a2', name: 'ثلاجة', value: 5000 }, opts()));
    withDep = ok(processDepreciation(withDep, { assetId: 'a2', name: 'ثلاجة', amount: 100, period: '2026-12' }, opts()));
    expect(revertAssetPurchase(withDep, 'a2', opts())).toMatchObject({ ok: false, error: 'asset_has_depreciation' });
  });
});

describe('manufacturing', () => {
  const base = () => makeState();
  const ing = () => { const it = base().inventory[0]; return { it, qty: it.warehouseQuantities['w1'] ?? 0 }; };

  it('consumes raw material and creates the finished product at cost; ledger unchanged', () => {
    const st = base();
    const raw = st.inventory[0];
    const before = raw.warehouseQuantities['w1'];
    const s = ok(processProduction(st, { orderId: 'MO1', outputItemId: 'm9', outputName: 'عجينة', recipeYield: 10, ingredients: [{ itemId: raw.id, quantity: 2 }], quantity: 20 }, opts()));
    expect(s.inventory.find(i => i.id === raw.id)!.warehouseQuantities['w1']).toBeCloseTo(before - 4, 3);
    const fg = s.inventory.find(i => i.id === 'FG-m9')!;
    expect(fg.warehouseQuantities['w1']).toBe(20);
    expect(fg.costPerUnit).toBeCloseTo((4 * raw.costPerUnit) / 20, 2);
    expect(s.ledger.entries).toHaveLength(0);
  });

  it('rejects when raw material is short, and a second completion of the same order', () => {
    const st = base();
    const raw = st.inventory[0];
    expect(processProduction(st, { orderId: 'MO2', outputItemId: 'm9', outputName: 'x', recipeYield: 1, ingredients: [{ itemId: raw.id, quantity: 1e6 }], quantity: 1 }, opts()).ok).toBe(false);
    const s = ok(processProduction(st, { orderId: 'MO3', outputItemId: 'm9', outputName: 'x', recipeYield: 1, ingredients: [{ itemId: raw.id, quantity: 1 }], quantity: 1 }, opts()));
    expect(processProduction(s, { orderId: 'MO3', outputItemId: 'm9', outputName: 'x', recipeYield: 1, ingredients: [{ itemId: raw.id, quantity: 1 }], quantity: 1 }, opts()).ok).toBe(false);
    void ing;
  });

  it('converts ingredient grams to kg inventory and deducts FG-* on POS sale with COGS', () => {
    const st = base();
    const raw = st.inventory[0]; // i-meat in kg @ 40, qty 10
    let s = ok(processProduction(st, {
      orderId: 'MO-G', outputItemId: 'm3', outputName: 'ماء مصنع', recipeYield: 1,
      ingredients: [{ itemId: raw.id, quantity: 250, unit: 'g' }], quantity: 4,
    }, opts()));
    expect(s.inventory.find(i => i.id === raw.id)!.warehouseQuantities['w1']).toBeCloseTo(9, 3);
    const fg = s.inventory.find(i => i.id === 'FG-m3')!;
    expect(fg.warehouseQuantities['w1']).toBe(4);
    expect(fg.costPerUnit).toBe(10); // (1 kg * 40) / 4 = 10
    s = ok(processSale(s, makeOrder('S-FG', [['m3', 2]], 'cash'), opts()));
    expect(s.inventory.find(i => i.id === 'FG-m3')!.warehouseQuantities['w1']).toBe(2);
    expect(bal(s, '5100')).toBe(20);
  });
});

import { processStockAdjustment, processCashTransfer } from './business';
describe('stock adjustment and cash transfer', () => {
  it('count gain: Dr Inventory / Cr Other income; loss: Dr Expense / Cr Inventory; rejects over-issue', () => {
    const st = makeState();
    const raw = st.inventory[0];
    const up = ok(processStockAdjustment(st, { id: 'c1', itemId: raw.id, delta: 5, reason: 'جرد' }, opts()));
    expect(bal(up, '1140')).toBeCloseTo(5 * raw.costPerUnit, 2);
    expect(bal(up, '4400')).toBeCloseTo(5 * raw.costPerUnit, 2);
    const down = ok(processStockAdjustment(up, { id: 'c2', itemId: raw.id, delta: -2, reason: 'جرد' }, opts()));
    expect(bal(down, '5600')).toBeCloseTo(2 * raw.costPerUnit, 2);
    expect(processStockAdjustment(st, { id: 'c3', itemId: raw.id, delta: -1e6, reason: 'x' }, opts()).ok).toBe(false);
    expect(trialBalance(down.ledger.accounts, down.ledger.entries).isBalanced).toBe(true);
  });
  it('cash to bank transfer moves balance between 1110 and 1120', () => {
    const s = ok(processCashTransfer(makeState(), { id: 't1', from: 'cash', to: 'bank', amount: 300 }, opts()));
    expect(bal(s, '1120')).toBe(300);
    expect(bal(s, '1110')).toBe(-300);
    expect(processCashTransfer(s, { id: 't2', from: 'bank', to: 'bank', amount: 1 }, opts()).ok).toBe(false);
  });
});

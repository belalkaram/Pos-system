import { describe, it, expect } from 'vitest';
import { processAssetPurchase, processDepreciation, processProduction, BusinessState, Result } from './business';
import { makeState, opts } from './testFixtures';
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
});

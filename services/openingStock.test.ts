import { describe, it, expect } from 'vitest';
import { processOpeningStock, processSale, BusinessState, Result } from './business';
import { makeOrder, makeState, opts } from './testFixtures';
import { accountBalance, balanceSheet, trialBalance } from './accounting/reports';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const bal = (s: BusinessState, code: string) => accountBalance(s.ledger.accounts, s.ledger.entries, code);

const newItem = { id: 'i-flour', nameAr: 'دقيق', nameEn: 'Flour', unit: 'kg', minLevel: 5, costPerUnit: 4, warehouseQuantities: { w1: 100 } };

describe('opening stock', () => {
  it('posts Dr Inventory / Cr Capital for qty x cost and writes an adjustment movement', () => {
    const s = ok(processOpeningStock(makeState(), newItem, opts()));
    expect(s.inventory.find(i => i.id === 'i-flour')).toBeTruthy();
    expect(bal(s, '1140')).toBe(400);
    expect(bal(s, '3100')).toBe(400);
    expect(s.stockMovements[0]).toMatchObject({ itemId: 'i-flour', type: 'adjustment', quantity: 100, warehouseId: 'w1' });
    expect(trialBalance(s.ledger.accounts, s.ledger.entries).isBalanced).toBe(true);
  });

  it('item without quantity posts nothing', () => {
    const s = ok(processOpeningStock(makeState(), { ...newItem, id: 'i-x', warehouseQuantities: { w1: 0 } }, opts()));
    expect(s.ledger.entries).toHaveLength(0);
    expect(s.stockMovements).toHaveLength(0);
  });

  it('rejects a duplicate id', () => {
    const s = ok(processOpeningStock(makeState(), newItem, opts()));
    expect(processOpeningStock(s, newItem, opts()).ok).toBe(false);
  });

  it('inventory account never goes negative after selling from opening stock', () => {
    // seed opening stock for every ingredient the fixture burger/coffee uses, then sell
    let s: BusinessState = { ...makeState(), inventory: [] };
    for (const it of makeState().inventory) s = ok(processOpeningStock(s, it, opts()));
    s = ok(processSale(s, makeOrder('1', [['m1', 2], ['m2', 1]], 'cash'), opts()));
    expect(bal(s, '1140')).toBeGreaterThan(0);
    // value of remaining physical stock equals the inventory account balance
    const physical = s.inventory.reduce((sum, i) => sum + Object.values(i.warehouseQuantities).reduce((a, q) => a + q, 0) * i.costPerUnit, 0);
    expect(bal(s, '1140')).toBeCloseTo(physical, 2);
    expect(balanceSheet(s.ledger.accounts, s.ledger.entries)).toBeTruthy();
  });
});

import { describe, it, expect } from 'vitest';
import { buildVehicleOrder, vehicleDayTotals, vehicleWarehouseId, isVehicleWarehouse } from './mobileSales';
import { processSale, processTransfer, Result, BusinessState } from './business';
import { makeState, menu, opts } from './testFixtures';
import { trialBalance } from './accounting/reports';

const ok = (r: Result): BusinessState => { if (!r.ok) throw new Error((r as { message?: string }).message); return r.state; };
const settings = { taxRate: 15, serviceRate: 0 };

describe('mobile sales', () => {
  it('vehicle warehouse ids are recognisable', () => {
    expect(isVehicleWarehouse(vehicleWarehouseId('7'))).toBe(true);
    expect(isVehicleWarehouse('wh1')).toBe(false);
  });

  it('builds a VAT-inclusive order that the sale engine accepts, drawing only from the vehicle warehouse', () => {
    let s = makeState();
    const veh = vehicleWarehouseId('v1');
    s = ok(processTransfer(s, 'i-coffee', 'w1', veh, 1, 'تحميل', opts()));
    const m = menu.find(x => x.id === 'm2')!;
    const b = buildVehicleOrder({ id: '9001', lines: [{ itemId: m.id, qty: 1 }], menuItems: menu, settings, method: 'cash', now: '2026-12-04T10:00:00.000Z' });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const r = processSale(s, b.order, opts({ warehouseId: veh, warehouseIds: [veh] }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.state.inventory.find(i => i.id === 'i-coffee')!.warehouseQuantities[veh]).toBeCloseTo(0.98, 5);
    if (r.ok) expect(trialBalance(r.state.ledger.accounts, r.state.ledger.entries).isBalanced).toBe(true);
  });

  it('credit needs a customer', () => {
    const b = buildVehicleOrder({ id: '1', lines: [{ itemId: menu[0].id, qty: 1 }], menuItems: menu, settings, method: 'credit', now: 'x' });
    expect(b.ok).toBe(false);
  });

  it('day totals include only delivered operations of that vehicle/day', () => {
    const ops = [
      { vehicleId: 'v1', date: 'd', status: 'delivered', total: 100, paymentMethod: 'cash' },
      { vehicleId: 'v1', date: 'd', status: 'delivered', total: 50, paymentMethod: 'credit' },
      { vehicleId: 'v1', date: 'd', status: 'pending', total: 999 },
      { vehicleId: 'v2', date: 'd', status: 'delivered', total: 7 },
    ];
    expect(vehicleDayTotals(ops, 'v1', 'd')).toEqual({ salesTotal: 150, cashSales: 100, creditSales: 50, count: 2 });
  });
});

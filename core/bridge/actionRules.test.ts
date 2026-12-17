import { describe, expect, it } from 'vitest';
import { compilePermissions, type Grant } from '../permissions/engine';
import { ROLE_TEMPLATES } from '../roles/templates';
import { COLLECTION_RULES, KV_RULES, denyChange, denyListWrite, denyShiftChange } from './actionRules';

const role = (...grants: [string, string][]) => compilePermissions([{
  slug: 't', nameAr: 't', nameEn: 't', grants: grants.map(([resource, action]) => ({ resource, action }) as Grant),
}]);
const creator = role(['categories', 'view'], ['categories', 'create']);
const rec = { id: '1', name: 'a', balance: 0 };

describe('per-action rules', () => {
  it('create, edit and delete are separate permissions', () => {
    const r = COLLECTION_RULES.categories;
    expect(denyChange(creator, r, 'create', undefined, rec)).toBeNull();
    expect(denyChange(creator, r, 'update', rec, { ...rec, name: 'b' })).toBeTruthy();
    expect(denyChange(creator, r, 'delete')).toBeTruthy();
    expect(denyChange(role(['categories', 'delete']), r, 'delete')).toBeNull();
    expect(denyChange(role(['categories', 'delete']), r, 'create', undefined, rec)).toBeTruthy();
  });

  it('a sale may move a customer balance but not rename or delete the customer', () => {
    const cashier = compilePermissions([ROLE_TEMPLATES.cashier]);
    const r = COLLECTION_RULES.customers;
    expect(denyChange(cashier, r, 'update', rec, { ...rec, balance: 50 })).toBeNull();
    expect(denyChange(cashier, r, 'update', rec, { ...rec, name: 'x' })).toBeTruthy();
    expect(denyChange(cashier, r, 'delete')).toBeTruthy();
  });

  it('cancelling an invoice needs void', () => {
    const before = { id: 'o', status: 'completed' }, after = { id: 'o', status: 'cancelled' };
    expect(denyChange(role(['pos', 'create']), COLLECTION_RULES.orders, 'update', before, after)).toBeTruthy();
    expect(denyChange(role(['sales_invoices', 'void']), COLLECTION_RULES.orders, 'update', before, after)).toBeNull();
  });

  it('list documents are diffed record by record', () => {
    const p = role(['banks', 'create']);
    const one = [{ id: 'b1', name: 'a' }];
    expect(denyListWrite(p, KV_RULES.banks_list, one, [...one, { id: 'b2' }])).toBeNull();
    expect(denyListWrite(p, KV_RULES.banks_list, one, [{ id: 'b1', name: 'z' }])).toBeTruthy();
    expect(denyListWrite(p, KV_RULES.banks_list, one, [])).toBeTruthy();
    expect(denyListWrite(compilePermissions([ROLE_TEMPLATES.owner]), KV_RULES.banks_list, one, [])).toBeNull();
  });

  it('opening or closing a shift needs the shifts permission; a sale updating it does not', () => {
    const waiter = compilePermissions([ROLE_TEMPLATES.waiter]);
    const open = { id: 's1', totalSales: 0 };
    expect(denyShiftChange(waiter, null, open)).toBeTruthy();
    expect(denyShiftChange(waiter, open, null)).toBeTruthy();
    expect(denyShiftChange(waiter, open, { ...open, totalSales: 50 })).toBeNull();
    expect(denyShiftChange(compilePermissions([ROLE_TEMPLATES.cashier]), null, open)).toBeNull();
  });
});

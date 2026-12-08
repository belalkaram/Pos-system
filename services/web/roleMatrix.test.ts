import { describe, expect, it } from 'vitest';
import { fieldRuleOf, pruneToCatalog, scopeOf, setAllActions, setFieldRule, setScope, slugify, toggleGrant } from './roleMatrix';
import type { Action } from '../../core/permissions/engine';

const ACTS: Action[] = ['view', 'create', 'update', 'delete'];

describe('role matrix helpers', () => {
  it('turning on an action also grants view', () => {
    const g = toggleGrant([], 'orders', 'update', true, ACTS);
    expect(g.map((x) => x.action).sort()).toEqual(['update', 'view']);
    expect(g.every((x) => x.scope === 'all')).toBe(true);
  });
  it('turning view off removes every action of that resource only', () => {
    let g = setAllActions([], 'orders', ACTS, true);
    g = toggleGrant(g, 'customers', 'view', true, ['view']);
    g = toggleGrant(g, 'orders', 'view', false, ACTS);
    expect(g).toEqual([{ resource: 'customers', action: 'view', scope: 'all' }]);
  });
  it('removing one action keeps the rest', () => {
    const g = toggleGrant(setAllActions([], 'orders', ACTS, true), 'orders', 'delete', false, ACTS);
    expect(g.map((x) => x.action)).toEqual(['view', 'create', 'update']);
  });
  it('scope is kept per resource across toggles', () => {
    let g = toggleGrant([], 'orders', 'view', true, ACTS);
    g = setScope(g, 'orders', 'own');
    g = toggleGrant(g, 'orders', 'create', true, ACTS);
    expect(scopeOf(g, 'orders')).toBe('own');
    expect(g.every((x) => x.scope === 'own')).toBe(true);
  });
  it('does not grant actions the resource does not have', () => {
    expect(toggleGrant([], 'reports', 'view', true, ['view']).length).toBe(1);
    expect(setAllActions([], 'reports', ['view'], true)).toEqual([{ resource: 'reports', action: 'view', scope: 'all' }]);
  });
  it('field rules: write is the default and is not stored', () => {
    let r = setFieldRule([], 'menu_items', 'cost', 'hidden');
    expect(fieldRuleOf(r, 'menu_items', 'cost')).toBe('hidden');
    r = setFieldRule(r, 'menu_items', 'cost', 'read');
    expect(r).toEqual([{ resource: 'menu_items', field: 'cost', access: 'read' }]);
    r = setFieldRule(r, 'menu_items', 'cost', 'write');
    expect(r).toEqual([]);
    expect(fieldRuleOf(r, 'menu_items', 'cost')).toBe('write');
  });
  it('prunes grants of resources no longer in the catalog', () => {
    const g = [{ resource: 'orders', action: 'view' as Action, scope: 'all' as const }, { resource: 'gone', action: 'view' as Action, scope: 'all' as const }];
    expect(pruneToCatalog(g, new Set(['orders']))).toEqual([g[0]]);
  });
  it('slugify produces a valid role slug', () => {
    const re = /^[a-z][a-z0-9_]{1,40}$/;
    for (const n of ['Senior Cashier', '  Kitchen-2 ', '2nd shift', 'X'.repeat(80)]) expect(slugify(n)).toMatch(re);
    expect(slugify('Senior Cashier')).toBe('senior_cashier');
  });
});

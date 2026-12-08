import { describe, it, expect } from 'vitest';
import {
  can, compilePermissions, fieldAccess, guardWrite, projectRecord, scopeOf, type RoleDefinition,
} from '../core/permissions/engine';
import { ROLE_TEMPLATES, grantsFor, templatesFor } from '../core/roles/templates';
import { MODULES, getResource } from '../core/modules/registry';
import { VERTICALS } from '../core/tenancy/tenancy';

const role = (r: Partial<RoleDefinition>): RoleDefinition => ({ slug: 'x', nameAr: 'x', nameEn: 'x', grants: [], ...r });

describe('permission engine', () => {
  it('denies by default and allows granted actions only', () => {
    const p = compilePermissions([role({ grants: [{ resource: 'customers', action: 'view' }] })]);
    expect(can(p, 'customers', 'view')).toBe(true);
    expect(can(p, 'customers', 'delete')).toBe(false);
    expect(can(p, 'items', 'view')).toBe(false);
  });

  it('supports wildcards', () => {
    const p = compilePermissions([role({ grants: [{ resource: 'customers', action: '*' }, { resource: '*', action: 'view' }] })]);
    expect(can(p, 'customers', 'delete')).toBe(true);
    expect(can(p, 'items', 'view')).toBe(true);
    expect(can(p, 'items', 'delete')).toBe(false);
  });

  it('enforces own / branch scopes against a record', () => {
    const p = compilePermissions([role({ grants: [
      { resource: 'sales_invoices', action: 'view', scope: 'own' },
      { resource: 'shifts', action: 'view', scope: 'branch' },
    ] })]);
    const me = { userId: 'u1', userBranchIds: ['b1'] };
    expect(can(p, 'sales_invoices', 'view')).toBe(true); // "some records"
    expect(can(p, 'sales_invoices', 'view', { ...me, ownerId: 'u1' })).toBe(true);
    expect(can(p, 'sales_invoices', 'view', { ...me, ownerId: 'u2' })).toBe(false);
    expect(can(p, 'sales_invoices', 'view', { ...me, ownerId: null })).toBe(false);
    expect(can(p, 'shifts', 'view', { ...me, branchId: 'b1' })).toBe(true);
    expect(can(p, 'shifts', 'view', { ...me, branchId: 'b2' })).toBe(false);
  });

  it('merging roles keeps the widest scope and the most permissive field access', () => {
    const a = role({ grants: [{ resource: 'items', action: 'view', scope: 'own' }], fieldRules: [{ resource: 'items', field: 'costPrice', access: 'hidden' }] });
    const b = role({ grants: [{ resource: 'items', action: 'view', scope: 'branch' }] });
    const p = compilePermissions([a, b]);
    expect(scopeOf(p, 'items', 'view')).toBe('branch');
    expect(fieldAccess(p, 'items', 'costPrice')).toBe('read');
    expect(fieldAccess(compilePermissions([a]), 'items', 'costPrice')).toBe('hidden');
  });

  it('explicit field rules cannot widen what actions allow', () => {
    const p = compilePermissions([role({ grants: [{ resource: 'items', action: 'view' }], fieldRules: [{ resource: 'items', field: 'price', access: 'write' }] })]);
    expect(fieldAccess(p, 'items', 'price')).toBe('read');
    expect(fieldAccess(p, 'customers', 'name')).toBe('hidden');
  });

  it('projectRecord hides fields and prototype keys', () => {
    const p = compilePermissions([role({ grants: [{ resource: 'items', action: 'view' }], fieldRules: [{ resource: 'items', field: 'costPrice', access: 'hidden' }] })]);
    const rec = JSON.parse('{"id":"1","price":10,"costPrice":6,"__proto__":{"admin":true}}');
    const out = projectRecord(p, 'items', rec);
    expect(out).toEqual({ id: '1', price: 10 });
    expect((out as any).admin).toBeUndefined();
  });

  it('guardWrite blocks unauthorised actions, read-only fields and mass assignment', () => {
    const p = compilePermissions([role({
      grants: [{ resource: 'items', action: 'update' }, { resource: 'items', action: 'view' }],
      fieldRules: [{ resource: 'items', field: 'costPrice', access: 'read' }],
    })]);
    expect(guardWrite(p, 'items', 'create', { name: 'x' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    const r = guardWrite(p, 'items', 'update', JSON.parse('{"price":12,"costPrice":1,"tenantId":"evil","__proto__":{"x":1}}'), { protectedFields: ['tenantId', 'id'] });
    expect(r.ok).toBe(true);
    expect(r.data).toEqual({ price: 12 });
    expect(r.deniedFields.sort()).toEqual(['__proto__', 'costPrice', 'tenantId'].sort());
  });

  it('superuser can do everything but still cannot write protected fields', () => {
    const p = compilePermissions([ROLE_TEMPLATES.owner]);
    expect(can(p, 'anything', 'delete')).toBe(true);
    expect(guardWrite(p, 'items', 'update', { price: 1, id: 'other' }, { protectedFields: ['id'] }).data).toEqual({ price: 1 });
  });

  it('grantsFor rejects unknown resources (typos never silently grant nothing)', () => {
    expect(() => grantsFor(['custmers'])).toThrow(/Unknown resource/);
  });
});

describe('role templates', () => {
  it('cashier: sells, cannot void/refund/discount, cannot delete, cannot see costs', () => {
    const p = compilePermissions([ROLE_TEMPLATES.cashier]);
    expect(can(p, 'pos', 'create')).toBe(true);
    for (const a of ['void', 'refund', 'discount', 'price_override'] as const) expect(can(p, 'pos', a)).toBe(false);
    expect(can(p, 'customers', 'delete')).toBe(false);
    expect(can(p, 'system_settings', 'view')).toBe(false);
    expect(fieldAccess(p, 'items', 'costPrice')).toBe('hidden');
    expect(fieldAccess(p, 'items', 'price')).toBe('read');
    expect(can(p, 'sales_invoices', 'view', { userId: 'c1', ownerId: 'c2' })).toBe(false);
  });

  it('every vertical seeds only existing templates, all of which compile', () => {
    for (const v of Object.values(VERTICALS)) {
      const t = templatesFor(v.roleTemplates);
      expect(t.length).toBe(v.roleTemplates.length);
      for (const r of t) expect(() => compilePermissions([r])).not.toThrow();
    }
  });

  it('every template grant targets a registered resource and a supported action', () => {
    for (const t of Object.values(ROLE_TEMPLATES)) {
      for (const g of t.grants) {
        const res = getResource(g.resource);
        expect(res, `${t.slug}: ${g.resource}`).toBeTruthy();
        expect(res!.actions).toContain(g.action);
      }
    }
  });
});

describe('module registry integrity', () => {
  it('ids, resource ids and page paths are unique', () => {
    const ids = MODULES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    const res = MODULES.flatMap((m) => m.resources.map((r) => r.id));
    expect(new Set(res).size).toBe(res.length);
    const paths = MODULES.flatMap((m) => m.pages.map((p) => p.path));
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('pages reference resources of their own module; requires point to real modules', () => {
    for (const m of MODULES) {
      for (const pg of m.pages) if (pg.resource) expect(m.resources.map((r) => r.id), `${m.id} ${pg.path}`).toContain(pg.resource);
      for (const d of m.requires ?? []) expect(MODULES.some((x) => x.id === d), `${m.id} requires ${d}`).toBe(true);
    }
  });

  it('vertical default modules exist', () => {
    for (const v of Object.values(VERTICALS)) for (const id of v.defaultModules) expect(MODULES.some((m) => m.id === id), id).toBe(true);
  });
});

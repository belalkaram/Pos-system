import { describe, expect, it } from 'vitest';
import { assertSafeIdentifier, hubDbName, normalizePrefix, quoteIdent, SLUG, tenantDbName } from './identifiers';
import { pgliteCluster } from './cluster';
import { migrate, MigrationChecksumError } from './migrate';
import { TENANT_MIGRATIONS } from './migrations';
import { Topology } from './topology';

describe('identifiers', () => {
  it('accepts only lowercase safe identifiers', () => {
    expect(assertSafeIdentifier('pos_hub_cafe')).toBe('pos_hub_cafe');
    for (const bad of ['Pos', '1abc', 'a-b', 'a"; DROP DATABASE x; --', 'a b', '', 'x'.repeat(64)]) {
      expect(() => assertSafeIdentifier(bad), bad).toThrow();
    }
    expect(quoteIdent('items')).toBe('"items"');
  });

  it('derives database names from immutable ids, never from user input', () => {
    expect(hubDbName('pos_', 'restaurant')).toBe('pos_hub_restaurant');
    expect(tenantDbName('pos_', 'cafe', '3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toBe('pos_t_cf_3f2504e04f89');
    expect(() => tenantDbName('pos_', 'cafe', 'my store')).toThrow();
    expect(() => normalizePrefix('bad-prefix')).toThrow();
    expect(normalizePrefix('')).toBe('');
  });

  it('store slugs', () => {
    for (const ok of ['abcd', 'my-market', 'cafe24']) expect(SLUG.test(ok), ok).toBe(true);
    for (const bad of ['ab', '-abc', 'abc-', 'ABC', 'a_b_c', 'سوبر', '../x']) expect(SLUG.test(bad), bad).toBe(false);
  });
});

describe('migration runner', () => {
  it('applies in order once, records checksums, refuses edited migrations and rolls back failures', async () => {
    const cluster = await pgliteCluster();
    try {
      await cluster.createDatabase('m1');
      const db = cluster.connect('m1');
      const set = [{ id: '0001_a', sql: 'CREATE TABLE a (id INT)' }, { id: '0002_b', sql: 'CREATE TABLE b (id INT)' }];
      expect((await migrate(db, 'tenant', set)).applied).toEqual(['0001_a', '0002_b']);
      expect((await migrate(db, 'tenant', set)).applied).toEqual([]);
      await expect(migrate(db, 'tenant', [{ ...set[0], sql: 'CREATE TABLE a (id BIGINT)' }])).rejects.toBeInstanceOf(MigrationChecksumError);
      // a failing migration leaves nothing half-applied
      await expect(migrate(db, 'tenant', [...set, { id: '0003_bad', sql: 'CREATE TABLE c (id INT); SELECT * FROM missing_table' }])).rejects.toThrow();
      const c = await db.query("SELECT to_regclass('c') AS t");
      expect(c.rows[0]).toEqual({ t: null });
      await expect(migrate(db, 'tenant', [set[1], set[0]])).rejects.toThrow(/ordered/);
    } finally {
      await cluster.dispose();
    }
  });

  it('0007_split_financial_statements splits role_grants without losing permissions or failing on conflicts', async () => {
    const cluster = await pgliteCluster();
    try {
      await cluster.createDatabase('m_split');
      const db = cluster.connect('m_split');
      const splitIdx = TENANT_MIGRATIONS.findIndex((m) => m.id === '0007_split_financial_statements');
      const before = TENANT_MIGRATIONS.slice(0, splitIdx);
      await migrate(db, 'tenant', before);

      const { rows: [role] } = await db.query<{ id: string }>(
        `INSERT INTO roles (slug, name_ar, name_en) VALUES ('acc', 'محاسب', 'Accountant') RETURNING id`,
      );
      await db.query(
        `INSERT INTO role_grants (role_id, resource, action, scope) VALUES
          ($1, 'financial_statements', 'view', 'branch'),
          ($1, 'financial_statements', 'export', 'all'),
          ($1, 'trial_balance', 'view', 'own')`,
        [role.id],
      );

      const res = await migrate(db, 'tenant', TENANT_MIGRATIONS);
      expect(res.applied).toContain('0007_split_financial_statements');

      const { rows } = await db.query<{ resource: string; action: string; scope: string }>(
        `SELECT resource, action, scope FROM role_grants WHERE role_id = $1 ORDER BY resource, action`,
        [role.id],
      );
      expect(rows).toEqual([
        { resource: 'balance_sheet', action: 'export', scope: 'all' },
        { resource: 'balance_sheet', action: 'view', scope: 'branch' },
        { resource: 'income_statement', action: 'export', scope: 'all' },
        { resource: 'income_statement', action: 'view', scope: 'branch' },
        { resource: 'trial_balance', action: 'export', scope: 'all' },
        { resource: 'trial_balance', action: 'view', scope: 'own' },
      ]);
    } finally {
      await cluster.dispose();
    }
  });
});

describe('topology', () => {
  it('requires a main cluster and rejects unknown server keys', async () => {
    expect(() => new Topology({ clusters: {} })).toThrow();
    const main = await pgliteCluster();
    const t = new Topology({ clusters: { main } });
    expect(() => t.cluster('eu1')).toThrow(/DATABASE_URL_EU1/);
    await t.close();
  });
});

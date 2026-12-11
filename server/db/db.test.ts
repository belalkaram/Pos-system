import { describe, expect, it } from 'vitest';
import { assertSafeIdentifier, hubDbName, normalizePrefix, quoteIdent, SLUG, tenantDbName } from './identifiers';
import { pgliteCluster } from './cluster';
import { migrate, MigrationChecksumError } from './migrate';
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

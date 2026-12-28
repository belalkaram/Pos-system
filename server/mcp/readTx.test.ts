import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pgliteDb, pgDb, type Db } from '../db/driver';
import { readTx } from './readTx';

const backends: Array<{ name: string; create: () => Promise<{ db: Db; cleanup: () => Promise<void> }> }> = [
  {
    name: 'pglite',
    create: async () => {
      const lite = new PGlite();
      const db = pgliteDb('test-pglite', lite);
      await db.exec('CREATE TABLE t_items (id INT PRIMARY KEY, name TEXT NOT NULL)');
      await db.query('INSERT INTO t_items (id, name) VALUES ($1, $2)', [1, 'Coffee']);
      return { db, cleanup: () => db.close() };
    },
  },
];

if (process.env.TEST_PG_ADMIN_URL) {
  backends.push({
    name: 'postgres',
    create: async () => {
      const db = pgDb('test-pg', process.env.TEST_PG_ADMIN_URL!, { max: 2 });
      const tbl = `mcp_readtx_test_${Date.now()}`;
      await db.exec(`CREATE TEMP TABLE IF NOT EXISTS ${tbl} (id INT PRIMARY KEY, name TEXT NOT NULL)`);
      // Use a regular table in public schema and clean it up in cleanup()
      await db.exec('CREATE TABLE IF NOT EXISTS mcp_readtx_probe (id INT PRIMARY KEY, name TEXT NOT NULL)');
      await db.query('INSERT INTO mcp_readtx_probe (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [1, 'Coffee']);
      return {
        db,
        cleanup: async () => {
          await db.exec('DROP TABLE IF EXISTS mcp_readtx_probe').catch(() => {});
          await db.close();
        },
      };
    },
  });
}

describe('readTx (database-enforced READ ONLY)', () => {
  for (const backend of backends) {
    it(`allows SELECT and rejects INSERT/UPDATE/DELETE/DDL inside readTx on ${backend.name}`, async () => {
      const { db, cleanup } = await backend.create();
      const table = backend.name === 'postgres' ? 'mcp_readtx_probe' : 't_items';
      try {
        const rows = await readTx(db, async (q) => {
          const r = await q.query<{ id: number; name: string }>(`SELECT id, name FROM ${table} ORDER BY id`);
          return r.rows;
        });
        expect(rows).toEqual([{ id: 1, name: 'Coffee' }]);

        await expect(
          readTx(db, (q) => q.query(`INSERT INTO ${table} (id, name) VALUES ($1, $2)`, [2, 'Tea'])),
        ).rejects.toThrow(/read-only/i);

        await expect(
          readTx(db, (q) => q.query(`UPDATE ${table} SET name = $2 WHERE id = $1`, [1, 'Latte'])),
        ).rejects.toThrow(/read-only/i);

        await expect(
          readTx(db, (q) => q.query(`DELETE FROM ${table} WHERE id = $1`, [1])),
        ).rejects.toThrow(/read-only/i);

        await expect(
          readTx(db, (q) => q.query('CREATE TABLE should_fail (id INT)')),
        ).rejects.toThrow(/read-only/i);

        await expect(
          readTx(db, (q) => q.exec('SELECT 1')),
        ).rejects.toThrow(/Multi-statement exec/);

        // Subsequent writes outside readTx continue working normally on the same Db
        await db.query(`INSERT INTO ${table} (id, name) VALUES ($1, $2)`, [2, 'Tea']);
        const after = await readTx(db, (q) => q.query<{ id: number }>(`SELECT id FROM ${table} ORDER BY id`));
        expect(after.rows.map((r) => r.id)).toEqual([1, 2]);
      } finally {
        await cleanup();
      }
    });
  }
});

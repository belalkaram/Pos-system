// Ordered, checksummed, transactional migrations. Same runner for directory / hub / tenant databases.
import { createHash } from 'node:crypto';
import type { Db } from './driver';

export interface Migration {
  /** zero-padded, ordered: "0001_init" */
  id: string;
  sql: string;
}

export type MigrationSet = 'directory' | 'hub' | 'tenant';

const checksum = (sql: string) => createHash('sha256').update(sql.replace(/\r\n/g, '\n').trim()).digest('hex');
// stable 32-bit key per migration set for pg_advisory_xact_lock
const LOCK_KEY: Record<MigrationSet, number> = { directory: 0x5e1d0001, hub: 0x5e1d0002, tenant: 0x5e1d0003 };

export class MigrationChecksumError extends Error {
  constructor(public readonly migrationId: string) { super(`Migration ${migrationId} was modified after being applied`); }
}

export interface MigrateResult { db: string; applied: string[]; skipped: number }

export async function migrate(db: Db, set: MigrationSet, migrations: readonly Migration[]): Promise<MigrateResult> {
  const ids = migrations.map((m) => m.id);
  if (new Set(ids).size !== ids.length || [...ids].sort().join() !== ids.join()) throw new Error(`${set}: migration ids must be unique and ordered`);

  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

  const applied: string[] = [];
  let skipped = 0;
  for (const m of migrations) {
    const sum = checksum(m.sql);
    const done = await db.tx(async (q) => {
      // serialise concurrent runners (two API instances booting at once)
      await q.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY[set]]);
      const { rows } = await q.query<{ checksum: string }>('SELECT checksum FROM schema_migrations WHERE id = $1', [m.id]);
      if (rows[0]) {
        if (rows[0].checksum !== sum) throw new MigrationChecksumError(m.id);
        return false;
      }
      await q.exec(m.sql);
      await q.query('INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)', [m.id, sum]);
      return true;
    });
    if (done) applied.push(m.id); else skipped++;
  }
  return { db: db.name, applied, skipped };
}

export async function schemaVersion(db: Db): Promise<string | null> {
  try {
    const { rows } = await db.query<{ id: string }>('SELECT id FROM schema_migrations ORDER BY id DESC LIMIT 1');
    return rows[0]?.id ?? null;
  } catch {
    return null;
  }
}

// Minimal database abstraction shared by node-postgres (production) and PGlite (tests).
// Every query is parameterised ($1..$n). Multi-statement SQL is only allowed through exec() (migrations).

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<QueryResult<T>>;
  /** multi-statement SQL without parameters (migrations only) */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  readonly name: string;
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  readTx?<T>(fn: (q: Queryable) => Promise<T>, opts?: { timeoutMs?: number }): Promise<T>;
  close(): Promise<void>;
}

// ---------------- node-postgres ----------------
import pg from 'pg';

// BIGINT (int8) and NUMERIC come back as strings by default; we store money as BIGINT minor units
// that always fit in a JS safe integer, so parse them as numbers.
pg.types.setTypeParser(20, (v: string) => Number(v));
pg.types.setTypeParser(1700, (v: string) => Number(v));

/** PG_POOL_MAX caps every pool (serverless: many short-lived instances share Neon's connection limit). */
export function poolMax(requested: number | undefined, env: NodeJS.ProcessEnv = process.env): number {
  const cap = Number(env.PG_POOL_MAX);
  const want = requested ?? 5;
  return Number.isInteger(cap) && cap >= 1 ? Math.min(want, cap) : want;
}

export function pgDb(name: string, connectionString: string, opts: { max?: number; idleTimeoutMillis?: number } = {}): Db {
  const pool = new pg.Pool({
    connectionString,
    max: poolMax(opts.max),
    idleTimeoutMillis: opts.idleTimeoutMillis ?? 30_000,
    application_name: 'smart-erp',
  });
  // An idle client error must not crash the process.
  pool.on('error', () => { /* logged by caller via health checks */ });
  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    async query<T>(sql: string, params: readonly unknown[] = []) {
      const r = await c.query(sql, params as unknown[]);
      return { rows: r.rows as T[], rowCount: r.rowCount ?? 0 };
    },
    async exec(sql: string) { await c.query(sql); },
  });
  const readOnlyWrap = (c: pg.PoolClient): Queryable => ({
    async query<T>(sql: string, params: readonly unknown[] = []) {
      const r = await c.query(sql, params as unknown[]);
      return { rows: r.rows as T[], rowCount: r.rowCount ?? 0 };
    },
    async exec() {
      throw new Error('Multi-statement exec is not allowed inside readTx');
    },
  });
  const base = wrap(pool);
  return {
    name,
    ...base,
    async tx<T>(fn: (q: Queryable) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(wrap(client));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async readTx<T>(fn: (q: Queryable) => Promise<T>, opts: { timeoutMs?: number } = {}) {
      const timeoutMs = Math.max(100, Math.min(Math.trunc(opts.timeoutMs ?? 10_000), 60_000));
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET TRANSACTION READ ONLY');
        await client.query(`SET LOCAL statement_timeout = '${timeoutMs}ms'`);
        const out = await fn(readOnlyWrap(client));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

// ---------------- PGlite (embedded Postgres, tests/dev) ----------------
import type { PGlite } from '@electric-sql/pglite';

export function pgliteDb(name: string, lite: PGlite): Db {
  const wrap = (c: Pick<PGlite, 'query' | 'exec'>): Queryable => ({
    async query<T>(sql: string, params: readonly unknown[] = []) {
      const r = await c.query<T>(sql, params as unknown[]);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    async exec(sql: string) { await c.exec(sql); },
  });
  const readOnlyWrap = (c: Pick<PGlite, 'query'>): Queryable => ({
    async query<T>(sql: string, params: readonly unknown[] = []) {
      const r = await c.query<T>(sql, params as unknown[]);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    async exec() {
      throw new Error('Multi-statement exec is not allowed inside readTx');
    },
  });
  return {
    name,
    ...wrap(lite),
    tx: <T>(fn: (q: Queryable) => Promise<T>) => lite.transaction((t) => fn(wrap(t as unknown as PGlite))) as Promise<T>,
    readTx: async <T>(fn: (q: Queryable) => Promise<T>, opts: { timeoutMs?: number } = {}) => {
      const timeoutMs = Math.max(100, Math.min(Math.trunc(opts.timeoutMs ?? 10_000), 60_000));
      return lite.transaction(async (t) => {
        await t.query('SET TRANSACTION READ ONLY');
        await t.query(`SET LOCAL statement_timeout = '${timeoutMs}ms'`);
        return fn(readOnlyWrap(t as unknown as PGlite));
      }) as Promise<T>;
    },
    close: () => lite.close(),
  };
}

// Read-only transaction wrapper for MCP tools and metrics aggregation (S6).
import type { Db, Queryable } from '../db/driver';
import { MCP_LIMITS } from './config';

export function readTx<T>(
  db: Db,
  fn: (q: Queryable) => Promise<T>,
  opts: { timeoutMs?: number } = {},
): Promise<T> {
  if (!db.readTx) {
    throw new Error('Database driver does not support readTx (READ ONLY transaction required)');
  }
  return db.readTx(fn, { timeoutMs: opts.timeoutMs ?? MCP_LIMITS.statementTimeoutMs });
}

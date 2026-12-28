// Read-only transaction wrapper for MCP tools and metrics aggregation (S6).
import type { Db, Queryable } from '../db/driver';
import { MCP_LIMITS } from './config';

export function readTx<T>(
  db: Db,
  fn: (q: Queryable) => Promise<T>,
  opts: { timeoutMs?: number } = {},
): Promise<T> {
  return db.readTx(fn, { timeoutMs: opts.timeoutMs ?? MCP_LIMITS.statementTimeoutMs });
}

// Rate-limit counters. Memory = one process; Postgres = shared by every API instance (no extra infrastructure).
// A Redis store only needs to implement RateLimitStore (INCR + PEXPIRE) and be passed to createApp.
import type { Queryable } from '../db/driver';

export interface RateLimitStore {
  /** count one hit for key in a fixed window; returns the hits so far and when the window ends (epoch ms) */
  hit(key: string, windowMs: number): Promise<{ hits: number; resetAt: number }>;
  /** forget a key (e.g. after a successful login) */
  reset(key: string): Promise<void>;
}

export function memoryRateLimitStore(maxKeys = 10_000): RateLimitStore {
  const hits = new Map<string, { n: number; reset: number }>();
  return {
    async hit(key, windowMs) {
      const now = Date.now();
      let e = hits.get(key);
      if (!e || e.reset <= now) { e = { n: 0, reset: now + windowMs }; hits.set(key, e); }
      e.n++;
      if (hits.size > maxKeys) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      return { hits: e.n, resetAt: e.reset };
    },
    async reset(key) { hits.delete(key); },
  };
}

/** Counters in the platform directory database (table rate_limits). One atomic upsert per hit. */
export function postgresRateLimitStore(db: Queryable, opts: { cleanupEvery?: number } = {}): RateLimitStore {
  let calls = 0;
  const cleanupEvery = opts.cleanupEvery ?? 500;
  return {
    async hit(key, windowMs) {
      const { rows } = await db.query<{ hits: number; reset_ms: string }>(
        `INSERT INTO rate_limits (key, hits, reset_at) VALUES ($1, 1, now() + ($2::bigint * interval '1 millisecond'))
         ON CONFLICT (key) DO UPDATE SET
           hits = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.hits + 1 END,
           reset_at = CASE WHEN rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
         RETURNING hits, (extract(epoch FROM reset_at) * 1000)::bigint::text AS reset_ms`,
        [key.slice(0, 200), windowMs]);
      if (++calls % cleanupEvery === 0) void db.query('DELETE FROM rate_limits WHERE reset_at < now()').catch(() => {});
      return { hits: rows[0].hits, resetAt: Number(rows[0].reset_ms) };
    },
    async reset(key) { await db.query('DELETE FROM rate_limits WHERE key = $1', [key.slice(0, 200)]); },
  };
}

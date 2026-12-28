// Counts only failed, unauthenticated attempts per IP. AI providers call from a few shared addresses on behalf of
// many stores, so successful calls and expired-but-genuine tokens must never use up the address's allowance.
import type { Request, Response } from 'express';
import type { RateLimitStore } from '../http/rateLimitStore';

/** Counts one failure. Returns false when it already answered (429 over the limit, 503 store down). */
export type FailureLimiter = (req: Request, res: Response) => Promise<boolean>;

export function failureLimiter(opts: {
  name: string;
  windowMs: number;
  max: number;
  store: RateLimitStore;
  key?: (req: Request) => string;
}): FailureLimiter {
  return async (req, res) => {
    try {
      const { hits, resetAt } = await opts.store.hit(`${opts.name}:${opts.key ? opts.key(req) : req.ip ?? 'unknown'}`, opts.windowMs);
      if (hits <= opts.max) return true;
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
      res.status(429).json({ error: 'rate_limited', error_description: 'Too many failed attempts' });
    } catch {
      res.status(503).json({ error: 'rate_limit_unavailable', error_description: 'Rate limiter unavailable' });
    }
    return false;
  };
}

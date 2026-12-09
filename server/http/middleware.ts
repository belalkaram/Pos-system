import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Topology } from '../db/topology';
import type { TokenService } from '../auth/tokens';
import { loadPlatformPrincipal, loadTenantPrincipal, type PlatformPrincipal, type TenantPrincipal } from '../auth/service';
import { AppError } from './errors';

export const TENANT_COOKIE = 'erp_session';
export const PLATFORM_COOKIE = 'erp_platform';

/** async handler → errors go to the error middleware */
export const ah = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res, next).catch(next); };

export function requestId(): RequestHandler {
  return (_req, res, next) => { res.locals.requestId = randomUUID(); res.setHeader('X-Request-Id', res.locals.requestId); next(); };
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  return h && h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

/**
 * Cross-site defence for cookie sessions: state-changing requests must come from an allowed Origin
 * (or carry a Bearer token, which browsers never attach automatically).
 */
export function originGuard(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || bearer(req)) return next();
    let origin = req.headers.origin;
    if (!origin && typeof req.headers.referer === 'string') {
      try { origin = new URL(req.headers.referer).origin; } catch { origin = undefined; }
    }
    if (origin) return allowed.has(origin) ? next() : next(new AppError(403, 'BAD_ORIGIN', 'مصدر الطلب غير مسموح'));
    // No Origin/Referer: allowed only when the request carries no session cookie (a forged cross-site
    // request would ride on the cookie). Non-browser clients authenticate with a Bearer token instead.
    if (readCookie(req, TENANT_COOKIE) || readCookie(req, PLATFORM_COOKIE)) {
      return next(new AppError(403, 'BAD_ORIGIN', 'مصدر الطلب غير مسموح'));
    }
    next();
  };
}

/** Minimal fixed-window rate limiter (per process). Use a shared store when running several instances. */
export function rateLimit(opts: { windowMs: number; max: number; key?: (req: Request) => string }): RequestHandler {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const k = opts.key ? opts.key(req) : req.ip ?? 'unknown';
    let e = hits.get(k);
    if (!e || e.reset <= now) { e = { n: 0, reset: now + opts.windowMs }; hits.set(k, e); }
    e.n++;
    if (hits.size > 10_000) for (const [key, v] of hits) if (v.reset <= now) hits.delete(key);
    if (e.n > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((e.reset - now) / 1000)));
      return next(new AppError(429, 'RATE_LIMITED', 'محاولات كثيرة، حاول بعد قليل'));
    }
    next();
  };
}

declare module 'express-serve-static-core' {
  interface Locals { principal?: TenantPrincipal; admin?: PlatformPrincipal; requestId?: string }
}

export function requireTenant(topo: Topology, tokens: TokenService): RequestHandler {
  return ah(async (req, res, next) => {
    const token = bearer(req) ?? readCookie(req, TENANT_COOKIE);
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'يجب تسجيل الدخول');
    const principal = await loadTenantPrincipal(topo, tokens, token);
    // A browser tab states which store + user it was opened for. If the shared cookie now belongs to another
    // session (another store or user signed in in a second tab) the request is refused instead of writing one
    // store's data into another store's database.
    const expect = req.get('x-expect-session');
    if (expect !== undefined && expect !== `${principal.tenantId}:${principal.userId}`) {
      throw new AppError(409, 'SESSION_CHANGED', 'تم تسجيل الدخول بحساب أو متجر آخر في نافذة أخرى؛ أعد تحميل الصفحة');
    }
    res.locals.principal = principal;
    next();
  });
}

export function requirePlatform(topo: Topology, tokens: TokenService): RequestHandler {
  return ah(async (req, res, next) => {
    const token = bearer(req) ?? readCookie(req, PLATFORM_COOKIE);
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'يجب تسجيل الدخول');
    res.locals.admin = await loadPlatformPrincipal(topo, tokens, token);
    next();
  });
}

export function sessionCookie(name: string, token: string, opts: { secure: boolean; maxAgeSeconds: number }): string {
  return [`${name}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${opts.maxAgeSeconds}`, ...(opts.secure ? ['Secure'] : [])].join('; ');
}

export const clearCookie = (name: string, secure: boolean) =>
  [`${name}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0', ...(secure ? ['Secure'] : [])].join('; ');

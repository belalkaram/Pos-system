// Mounts OAuth 2.1 metadata, authorization, token/DCR/revocation, and consent/management routes.
import type { Express, RequestHandler } from 'express';
import type { TokenService } from '../../auth/tokens';
import type { Topology } from '../../db/topology';
import { AppError } from '../../http/errors';
import { rateLimit } from '../../http/middleware';
import type { RateLimitStore } from '../../http/rateLimitStore';
import { MCP_LIMITS, type McpConfig } from '../config';
import { mountOAuthAuthorizeRoute } from './authorize';
import type { FetchLike } from './clients';
import { mountMcpConnectRoutes } from './connectRoutes';
import { mountOAuthMetadataRoutes } from './metadata';
import { mountOAuthTokenRoutes } from './token';

export interface MountMcpOauthDeps {
  topo: Topology;
  tokens: TokenService;
  cfg: McpConfig;
  rateLimitStore?: RateLimitStore;
  unauthRateLimitMax?: number;
  passwordRateLimitMax?: number;
  fetchFn?: FetchLike;
  refreshMetrics?: () => Promise<unknown>;
}

/** Fail-closed IP rate limiter for unauthenticated OAuth endpoints. */
function failClosedRateLimit(opts: {
  name: string;
  windowMs: number;
  max: number;
  store?: RateLimitStore;
}): RequestHandler {
  if (!opts.store) {
    return rateLimit({ name: opts.name, windowMs: opts.windowMs, max: opts.max });
  }
  const store = opts.store;
  return (req, res, next) => {
    const k = `${opts.name}:${req.ip ?? 'unknown'}`;
    store.hit(k, opts.windowMs).then(
      ({ hits, resetAt }) => {
        if (hits > opts.max) {
          res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
          return next(new AppError(429, 'RATE_LIMITED', 'محاولات كثيرة، حاول بعد قليل'));
        }
        next();
      },
      () => next(new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'تعذر التحقق من حد الطلبات')),
    );
  };
}

export function mountMcpOauthAndConnect(app: Express, deps: MountMcpOauthDeps): void {
  const unauthLimiter = failClosedRateLimit({
    name: 'mcp-oauth-unauth',
    windowMs: 15 * 60 * 1000,
    max: deps.unauthRateLimitMax ?? MCP_LIMITS.unauthRequestsPerIpPer15Min,
    store: deps.rateLimitStore,
  });
  const passwordLimiter = failClosedRateLimit({
    name: 'mcp-connect-password',
    windowMs: 15 * 60 * 1000,
    max: deps.passwordRateLimitMax ?? 10,
    store: deps.rateLimitStore,
  });

  mountOAuthMetadataRoutes(app, deps.cfg);
  mountOAuthAuthorizeRoute(app, {
    topo: deps.topo,
    cfg: deps.cfg,
    unauthLimiter,
    fetchFn: deps.fetchFn,
  });
  mountOAuthTokenRoutes(app, {
    topo: deps.topo,
    tokens: deps.tokens,
    cfg: deps.cfg,
    unauthLimiter,
    fetchFn: deps.fetchFn,
  });
  mountMcpConnectRoutes(app, {
    topo: deps.topo,
    tokens: deps.tokens,
    cfg: deps.cfg,
    passwordLimiter,
    refreshMetrics: deps.refreshMetrics,
  });
}

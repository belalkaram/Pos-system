// Mounts OAuth 2.1 metadata, authorization, token/DCR/revocation, and consent/management routes.
import type { Express, RequestHandler } from 'express';
import type { TokenService } from '../../auth/tokens';
import type { Topology } from '../../db/topology';
import { AppError } from '../../http/errors';
import { memoryRateLimitStore, type RateLimitStore } from '../../http/rateLimitStore';
import { MCP_LIMITS, type McpConfig } from '../config';
import { failureLimiter } from '../failureLimiter';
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

/** Fail-closed per-IP limiter that counts every request (consent page, registration, password attempts). */
function failClosedRateLimit(opts: {
  name: string;
  windowMs: number;
  max: number;
  store: RateLimitStore;
  /** default: the caller's IP */
  key?: string;
  message?: string;
}): RequestHandler {
  const { store } = opts;
  return (req, res, next) => {
    const k = `${opts.name}:${opts.key ?? req.ip ?? 'unknown'}`;
    store.hit(k, opts.windowMs).then(
      ({ hits, resetAt }) => {
        if (hits > opts.max) {
          res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
          return next(new AppError(429, 'RATE_LIMITED', opts.message ?? 'محاولات كثيرة، حاول بعد قليل'));
        }
        next();
      },
      () => next(new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'تعذر التحقق من حد الطلبات')),
    );
  };
}

export function mountMcpOauthAndConnect(app: Express, deps: MountMcpOauthDeps): void {
  const store = deps.rateLimitStore ?? memoryRateLimitStore();
  const windowMs = 15 * 60 * 1000;
  const authorizeLimiter = failClosedRateLimit({
    name: 'mcp-oauth-authorize',
    windowMs,
    max: deps.unauthRateLimitMax ?? MCP_LIMITS.authorizeRequestsPerIpPer15Min,
    store,
  });
  const registerLimiter = failClosedRateLimit({
    name: 'mcp-oauth-register',
    windowMs,
    max: deps.unauthRateLimitMax ?? MCP_LIMITS.registrationsPerIpPer15Min,
    store,
  });
  const countFailure = failureLimiter({
    name: 'mcp-oauth-failed',
    windowMs,
    max: deps.unauthRateLimitMax ?? MCP_LIMITS.unauthRequestsPerIpPer15Min,
    store,
  });
  const passwordLimiter = failClosedRateLimit({
    name: 'mcp-connect-password',
    windowMs: 15 * 60 * 1000,
    max: deps.passwordRateLimitMax ?? 10,
    store,
  });

  const refreshLimiter = failClosedRateLimit({
    name: 'platform-metrics-refresh',
    windowMs: MCP_LIMITS.metricsRefreshCooldownMinutes * 60 * 1000,
    max: 1,
    store,
    key: 'manual',
    message: `تم تحديث الإحصائيات منذ قليل، يمكن التحديث يدوياً مرة كل ${MCP_LIMITS.metricsRefreshCooldownMinutes} دقائق`,
  });

  mountOAuthMetadataRoutes(app, deps.cfg);
  mountOAuthAuthorizeRoute(app, {
    topo: deps.topo,
    cfg: deps.cfg,
    unauthLimiter: authorizeLimiter,
    fetchFn: deps.fetchFn,
  });
  mountOAuthTokenRoutes(app, {
    topo: deps.topo,
    tokens: deps.tokens,
    cfg: deps.cfg,
    registerLimiter,
    countFailure,
    rateLimitStore: store,
    fetchFn: deps.fetchFn,
  });
  mountMcpConnectRoutes(app, {
    topo: deps.topo,
    tokens: deps.tokens,
    cfg: deps.cfg,
    passwordLimiter,
    refreshMetrics: deps.refreshMetrics,
    refreshLimiter,
  });
}

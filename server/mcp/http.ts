// Express transport routes for /api/mcp and /api/platform-mcp (Streamable HTTP + legacy 2025 stateless).
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type { Express, RequestHandler } from 'express';
import type { TokenService } from '../auth/tokens';
import type { Topology } from '../db/topology';
import { memoryRateLimitStore, type RateLimitStore } from '../http/rateLimitStore';
import { requireMcp, requirePlatformMcp, type McpAuthenticatedRequest } from './auth';
import { MCP_LIMITS, type McpConfig } from './config';
import type { McpContext, PlatformMcpContext, PlatformMcpToolDef } from './contracts';
import { buildMcpServer, buildPlatformMcpServer } from './server';

export interface MountMcpHttpDeps {
  topo: Topology;
  tokens: TokenService;
  cfg: McpConfig;
  platformTools?: readonly PlatformMcpToolDef[];
  rateLimitStore?: RateLimitStore;
  unauthRateLimitMax?: number;
  grantRateLimitMax?: number;
  tenantDailyRateLimitMax?: number;
}

export function mcpOriginCheck(cfg: McpConfig): RequestHandler {
  const allowed = new Set(cfg.allowedOrigins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !allowed.has(origin)) {
      res.status(403).json({ error: 'forbidden_origin', error_description: 'Origin header is not allowed' });
      return;
    }
    next();
  };
}

function failClosedMcpLimiter(opts: {
  name: string;
  windowMs: number;
  max: number;
  key: (req: McpAuthenticatedRequest) => string;
  store: RateLimitStore;
}): RequestHandler {
  return (req: McpAuthenticatedRequest, res, next) => {
    const k = `${opts.name}:${opts.key(req)}`;
    opts.store.hit(k, opts.windowMs).then(
      ({ hits, resetAt }) => {
        if (hits > opts.max) {
          res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
          res.status(429).json({ error: 'rate_limited', error_description: 'MCP rate limit exceeded' });
          return;
        }
        next();
      },
      () => {
        res.status(503).json({ error: 'rate_limit_unavailable', error_description: 'Rate limiter unavailable' });
      },
    );
  };
}

export function mountMcpHttpRoutes(app: Express, deps: MountMcpHttpDeps): void {
  const store = deps.rateLimitStore ?? memoryRateLimitStore();
  const originCheck = mcpOriginCheck(deps.cfg);

  const authDeps = {
    topo: deps.topo,
    tokens: deps.tokens,
    cfg: deps.cfg,
    unauthRateLimitStore: store,
    unauthRateLimitMax: deps.unauthRateLimitMax,
  };

  const mcpGrantLimiter = failClosedMcpLimiter({
    name: 'mcp-grant',
    windowMs: 60 * 1000,
    max: deps.grantRateLimitMax ?? MCP_LIMITS.callsPerGrantPerMinute,
    key: (req) => ((req.auth?.extra as unknown as McpContext | PlatformMcpContext | undefined)?.grantId ?? 'unknown'),
    store,
  });

  const mcpTenantDailyLimiter = failClosedMcpLimiter({
    name: 'mcp-tenant-day',
    windowMs: 24 * 60 * 60 * 1000,
    max: deps.tenantDailyRateLimitMax ?? MCP_LIMITS.callsPerTenantPerDay,
    key: (req) => ((req.auth?.extra as unknown as McpContext | undefined)?.tenantId ?? 'unknown'),
    store,
  });

  const tenantHandler = createMcpHandler(
    (ctx) => buildMcpServer(ctx.authInfo!.extra as unknown as McpContext),
    { legacy: 'stateless', responseMode: 'json' },
  );
  const tenantNode = toNodeHandler(tenantHandler);

  app.all(
    '/api/mcp',
    originCheck,
    requireMcp(authDeps),
    mcpGrantLimiter,
    mcpTenantDailyLimiter,
    (req, res, next) => {
      Promise.resolve(tenantNode(req, res, req.body)).catch(next);
    },
  );

  const platformTools = deps.platformTools ?? [];
  const platformHandler = createMcpHandler(
    (ctx) => buildPlatformMcpServer(ctx.authInfo!.extra as unknown as PlatformMcpContext, platformTools),
    { legacy: 'stateless', responseMode: 'json' },
  );
  const platformNode = toNodeHandler(platformHandler);

  app.all(
    '/api/platform-mcp',
    originCheck,
    requirePlatformMcp(authDeps),
    mcpGrantLimiter,
    (req, res, next) => {
      Promise.resolve(platformNode(req, res, req.body)).catch(next);
    },
  );
}

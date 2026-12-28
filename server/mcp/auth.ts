// Per-request authentication & authorization middleware for /api/mcp and /api/platform-mcp (S1-S3, S5, S8, S9).
import type { Request, RequestHandler, Response } from 'express';
import type { AuthInfo } from '@modelcontextprotocol/server';
import type { Vertical } from '../../core/modules/registry';
import { loadPlatformAdminByClaims, loadPrincipalByClaims } from '../auth/service';
import type { TokenService } from '../auth/tokens';
import type { Queryable } from '../db/driver';
import type { Topology } from '../db/topology';
import { AppError } from '../http/errors';
import type { RateLimitStore } from '../http/rateLimitStore';
import { recordPlatformMcpCall, recordTenantMcpCall } from './audit';
import { MCP_LIMITS, type McpConfig } from './config';
import type {
  McpContext,
  PlatformMcpContext,
  PlatformMcpScope,
  StoreProfileSummary,
  TenantMcpScope,
} from './contracts';
import { revokeGrant, verifyActiveGrant } from './oauth/grants';
import { readTx } from './readTx';
import { timezoneForCountry } from './time';

export interface McpAuthenticatedRequest extends Request {
  auth?: AuthInfo;
}

export interface McpAuthDeps {
  topo: Topology;
  tokens: TokenService;
  cfg: McpConfig;
  unauthRateLimitStore?: RateLimitStore;
  unauthRateLimitMax?: number;
}

function extractBearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return null;
  const tok = h.slice(7).trim();
  return tok || null;
}

async function enforceUnauthIpLimit(
  req: Request,
  res: Response,
  store: RateLimitStore | undefined,
  max: number,
  name: string,
): Promise<boolean> {
  if (!store) return true;
  try {
    const key = `${name}:${req.ip ?? 'unknown'}`;
    const { hits, resetAt } = await store.hit(key, 15 * 60 * 1000);
    if (hits > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
      res.status(429).json({ error: 'rate_limited', error_description: 'Too many unauthenticated requests' });
      return false;
    }
    return true;
  } catch {
    res.status(503).json({ error: 'rate_limit_unavailable', error_description: 'Rate limiter unavailable' });
    return false;
  }
}

function sendUnauthorized(
  res: Response,
  resourceMetadataUrl: string,
  requiredScope: string,
  description: string,
): void {
  res.setHeader(
    'WWW-Authenticate',
    `Bearer resource_metadata="${resourceMetadataUrl}", scope="${requiredScope}"`,
  );
  res.status(401).json({ error: 'invalid_token', error_description: description });
}

async function loadStoreProfile(
  principal: Awaited<ReturnType<typeof loadPrincipalByClaims>>,
): Promise<StoreProfileSummary> {
  const settings = await readTx(principal.db, async (q) => {
    const [bvRes, stRes] = await Promise.all([
      q.query<{ value: Record<string, unknown> | null }>("SELECT value FROM bridge_values WHERE key = 'settings'"),
      q.query<{ key: string; value: unknown }>('SELECT key, value FROM settings'),
    ]);
    const bv = (bvRes.rows[0]?.value ?? {}) as Record<string, unknown>;
    const st = Object.fromEntries(stRes.rows.map((r) => [r.key, r.value])) as Record<string, unknown>;
    return { bv, st };
  });

  const { bv, st } = settings;
  const countryCode =
    typeof bv.countryCode === 'string' && bv.countryCode
      ? bv.countryCode
      : typeof st.countryCode === 'string' && st.countryCode
        ? st.countryCode
        : 'SA';
  const currency =
    typeof bv.currencyEn === 'string' && bv.currencyEn
      ? bv.currencyEn
      : typeof st.currency === 'string' && st.currency
        ? st.currency
        : 'SAR';
  const currencyAr =
    typeof bv.currencyAr === 'string' && bv.currencyAr
      ? bv.currencyAr
      : typeof st.currencyAr === 'string' && st.currencyAr
        ? st.currencyAr
        : 'ر.س';

  let vatRate = 15;
  if (typeof bv.taxRate === 'number' && Number.isFinite(bv.taxRate)) {
    vatRate = bv.taxRate <= 1 ? Math.round(bv.taxRate * 10000) / 100 : bv.taxRate;
  } else if (typeof st.vatRate === 'number' && Number.isFinite(st.vatRate)) {
    vatRate = st.vatRate;
  }

  return {
    tenantId: principal.tenantId,
    slug: principal.tenant.row.slug,
    name: principal.tenant.row.name,
    vertical: principal.vertical,
    planId: principal.tenant.row.plan_id,
    status: principal.tenant.row.status,
    countryCode,
    timezone: timezoneForCountry(countryCode),
    currency,
    currencyAr,
    vatRate,
  };
}

export function requireMcp(deps: McpAuthDeps): RequestHandler {
  const { topo, tokens, cfg, unauthRateLimitStore } = deps;
  const unauthMax = deps.unauthRateLimitMax ?? MCP_LIMITS.unauthRequestsPerIpPer15Min;

  return async (req: McpAuthenticatedRequest, res, next) => {
    try {
      if (!cfg.enabled || !cfg.urls) {
        res.status(404).json({ error: 'not_found', error_description: 'Tenant MCP is disabled' });
        return;
      }

      const token = extractBearer(req);
      if (!token) {
        const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'mcp-unauth');
        if (!ok) return;
        sendUnauthorized(res, cfg.urls.tenantResourceMetadata, 'erp:read', 'Missing Bearer token');
        return;
      }

      const claims = await tokens.verifyMcpTenant(token, cfg.urls.tenantResource);
      if (!claims) {
        const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'mcp-unauth');
        if (!ok) return;
        sendUnauthorized(res, cfg.urls.tenantResourceMetadata, 'erp:read', 'Invalid or expired access token');
        return;
      }

      const dir = topo.directory();
      const grant = await verifyActiveGrant(dir, claims.gid, {
        realm: 'tenant',
        tenantId: claims.tid,
        userId: claims.uid,
      });
      if (!grant || grant.session_version !== claims.sv) {
        const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'mcp-unauth');
        if (!ok) return;
        sendUnauthorized(res, cfg.urls.tenantResourceMetadata, 'erp:read', 'Grant has been revoked or expired');
        return;
      }

      const scopes = claims.scope.split(/\s+/).filter(Boolean);
      if (!scopes.includes('erp:read')) {
        res.setHeader(
          'WWW-Authenticate',
          `Bearer resource_metadata="${cfg.urls.tenantResourceMetadata}", scope="erp:read", error="insufficient_scope"`,
        );
        res.status(403).json({ error: 'insufficient_scope', error_description: 'Missing required scope erp:read' });
        return;
      }

      let principal: Awaited<ReturnType<typeof loadPrincipalByClaims>>;
      try {
        principal = await loadPrincipalByClaims(topo, {
          uid: claims.uid,
          tid: claims.tid,
          v: claims.v,
          sv: claims.sv,
        });
      } catch (err) {
        if (err instanceof AppError) {
          if (err.status === 401) {
            await revokeGrant(dir, { grantId: grant.id, revokedBy: 'system', reason: 'session_changed' });
            const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'mcp-unauth');
            if (!ok) return;
            sendUnauthorized(res, cfg.urls.tenantResourceMetadata, 'erp:read', err.message);
            return;
          }
          res.status(err.status).json({ error: err.code.toLowerCase(), error_description: err.message });
          return;
        }
        throw err;
      }

      if (!principal.tenant.modules.has('ai-connect')) {
        res.status(403).json({ error: 'module_disabled', error_description: 'AI Connect module is disabled for this store' });
        return;
      }
      if (!principal.isOwner) {
        res.status(403).json({ error: 'owner_only', error_description: 'Store owner access required' });
        return;
      }
      if (principal.mustChangePassword) {
        res.status(403).json({ error: 'password_change_required', error_description: 'Password change required' });
        return;
      }

      const store = await loadStoreProfile(principal);
      const ctx: McpContext = {
        realm: 'tenant',
        grantId: grant.id,
        clientId: grant.client_id,
        clientName: grant.client_name,
        tenantId: principal.tenantId,
        vertical: principal.vertical,
        userId: principal.userId,
        username: principal.username,
        displayName: principal.displayName,
        isOwner: true,
        scopes: new Set(scopes as TenantMcpScope[]),
        modules: principal.tenant.modules,
        disabledResources: principal.tenant.features.disabledResources,
        store,
        runReadOnly: <T>(fn: (q: Queryable) => Promise<T>) => readTx(principal.db, fn),
        onToolCall: (entry) =>
          recordTenantMcpCall(
            principal.db,
            dir,
            { grantId: grant.id, clientName: grant.client_name, userId: principal.userId },
            entry,
          ),
        requestId: res.locals.requestId,
      };

      req.auth = {
        token,
        clientId: grant.client_id,
        scopes,
        extra: ctx as unknown as Record<string, unknown>,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requirePlatformMcp(deps: McpAuthDeps): RequestHandler {
  const { topo, tokens, cfg, unauthRateLimitStore } = deps;
  const unauthMax = deps.unauthRateLimitMax ?? MCP_LIMITS.unauthRequestsPerIpPer15Min;

  return async (req: McpAuthenticatedRequest, res, next) => {
    try {
      if (!cfg.platformEnabled || !cfg.urls) {
        res.status(404).json({ error: 'not_found', error_description: 'Platform MCP is disabled' });
        return;
      }

      const token = extractBearer(req);
      if (!token) {
        const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'platform-mcp-unauth');
        if (!ok) return;
        sendUnauthorized(res, cfg.urls.platformResourceMetadata, 'platform:read', 'Missing Bearer token');
        return;
      }

      const claims = await tokens.verifyMcpPlatform(token, cfg.urls.platformResource);
      if (!claims) {
        const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'platform-mcp-unauth');
        if (!ok) return;
        sendUnauthorized(res, cfg.urls.platformResourceMetadata, 'platform:read', 'Invalid or expired access token');
        return;
      }

      const dir = topo.directory();
      const grant = await verifyActiveGrant(dir, claims.gid, {
        realm: 'platform',
        adminId: claims.aid,
      });
      if (!grant || grant.session_version !== claims.sv) {
        const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'platform-mcp-unauth');
        if (!ok) return;
        sendUnauthorized(res, cfg.urls.platformResourceMetadata, 'platform:read', 'Grant has been revoked or expired');
        return;
      }

      const scopes = claims.scope.split(/\s+/).filter(Boolean);
      if (!scopes.includes('platform:read')) {
        res.setHeader(
          'WWW-Authenticate',
          `Bearer resource_metadata="${cfg.urls.platformResourceMetadata}", scope="platform:read", error="insufficient_scope"`,
        );
        res.status(403).json({ error: 'insufficient_scope', error_description: 'Missing required scope platform:read' });
        return;
      }

      let admin: Awaited<ReturnType<typeof loadPlatformAdminByClaims>>;
      try {
        admin = await loadPlatformAdminByClaims(topo, { aid: claims.aid, sv: claims.sv });
      } catch (err) {
        if (err instanceof AppError && err.status === 401) {
          await revokeGrant(dir, { grantId: grant.id, revokedBy: 'system', reason: 'session_changed' });
          const ok = await enforceUnauthIpLimit(req, res, unauthRateLimitStore, unauthMax, 'platform-mcp-unauth');
          if (!ok) return;
          sendUnauthorized(res, cfg.urls.platformResourceMetadata, 'platform:read', err.message);
          return;
        }
        throw err;
      }

      if (!admin.totpEnabled) {
        res.status(403).json({ error: 'totp_required', error_description: 'Two-factor authentication must be enabled' });
        return;
      }

      const ctx: PlatformMcpContext = {
        realm: 'platform',
        grantId: grant.id,
        clientId: grant.client_id,
        clientName: grant.client_name,
        adminId: admin.adminId,
        adminEmail: admin.email,
        adminName: admin.name,
        scopes: new Set(scopes as PlatformMcpScope[]),
        runDirectoryReadOnly: <T>(fn: (q: Queryable) => Promise<T>) => readTx(dir, fn),
        runHubReadOnly: async <T>(vertical: Vertical, fn: (q: Queryable) => Promise<T>) =>
          readTx(await topo.hub(vertical), fn),
        onToolCall: (entry) =>
          recordPlatformMcpCall(
            dir,
            {
              grantId: grant.id,
              adminId: admin.adminId,
              clientId: grant.client_id,
              clientName: grant.client_name,
              ip: req.ip,
            },
            entry,
          ),
        requestId: res.locals.requestId,
      };

      req.auth = {
        token,
        clientId: grant.client_id,
        scopes,
        extra: ctx as unknown as Record<string, unknown>,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

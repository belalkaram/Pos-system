// OAuth 2.1 Dynamic Client Registration, Token Endpoint (auth_code + refresh_token), and Revocation Endpoint.
import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import type { TokenService } from '../../auth/tokens';
import { tenantBlocked } from '../../auth/service';
import type { Topology } from '../../db/topology';
import { loadTenantState } from '../../platform/tenants';
import type { RateLimitStore } from '../../http/rateLimitStore';
import { MCP_LIMITS, type McpConfig } from '../config';
import { failureLimiter, type FailureLimiter } from '../failureLimiter';
import {
  isClientAllowedFor,
  registerDcrClient,
  resolveClient,
  touchClientLastUsed,
  verifyClientSecret,
  type FetchLike,
  type McpClientRecord,
} from './clients';
import {
  consumeAuthCode,
  issueRefreshToken,
  lookupRefreshTokenGrant,
  revokeByRefreshToken,
  revokeGrant,
  rotateRefreshToken,
  touchGrantLastUsed,
  type McpGrantRow,
} from './grants';

const CODE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

function oauthError(res: Response, status: number, error: string, description: string): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.status(status).json({ error, error_description: description });
}

function parseBasicAuth(req: Request): { clientId: string; clientSecret: string } | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Basic ')) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(h.slice(6).trim(), 'base64').toString('utf8');
  } catch {
    return null;
  }
  const idx = decoded.indexOf(':');
  if (idx < 0) return null;
  try {
    return {
      clientId: decodeURIComponent(decoded.slice(0, idx)),
      clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
    };
  } catch {
    return null;
  }
}

function verifyPkceS256(verifier: string, expectedChallenge: string): boolean {
  if (!CODE_VERIFIER_RE.test(verifier)) return false;
  const actual = createHash('sha256').update(verifier, 'ascii').digest('base64url');
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expectedChallenge, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function grantAllowsClient(client: McpClientRecord, grant: McpGrantRow): boolean {
  return isClientAllowedFor(
    client,
    grant.realm === 'tenant' ? { realm: 'tenant', tenantId: grant.tenant_id ?? '' } : { realm: 'platform' },
  );
}

/** The password (or 2FA) changed since consent: a refresh must not resurrect the connection. */
async function endGrantSession(topo: Topology, grant: McpGrantRow) {
  await revokeGrant(topo.directory(), { grantId: grant.id, revokedBy: 'system', reason: 'session_changed' });
  return { ok: false as const, error: 'invalid_grant', description: 'Sign-in details changed; connect again' };
}

async function issueAccessTokenForGrant(
  topo: Topology,
  tokens: TokenService,
  cfg: McpConfig,
  grant: McpGrantRow,
): Promise<{ ok: true; accessToken: string } | { ok: false; error: string; description: string }> {
  if (!cfg.urls) return { ok: false, error: 'server_error', description: 'MCP URLs are not configured' };

  if (grant.realm === 'tenant') {
    if (!cfg.enabled) return { ok: false, error: 'invalid_target', description: 'Tenant MCP is disabled' };
    if (!grant.tenant_id || !grant.vertical || !grant.user_id) {
      return { ok: false, error: 'invalid_grant', description: 'Malformed tenant grant' };
    }
    const hub = await topo.hub(grant.vertical);
    const state = await loadTenantState(hub, grant.vertical, grant.tenant_id);
    if (!state || tenantBlocked(state) || !state.modules.has('ai-connect')) {
      return { ok: false, error: 'invalid_grant', description: 'Store is inactive or AI Connect module is disabled' };
    }
    const db = await topo.tenant(grant.tenant_id, grant.vertical);
    const { rows } = await db.query<{ is_active: boolean; is_owner: boolean; must_change_password: boolean; session_version: number }>(
      'SELECT is_active, is_owner, must_change_password, session_version FROM users WHERE id = $1',
      [grant.user_id],
    );
    const user = rows[0];
    if (!user || !user.is_active || !user.is_owner || user.must_change_password) {
      return { ok: false, error: 'invalid_grant', description: 'Grant owner is no longer eligible' };
    }
    if (user.session_version !== grant.session_version) return endGrantSession(topo, grant);
    const accessToken = await tokens.signMcpTenant(
      {
        gid: grant.id,
        uid: grant.user_id,
        tid: grant.tenant_id,
        v: grant.vertical,
        sv: user.session_version,
        scope: grant.scope,
      },
      cfg.urls.tenantResource,
    );
    return { ok: true, accessToken };
  }

  // platform realm
  if (!cfg.platformEnabled) return { ok: false, error: 'invalid_target', description: 'Platform MCP is disabled' };
  if (!grant.admin_id) return { ok: false, error: 'invalid_grant', description: 'Malformed platform grant' };
  const { rows } = await topo.directory().query<{ status: string; totp_enabled: boolean; session_version: number }>(
    'SELECT status, totp_enabled, session_version FROM platform_admins WHERE id = $1',
    [grant.admin_id],
  );
  const admin = rows[0];
  if (!admin || admin.status !== 'active' || !admin.totp_enabled) {
    return { ok: false, error: 'invalid_grant', description: 'Platform admin is inactive or 2FA is disabled' };
  }
  if (admin.session_version !== grant.session_version) return endGrantSession(topo, grant);
  const accessToken = await tokens.signMcpPlatform(
    {
      gid: grant.id,
      aid: grant.admin_id,
      sv: admin.session_version,
      scope: grant.scope,
    },
    cfg.urls.platformResource,
  );
  return { ok: true, accessToken };
}

export function mountOAuthTokenRoutes(
  app: Express,
  deps: { topo: Topology; tokens: TokenService; cfg: McpConfig; registerLimiter: RequestHandler; countFailure: FailureLimiter; rateLimitStore: RateLimitStore; fetchFn?: FetchLike },
): void {
  const { topo, tokens, cfg, registerLimiter, countFailure, rateLimitStore, fetchFn } = deps;
  const formParser = express.urlencoded({ extended: false, limit: '64kb' });

  app.post('/api/oauth/register', registerLimiter, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (!cfg.urls || (!cfg.enabled && !cfg.platformEnabled)) {
        oauthError(res, 404, 'server_error', 'MCP OAuth is not enabled');
        return;
      }
      const result = await registerDcrClient(topo.directory(), cfg, (req.body ?? {}) as Record<string, unknown>);
      if (result.ok === false) {
        oauthError(res, 400, result.error, result.description);
        return;
      }
      res.status(201).json(result.data);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/oauth/token', formParser, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      if (!cfg.urls || (!cfg.enabled && !cfg.platformEnabled)) {
        oauthError(res, 404, 'server_error', 'MCP OAuth is not enabled');
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const basic = parseBasicAuth(req);
      const bodyClientId = typeof body.client_id === 'string' ? body.client_id : '';
      const bodyClientSecret = typeof body.client_secret === 'string' ? body.client_secret : null;

      if (basic && bodyClientId && basic.clientId !== bodyClientId) {
        oauthError(res, 400, 'invalid_request', 'Conflicting client_id in Authorization header and body');
        return;
      }

      const clientId = basic?.clientId ?? bodyClientId;
      const clientSecret = basic ? basic.clientSecret : bodyClientSecret;
      if (!clientId) {
        oauthError(res, 400, 'invalid_client', 'Missing client_id');
        return;
      }

      const dir = topo.directory();
      const client = await resolveClient(dir, cfg, clientId, { fetchFn });
      if (!client || !verifyClientSecret(client, clientSecret)) {
        if (!(await countFailure(req, res))) return;
        if (basic) res.setHeader('WWW-Authenticate', 'Basic realm="oauth"');
        oauthError(res, 401, 'invalid_client', 'Invalid client credentials');
        return;
      }

      const grantType = typeof body.grant_type === 'string' ? body.grant_type : '';

      if (grantType === 'authorization_code') {
        const code = typeof body.code === 'string' ? body.code : '';
        const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri : '';
        const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
        const requestedResource = typeof body.resource === 'string' ? body.resource : undefined;

        if (!code || !redirectUri || !codeVerifier) {
          oauthError(res, 400, 'invalid_request', 'Missing code, redirect_uri, or code_verifier');
          return;
        }

        const consumed = await consumeAuthCode(dir, code);
        if (consumed.status !== 'ok') {
          if (!(await countFailure(req, res))) return;
          oauthError(res, 400, 'invalid_grant', 'Authorization code is invalid, expired, or already used');
          return;
        }

        const { row, grant } = consumed;
        if (row.client_id !== client.client_id) {
          await revokeGrant(dir, { grantId: grant.id, revokedBy: 'system', reason: 'client_mismatch' });
          oauthError(res, 400, 'invalid_grant', 'Authorization code was issued to a different client');
          return;
        }
        if (!grantAllowsClient(client, grant)) {
          await revokeGrant(dir, { grantId: grant.id, revokedBy: 'system', reason: 'client_not_allowed' });
          oauthError(res, 400, 'invalid_grant', 'Client is not registered for this account');
          return;
        }
        if (row.redirect_uri !== redirectUri) {
          oauthError(res, 400, 'invalid_grant', 'redirect_uri does not match authorization request');
          return;
        }
        if (!verifyPkceS256(codeVerifier, row.code_challenge)) {
          if (!(await countFailure(req, res))) return;
          oauthError(res, 400, 'invalid_grant', 'PKCE code_verifier verification failed');
          return;
        }

        const expectedResource = grant.realm === 'tenant' ? cfg.urls.tenantResource : cfg.urls.platformResource;
        if (row.resource !== expectedResource || (requestedResource !== undefined && requestedResource !== expectedResource)) {
          oauthError(res, 400, 'invalid_target', 'Requested resource does not match grant realm');
          return;
        }

        const issued = await issueAccessTokenForGrant(topo, tokens, cfg, grant);
        if (issued.ok === false) {
          oauthError(res, 400, issued.error, issued.description);
          return;
        }

        const refreshToken = await issueRefreshToken(dir, grant.id, grant.expires_at);
        await Promise.all([touchClientLastUsed(dir, client.client_id), touchGrantLastUsed(dir, grant.id)]);

        res.json({
          access_token: issued.accessToken,
          token_type: 'Bearer',
          expires_in: MCP_LIMITS.accessTokenTtlSeconds,
          refresh_token: refreshToken,
          scope: grant.scope,
        });
        return;
      }

      if (grantType === 'refresh_token') {
        const rawRefresh = typeof body.refresh_token === 'string' ? body.refresh_token : '';
        const requestedResource = typeof body.resource === 'string' ? body.resource : undefined;
        if (!rawRefresh) {
          oauthError(res, 400, 'invalid_request', 'Missing refresh_token');
          return;
        }

        const preGrant = await lookupRefreshTokenGrant(dir, rawRefresh);
        if (preGrant) {
          if (preGrant.client_id !== client.client_id) {
            oauthError(res, 400, 'invalid_grant', 'Refresh token belongs to a different client');
            return;
          }
          if (!grantAllowsClient(client, preGrant)) {
            await revokeGrant(dir, { grantId: preGrant.id, revokedBy: 'system', reason: 'client_not_allowed' });
            oauthError(res, 400, 'invalid_grant', 'Client is not registered for this account');
            return;
          }
          const expectedResource = preGrant.realm === 'tenant' ? cfg.urls.tenantResource : cfg.urls.platformResource;
          if (requestedResource !== undefined && requestedResource !== expectedResource) {
            oauthError(res, 400, 'invalid_target', 'Refresh token cannot be exchanged for a different resource realm');
            return;
          }
        }

        if (preGrant) {
          const withinLimit = failureLimiter({
            name: 'mcp-refresh-grant',
            windowMs: 15 * 60 * 1000,
            max: MCP_LIMITS.refreshesPerGrantPer15Min,
            store: rateLimitStore,
            key: () => preGrant.id,
          });
          if (!(await withinLimit(req, res))) return;
        }

        const rotated = await rotateRefreshToken(dir, rawRefresh);
        if (rotated.status !== 'ok') {
          // a token we once issued (expired or revoked) is a real client that must reconnect, not a guess
          if (rotated.status === 'unknown' && !(await countFailure(req, res))) return;
          oauthError(res, 400, 'invalid_grant', 'Refresh token is invalid, expired, or reused');
          return;
        }

        const { grant, refreshToken } = rotated;

        const issued = await issueAccessTokenForGrant(topo, tokens, cfg, grant);
        if (issued.ok === false) {
          oauthError(res, 400, issued.error, issued.description);
          return;
        }

        await Promise.all([touchClientLastUsed(dir, client.client_id), touchGrantLastUsed(dir, grant.id)]);

        res.json({
          access_token: issued.accessToken,
          token_type: 'Bearer',
          expires_in: MCP_LIMITS.accessTokenTtlSeconds,
          refresh_token: refreshToken,
          scope: grant.scope,
        });
        return;
      }

      oauthError(res, 400, 'unsupported_grant_type', 'Supported grant types: authorization_code, refresh_token');
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/oauth/revoke', formParser, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const token = typeof body.token === 'string' ? body.token : '';
      if (token) {
        const dir = topo.directory();
        const revokedRefresh = await revokeByRefreshToken(dir, token);
        if (!revokedRefresh && cfg.urls) {
          const tClaims = await tokens.verifyMcpTenant(token, cfg.urls.tenantResource);
          if (tClaims) {
            await revokeGrant(dir, { grantId: tClaims.gid, realm: 'tenant', revokedBy: 'client', reason: 'oauth_revoke' });
          } else {
            const pClaims = await tokens.verifyMcpPlatform(token, cfg.urls.platformResource);
            if (pClaims) {
              await revokeGrant(dir, { grantId: pClaims.gid, realm: 'platform', revokedBy: 'client', reason: 'oauth_revoke' });
            } else if (!(await countFailure(req, res))) {
              return;
            }
          }
        }
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
}

// OAuth 2.1 Authorization Endpoint (GET /api/oauth/authorize) with PKCE S256 and strict redirect_uri/resource validation.
import type { Express, Request, RequestHandler, Response } from 'express';
import type { Topology } from '../../db/topology';
import {
  MCP_LIMITS,
  PLATFORM_MCP_SCOPES,
  TENANT_MCP_SCOPES,
  type McpConfig,
} from '../config';
import type { McpRealm } from '../contracts';
import { matchesRegisteredRedirectUri, resolveClient, type FetchLike } from './clients';

const CODE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendOAuthAuthorizeError(req: Request, res: Response, status: number, error: string, description: string): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  const accept = req.headers.accept ?? '';
  if (accept.includes('application/json') && !accept.includes('text/html')) {
    res.status(status).json({ error, error_description: description });
    return;
  }
  res
    .status(status)
    .type('html')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OAuth Error</title></head>` +
        `<body style="font-family:system-ui,sans-serif;max-width:520px;margin:48px auto;padding:24px">` +
        `<h1>Authorization Error</h1>` +
        `<p><strong>${escapeHtml(error)}</strong>: ${escapeHtml(description)}</p>` +
        `</body></html>`,
    );
}

function normalizeScopes(rawScope: string | undefined, realm: McpRealm): string | null {
  if (!rawScope || !rawScope.trim()) {
    return realm === 'tenant' ? TENANT_MCP_SCOPES.join(' ') : 'platform:read';
  }
  const allowed: readonly string[] = realm === 'tenant' ? TENANT_MCP_SCOPES : PLATFORM_MCP_SCOPES;
  const parts = rawScope.trim().split(/\s+/).filter(Boolean);
  for (const p of parts) {
    if (!allowed.includes(p)) return null;
  }
  const set = new Set(parts);
  if (realm === 'tenant') set.add('erp:read');
  if (realm === 'platform') set.add('platform:read');
  return [...set].join(' ');
}

export function mountOAuthAuthorizeRoute(
  app: Express,
  deps: { topo: Topology; cfg: McpConfig; unauthLimiter: RequestHandler; fetchFn?: FetchLike },
): void {
  const { topo, cfg, unauthLimiter, fetchFn } = deps;

  app.get('/api/oauth/authorize', unauthLimiter, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (!cfg.urls || (!cfg.enabled && !cfg.platformEnabled)) {
        sendOAuthAuthorizeError(req, res, 404, 'server_error', 'MCP OAuth is not enabled');
        return;
      }

      const q = req.query;
      const clientId = typeof q.client_id === 'string' ? q.client_id : '';
      const redirectUri = typeof q.redirect_uri === 'string' ? q.redirect_uri : '';

      // 1. Validate client_id and redirect_uri FIRST; never redirect on error (prevents open redirect).
      if (!clientId || !redirectUri) {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_request', 'Missing client_id or redirect_uri');
        return;
      }

      const dir = topo.directory();
      const client = await resolveClient(dir, cfg, clientId, { fetchFn });
      if (!client) {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_client', 'Unknown or disallowed client_id');
        return;
      }
      if (!matchesRegisteredRedirectUri(client.redirect_uris, redirectUri)) {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_request', 'redirect_uri does not match registered client');
        return;
      }

      // 2. Validate response_type, PKCE S256, resource, and scope.
      const responseType = typeof q.response_type === 'string' ? q.response_type : '';
      if (responseType !== 'code') {
        sendOAuthAuthorizeError(req, res, 400, 'unsupported_response_type', 'response_type must be code');
        return;
      }

      const codeChallengeMethod = typeof q.code_challenge_method === 'string' ? q.code_challenge_method : '';
      const codeChallenge = typeof q.code_challenge === 'string' ? q.code_challenge : '';
      if (codeChallengeMethod !== 'S256') {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_request', 'code_challenge_method must be S256');
        return;
      }
      if (!CODE_CHALLENGE_RE.test(codeChallenge)) {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_request', 'Missing or invalid code_challenge');
        return;
      }

      const resource = typeof q.resource === 'string' ? q.resource : '';
      let realm: McpRealm | null = null;
      if (cfg.enabled && resource === cfg.urls.tenantResource) {
        realm = 'tenant';
      } else if (cfg.platformEnabled && resource === cfg.urls.platformResource) {
        realm = 'platform';
      }
      if (!realm) {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_target', 'resource must match an enabled MCP endpoint verbatim');
        return;
      }
      if (client.realm && client.realm !== realm) {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_client', 'Client is not registered for this resource realm');
        return;
      }

      const rawScope = typeof q.scope === 'string' ? q.scope : undefined;
      const scope = normalizeScopes(rawScope, realm);
      if (!scope) {
        sendOAuthAuthorizeError(req, res, 400, 'invalid_scope', 'Requested scope is not supported for this resource');
        return;
      }

      const state = typeof q.state === 'string' && q.state.length <= 512 ? q.state : null;
      const expiresAt = new Date(Date.now() + MCP_LIMITS.authRequestTtlSeconds * 1000);

      const { rows } = await dir.query<{ id: string }>(
        `INSERT INTO mcp_auth_requests
           (client_id, client_name, redirect_uri, state, scope, resource, realm, code_challenge, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [client.client_id, client.name, redirectUri, state, scope, resource, realm, codeChallenge, expiresAt],
      );

      const targetUrl =
        realm === 'tenant'
          ? cfg.urls.tenantConsentUrl(rows[0].id)
          : cfg.urls.platformConsentUrl(rows[0].id);

      res.redirect(302, targetUrl);
    } catch (err) {
      next(err);
    }
  });
}

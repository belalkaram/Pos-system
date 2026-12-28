// Consent & management API routes for Tenant MCP (/api/mcp-connect/*) and Platform MCP (/api/platform/mcp-connect/*).
import express, { type Express, type Request, type RequestHandler } from 'express';
import {
  verifyPlatformAdminApproval,
  verifyTenantOwnerPassword,
} from '../../auth/service';
import type { TokenService } from '../../auth/tokens';
import type { Queryable } from '../../db/driver';
import type { Topology } from '../../db/topology';
import { AppError, notFound } from '../../http/errors';
import { ah, requirePlatform, requireTenant } from '../../http/middleware';
import {
  PLATFORM_MCP_SCOPES,
  TENANT_MCP_SCOPES,
  type McpConfig,
} from '../config';
import type {
  McpCallLogView,
  McpConsentDecisionResult,
  McpConsentRequestView,
  McpRealm,
  PlatformMcpConsentRequestView,
  PlatformMcpScope,
  PlatformMcpStatusResponse,
  PlatformMetricsStatusView,
  TenantMcpScope,
  TenantMcpStatusResponse,
} from '../contracts';
import {
  createManualClient,
  deleteManualClient,
  getStoredClient,
  isClientAllowedFor,
  listManualClients,
  type McpClientRecord,
} from './clients';
import {
  createGrant,
  getTenantOversightSummary,
  issueAuthCode,
  listGrantsForPlatform,
  listGrantsForTenant,
  revokeAllGrantsForTenant,
  revokeGrant,
} from './grants';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AuthRequestRow {
  id: string;
  client_id: string;
  client_name: string;
  redirect_uri: string;
  state: string | null;
  scope: string;
  resource: string;
  realm: McpRealm;
  code_challenge: string;
  expires_at: string | Date;
  used_at: string | Date | null;
}

async function loadPendingAuthRequest(dir: Queryable, id: string, expectedRealm: McpRealm): Promise<AuthRequestRow> {
  if (!UUID_RE.test(id)) throw notFound();
  const { rows } = await dir.query<AuthRequestRow>('SELECT * FROM mcp_auth_requests WHERE id = $1', [id]);
  const row = rows[0];
  if (!row) throw notFound();
  if (row.realm !== expectedRealm) {
    throw new AppError(403, 'REALM_MISMATCH', 'طلب الربط لا يخص هذا النطاق');
  }
  if (row.used_at !== null || new Date(row.expires_at).getTime() <= Date.now()) {
    throw new AppError(410, 'REQUEST_EXPIRED', 'انتهت صلاحية طلب الربط أو تم استخدامه بالفعل');
  }
  return row;
}

/** Refuses a request whose client is gone or belongs to another store/realm, before anything is shown or approved. */
async function requireAllowedClient(
  dir: Queryable,
  clientId: string,
  target: { realm: 'tenant'; tenantId: string } | { realm: 'platform' },
): Promise<McpClientRecord> {
  const client = await getStoredClient(dir, clientId);
  if (!client || !isClientAllowedFor(client, target)) {
    throw new AppError(403, 'CLIENT_NOT_ALLOWED', 'هذه الأداة غير مسجلة لهذا الحساب، لا توافق على روابط ربط لم تبدأها بنفسك');
  }
  return client;
}

async function consumeAuthRequest(dir: Queryable, id: string, expectedRealm: McpRealm): Promise<AuthRequestRow> {
  if (!UUID_RE.test(id)) throw notFound();
  const { rows } = await dir.query<AuthRequestRow>(
    `UPDATE mcp_auth_requests
        SET used_at = now()
      WHERE id = $1 AND realm = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING *`,
    [id, expectedRealm],
  );
  if (rows[0]) return rows[0];
  // Re-run loadPendingAuthRequest to surface exact 404 / 403 / 410 reason
  await loadPendingAuthRequest(dir, id, expectedRealm);
  throw new AppError(410, 'REQUEST_EXPIRED', 'انتهت صلاحية طلب الربط أو تم استخدامه بالفعل');
}

function buildSuccessRedirect(redirectUri: string, code: string, state: string | null, issuer: string): string {
  const u = new URL(redirectUri);
  u.searchParams.set('code', code);
  if (state !== null) u.searchParams.set('state', state);
  u.searchParams.set('iss', issuer);
  return u.toString();
}

function buildDenyRedirect(redirectUri: string, state: string | null, issuer: string): string {
  const u = new URL(redirectUri);
  u.searchParams.set('error', 'access_denied');
  if (state !== null) u.searchParams.set('state', state);
  u.searchParams.set('iss', issuer);
  return u.toString();
}

function validateTenantScopes(rawScopes: unknown, fallbackScope: string): string {
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) {
    return fallbackScope;
  }
  const allowed: readonly string[] = TENANT_MCP_SCOPES;
  const out = new Set<string>(['erp:read']);
  for (const s of rawScopes) {
    if (typeof s !== 'string' || !allowed.includes(s)) {
      throw new AppError(400, 'INVALID_SCOPE', 'نطاق صلاحيات غير صالح');
    }
    out.add(s);
  }
  return [...out].join(' ');
}

function validatePlatformScopes(rawScopes: unknown, fallbackScope: string): string {
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) {
    return fallbackScope;
  }
  const allowed: readonly string[] = PLATFORM_MCP_SCOPES;
  const out = new Set<string>(['platform:read']);
  for (const s of rawScopes) {
    if (typeof s !== 'string' || !allowed.includes(s)) {
      throw new AppError(400, 'INVALID_SCOPE', 'نطاق صلاحيات غير صالح');
    }
    out.add(s);
  }
  return [...out].join(' ');
}

async function loadPlatformMetricsStatus(dir: Queryable): Promise<PlatformMetricsStatusView> {
  try {
    const { rows } = await dir.query<{ last_success_at: string | Date | null; last_full_at: string | Date | null }>(
      'SELECT MAX(last_success_at) AS last_success_at, MAX(last_full_at) AS last_full_at FROM platform_store_stats',
    );
    const { rows: failedRows } = await dir.query<{
      tenant_id: string;
      vertical: 'supermarket' | 'restaurant' | 'cafe';
      slug: string;
      last_error: string;
      last_success_at: string | Date | null;
    }>(
      `SELECT s.tenant_id, td.vertical, td.slug, s.last_error, s.last_success_at
         FROM platform_store_stats s
         JOIN tenant_directory td ON td.tenant_id = s.tenant_id
        WHERE s.last_error IS NOT NULL
        ORDER BY s.updated_at DESC
        LIMIT 25`,
    );
    return {
      lastSuccessAt: rows[0]?.last_success_at ? new Date(rows[0].last_success_at).toISOString() : null,
      lastFullAt: rows[0]?.last_full_at ? new Date(rows[0].last_full_at).toISOString() : null,
      failedStores: failedRows.map((r) => ({
        tenantId: r.tenant_id,
        slug: r.slug,
        name: r.slug,
        vertical: r.vertical,
        lastError: r.last_error,
        lastSuccessAt: r.last_success_at ? new Date(r.last_success_at).toISOString() : null,
      })),
    };
  } catch {
    return { lastSuccessAt: null, lastFullAt: null, failedStores: [] };
  }
}

export function mountMcpConnectRoutes(
  app: Express,
  deps: {
    topo: Topology;
    tokens: TokenService;
    cfg: McpConfig;
    passwordLimiter: RequestHandler;
    refreshMetrics?: () => Promise<unknown>;
    /** One manual refresh per 10 minutes for the whole platform: it opens every store database. */
    refreshLimiter: RequestHandler;
  },
): void {
  const { topo, tokens, cfg, passwordLimiter } = deps;
  const dir: Queryable = {
    query: <T = Record<string, unknown>>(sql: string, params?: readonly unknown[]) => topo.directory().query<T>(sql, params),
    exec: (sql: string) => topo.directory().exec(sql),
  };

  // ---------------- Tenant Connect Routes (/api/mcp-connect/*) ----------------
  const tenantConnect = express.Router();
  tenantConnect.use(requireTenant(topo, tokens));
  tenantConnect.use((_req, res, next) => {
    const p = res.locals.principal!;
    if (p.mustChangePassword) {
      return next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'يجب تغيير كلمة المرور أولاً'));
    }
    if (!p.isOwner) {
      return next(new AppError(403, 'OWNER_ONLY', 'الربط متاح لمالك المتجر فقط'));
    }
    if (!p.tenant.modules.has('ai-connect')) {
      return next(new AppError(403, 'MODULE_DISABLED', 'موديول الربط بالذكاء الاصطناعي غير مفعّل لهذا المتجر'));
    }
    next();
  });

  tenantConnect.get(
    '/status',
    ah(async (_req, res) => {
      const p = res.locals.principal!;
      const [grants, manualClients, callsRes] = await Promise.all([
        listGrantsForTenant(dir, p.tenantId),
        listManualClients(dir, { realm: 'tenant', tenantId: p.tenantId }),
        p.db.query<{
          id: number | string;
          at: string | Date;
          grant_id: string;
          client_name: string;
          tool: string;
          args: Record<string, unknown>;
          row_count: number;
          duration_ms: number;
          status: string;
          error_code: string | null;
        }>(
          'SELECT id, at, grant_id, client_name, tool, args, row_count, duration_ms, status, error_code FROM mcp_calls ORDER BY at DESC LIMIT 50',
        ),
      ]);
      const recentCalls: McpCallLogView[] = callsRes.rows.map((r) => ({
        id: Number(r.id),
        at: new Date(r.at).toISOString(),
        grantId: r.grant_id,
        clientName: r.client_name,
        tool: r.tool,
        args: r.args ?? {},
        rowCount: r.row_count,
        durationMs: r.duration_ms,
        status: r.status,
        errorCode: r.error_code,
      }));
      const body: TenantMcpStatusResponse = {
        enabled: cfg.enabled && Boolean(cfg.urls),
        mcpUrl: cfg.enabled && cfg.urls ? cfg.urls.tenantResource : null,
        grants,
        manualClients,
        recentCalls,
      };
      res.json(body);
    }),
  );

  tenantConnect.post(
    '/clients',
    ah(async (req, res) => {
      const p = res.locals.principal!;
      const created = await createManualClient(dir, {
        name: req.body?.name,
        redirectUris: req.body?.redirectUris,
        realm: 'tenant',
        tenantId: p.tenantId,
      });
      await p.db.query(
        'INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
        [
          p.userId, 'mcp.client.created', 'ai_connect', created.client.id,
          JSON.stringify({ clientId: created.client.clientId, name: created.client.name, redirectUris: created.client.redirectUris }),
          req.ip ?? null,
        ],
      );
      res.status(201).json(created);
    }),
  );

  tenantConnect.delete(
    '/clients/:id',
    ah(async (req, res) => {
      const p = res.locals.principal!;
      const ok = await deleteManualClient(dir, {
        id: String(req.params.id),
        realm: 'tenant',
        tenantId: p.tenantId,
      });
      if (!ok) throw notFound();
      await p.db.query(
        'INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
        [p.userId, 'mcp.client.deleted', 'ai_connect', String(req.params.id), JSON.stringify({}), req.ip ?? null],
      );
      res.json({ ok: true });
    }),
  );

  tenantConnect.post(
    '/grants/:id/revoke',
    ah(async (req, res) => {
      const p = res.locals.principal!;
      const ok = await revokeGrant(dir, {
        grantId: String(req.params.id),
        realm: 'tenant',
        tenantId: p.tenantId,
        revokedBy: p.userId,
        reason: 'owner_revoked',
      });
      if (!ok) throw notFound();
      await p.db.query(
        'INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
        [p.userId, 'mcp.grant.revoked', 'ai_connect', String(req.params.id), JSON.stringify({}), req.ip ?? null],
      );
      res.json({ ok: true });
    }),
  );

  tenantConnect.post(
    '/grants/revoke-all',
    ah(async (req, res) => {
      const p = res.locals.principal!;
      const revoked = await revokeAllGrantsForTenant(dir, p.tenantId, p.userId, 'owner_revoked_all');
      await p.db.query(
        'INSERT INTO audit_log (user_id, action, resource, changes, ip) VALUES ($1, $2, $3, $4, $5)',
        [p.userId, 'mcp.grant.revoke_all', 'ai_connect', JSON.stringify({ revoked }), req.ip ?? null],
      );
      res.json({ ok: true, revoked });
    }),
  );

  tenantConnect.get(
    '/requests/:id',
    ah(async (req, res) => {
      const p = res.locals.principal!;
      const row = await loadPendingAuthRequest(dir, String(req.params.id), 'tenant');
      const client = await requireAllowedClient(dir, row.client_id, { realm: 'tenant', tenantId: p.tenantId });
      const view: McpConsentRequestView = {
        requestId: row.id,
        realm: 'tenant',
        clientId: row.client_id,
        clientName: row.client_name || row.client_id,
        clientKind: client.kind,
        redirectHost: new URL(row.redirect_uri).host,
        requestedScopes: row.scope.split(/\s+/).filter(Boolean) as TenantMcpScope[],
        storeName: p.tenant.row.name,
        storeSlug: p.tenant.row.slug,
        vertical: p.vertical,
        expiresAt: new Date(row.expires_at).toISOString(),
      };
      res.json(view);
    }),
  );

  tenantConnect.post(
    '/requests/:id/approve',
    passwordLimiter,
    ah(async (req, res) => {
      if (!cfg.enabled || !cfg.urls) {
        throw new AppError(404, 'MCP_DISABLED', 'خادم MCP غير مفعّل');
      }
      const p = res.locals.principal!;
      const id = String(req.params.id);
      const pending = await loadPendingAuthRequest(dir, id, 'tenant');
      await requireAllowedClient(dir, pending.client_id, { realm: 'tenant', tenantId: p.tenantId });
      const { sessionVersion } = await verifyTenantOwnerPassword(p.db, p.userId, req.body?.password);
      const authReq = await consumeAuthRequest(dir, id, 'tenant');
      const scope = validateTenantScopes(req.body?.scopes, authReq.scope);

      const grant = await createGrant(dir, {
        realm: 'tenant',
        tenantId: p.tenantId,
        vertical: p.vertical,
        userId: p.userId,
        clientId: authReq.client_id,
        clientName: authReq.client_name || authReq.client_id,
        scope,
        sessionVersion,
      });
      const code = await issueAuthCode(dir, {
        grantId: grant.id,
        clientId: authReq.client_id,
        redirectUri: authReq.redirect_uri,
        resource: authReq.resource,
        codeChallenge: authReq.code_challenge,
      });
      await p.db.query(
        'INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
        [p.userId, 'mcp.grant.created', 'ai_connect', grant.id, JSON.stringify({ clientId: authReq.client_id, scope }), req.ip ?? null],
      );
      const result: McpConsentDecisionResult = {
        redirectTo: buildSuccessRedirect(authReq.redirect_uri, code, authReq.state, cfg.urls.issuer),
      };
      res.json(result);
    }),
  );

  tenantConnect.post(
    '/requests/:id/deny',
    ah(async (req, res) => {
      if (!cfg.urls) throw new AppError(404, 'MCP_DISABLED', 'خادم MCP غير مفعّل');
      const id = String(req.params.id);
      const pending = await loadPendingAuthRequest(dir, id, 'tenant');
      await requireAllowedClient(dir, pending.client_id, { realm: 'tenant', tenantId: res.locals.principal!.tenantId });
      const authReq = await consumeAuthRequest(dir, id, 'tenant');
      const result: McpConsentDecisionResult = {
        redirectTo: buildDenyRedirect(authReq.redirect_uri, authReq.state, cfg.urls.issuer),
      };
      res.json(result);
    }),
  );

  app.use('/api/mcp-connect', tenantConnect);

  // ---------------- Platform Connect & Oversight Routes (/api/platform/*) ----------------
  const platformAuth = requirePlatform(topo, tokens);
  const platformConnect = express.Router();
  platformConnect.use(platformAuth);

  const auditPlatform = (req: Request, adminId: string, action: string, entity: string | null, entityId: string | null, meta: Record<string, unknown>) =>
    dir.query(
      'INSERT INTO platform_audit (admin_id, action, entity, entity_id, meta, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [adminId, action, entity, entityId, JSON.stringify(meta), req.ip ?? null],
    );

  platformConnect.get(
    '/status',
    ah(async (_req, res) => {
      const admin = res.locals.admin!;
      const [grants, manualClients, metrics] = await Promise.all([
        listGrantsForPlatform(dir),
        listManualClients(dir, { realm: 'platform' }),
        loadPlatformMetricsStatus(dir),
      ]);
      const body: PlatformMcpStatusResponse = {
        enabled: cfg.platformEnabled && Boolean(cfg.urls),
        mcpUrl: cfg.platformEnabled && cfg.urls ? cfg.urls.platformResource : null,
        totpEnabled: admin.totpEnabled,
        grants,
        manualClients,
        metrics,
      };
      res.json(body);
    }),
  );

  platformConnect.post(
    '/clients',
    ah(async (req, res) => {
      const admin = res.locals.admin!;
      const created = await createManualClient(dir, {
        name: req.body?.name,
        redirectUris: req.body?.redirectUris,
        realm: 'platform',
        tenantId: null,
      });
      await auditPlatform(req, admin.adminId, 'mcp.client.created', 'mcp_client', created.client.id, {
        clientId: created.client.clientId,
      });
      res.status(201).json(created);
    }),
  );

  platformConnect.delete(
    '/clients/:id',
    ah(async (req, res) => {
      const admin = res.locals.admin!;
      const id = String(req.params.id);
      const ok = await deleteManualClient(dir, { id, realm: 'platform' });
      if (!ok) throw notFound();
      await auditPlatform(req, admin.adminId, 'mcp.client.deleted', 'mcp_client', id, {});
      res.json({ ok: true });
    }),
  );

  platformConnect.post(
    '/grants/:id/revoke',
    ah(async (req, res) => {
      const admin = res.locals.admin!;
      const id = String(req.params.id);
      const ok = await revokeGrant(dir, {
        grantId: id,
        realm: 'platform',
        revokedBy: admin.adminId,
        reason: 'admin_revoked',
      });
      if (!ok) throw notFound();
      await auditPlatform(req, admin.adminId, 'mcp.grant.revoked', 'mcp_grant', id, {});
      res.json({ ok: true });
    }),
  );

  platformConnect.post(
    '/metrics/refresh',
    deps.refreshLimiter,
    ah(async (_req, res) => {
      if (!deps.refreshMetrics) {
        throw new AppError(501, 'NOT_IMPLEMENTED', 'تحديث الإحصائيات غير مفعّل');
      }
      const result = await deps.refreshMetrics();
      res.json({ ok: true, result });
    }),
  );

  platformConnect.get(
    '/requests/:id',
    ah(async (req, res) => {
      const admin = res.locals.admin!;
      const row = await loadPendingAuthRequest(dir, String(req.params.id), 'platform');
      const client = await requireAllowedClient(dir, row.client_id, { realm: 'platform' });
      const view: PlatformMcpConsentRequestView = {
        requestId: row.id,
        realm: 'platform',
        clientId: row.client_id,
        clientName: row.client_name || row.client_id,
        clientKind: client.kind,
        redirectHost: new URL(row.redirect_uri).host,
        requestedScopes: row.scope.split(/\s+/).filter(Boolean) as PlatformMcpScope[],
        adminEmail: admin.email,
        adminName: admin.name,
        totpEnabled: admin.totpEnabled,
        expiresAt: new Date(row.expires_at).toISOString(),
      };
      res.json(view);
    }),
  );

  platformConnect.post(
    '/requests/:id/approve',
    passwordLimiter,
    ah(async (req, res) => {
      if (!cfg.platformEnabled || !cfg.urls) {
        throw new AppError(404, 'PLATFORM_MCP_DISABLED', 'خادم MCP للمنصة غير مفعّل');
      }
      const admin = res.locals.admin!;
      const id = String(req.params.id);
      const pending = await loadPendingAuthRequest(dir, id, 'platform');
      await requireAllowedClient(dir, pending.client_id, { realm: 'platform' });
      const { factor, sessionVersion } = await verifyPlatformAdminApproval(
        dir,
        tokens.box,
        admin.adminId,
        req.body?.password,
        req.body?.code,
      );
      const authReq = await consumeAuthRequest(dir, id, 'platform');
      const scope = validatePlatformScopes(req.body?.scopes, authReq.scope);

      const grant = await createGrant(dir, {
        realm: 'platform',
        adminId: admin.adminId,
        clientId: authReq.client_id,
        clientName: authReq.client_name || authReq.client_id,
        scope,
        sessionVersion,
      });
      const code = await issueAuthCode(dir, {
        grantId: grant.id,
        clientId: authReq.client_id,
        redirectUri: authReq.redirect_uri,
        resource: authReq.resource,
        codeChallenge: authReq.code_challenge,
      });
      await auditPlatform(req, admin.adminId, 'mcp.grant.created', 'mcp_grant', grant.id, {
        clientId: authReq.client_id,
        scope,
        secondFactor: factor,
      });
      const result: McpConsentDecisionResult = {
        redirectTo: buildSuccessRedirect(authReq.redirect_uri, code, authReq.state, cfg.urls.issuer),
      };
      res.json(result);
    }),
  );

  platformConnect.post(
    '/requests/:id/deny',
    ah(async (req, res) => {
      if (!cfg.urls) throw new AppError(404, 'PLATFORM_MCP_DISABLED', 'خادم MCP للمنصة غير مفعّل');
      const id = String(req.params.id);
      const pending = await loadPendingAuthRequest(dir, id, 'platform');
      await requireAllowedClient(dir, pending.client_id, { realm: 'platform' });
      const authReq = await consumeAuthRequest(dir, id, 'platform');
      const result: McpConsentDecisionResult = {
        redirectTo: buildDenyRedirect(authReq.redirect_uri, authReq.state, cfg.urls.issuer),
      };
      res.json(result);
    }),
  );

  app.use('/api/platform/mcp-connect', platformConnect);

  app.get(
    '/api/platform/tenants/:id/mcp',
    platformAuth,
    ah(async (req, res) => {
      const tenantId = String(req.params.id);
      if (!UUID_RE.test(tenantId)) throw notFound();
      res.json(await getTenantOversightSummary(dir, tenantId));
    }),
  );

  app.post(
    '/api/platform/tenants/:id/mcp/revoke-all',
    platformAuth,
    ah(async (req, res) => {
      const admin = res.locals.admin!;
      const tenantId = String(req.params.id);
      if (!UUID_RE.test(tenantId)) throw notFound();
      const revoked = await revokeAllGrantsForTenant(dir, tenantId, admin.adminId, 'platform_admin_revoked');
      await auditPlatform(req, admin.adminId, 'mcp.tenant.revoke_all', 'tenant', tenantId, { revoked });
      res.json({ ok: true, revoked });
    }),
  );
}

// Express application factory. All dependencies are injected so tests run it against PGlite.
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import { buildNavigation } from '../../core/modules/navigation';
import { CAPABILITIES, MODULES, NAV_GROUPS, VERTICAL_IDS, type Vertical } from '../../core/modules/registry';
import { VERTICALS } from '../../core/tenancy/tenancy';
import type { Topology } from '../db/topology';
import { SESSION_TTL_SECONDS, type TokenService } from '../auth/tokens';
import { changeTenantPassword, platformLogin, tenantLogin } from '../auth/service';
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord } from '../entities/crud';
import { createTenant, retryProvisioning } from '../platform/provisioning';
import {
  addPlatformAdmin, changePlatformPassword, extendTrial, listPlatformAdmins, resetTenantOwnerPassword, setPlatformAdminActive, tenantUsage, updateTenantProfile, twoFactorStatus, startTwoFactor, enableTwoFactor, disableTwoFactor, resetAdminTwoFactor,
} from '../platform/management';
import { listBackupsFor, runBackup, tenantDbName } from '../ops/backup';
import {
  createBranch, createRole, createUser, deleteRole, listAudit, listBranches, listRoles, listUsers, permissionCatalog, resetUserPassword,
  updateBranch, updateRole, updateUser,
} from '../tenant/admin';
import {
  findTenantVertical, listTenants, loadPlans, loadTenantExtraDetails, loadTenantState, previewTenantFeatures, publicTenant, setTenantFeatures, setTenantModules, setTenantPlan, setTenantStatus,
} from '../platform/tenants';
import { changes as bridgeChanges, clientIdOf, featuresVersionFor, getState as bridgeState, kvAll, kvRemove, kvSet, listSalesReview, registerDevice, resolveSalesReview, sync as bridgeSync } from '../bridge/service';
import { compressJson } from './compress';
import { AppError, errorHandler, type Logger } from './errors';
import { posPromotions } from '../pos/promotions';
import { expiredItems, expirySummary } from '../pos/expiry';
import { posOrderDisplay } from '../pos/orderDisplay';
import { adminModifiers, deleteModifierGroup, posModifiers, saveModifierGroup, setItemModifierGroups } from '../pos/modifiers';
import { deliveryOptions, listDeliveries, outstandingDeliveries, settleDeliveries, updateDelivery } from '../restaurant/delivery';
import { createReservation, listReservations, updateReservation } from '../restaurant/reservations';
import { loadMcpConfig, type McpConfig } from '../mcp/config';
import { mountMcpHttpRoutes } from '../mcp/http';
import { mountMcpOauthAndConnect } from '../mcp/oauth';
import { PLATFORM_MCP_TOOLS } from '../mcp/platform/tools';
import { mountMetricsCronRoute, refreshPlatformMetrics } from '../platform/metrics';
import type { RateLimitStore } from './rateLimitStore';
import {
  ah, clearCookie, originGuard, PLATFORM_COOKIE, rateLimit, requestId, requirePlatform, requireTenant, sessionCookie, TENANT_COOKIE,
} from './middleware';

export interface AppDeps {
  topo: Topology;
  tokens: TokenService;
  allowedOrigins: readonly string[];
  secureCookies: boolean;
  log?: Logger;
  /** login attempts per IP per 15 minutes */
  loginRateLimit?: number;
  /** serve the built web app (vite `dist/`) from this directory, same origin as the API */
  staticDir?: string;
  /** BACKUP_DIR: enables on-demand store backups from the Super Admin console */
  backupDir?: string;
  /** shared rate-limit counters (Postgres in production); default: in memory */
  rateLimitStore?: RateLimitStore;
  /** reverse proxies in front of the API (nginx = 1; Vercel rewrite + host load balancer = 2). Default 1 */
  trustProxyHops?: number;
  /** validated MCP server and OAuth 2.1 configuration */
  mcp?: McpConfig;
  /** optional route extension hook (used for staged integration / testing) */
  mountExtra?: (app: express.Express) => void;
}

const ip = (req: Request) => req.ip;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

export function createApp(deps: AppDeps) {
  const { topo, tokens } = deps;
  const log: Logger = deps.log ?? (() => {});
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deps.trustProxyHops ?? 1); // req.ip = client address; wrong hop count lets clients spoof it or share one rate-limit bucket
  app.use(requestId());
  app.use(helmet({ contentSecurityPolicy: false })); // API only; the web app sets its own CSP
  app.use(compressJson());
  // 256 KB everywhere; the bridge sync carries record batches and gets 8 MB (each record is still capped at 256 KB)
  const smallJson = express.json({ limit: '256kb' });
  const bridgeJson = express.json({ limit: '8mb' });
  app.use((req, res, next) => (req.path.startsWith('/api/bridge/') ? bridgeJson : smallJson)(req, res, next));
  app.use(originGuard(deps.allowedOrigins));

  const limits = deps.rateLimitStore;
  const loginLimiter = rateLimit({ name: 'login', windowMs: 15 * 60 * 1000, max: deps.loginRateLimit ?? 20, store: limits });
  // current-password checks are a second guessing surface: limit them per IP too
  const passwordLimiter = rateLimit({ name: 'password', windowMs: 15 * 60 * 1000, max: Math.max(10, deps.loginRateLimit ?? 10), store: limits });
  // full database dumps are heavy: a few per admin IP per hour
  const backupLimiter = rateLimit({ name: 'backup', windowMs: 60 * 60 * 1000, max: Math.max(6, deps.loginRateLimit ?? 6), store: limits });
  const cookie = (name: string, token: string) => sessionCookie(name, token, { secure: deps.secureCookies, maxAgeSeconds: SESSION_TTL_SECONDS });

  app.get('/api/health', ah(async (_req, res) => {
    await topo.directory().query('SELECT 1');
    res.json({ status: 'ok', openTenantPools: topo.openTenantPools });
  }));

  // ---------------- tenant auth ----------------
  app.post('/api/auth/login', loginLimiter, ah(async (req, res) => {
    const r = await tenantLogin(topo, tokens, req.body ?? {});
    res.setHeader('Set-Cookie', cookie(TENANT_COOKIE, r.token));
    res.json({ ok: true, mustChangePassword: r.mustChangePassword, token: req.body?.client === 'desktop' ? r.token : undefined });
  }));
  app.post('/api/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', clearCookie(TENANT_COOKIE, deps.secureCookies));
    res.json({ ok: true });
  });

  const tenantApi = express.Router();
  // scoped to tenant paths so /api/platform/* never hits tenant authentication
  tenantApi.use(['/me', '/data', '/admin', '/bridge', '/pos'], requireTenant(topo, tokens));
  // an admin-set (temporary) password only allows reading /me and changing the password
  tenantApi.use(['/data', '/admin', '/bridge', '/pos'], (_req, res, next) => {
    if (res.locals.principal?.mustChangePassword) return next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'يجب تغيير كلمة المرور أولاً'));
    next();
  });

  tenantApi.get('/me', (_req, res) => {
    const p = res.locals.principal!;
    const vertical = VERTICALS[p.vertical];
    const disabledPages = [...p.tenant.features.disabledPages].sort();
    const capabilities = [...p.tenant.features.capabilities].sort();
    res.json({
      user: { id: p.userId, username: p.username, displayName: p.displayName, isOwner: p.isOwner, mustChangePassword: p.mustChangePassword, roles: p.roles },
      tenant: { id: p.tenantId, name: p.tenant.row.name, slug: p.tenant.row.slug, vertical: p.vertical, posMode: vertical.posMode, status: p.tenant.row.status },
      modules: [...p.tenant.modules].sort(),
      disabledPages,
      capabilities,
      featuresVersion: featuresVersionFor(p),
      permissions: p.permissions,
      navigation: buildNavigation({
        permissions: p.permissions,
        modules: p.tenant.modules,
        disabledPages: p.tenant.features.disabledPages,
        capabilities: p.tenant.features.capabilities,
        isOwner: p.isOwner,
      }),
    });
  });
  tenantApi.post('/me/password', passwordLimiter, ah(async (req, res) => {
    await changeTenantPassword(res.locals.principal!, req.body?.oldPassword, req.body?.newPassword);
    res.setHeader('Set-Cookie', clearCookie(TENANT_COOKIE, deps.secureCookies));
    res.json({ ok: true, reloginRequired: true });
  }));

  tenantApi.get('/data/:resource', ah(async (req, res) => {
    res.json(await listRecords(res.locals.principal!, String(req.params.resource), req.query));
  }));
  tenantApi.get('/data/:resource/:id', ah(async (req, res) => {
    res.json({ data: await getRecord(res.locals.principal!, String(req.params.resource), String(req.params.id)) });
  }));
  tenantApi.post('/data/:resource', ah(async (req, res) => {
    res.status(201).json({ data: await createRecord(res.locals.principal!, String(req.params.resource), req.body, ip(req)) });
  }));
  tenantApi.patch('/data/:resource/:id', ah(async (req, res) => {
    res.json({ data: await updateRecord(res.locals.principal!, String(req.params.resource), String(req.params.id), req.body, ip(req)) });
  }));
  tenantApi.delete('/data/:resource/:id', ah(async (req, res) => {
    await deleteRecord(res.locals.principal!, String(req.params.resource), String(req.params.id), ip(req));
    res.status(204).end();
  }));
  // ---- tenant self-administration (users, roles, branches, audit) ----
  const P = (res: Response) => res.locals.principal!;
  const id = (req: Request) => String(req.params.id);
  tenantApi.get('/admin/catalog', (_req, res) => { res.json({ data: permissionCatalog(P(res)) }); });
  tenantApi.get('/admin/users', ah(async (_req, res) => { res.json({ data: await listUsers(P(res)) }); }));
  tenantApi.post('/admin/users', ah(async (req, res) => { res.status(201).json({ data: await createUser(P(res), req.body, ip(req)) }); }));
  tenantApi.patch('/admin/users/:id', ah(async (req, res) => { res.json({ data: await updateUser(P(res), id(req), req.body, ip(req)) }); }));
  tenantApi.post('/admin/users/:id/password', ah(async (req, res) => { await resetUserPassword(P(res), id(req), req.body?.password, ip(req)); res.json({ ok: true }); }));
  tenantApi.get('/admin/roles', ah(async (_req, res) => { res.json({ data: await listRoles(P(res)) }); }));
  tenantApi.post('/admin/roles', ah(async (req, res) => { res.status(201).json({ data: await createRole(P(res), req.body, ip(req)) }); }));
  tenantApi.put('/admin/roles/:id', ah(async (req, res) => { res.json({ data: await updateRole(P(res), id(req), req.body, ip(req)) }); }));
  tenantApi.delete('/admin/roles/:id', ah(async (req, res) => { await deleteRole(P(res), id(req), ip(req)); res.status(204).end(); }));
  tenantApi.get('/admin/branches', ah(async (_req, res) => { res.json({ data: await listBranches(P(res)) }); }));
  tenantApi.post('/admin/branches', ah(async (req, res) => { res.status(201).json({ data: await createBranch(P(res), req.body, ip(req)) }); }));
  tenantApi.patch('/admin/branches/:id', ah(async (req, res) => { res.json({ data: await updateBranch(P(res), id(req), req.body, ip(req)) }); }));
  tenantApi.get('/admin/audit', ah(async (req, res) => { res.json({ data: await listAudit(P(res), req.query) }); }));
  // ---- web bridge for the legacy screens (ADR-0008) ----
  const cid = (req: Request) => clientIdOf(req.headers['x-client-id']);
  tenantApi.get('/bridge/state', ah(async (_req, res) => { res.json(await bridgeState(P(res))); }));
  tenantApi.post('/bridge/device', ah(async (req, res) => { res.json({ data: await registerDevice(P(res), req.body?.deviceId, req.body?.label) }); }));
  tenantApi.get('/pos/promotions', ah(async (_req, res) => { res.json({ data: await posPromotions(P(res)) }); }));
  tenantApi.get('/pos/expired-items', ah(async (_req, res) => { res.json({ data: await expiredItems(P(res)) }); }));
  tenantApi.get('/pos/expiry-summary', ah(async (req, res) => { res.json({ data: await expirySummary(P(res), req.query.days) }); }));
  tenantApi.get('/pos/order-display', ah(async (_req, res) => { res.json({ data: await posOrderDisplay(P(res)) }); }));
  tenantApi.get('/pos/modifiers', ah(async (_req, res) => { res.json({ data: await posModifiers(P(res)) }); }));
  tenantApi.get('/pos/modifiers/admin', ah(async (_req, res) => { res.json({ data: await adminModifiers(P(res)) }); }));
  tenantApi.post('/pos/modifiers/groups', ah(async (req, res) => { res.status(201).json({ data: await saveModifierGroup(P(res), null, req.body, ip(req)) }); }));
  tenantApi.put('/pos/modifiers/groups/:id', ah(async (req, res) => { res.json({ data: await saveModifierGroup(P(res), id(req), req.body, ip(req)) }); }));
  tenantApi.delete('/pos/modifiers/groups/:id', ah(async (req, res) => { await deleteModifierGroup(P(res), id(req), ip(req)); res.status(204).end(); }));
  tenantApi.put('/pos/modifiers/items/:id', ah(async (req, res) => { await setItemModifierGroups(P(res), id(req), req.body, ip(req)); res.json({ ok: true }); }));
  tenantApi.get('/pos/reservations', ah(async (req, res) => { res.json({ data: await listReservations(P(res), req.query) }); }));
  tenantApi.post('/pos/reservations', ah(async (req, res) => { res.status(201).json({ data: await createReservation(P(res), req.body) }); }));
  tenantApi.patch('/pos/reservations/:id', ah(async (req, res) => { res.json({ data: await updateReservation(P(res), String(req.params.id), req.body) }); }));
  tenantApi.get('/pos/delivery', ah(async (req, res) => { res.json({ data: await listDeliveries(P(res), req.query.scope) }); }));
  tenantApi.get('/pos/delivery/options', ah(async (_req, res) => { res.json({ data: await deliveryOptions(P(res)) }); }));
  tenantApi.get('/pos/delivery/outstanding', ah(async (_req, res) => { res.json({ data: await outstandingDeliveries(P(res)) }); }));
  tenantApi.post('/pos/delivery/settle', ah(async (req, res) => { res.json({ data: await settleDeliveries(P(res), req.body) }); }));
  tenantApi.patch('/pos/delivery/:id', ah(async (req, res) => { res.json({ data: await updateDelivery(P(res), String(req.params.id), req.body) }); }));
  tenantApi.post('/bridge/sync', ah(async (req, res) => { res.json(await bridgeSync(P(res), req.body, cid(req), ip(req))); }));
  tenantApi.get('/bridge/changes', ah(async (req, res) => { res.json(await bridgeChanges(P(res), req.query.since, cid(req))); }));
  tenantApi.get('/bridge/sales-review', ah(async (_req, res) => { res.json({ data: await listSalesReview(P(res)) }); }));
  tenantApi.post('/bridge/sales-review/:id', ah(async (req, res) => { await resolveSalesReview(P(res), id(req), req.body?.note, ip(req)); res.json({ ok: true }); }));
  tenantApi.get('/bridge/kv', ah(async (_req, res) => { res.json({ data: await kvAll(P(res)) }); }));
  tenantApi.put('/bridge/kv/:key', ah(async (req, res) => { await kvSet(P(res), String(req.params.key), req.body?.value); res.json({ ok: true }); }));
  tenantApi.delete('/bridge/kv/:key', ah(async (req, res) => { await kvRemove(P(res), String(req.params.key)); res.status(204).end(); }));
  app.use('/api', tenantApi);

  // ---------------- platform (super admin) ----------------
  app.post('/api/platform/auth/login', loginLimiter, ah(async (req, res) => {
    const r = await platformLogin(topo, tokens, req.body ?? {});
    res.setHeader('Set-Cookie', cookie(PLATFORM_COOKIE, r.token));
    res.json({ ok: true });
  }));
  app.post('/api/platform/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', clearCookie(PLATFORM_COOKIE, deps.secureCookies));
    res.json({ ok: true });
  });

  const platform = express.Router();
  platform.use(requirePlatform(topo, tokens));
  const vertical = (v: unknown): Vertical | undefined => {
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !VERTICAL_IDS.includes(v as Vertical)) throw new AppError(422, 'VALIDATION_FAILED', 'فئة غير معروفة', { vertical: 'فئة غير معروفة' });
    return v as Vertical;
  };

  platform.get('/me', (_req, res) => res.json({ admin: res.locals.admin }));
  platform.get('/verticals', ah(async (_req, res) => {
    const out = [];
    for (const v of VERTICAL_IDS) {
      const hub = await topo.hub(v);
      const counts = await hub.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM tenants WHERE deleted_at IS NULL GROUP BY status');
      out.push({ ...VERTICALS[v], tenants: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])), plans: await loadPlans(hub) });
    }
    res.json({ data: out });
  }));
  platform.get('/tenants', ah(async (req, res) => {
    res.json({ data: await listTenants(topo, { vertical: vertical(req.query.vertical), status: str(req.query.status), search: str(req.query.q) }) });
  }));
  platform.post('/tenants', ah(async (req, res) => {
    const b = req.body ?? {};
    const r = await createTenant(topo, {
      vertical: vertical(b.vertical) as Vertical, slug: b.slug, name: b.name, planId: b.planId, owner: b.owner ?? {},
      status: b.status === 'active' ? 'active' : 'trial', trialDays: b.trialDays, serverKey: str(b.serverKey), phone: str(b.phone),
    }, `platform:${res.locals.admin!.adminId}`);
    const v = vertical(b.vertical) as Vertical;
    const s = await loadTenantState(await topo.hub(v), v, r.tenantId);
    const extra = s ? await loadTenantExtraDetails(topo, v, r.tenantId) : undefined;
    res.status(201).json({ data: s ? publicTenant(s, v, extra) : { id: r.tenantId } });
  }));
  platform.get('/tenants/:id', ah(async (req, res) => {
    const id = String(req.params.id);
    const v = await findTenantVertical(topo, id);
    const s = await loadTenantState(await topo.hub(v), v, id);
    if (!s) throw new AppError(404, 'NOT_FOUND', 'غير موجود');
    const extra = await loadTenantExtraDetails(topo, v, id);
    res.json({ data: publicTenant(s, v, extra) });
  }));
  platform.post('/tenants/:id/status', ah(async (req, res) => {
    const status = req.body?.status;
    if (!['active', 'suspended', 'cancelled'].includes(status)) throw new AppError(422, 'VALIDATION_FAILED', 'حالة غير صالحة', { status: 'حالة غير صالحة' });
    await setTenantStatus(topo, res.locals.admin!.adminId, String(req.params.id), status, str(req.body?.reason)?.slice(0, 500) ?? null, ip(req));
    res.json({ ok: true });
  }));
  platform.get('/catalog/features', (_req, res) => {
    res.json({
      data: {
        groups: NAV_GROUPS,
        modules: MODULES.filter((m) => !m.platform),
        capabilities: CAPABILITIES,
      },
    });
  });
  platform.post('/tenants/:id/features/preview', ah(async (req, res) => {
    const changes = req.body?.changes;
    if (!Array.isArray(changes) || changes.some((c) => !c || typeof c.key !== 'string' || (c.enabled !== true && c.enabled !== false && c.enabled !== null))) {
      throw new AppError(422, 'VALIDATION_FAILED', 'صيغة التغييرات غير صالحة');
    }
    res.json({ data: await previewTenantFeatures(topo, String(req.params.id), changes) });
  }));
  platform.put('/tenants/:id/features', ah(async (req, res) => {
    const changes = req.body?.changes;
    if (!Array.isArray(changes) || changes.some((c) => !c || typeof c.key !== 'string' || (c.enabled !== true && c.enabled !== false && c.enabled !== null))) {
      throw new AppError(422, 'VALIDATION_FAILED', 'صيغة التغييرات غير صالحة');
    }
    const acceptCascades = req.body?.acceptCascades === true;
    res.json({ data: await setTenantFeatures(topo, res.locals.admin!.adminId, String(req.params.id), changes, acceptCascades, ip(req)) });
  }));
  platform.put('/tenants/:id/modules', ah(async (req, res) => {
    const changes = req.body?.modules;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes) || Object.values(changes).some((x) => x !== true && x !== false && x !== null)) {
      throw new AppError(422, 'VALIDATION_FAILED', 'صيغة الموديولات: {"moduleId": true|false|null}');
    }
    const acceptCascades = req.body?.acceptCascades === true;
    res.json({ data: await setTenantModules(topo, res.locals.admin!.adminId, String(req.params.id), changes, ip(req), acceptCascades) });
  }));
  platform.put('/tenants/:id/plan', ah(async (req, res) => {
    if (typeof req.body?.planId !== 'string') throw new AppError(422, 'VALIDATION_FAILED', 'الخطة مطلوبة', { planId: 'مطلوب' });
    await setTenantPlan(topo, res.locals.admin!.adminId, String(req.params.id), req.body.planId, req.body.trialEndsAt, ip(req));
    res.json({ ok: true });
  }));
  platform.post('/tenants/:id/retry-provisioning', ah(async (req, res) => {
    const v = await findTenantVertical(topo, String(req.params.id));
    await retryProvisioning(topo, v, String(req.params.id));
    res.json({ ok: true });
  }));
  platform.patch('/tenants/:id', ah(async (req, res) => {
    await updateTenantProfile(topo, res.locals.admin!.adminId, String(req.params.id), req.body ?? {}, ip(req));
    res.json({ ok: true });
  }));
  platform.get('/tenants/:id/usage', ah(async (req, res) => { res.json({ data: await tenantUsage(topo, String(req.params.id)) }); }));
  platform.post('/tenants/:id/owner-password', ah(async (req, res) => {
    res.json({ data: await resetTenantOwnerPassword(topo, res.locals.admin!.adminId, String(req.params.id), req.body?.password, ip(req)) });
  }));
  platform.post('/tenants/:id/extend-trial', ah(async (req, res) => {
    res.json({ data: await extendTrial(topo, res.locals.admin!.adminId, String(req.params.id), req.body?.days, ip(req)) });
  }));
  platform.get('/tenants/:id/backups', ah(async (req, res) => {
    if (!deps.backupDir) { res.json({ data: { enabled: false, runs: [] } }); return; }
    res.json({ data: { enabled: true, runs: listBackupsFor(deps.backupDir, await tenantDbName(topo, String(req.params.id))) } });
  }));
  platform.post('/tenants/:id/backups', backupLimiter, ah(async (req, res) => {
    if (!deps.backupDir) throw new AppError(409, 'BACKUPS_DISABLED', 'النسخ الاحتياطي غير مفعّل على الخادم (BACKUP_DIR)');
    const id = String(req.params.id);
    await tenantDbName(topo, id); // 404 for unknown stores before touching the disk
    const r = await runBackup(topo, { dir: deps.backupDir, tenantId: id, label: 'manual' });
    await topo.directory().query('INSERT INTO platform_audit (admin_id, action, entity, entity_id, meta, ip) VALUES ($1, $2, $3, $4, $5, $6)',
      [res.locals.admin!.adminId, 'tenant.backup', 'tenant', id, JSON.stringify({ run: path.basename(r.folder), ok: !r.failed.length }), ip(req)]);
    if (r.failed.length) throw new AppError(500, 'BACKUP_FAILED', 'فشل النسخ الاحتياطي؛ راجع سجل الخادم');
    res.status(201).json({ data: { run: path.basename(r.folder), bytes: r.files[0]?.bytes ?? 0 } });
  }));
  platform.get('/admins', ah(async (_req, res) => { res.json({ data: await listPlatformAdmins(topo) }); }));
  platform.post('/admins', ah(async (req, res) => { res.status(201).json({ data: await addPlatformAdmin(topo, res.locals.admin!.adminId, req.body ?? {}, ip(req)) }); }));
  platform.patch('/admins/:id', ah(async (req, res) => {
    await setPlatformAdminActive(topo, res.locals.admin!.adminId, String(req.params.id), req.body?.isActive, ip(req));
    res.json({ ok: true });
  }));
  platform.post('/me/password', passwordLimiter, ah(async (req, res) => {
    const adminId = res.locals.admin!.adminId;
    const sv = await changePlatformPassword(topo, adminId, req.body ?? {}, ip(req));
    // every other session of this admin is now invalid; this one continues with a fresh token
    res.setHeader('Set-Cookie', cookie(PLATFORM_COOKIE, await tokens.sign({ kind: 'platform', aid: adminId, sv })));
    res.json({ ok: true });
  }));
  platform.get('/me/2fa', ah(async (_req, res) => { res.json({ data: await twoFactorStatus(topo, res.locals.admin!.adminId) }); }));
  platform.post('/me/2fa/setup', passwordLimiter, ah(async (_req, res) => {
    res.json({ data: await startTwoFactor(topo, tokens.box, res.locals.admin!.adminId) });
  }));
  platform.post('/me/2fa/enable', passwordLimiter, ah(async (req, res) => {
    const adminId = res.locals.admin!.adminId;
    const r = await enableTwoFactor(topo, tokens.box, adminId, req.body?.code, ip(req));
    // other sessions end; this one continues with a fresh token
    res.setHeader('Set-Cookie', cookie(PLATFORM_COOKIE, await tokens.sign({ kind: 'platform', aid: adminId, sv: r.sessionVersion })));
    res.json({ data: { recoveryCodes: r.recoveryCodes } });
  }));
  platform.post('/me/2fa/disable', passwordLimiter, ah(async (req, res) => {
    res.json(await disableTwoFactor(topo, tokens.box, res.locals.admin!.adminId, req.body ?? {}, ip(req)));
  }));
  platform.post('/admins/:id/reset-2fa', ah(async (req, res) => {
    res.json(await resetAdminTwoFactor(topo, res.locals.admin!.adminId, String(req.params.id), ip(req)));
  }));
  platform.get('/audit', ah(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const { rows } = await topo.directory().query(
      `SELECT a.id, a.at, a.admin_id, p.name AS admin_name, p.email AS admin_email, a.action, a.entity, a.entity_id, a.meta, a.ip
         FROM platform_audit a LEFT JOIN platform_admins p ON p.id = a.admin_id ORDER BY a.at DESC LIMIT $1`, [limit]);
    res.json({ data: rows });
  }));
  app.use('/api/platform', platform);

  if (deps.mountExtra) {
    deps.mountExtra(app);
  } else {
    const mcpConfig = deps.mcp ?? loadMcpConfig(process.env, {
      production: deps.secureCookies,
      allowedOrigins: deps.allowedOrigins,
      warn: (msg) => log('warn', msg),
    });
    mountMcpOauthAndConnect(app, {
      topo,
      tokens,
      cfg: mcpConfig,
      rateLimitStore: deps.rateLimitStore,
      refreshMetrics: () => refreshPlatformMetrics(topo),
    });
    mountMcpHttpRoutes(app, {
      topo,
      tokens,
      cfg: mcpConfig,
      rateLimitStore: deps.rateLimitStore,
      platformTools: PLATFORM_MCP_TOOLS,
    });
    mountMetricsCronRoute(app, { topo, cfg: mcpConfig, log });
  }

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'غير موجود')));
  if (deps.staticDir) serveWebApp(app, deps.staticDir);
  app.use(errorHandler(log));
  return app;
}

// ---------------- web app (same origin as the API: cookies stay SameSite=Strict, no CORS) ----------------
/** CSP for the SPA: everything from this origin; inline styles are used by the theme and charts. */
export const WEB_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

function serveWebApp(app: express.Express, dir: string) {
  const root = path.resolve(dir);
  const index = path.join(root, 'index.html');
  // hashed build assets are immutable; everything else revalidates
  app.use('/assets', express.static(path.join(root, 'assets'), { immutable: true, maxAge: '1y', index: false }));
  app.use('/assets', (_req, res) => { res.status(404).end(); });
  app.use(express.static(root, {
    index: false, maxAge: 0, dotfiles: 'ignore',
    setHeaders: (res, file) => { if (file.endsWith('.html')) res.setHeader('Content-Security-Policy', WEB_CSP); },
  }));
  app.get(/^\/(?!api\/|\.well-known\/).*/, (req, res, next) => {
    if (req.path.includes('.')) return next(); // missing file → 404, not the SPA
    res.setHeader('Content-Security-Policy', WEB_CSP);
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index, (err) => { if (err) next(err); });
  });
}

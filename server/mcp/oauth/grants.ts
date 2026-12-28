// OAuth 2.1 grants, one-time authorization codes, and rotating refresh tokens for tenant and platform MCP.
import { createHash, randomBytes } from 'node:crypto';
import type { Vertical } from '../../../core/modules/registry';
import type { Queryable } from '../../db/driver';
import { AppError } from '../../http/errors';
import { MCP_LIMITS } from '../config';
import type { McpGrantView, McpRealm, TenantMcpOversightSummary } from '../contracts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export interface McpGrantRow {
  id: string;
  realm: McpRealm;
  tenant_id: string | null;
  vertical: Vertical | null;
  user_id: string | null;
  admin_id: string | null;
  client_id: string;
  client_name: string;
  scope: string;
  /** session_version of the approving user/admin at consent time; NULL on grants older than the column */
  session_version: number | null;
  created_at: string | Date;
  last_used_at: string | Date | null;
  expires_at: string | Date;
  revoked_at: string | Date | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

export interface McpCodeRow {
  code_hash: string;
  grant_id: string;
  client_id: string;
  redirect_uri: string;
  resource: string;
  code_challenge: string;
  expires_at: string | Date;
  used_at: string | Date | null;
}

interface McpRefreshTokenRow {
  token_hash: string;
  grant_id: string;
  expires_at: string | Date;
  rotated_at: string | Date | null;
  replaced_by: string | null;
  parent_hash: string | null;
}

export type CreateGrantInput =
  | {
      realm: 'tenant';
      tenantId: string;
      vertical: Vertical;
      userId: string;
      clientId: string;
      clientName: string;
      scope: string;
      sessionVersion: number;
    }
  | {
      realm: 'platform';
      adminId: string;
      clientId: string;
      clientName: string;
      scope: string;
      sessionVersion: number;
    };

const iso = (d: string | Date) => new Date(d).toISOString();
const isoOrNull = (d: string | Date | null) => (d == null ? null : iso(d));

export function toGrantView(row: McpGrantRow): McpGrantView {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    scopes: row.scope.split(/\s+/).filter(Boolean),
    createdAt: iso(row.created_at),
    lastUsedAt: isoOrNull(row.last_used_at),
    expiresAt: iso(row.expires_at),
    revokedAt: isoOrNull(row.revoked_at),
    revokeReason: row.revoke_reason,
  };
}

export function isGrantActive(grant: McpGrantRow | null | undefined, nowMs = Date.now()): grant is McpGrantRow {
  if (!grant) return false;
  if (grant.revoked_at !== null) return false;
  return new Date(grant.expires_at).getTime() > nowMs;
}

export async function createGrant(dir: Queryable, input: CreateGrantInput): Promise<McpGrantRow> {
  if (input.realm === 'tenant') {
    const { rows: countRows } = await dir.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
         FROM mcp_grants
        WHERE realm = 'tenant' AND tenant_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [input.tenantId],
    );
    if ((countRows[0]?.cnt ?? 0) >= MCP_LIMITS.maxActiveGrantsPerTenant) {
      throw new AppError(
        409,
        'MAX_GRANTS_REACHED',
        `تم بلوغ الحد الأقصى للاتصالات النشطة (${MCP_LIMITS.maxActiveGrantsPerTenant})، افصل أحد الاتصالات أولاً`,
      );
    }
    const expiresAt = new Date(Date.now() + MCP_LIMITS.tenantGrantMaxLifetimeSeconds * 1000);
    const { rows } = await dir.query<McpGrantRow>(
      `INSERT INTO mcp_grants (realm, tenant_id, vertical, user_id, client_id, client_name, scope, expires_at, session_version)
       VALUES ('tenant', $1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [input.tenantId, input.vertical, input.userId, input.clientId, input.clientName, input.scope, expiresAt, input.sessionVersion],
    );
    return rows[0];
  }

  const expiresAt = new Date(Date.now() + MCP_LIMITS.platformGrantMaxLifetimeSeconds * 1000);
  const { rows } = await dir.query<McpGrantRow>(
    `INSERT INTO mcp_grants (realm, admin_id, client_id, client_name, scope, expires_at, session_version)
     VALUES ('platform', $1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [input.adminId, input.clientId, input.clientName, input.scope, expiresAt, input.sessionVersion],
  );
  return rows[0];
}

export async function getGrant(dir: Queryable, grantId: string): Promise<McpGrantRow | null> {
  if (!UUID_RE.test(grantId)) return null;
  const { rows } = await dir.query<McpGrantRow>('SELECT * FROM mcp_grants WHERE id = $1', [grantId]);
  return rows[0] ?? null;
}

export async function verifyActiveGrant(
  dir: Queryable,
  grantId: string,
  expected: { realm: 'tenant'; tenantId: string; userId: string } | { realm: 'platform'; adminId: string },
): Promise<McpGrantRow | null> {
  const grant = await getGrant(dir, grantId);
  if (!isGrantActive(grant) || grant.realm !== expected.realm) return null;
  if (expected.realm === 'tenant') {
    if (grant.tenant_id !== expected.tenantId || grant.user_id !== expected.userId) return null;
    return grant;
  }
  if (grant.admin_id !== expected.adminId) return null;
  return grant;
}

export async function touchGrantLastUsed(dir: Queryable, grantId: string): Promise<void> {
  if (!UUID_RE.test(grantId)) return;
  await dir.query('UPDATE mcp_grants SET last_used_at = now() WHERE id = $1', [grantId]);
}

export async function listGrantsForTenant(dir: Queryable, tenantId: string): Promise<McpGrantView[]> {
  const { rows } = await dir.query<McpGrantRow>(
    `SELECT * FROM mcp_grants WHERE realm = 'tenant' AND tenant_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [tenantId],
  );
  return rows.map(toGrantView);
}

export async function listGrantsForPlatform(dir: Queryable): Promise<McpGrantView[]> {
  const { rows } = await dir.query<McpGrantRow>(
    `SELECT * FROM mcp_grants WHERE realm = 'platform' ORDER BY created_at DESC LIMIT 100`,
  );
  return rows.map(toGrantView);
}

export async function getTenantOversightSummary(dir: Queryable, tenantId: string): Promise<TenantMcpOversightSummary> {
  const { rows } = await dir.query<{ active_grants: number; last_used_at: string | Date | null }>(
    `SELECT COUNT(*) FILTER (WHERE revoked_at IS NULL AND expires_at > now())::int AS active_grants,
            MAX(last_used_at) AS last_used_at
       FROM mcp_grants
      WHERE realm = 'tenant' AND tenant_id = $1`,
    [tenantId],
  );
  return {
    activeGrants: rows[0]?.active_grants ?? 0,
    lastUsedAt: isoOrNull(rows[0]?.last_used_at ?? null),
  };
}

export async function revokeGrant(
  dir: Queryable,
  opts: { grantId: string; realm?: McpRealm; tenantId?: string; revokedBy: string; reason: string },
): Promise<boolean> {
  if (!UUID_RE.test(opts.grantId)) return false;
  const clauses = ['id = $1', 'revoked_at IS NULL'];
  const params: unknown[] = [opts.grantId, opts.revokedBy, opts.reason];
  if (opts.realm) {
    params.push(opts.realm);
    clauses.push(`realm = $${params.length}`);
  }
  if (opts.tenantId) {
    params.push(opts.tenantId);
    clauses.push(`tenant_id = $${params.length}`);
  }
  const { rows } = await dir.query<{ id: string }>(
    `UPDATE mcp_grants
        SET revoked_at = now(), revoked_by = $2, revoke_reason = $3
      WHERE ${clauses.join(' AND ')}
      RETURNING id`,
    params,
  );
  return rows.length > 0;
}

export async function revokeAllGrantsForTenant(
  dir: Queryable,
  tenantId: string,
  revokedBy: string,
  reason: string,
): Promise<number> {
  const { rows } = await dir.query<{ id: string }>(
    `UPDATE mcp_grants
        SET revoked_at = now(), revoked_by = $2, revoke_reason = $3
      WHERE realm = 'tenant' AND tenant_id = $1 AND revoked_at IS NULL
      RETURNING id`,
    [tenantId, revokedBy, reason],
  );
  return rows.length;
}

export async function issueAuthCode(
  dir: Queryable,
  input: { grantId: string; clientId: string; redirectUri: string; resource: string; codeChallenge: string },
): Promise<string> {
  const code = randomToken(32);
  const codeHash = hashToken(code);
  const expiresAt = new Date(Date.now() + MCP_LIMITS.authCodeTtlSeconds * 1000);
  await dir.query(
    `INSERT INTO mcp_codes (code_hash, grant_id, client_id, redirect_uri, resource, code_challenge, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [codeHash, input.grantId, input.clientId, input.redirectUri, input.resource, input.codeChallenge, expiresAt],
  );
  return code;
}

export type ConsumeAuthCodeResult =
  | { status: 'ok'; row: McpCodeRow; grant: McpGrantRow }
  | { status: 'reused'; grantId: string }
  | { status: 'invalid' };

/** Atomically consumes an authorization code; replaying a used code revokes the grant immediately. */
export async function consumeAuthCode(dir: Queryable, rawCode: string): Promise<ConsumeAuthCodeResult> {
  if (!rawCode) return { status: 'invalid' };
  const codeHash = hashToken(rawCode);
  const { rows } = await dir.query<McpCodeRow>(
    `UPDATE mcp_codes
        SET used_at = now()
      WHERE code_hash = $1 AND used_at IS NULL
      RETURNING *`,
    [codeHash],
  );
  if (!rows.length) {
    const existing = await dir.query<{ grant_id: string; used_at: string | Date | null }>(
      'SELECT grant_id, used_at FROM mcp_codes WHERE code_hash = $1',
      [codeHash],
    );
    const hit = existing.rows[0];
    if (hit && hit.used_at !== null) {
      await revokeGrant(dir, { grantId: hit.grant_id, revokedBy: 'system', reason: 'auth_code_reuse' });
      return { status: 'reused', grantId: hit.grant_id };
    }
    return { status: 'invalid' };
  }

  const row = rows[0];
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { status: 'invalid' };
  }
  const grant = await getGrant(dir, row.grant_id);
  if (!isGrantActive(grant)) {
    return { status: 'invalid' };
  }
  return { status: 'ok', row, grant };
}

function computeRefreshExpiry(grantExpiresAt: Date | string): Date {
  const maxExp = Date.now() + MCP_LIMITS.refreshTokenTtlSeconds * 1000;
  const grantExp = new Date(grantExpiresAt).getTime();
  return new Date(Math.min(maxExp, grantExp));
}

export async function issueRefreshToken(dir: Queryable, grantId: string, grantExpiresAt: Date | string): Promise<string> {
  const raw = randomToken(32);
  const tokenHash = hashToken(raw);
  const expiresAt = computeRefreshExpiry(grantExpiresAt);
  await dir.query(
    `INSERT INTO mcp_refresh_tokens (token_hash, grant_id, expires_at)
     VALUES ($1, $2, $3)`,
    [tokenHash, grantId, expiresAt],
  );
  return raw;
}

export async function lookupRefreshTokenGrant(dir: Queryable, rawToken: string): Promise<McpGrantRow | null> {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const { rows } = await dir.query<McpRefreshTokenRow>(
    'SELECT * FROM mcp_refresh_tokens WHERE token_hash = $1',
    [tokenHash],
  );
  const row = rows[0];
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  const grant = await getGrant(dir, row.grant_id);
  return isGrantActive(grant) ? grant : null;
}

export type RotateRefreshResult =
  | { status: 'unknown' }
  | { status: 'ok'; grant: McpGrantRow; refreshToken: string }
  | { status: 'reused'; grantId: string }
  | { status: 'invalid' };

/**
 * Rotates a refresh token on use. A 30s grace window tolerates concurrent network retries;
 * each such retry gets its own sibling token, and the first sibling used retires the rest.
 * Replaying a rotated or retired token outside the grace window revokes the entire grant.
 */
export async function rotateRefreshToken(dir: Queryable, rawToken: string): Promise<RotateRefreshResult> {
  if (!rawToken) return { status: 'invalid' };
  const tokenHash = hashToken(rawToken);
  const { rows } = await dir.query<McpRefreshTokenRow>(
    'SELECT * FROM mcp_refresh_tokens WHERE token_hash = $1',
    [tokenHash],
  );
  let row = rows[0];
  if (!row) return { status: 'unknown' };

  const grant = await getGrant(dir, row.grant_id);
  if (!isGrantActive(grant)) return { status: 'invalid' };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { status: 'invalid' };

  const nextRaw = randomToken(32);
  const nextHash = hashToken(nextRaw);
  const insertChild = () =>
    dir.query(
      `INSERT INTO mcp_refresh_tokens (token_hash, grant_id, expires_at, parent_hash)
       VALUES ($1, $2, $3, $4)`,
      [nextHash, grant.id, computeRefreshExpiry(grant.expires_at), tokenHash],
    );

  if (row.rotated_at === null) {
    const updated = await dir.query<McpRefreshTokenRow>(
      `UPDATE mcp_refresh_tokens
          SET rotated_at = now(), replaced_by = $2
        WHERE token_hash = $1 AND rotated_at IS NULL
        RETURNING *`,
      [tokenHash, nextHash],
    );
    if (updated.rows.length > 0) {
      if (row.parent_hash) {
        // The client settled on this sibling: retire the others, so a later use of one counts as reuse.
        await dir.query(
          `UPDATE mcp_refresh_tokens SET rotated_at = now()
            WHERE parent_hash = $1 AND token_hash <> $2 AND rotated_at IS NULL`,
          [row.parent_hash, tokenHash],
        );
      }
      await insertChild();
      return { status: 'ok', grant, refreshToken: nextRaw };
    }
    // Concurrent request rotated it between SELECT and UPDATE: re-read and apply grace check.
    const reread = await dir.query<McpRefreshTokenRow>(
      'SELECT * FROM mcp_refresh_tokens WHERE token_hash = $1',
      [tokenHash],
    );
    if (!reread.rows[0] || reread.rows[0].rotated_at === null) return { status: 'invalid' };
    row = reread.rows[0];
  }

  const rotatedAgeMs = Date.now() - new Date(row.rotated_at!).getTime();
  if (rotatedAgeMs <= MCP_LIMITS.refreshReuseGraceSeconds * 1000) {
    // Network retry or parallel request: the caller may have kept either answer, so both children stay usable.
    await insertChild();
    return { status: 'ok', grant, refreshToken: nextRaw };
  }

  await revokeGrant(dir, { grantId: grant.id, revokedBy: 'system', reason: 'refresh_token_reuse' });
  return { status: 'reused', grantId: grant.id };
}

export async function revokeByRefreshToken(dir: Queryable, rawToken: string, reason = 'oauth_revoke'): Promise<boolean> {
  if (!rawToken) return false;
  const tokenHash = hashToken(rawToken);
  const { rows } = await dir.query<{ grant_id: string }>(
    'SELECT grant_id FROM mcp_refresh_tokens WHERE token_hash = $1',
    [tokenHash],
  );
  if (!rows[0]) return false;
  return revokeGrant(dir, { grantId: rows[0].grant_id, revokedBy: 'client', reason });
}

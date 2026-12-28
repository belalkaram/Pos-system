// OAuth 2.1 client management: Dynamic Client Registration (DCR), SSRF-safe CIMD, and manual clients.
import { timingSafeEqual } from 'node:crypto';
import type { Queryable } from '../../db/driver';
import { AppError } from '../../http/errors';
import { MCP_LIMITS, type McpConfig } from '../config';
import type { McpCreatedManualClientResult, McpManualClientView, McpRealm } from '../contracts';
import { hashToken, randomToken } from './grants';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ClientAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';

export interface McpClientRecord {
  id: string;
  kind: 'dcr' | 'cimd' | 'manual';
  client_id: string;
  name: string;
  redirect_uris: string[];
  secret_hash: string | null;
  auth_method: ClientAuthMethod;
  realm: McpRealm | null;
  tenant_id: string | null;
  created_at: string | Date;
  last_used_at: string | Date | null;
}

export type FetchLike = typeof fetch;

const iso = (d: string | Date) => new Date(d).toISOString();
const isoOrNull = (d: string | Date | null) => (d == null ? null : iso(d));

export function toManualClientView(row: McpClientRecord): McpManualClientView {
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    redirectUris: Array.isArray(row.redirect_uris) ? row.redirect_uris : [],
    createdAt: iso(row.created_at),
    lastUsedAt: isoOrNull(row.last_used_at),
  };
}

function isLoopbackHttpUrl(u: URL): boolean {
  return (
    u.protocol === 'http:' &&
    (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
    !u.username &&
    !u.password &&
    !u.hash
  );
}

/** Exact redirect_uri match, with port-insensitive exception ONLY for http://localhost and http://127.0.0.1. */
export function redirectUriMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  let a: URL;
  let b: URL;
  try {
    a = new URL(registered);
    b = new URL(requested);
  } catch {
    return false;
  }
  if (!isLoopbackHttpUrl(a) || !isLoopbackHttpUrl(b)) return false;
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

export function matchesRegisteredRedirectUri(registeredUris: readonly string[], requestedUri: string): boolean {
  return registeredUris.some((reg) => redirectUriMatches(reg, requestedUri));
}

/** DCR redirect URI policy: allowlisted HTTPS hosts or http://localhost:<port>/... / http://127.0.0.1:<port>/... */
export function isAllowedDcrRedirectUri(raw: string, redirectHosts: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === 'http:') {
    return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.port !== '';
  }
  if (u.protocol === 'https:') {
    const host = u.hostname.toLowerCase();
    return redirectHosts.includes(host);
  }
  return false;
}

/** Manual client redirect URI policy: valid HTTPS URL or loopback HTTP URL. */
export function isValidManualRedirectUri(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === 'https:') return true;
  return isLoopbackHttpUrl(u);
}

export async function cleanupUnusedDcrClients(dir: Queryable): Promise<number> {
  const { rows } = await dir.query<{ id: string }>(
    `DELETE FROM mcp_clients
      WHERE kind = 'dcr'
        AND last_used_at IS NULL
        AND created_at < now() - make_interval(days => $1::int)
      RETURNING id`,
    [MCP_LIMITS.unusedDcrClientTtlDays],
  );
  return rows.length;
}

export interface DcrRegistrationInput {
  client_name?: unknown;
  redirect_uris?: unknown;
  token_endpoint_auth_method?: unknown;
}

export interface DcrRegistrationResult {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  token_endpoint_auth_method: ClientAuthMethod;
  grant_types: string[];
  response_types: string[];
  client_secret?: string;
  client_secret_expires_at?: number;
}

export async function registerDcrClient(
  dir: Queryable,
  cfg: McpConfig,
  input: DcrRegistrationInput,
): Promise<{ ok: true; data: DcrRegistrationResult } | { ok: false; error: string; description: string }> {
  if (!Array.isArray(input.redirect_uris) || input.redirect_uris.length === 0 || input.redirect_uris.length > 20) {
    return { ok: false, error: 'invalid_redirect_uri', description: 'redirect_uris must be a non-empty array' };
  }
  const redirectUris: string[] = [];
  for (const raw of input.redirect_uris) {
    if (typeof raw !== 'string' || !isAllowedDcrRedirectUri(raw, cfg.redirectHosts)) {
      return { ok: false, error: 'invalid_redirect_uri', description: 'redirect_uri host is not allowed' };
    }
    redirectUris.push(raw);
  }

  const rawMethod = input.token_endpoint_auth_method ?? 'none';
  if (rawMethod !== 'none' && rawMethod !== 'client_secret_post' && rawMethod !== 'client_secret_basic') {
    return { ok: false, error: 'invalid_client_metadata', description: 'Unsupported token_endpoint_auth_method' };
  }
  const authMethod: ClientAuthMethod = rawMethod;
  const clientName =
    typeof input.client_name === 'string' && input.client_name.trim()
      ? input.client_name.trim().slice(0, 120)
      : 'MCP Client';

  const clientId = `mcp_dcr_${randomToken(18)}`;
  let clientSecret: string | undefined;
  let secretHash: string | null = null;
  if (authMethod !== 'none') {
    clientSecret = randomToken(32);
    secretHash = hashToken(clientSecret);
  }

  await dir.query(
    `INSERT INTO mcp_clients (kind, client_id, name, redirect_uris, secret_hash, auth_method)
     VALUES ('dcr', $1, $2, $3::jsonb, $4, $5)`,
    [clientId, clientName, JSON.stringify(redirectUris), secretHash, authMethod],
  );

  // Best-effort cleanup of stale unused DCR clients
  void cleanupUnusedDcrClients(dir).catch(() => {});

  return {
    ok: true,
    data: {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: authMethod,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    },
  };
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string | null> {
  const cl = res.headers.get('content-length');
  if (cl !== null) {
    const n = Number(cl);
    if (Number.isFinite(n) && n > maxBytes) return null;
  }
  if (!res.body) {
    const text = await res.text();
    return Buffer.byteLength(text, 'utf8') <= maxBytes ? text : null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function isAllowedCimdUrl(clientId: string, cimdHosts: readonly string[]): URL | null {
  if (!clientId.startsWith('https://')) return null;
  let u: URL;
  try {
    u = new URL(clientId);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash) return null;
  const host = u.hostname.toLowerCase();
  if (!cimdHosts.includes(host)) return null;
  return u;
}

/** Fetches and validates a Client ID Metadata Document (CIMD) with strict SSRF protections. */
export async function fetchCimdClient(
  dir: Queryable,
  cfg: McpConfig,
  clientId: string,
  fetchFn: FetchLike = fetch,
): Promise<McpClientRecord | null> {
  const u = isAllowedCimdUrl(clientId, cfg.cimdHosts);
  if (!u) return null;

  let res: Response;
  try {
    res = await fetchFn(clientId, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(MCP_LIMITS.cimdFetchTimeoutMs),
      headers: { accept: 'application/json' },
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;

  const rawText = await readBoundedText(res, MCP_LIMITS.cimdMaxBytes);
  if (rawText === null) return null;

  let meta: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    meta = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  if (meta.client_id !== clientId) return null;
  if (!Array.isArray(meta.redirect_uris) || meta.redirect_uris.length === 0 || meta.redirect_uris.length > 20) {
    return null;
  }
  const redirectUris: string[] = [];
  for (const r of meta.redirect_uris) {
    if (typeof r !== 'string' || !isValidManualRedirectUri(r)) return null;
    redirectUris.push(r);
  }
  const clientName =
    typeof meta.client_name === 'string' && meta.client_name.trim()
      ? meta.client_name.trim().slice(0, 120)
      : u.hostname;

  const { rows } = await dir.query<McpClientRecord>(
    `INSERT INTO mcp_clients (kind, client_id, name, redirect_uris, auth_method, last_used_at)
     VALUES ('cimd', $1, $2, $3::jsonb, 'none', now())
     ON CONFLICT (client_id) DO UPDATE SET
       name = EXCLUDED.name,
       redirect_uris = EXCLUDED.redirect_uris,
       last_used_at = now()
     RETURNING *`,
    [clientId, clientName, JSON.stringify(redirectUris)],
  );
  return rows[0] ?? null;
}

export async function resolveClient(
  dir: Queryable,
  cfg: McpConfig,
  clientId: string,
  opts: { fetchFn?: FetchLike; allowCimdFetch?: boolean } = {},
): Promise<McpClientRecord | null> {
  if (!clientId || typeof clientId !== 'string' || clientId.length > 512) return null;
  if (clientId.startsWith('https://')) {
    if (!isAllowedCimdUrl(clientId, cfg.cimdHosts)) return null;
    if (opts.allowCimdFetch !== false) {
      const fetched = await fetchCimdClient(dir, cfg, clientId, opts.fetchFn);
      if (fetched) return fetched;
    }
    const { rows } = await dir.query<McpClientRecord>(
      `SELECT * FROM mcp_clients WHERE client_id = $1 AND kind = 'cimd'`,
      [clientId],
    );
    return rows[0] ?? null;
  }
  if (clientId.startsWith('http://')) {
    return null;
  }
  const { rows } = await dir.query<McpClientRecord>('SELECT * FROM mcp_clients WHERE client_id = $1', [clientId]);
  return rows[0] ?? null;
}

/** Reads a stored client without any network fetch (CIMD clients are stored when the flow starts). */
export async function getStoredClient(dir: Queryable, clientId: string): Promise<McpClientRecord | null> {
  const { rows } = await dir.query<McpClientRecord>('SELECT * FROM mcp_clients WHERE client_id = $1', [clientId]);
  return rows[0] ?? null;
}

/**
 * A manual client belongs to whoever created it: one store, or the platform. It may carry any name and any https
 * redirect URI, so accepting it elsewhere would let one store owner phish another store's data (S1).
 */
export function isClientAllowedFor(
  client: McpClientRecord,
  target: { realm: 'tenant'; tenantId: string } | { realm: 'platform' },
): boolean {
  if (client.realm && client.realm !== target.realm) return false;
  if (client.kind !== 'manual') return true;
  if (client.realm !== target.realm) return false;
  return target.realm === 'tenant' ? client.tenant_id === target.tenantId : client.tenant_id === null;
}

export async function touchClientLastUsed(dir: Queryable, clientId: string): Promise<void> {
  await dir.query('UPDATE mcp_clients SET last_used_at = now() WHERE client_id = $1', [clientId]);
}

export function verifyClientSecret(client: McpClientRecord, presentedSecret: string | null): boolean {
  if (!client.secret_hash) {
    return presentedSecret === null;
  }
  if (!presentedSecret) return false;
  const a = Buffer.from(hashToken(presentedSecret), 'hex');
  const b = Buffer.from(client.secret_hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function createManualClient(
  dir: Queryable,
  input: { name: unknown; redirectUris: unknown; realm: McpRealm; tenantId: string | null },
): Promise<McpCreatedManualClientResult> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120) {
    throw new AppError(400, 'INVALID_CLIENT_NAME', 'اسم العميل مطلوب (بحد أقصى 120 حرفاً)');
  }
  if (!Array.isArray(input.redirectUris) || input.redirectUris.length === 0 || input.redirectUris.length > 10) {
    throw new AppError(400, 'INVALID_REDIRECT_URI', 'أدخل رابط رجوع (redirect_uri) واحداً على الأقل');
  }
  const redirectUris: string[] = [];
  for (const raw of input.redirectUris) {
    if (typeof raw !== 'string' || !isValidManualRedirectUri(raw.trim())) {
      throw new AppError(400, 'INVALID_REDIRECT_URI', 'رابط الرجوع غير صالح (يجب أن يكون https أو localhost)');
    }
    redirectUris.push(raw.trim());
  }

  const { rows: countRows } = await dir.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM mcp_clients
      WHERE kind = 'manual' AND realm = $1 AND tenant_id IS NOT DISTINCT FROM $2::uuid`,
    [input.realm, input.tenantId],
  );
  if ((countRows[0]?.cnt ?? 0) >= MCP_LIMITS.maxManualClientsPerOwner) {
    throw new AppError(
      409,
      'MAX_CLIENTS_REACHED',
      `تم بلوغ الحد الأقصى للعملاء اليدويين (${MCP_LIMITS.maxManualClientsPerOwner})، احذف عميلاً أولاً`,
    );
  }

  const clientId = `mcp_man_${randomToken(16)}`;
  const clientSecret = randomToken(32);
  const secretHash = hashToken(clientSecret);

  const { rows } = await dir.query<McpClientRecord>(
    `INSERT INTO mcp_clients (kind, client_id, name, redirect_uris, secret_hash, auth_method, realm, tenant_id)
     VALUES ('manual', $1, $2, $3::jsonb, $4, 'client_secret_post', $5, $6)
     RETURNING *`,
    [clientId, name, JSON.stringify(redirectUris), secretHash, input.realm, input.tenantId],
  );
  return {
    client: toManualClientView(rows[0]),
    clientSecret,
  };
}

export async function listManualClients(
  dir: Queryable,
  scope: { realm: 'tenant'; tenantId: string } | { realm: 'platform' },
): Promise<McpManualClientView[]> {
  if (scope.realm === 'tenant') {
    const { rows } = await dir.query<McpClientRecord>(
      `SELECT * FROM mcp_clients
        WHERE kind = 'manual' AND realm = 'tenant' AND tenant_id = $1
        ORDER BY created_at DESC LIMIT 50`,
      [scope.tenantId],
    );
    return rows.map(toManualClientView);
  }
  const { rows } = await dir.query<McpClientRecord>(
    `SELECT * FROM mcp_clients
      WHERE kind = 'manual' AND realm = 'platform'
      ORDER BY created_at DESC LIMIT 50`,
  );
  return rows.map(toManualClientView);
}

export async function deleteManualClient(
  dir: Queryable,
  scope: { id: string; realm: 'tenant'; tenantId: string } | { id: string; realm: 'platform' },
): Promise<boolean> {
  if (!UUID_RE.test(scope.id)) return false;
  if (scope.realm === 'tenant') {
    const { rows } = await dir.query<{ id: string }>(
      `DELETE FROM mcp_clients
        WHERE id = $1 AND kind = 'manual' AND realm = 'tenant' AND tenant_id = $2
        RETURNING id`,
      [scope.id, scope.tenantId],
    );
    return rows.length > 0;
  }
  const { rows } = await dir.query<{ id: string }>(
    `DELETE FROM mcp_clients
      WHERE id = $1 AND kind = 'manual' AND realm = 'platform'
      RETURNING id`,
    [scope.id],
  );
  return rows.length > 0;
}

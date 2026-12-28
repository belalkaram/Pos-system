// Validated MCP and OAuth 2.1 configuration, canonical URLs, and protocol limits.
export const DEFAULT_MCP_REDIRECT_HOSTS = [
  'claude.ai',
  'claude.com',
  'chatgpt.com',
  'oauth-redirect.googleusercontent.com',
  'vertexaisearch.cloud.google.com',
] as const;

export const DEFAULT_MCP_CIMD_HOSTS = ['claude.ai', 'chatgpt.com'] as const;

export const TENANT_MCP_SCOPES = ['erp:read', 'erp:hr', 'erp:contacts'] as const;
export const PLATFORM_MCP_SCOPES = ['platform:read', 'platform:contacts'] as const;

export const MCP_LIMITS = Object.freeze({
  callsPerGrantPerMinute: 60,
  callsPerTenantPerDay: 3000,
  unauthRequestsPerIpPer15Min: 60,
  maxActiveGrantsPerTenant: 10,
  maxReportRangeDays: 366,
  defaultPageLimit: 50,
  maxPageLimit: 200,
  maxResponseChars: 60_000,
  maxFilterClauses: 10,
  statementTimeoutMs: 10_000,
  cimdFetchTimeoutMs: 5_000,
  cimdMaxBytes: 64 * 1024,
  unusedDcrClientTtlDays: 30,
  authRequestTtlSeconds: 10 * 60,
  authCodeTtlSeconds: 60,
  accessTokenTtlSeconds: 30 * 60,
  refreshTokenTtlSeconds: 60 * 24 * 60 * 60,
  refreshReuseGraceSeconds: 30,
  tenantGrantMaxLifetimeSeconds: 180 * 24 * 60 * 60,
  platformGrantMaxLifetimeSeconds: 30 * 24 * 60 * 60,
});

export interface McpUrls {
  origin: string;
  issuer: string;
  tenantResource: string;
  platformResource: string;
  tenantResourceMetadata: string;
  platformResourceMetadata: string;
  authorizationServerMetadata: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  revocationEndpoint: string;
  tenantConsentUrl: (requestId: string) => string;
  platformConsentUrl: (requestId: string) => string;
}

export interface McpConfig {
  enabled: boolean;
  platformEnabled: boolean;
  publicUrl?: string;
  urls?: McpUrls;
  redirectHosts: string[];
  cimdHosts: string[];
  allowedOrigins: string[];
  cronSecret?: string;
  limits: typeof MCP_LIMITS;
}

export interface ParseMcpConfigOptions {
  production?: boolean;
  port?: number;
  allowedOrigins?: readonly string[];
}

const DOMAIN_HOST_RE = /^(?!-)[a-z0-9-]+(?:\.(?!-)[a-z0-9-]+)+$/;
const IPV4_RE = /^\d+(?:\.\d+){3}$/;

function parseBoolFlag(raw: string | undefined, name: string, problems: string[]): boolean {
  if (raw === undefined || raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  problems.push(`${name} must be true or false`);
  return false;
}

function splitList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function parsePublicUrl(raw: string, production: boolean, problems: string[]): string | undefined {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    problems.push('PUBLIC_URL must be a valid URL');
    return undefined;
  }
  const allowedProtocols = production ? ['https:'] : ['http:', 'https:'];
  if (!allowedProtocols.includes(u.protocol)) {
    problems.push(production ? 'PUBLIC_URL must use https:// in production' : 'PUBLIC_URL must use http:// or https://');
    return undefined;
  }
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/') {
    problems.push('PUBLIC_URL must be an origin without path, query, hash, or credentials');
    return undefined;
  }
  return u.origin;
}

function validateDomainHost(raw: string, envName: string, problems: string[]): string | undefined {
  const host = raw.toLowerCase();
  if (
    !DOMAIN_HOST_RE.test(host) ||
    IPV4_RE.test(host) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    problems.push(`${envName} contains an invalid public domain hostname: ${raw}`);
    return undefined;
  }
  return host;
}

function validateOriginEntry(raw: string, production: boolean, envName: string, problems: string[]): string | undefined {
  if (raw.includes('*')) {
    problems.push(`${envName} must not contain wildcards: ${raw}`);
    return undefined;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    problems.push(`${envName} contains an invalid origin URL: ${raw}`);
    return undefined;
  }
  const allowedProtocols = production ? ['https:'] : ['http:', 'https:'];
  if (!allowedProtocols.includes(u.protocol)) {
    problems.push(`${envName} must use ${production ? 'https://' : 'http:// or https://'} origins: ${raw}`);
    return undefined;
  }
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/' || raw !== u.origin) {
    problems.push(`${envName} must contain clean origins without path, trailing slash, query, hash, or credentials: ${raw}`);
    return undefined;
  }
  return u.origin;
}

export function buildMcpUrls(origin: string): McpUrls {
  return {
    origin,
    issuer: origin,
    tenantResource: `${origin}/api/mcp`,
    platformResource: `${origin}/api/platform-mcp`,
    tenantResourceMetadata: `${origin}/.well-known/oauth-protected-resource/api/mcp`,
    platformResourceMetadata: `${origin}/.well-known/oauth-protected-resource/api/platform-mcp`,
    authorizationServerMetadata: `${origin}/.well-known/oauth-authorization-server`,
    authorizationEndpoint: `${origin}/api/oauth/authorize`,
    tokenEndpoint: `${origin}/api/oauth/token`,
    registrationEndpoint: `${origin}/api/oauth/register`,
    revocationEndpoint: `${origin}/api/oauth/revoke`,
    tenantConsentUrl: (requestId: string) => `${origin}/#/connect/authorize?request=${encodeURIComponent(requestId)}`,
    platformConsentUrl: (requestId: string) => `${origin}/#/platform/connect?request=${encodeURIComponent(requestId)}`,
  };
}

export function parseMcpConfig(
  env: NodeJS.ProcessEnv = process.env,
  opts: ParseMcpConfigOptions = {},
): { config: McpConfig; problems: string[] } {
  const problems: string[] = [];
  const production = opts.production ?? env.NODE_ENV === 'production';
  const port = opts.port ?? (Number(env.PORT) || 8080);

  const enabled = parseBoolFlag(env.MCP_ENABLED, 'MCP_ENABLED', problems);
  const platformEnabled = parseBoolFlag(env.PLATFORM_MCP_ENABLED, 'PLATFORM_MCP_ENABLED', problems);

  const rawPublicUrl = env.PUBLIC_URL?.trim();
  let publicUrl: string | undefined;
  if (rawPublicUrl) {
    publicUrl = parsePublicUrl(rawPublicUrl, production, problems);
  } else if (production) {
    if (enabled || platformEnabled) {
      problems.push('PUBLIC_URL (https://...) is required in production when MCP_ENABLED or PLATFORM_MCP_ENABLED is true');
    }
  } else {
    publicUrl = `http://localhost:${port}`;
  }

  const redirectHostSet = new Set<string>(DEFAULT_MCP_REDIRECT_HOSTS);
  for (const raw of splitList(env.MCP_REDIRECT_HOSTS)) {
    const valid = validateDomainHost(raw, 'MCP_REDIRECT_HOSTS', problems);
    if (valid) redirectHostSet.add(valid);
  }

  const cimdHostSet = new Set<string>(DEFAULT_MCP_CIMD_HOSTS);
  for (const raw of splitList(env.MCP_CIMD_HOSTS)) {
    const valid = validateDomainHost(raw, 'MCP_CIMD_HOSTS', problems);
    if (valid) cimdHostSet.add(valid);
  }

  const baseOrigins = opts.allowedOrigins ?? splitList(env.ALLOWED_ORIGINS);
  const allowedOriginSet = new Set<string>(baseOrigins);
  for (const raw of splitList(env.MCP_ALLOWED_ORIGINS)) {
    const valid = validateOriginEntry(raw, production, 'MCP_ALLOWED_ORIGINS', problems);
    if (valid) allowedOriginSet.add(valid);
  }

  let cronSecret: string | undefined;
  if (env.CRON_SECRET !== undefined && env.CRON_SECRET !== '') {
    if (env.CRON_SECRET.trim() !== env.CRON_SECRET || env.CRON_SECRET.length < 32) {
      problems.push('CRON_SECRET must be at least 32 characters without surrounding whitespace');
    } else {
      cronSecret = env.CRON_SECRET;
    }
  }

  return {
    config: {
      enabled,
      platformEnabled,
      publicUrl,
      urls: publicUrl ? buildMcpUrls(publicUrl) : undefined,
      redirectHosts: [...redirectHostSet],
      cimdHosts: [...cimdHostSet],
      allowedOrigins: [...allowedOriginSet],
      cronSecret,
      limits: MCP_LIMITS,
    },
    problems,
  };
}

export function loadMcpConfig(env: NodeJS.ProcessEnv = process.env, opts: ParseMcpConfigOptions = {}): McpConfig {
  const { config, problems } = parseMcpConfig(env, opts);
  if (problems.length) throw new Error('Invalid MCP configuration:\n - ' + problems.join('\n - '));
  return config;
}

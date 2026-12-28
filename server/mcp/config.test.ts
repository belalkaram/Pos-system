import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config';
import {
  DEFAULT_MCP_CIMD_HOSTS,
  DEFAULT_MCP_REDIRECT_HOSTS,
  loadMcpConfig,
  MCP_LIMITS,
  parseMcpConfig,
} from './config';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { buildMcpServer } from './server';
import type { McpContext } from './contracts';

const prodBase = {
  DATABASE_URL: 'postgres://u:p@h/db',
  JWT_SECRET: 'x'.repeat(32),
  NODE_ENV: 'production',
  ALLOWED_ORIGINS: 'https://app.example.com',
};

describe('MCP configuration (loadMcpConfig)', () => {
  it('defaults both kill switches to false and leaves publicUrl undefined in production when disabled', () => {
    const cfg = loadMcpConfig({ NODE_ENV: 'production' }, { warn: () => {} });
    expect(cfg.enabled).toBe(false);
    expect(cfg.platformEnabled).toBe(false);
    expect(cfg.publicUrl).toBeUndefined();
    expect(cfg.urls).toBeUndefined();
    expect(cfg.warnings).toEqual([]);
    expect(cfg.limits).toBe(MCP_LIMITS);
    expect(cfg.redirectHosts).toEqual([...DEFAULT_MCP_REDIRECT_HOSTS]);
    expect(cfg.cimdHosts).toEqual([...DEFAULT_MCP_CIMD_HOSTS]);
  });

  it('defaults publicUrl to http://localhost:<port> in development and builds canonical URLs', () => {
    const cfg = loadMcpConfig({ NODE_ENV: 'development', PORT: '9090' }, { warn: () => {} });
    expect(cfg.publicUrl).toBe('http://localhost:9090');
    expect(cfg.urls).toBeDefined();
    expect(cfg.urls!.issuer).toBe('http://localhost:9090');
    expect(cfg.urls!.tenantResource).toBe('http://localhost:9090/api/mcp');
    expect(cfg.urls!.platformResource).toBe('http://localhost:9090/api/platform-mcp');
    expect(cfg.urls!.tenantResourceMetadata).toBe('http://localhost:9090/.well-known/oauth-protected-resource/api/mcp');
    expect(cfg.urls!.platformResourceMetadata).toBe('http://localhost:9090/.well-known/oauth-protected-resource/api/platform-mcp');
    expect(cfg.urls!.authorizationServerMetadata).toBe('http://localhost:9090/.well-known/oauth-authorization-server');
    expect(cfg.urls!.authorizationEndpoint).toBe('http://localhost:9090/api/oauth/authorize');
    expect(cfg.urls!.tokenEndpoint).toBe('http://localhost:9090/api/oauth/token');
    expect(cfg.urls!.registrationEndpoint).toBe('http://localhost:9090/api/oauth/register');
    expect(cfg.urls!.revocationEndpoint).toBe('http://localhost:9090/api/oauth/revoke');
    expect(cfg.urls!.tenantConsentUrl('req 1')).toBe('http://localhost:9090/#/connect/authorize?request=req%201');
    expect(cfg.urls!.platformConsentUrl('req/2')).toBe('http://localhost:9090/#/platform/connect?request=req%2F2');
  });

  it('requires https PUBLIC_URL in production when MCP_ENABLED or PLATFORM_MCP_ENABLED is true', () => {
    expect(() => loadMcpConfig({ NODE_ENV: 'production', MCP_ENABLED: 'true' })).toThrow(/PUBLIC_URL/);
    expect(() => loadMcpConfig({ NODE_ENV: 'production', PLATFORM_MCP_ENABLED: 'true' })).toThrow(/PUBLIC_URL/);
    expect(() =>
      loadMcpConfig({ NODE_ENV: 'production', MCP_ENABLED: 'true', PUBLIC_URL: 'http://app.example.com' }),
    ).toThrow(/https/);
  });

  it('normalizes trailing slash on PUBLIC_URL and rejects paths, queries, hashes, credentials, or invalid URLs when enabled', () => {
    const cfg = loadMcpConfig({
      NODE_ENV: 'production',
      MCP_ENABLED: 'true',
      PUBLIC_URL: 'https://pos.example.com/',
    });
    expect(cfg.publicUrl).toBe('https://pos.example.com');
    expect(cfg.urls!.tenantResource).toBe('https://pos.example.com/api/mcp');

    for (const bad of [
      'not-a-url',
      'https://pos.example.com/v1',
      'https://pos.example.com?a=1',
      'https://pos.example.com#frag',
      'https://user:pass@pos.example.com',
    ]) {
      expect(() => loadMcpConfig({ NODE_ENV: 'production', MCP_ENABLED: 'true', PUBLIC_URL: bad })).toThrow(/PUBLIC_URL/);
    }
  });

  it.each(['1', 'yes', 'TRUE', '0'])('rejects invalid boolean flag value %s when the other MCP flag is enabled', (bad) => {
    expect(() =>
      loadMcpConfig({ MCP_ENABLED: 'true', PUBLIC_URL: 'https://pos.example.com', PLATFORM_MCP_ENABLED: bad }),
    ).toThrow(/PLATFORM_MCP_ENABLED/);
    expect(() =>
      loadMcpConfig({ PLATFORM_MCP_ENABLED: 'true', PUBLIC_URL: 'https://pos.example.com', MCP_ENABLED: bad }),
    ).toThrow(/MCP_ENABLED/);
  });

  it('extends, lowercases, and deduplicates MCP_REDIRECT_HOSTS and MCP_CIMD_HOSTS while rejecting unsafe hosts when enabled', () => {
    const cfg = loadMcpConfig({
      MCP_ENABLED: 'true',
      PUBLIC_URL: 'http://localhost:8080',
      MCP_REDIRECT_HOSTS: 'Claude.AI, partner.example.com, partner.example.com',
      MCP_CIMD_HOSTS: 'tools.example.org',
    });
    expect(cfg.redirectHosts).toContain('partner.example.com');
    expect(cfg.redirectHosts.filter((h) => h === 'claude.ai')).toHaveLength(1);
    expect(cfg.redirectHosts.filter((h) => h === 'partner.example.com')).toHaveLength(1);
    expect(cfg.cimdHosts).toContain('tools.example.org');

    for (const bad of [
      'https://evil.example',
      'evil.example:8443',
      'evil.example/path',
      '*.example.com',
      '127.0.0.1',
      '10.0.0.1',
      'localhost',
      'api.localhost',
      'db.local',
      'metadata.internal',
    ]) {
      expect(() => loadMcpConfig({ MCP_ENABLED: 'true', MCP_REDIRECT_HOSTS: bad })).toThrow(/MCP_REDIRECT_HOSTS/);
      expect(() => loadMcpConfig({ MCP_ENABLED: 'true', MCP_CIMD_HOSTS: bad })).toThrow(/MCP_CIMD_HOSTS/);
    }
  });

  it('merges MCP_ALLOWED_ORIGINS with ALLOWED_ORIGINS and enforces https and clean origins in production when enabled', () => {
    const cfg = loadMcpConfig(
      {
        NODE_ENV: 'production',
        MCP_ENABLED: 'true',
        PUBLIC_URL: 'https://pos.example.com',
        MCP_ALLOWED_ORIGINS: 'https://claude.ai, https://chatgpt.com, https://app.example.com',
      },
      { production: true, allowedOrigins: ['https://app.example.com'] },
    );
    expect(cfg.allowedOrigins).toEqual(['https://app.example.com', 'https://claude.ai', 'https://chatgpt.com']);

    for (const bad of [
      'http://claude.ai',
      'https://*.claude.ai',
      'https://claude.ai/api',
      'https://claude.ai/',
      'not-an-origin',
    ]) {
      expect(() =>
        loadMcpConfig({ NODE_ENV: 'production', MCP_ENABLED: 'true', PUBLIC_URL: 'https://pos.example.com', MCP_ALLOWED_ORIGINS: bad }),
      ).toThrow(/MCP_ALLOWED_ORIGINS/);
    }
  });

  it('validates CRON_SECRET without leaking the secret value in error messages when enabled', () => {
    expect(loadMcpConfig({ MCP_ENABLED: 'true' }).cronSecret).toBeUndefined();
    const secret = 's'.repeat(32);
    expect(loadMcpConfig({ MCP_ENABLED: 'true', CRON_SECRET: secret }).cronSecret).toBe(secret);

    const shortSecret = 'too-short-secret-value';
    expect(() => loadMcpConfig({ MCP_ENABLED: 'true', CRON_SECRET: shortSecret })).toThrow(/CRON_SECRET/);
    try {
      loadMcpConfig({ MCP_ENABLED: 'true', CRON_SECRET: shortSecret });
    } catch (e: any) {
      expect(String(e.message)).not.toContain(shortSecret);
    }
    expect(() => loadMcpConfig({ MCP_ENABLED: 'true', CRON_SECRET: ` ${'a'.repeat(32)}` })).toThrow(/CRON_SECRET/);
  });

  it('does NOT fail server startup when both MCP_ENABLED and PLATFORM_MCP_ENABLED are false, warns without leaking values, and ignores invalid values', () => {
    const warnings: string[] = [];
    const badPublic = 'http://bad-url.internal/subpath';
    const badRedirect = 'https://evil-redirect.internal:8443';
    const badCimd = '169.254.169.254';
    const badOrigin = 'https://*.wildcard-bad.example';
    const badCron = 'bad-secret-value';

    const { config, problems } = parseMcpConfig(
      {
        ...prodBase,
        MCP_ENABLED: 'yes',
        PLATFORM_MCP_ENABLED: 'false',
        PUBLIC_URL: badPublic,
        MCP_REDIRECT_HOSTS: `${badRedirect}, good.example.com`,
        MCP_CIMD_HOSTS: badCimd,
        MCP_ALLOWED_ORIGINS: badOrigin,
        CRON_SECRET: badCron,
      },
      { production: true, allowedOrigins: ['https://app.example.com'], warn: (m) => warnings.push(m) },
    );

    expect(problems).toEqual([]);
    expect(config.enabled).toBe(false);
    expect(config.platformEnabled).toBe(false);
    expect(config.publicUrl).toBeUndefined();
    expect(config.urls).toBeUndefined();
    expect(config.cronSecret).toBeUndefined();
    expect(config.redirectHosts).toContain('good.example.com');
    expect(config.redirectHosts).not.toContain(badRedirect);
    expect(config.cimdHosts).toEqual([...DEFAULT_MCP_CIMD_HOSTS]);
    expect(config.allowedOrigins).toEqual(['https://app.example.com']);
    expect(warnings.length).toBe(6);

    const joined = warnings.join('\n');
    expect(joined).toContain('MCP_ENABLED');
    expect(joined).toContain('PUBLIC_URL');
    expect(joined).toContain('CRON_SECRET');
    for (const secretOrRaw of [badPublic, badRedirect, badCimd, badOrigin, badCron, 'yes']) {
      expect(joined).not.toContain(secretOrRaw);
    }

    const origStderr = process.stderr.write.bind(process.stderr);
    const captured: string[] = [];
    process.stderr.write = ((chunk: unknown) => {
      captured.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      const full = loadConfig({
        ...prodBase,
        PUBLIC_URL: badPublic,
        CRON_SECRET: badCron,
      });
      expect(full.mcp.enabled).toBe(false);
      expect(full.mcp.platformEnabled).toBe(false);
      expect(full.mcp.cronSecret).toBeUndefined();
      expect(captured.join('')).not.toContain(badCron);
      expect(captured.join('')).not.toContain(badPublic);
    } finally {
      process.stderr.write = origStderr;
    }
  });

  it('integrates with loadConfig in server/config.ts', () => {
    const full = loadConfig({
      ...prodBase,
      MCP_ENABLED: 'true',
      PUBLIC_URL: 'https://pos.example.com',
    });
    expect(full.mcp.enabled).toBe(true);
    expect(full.mcp.urls?.tenantResource).toBe('https://pos.example.com/api/mcp');
  });
});

describe('MCP SDK v2 runtime verification', () => {
  it('constructs McpServer via buildMcpServer, createMcpHandler, and toNodeHandler cleanly', () => {
    const mockCtx: McpContext = {
      realm: 'tenant',
      grantId: 'g1',
      clientId: 'c1',
      clientName: 'Test Client',
      tenantId: 't1',
      vertical: 'supermarket',
      userId: 'u1',
      username: 'owner',
      displayName: 'Owner',
      isOwner: true,
      scopes: new Set(['erp:read']),
      modules: new Set(['ai-connect']),
      disabledResources: new Set(),
      store: {
        tenantId: 't1',
        slug: 'shop',
        name: 'Shop',
        vertical: 'supermarket',
        planId: 'pro',
        status: 'active',
        countryCode: 'SA',
        timezone: 'Asia/Riyadh',
        currency: 'SAR',
        currencyAr: 'ر.س',
        vatRate: 15,
      },
      runReadOnly: async () => {
        throw new Error('not used');
      },
    };
    const server = buildMcpServer(mockCtx);
    const handler = createMcpHandler(() => buildMcpServer(mockCtx), { legacy: 'stateless', responseMode: 'json' });
    const nodeHandler = toNodeHandler(handler);
    expect(server).toBeDefined();
    expect(typeof nodeHandler).toBe('function');
  });
});

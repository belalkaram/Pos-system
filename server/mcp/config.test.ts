import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config';
import {
  DEFAULT_MCP_CIMD_HOSTS,
  DEFAULT_MCP_REDIRECT_HOSTS,
  loadMcpConfig,
  MCP_LIMITS,
} from './config';
import { verifyMcpSdkRuntime } from './runtime';

const prodBase = {
  DATABASE_URL: 'postgres://u:p@h/db',
  JWT_SECRET: 'x'.repeat(32),
  NODE_ENV: 'production',
  ALLOWED_ORIGINS: 'https://app.example.com',
};

describe('MCP configuration (loadMcpConfig)', () => {
  it('defaults both kill switches to false and leaves publicUrl undefined in production when disabled', () => {
    const cfg = loadMcpConfig({ NODE_ENV: 'production' });
    expect(cfg.enabled).toBe(false);
    expect(cfg.platformEnabled).toBe(false);
    expect(cfg.publicUrl).toBeUndefined();
    expect(cfg.urls).toBeUndefined();
    expect(cfg.limits).toBe(MCP_LIMITS);
    expect(cfg.redirectHosts).toEqual([...DEFAULT_MCP_REDIRECT_HOSTS]);
    expect(cfg.cimdHosts).toEqual([...DEFAULT_MCP_CIMD_HOSTS]);
  });

  it('defaults publicUrl to http://localhost:<port> in development and builds canonical URLs', () => {
    const cfg = loadMcpConfig({ NODE_ENV: 'development', PORT: '9090' });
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

  it('normalizes trailing slash on PUBLIC_URL and rejects paths, queries, hashes, credentials, or invalid URLs', () => {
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
      expect(() => loadMcpConfig({ NODE_ENV: 'production', PUBLIC_URL: bad })).toThrow(/PUBLIC_URL/);
    }
  });

  it.each(['1', 'yes', 'TRUE', '0'])('rejects invalid boolean flag value %s', (bad) => {
    expect(() => loadMcpConfig({ MCP_ENABLED: bad })).toThrow(/MCP_ENABLED/);
    expect(() => loadMcpConfig({ PLATFORM_MCP_ENABLED: bad })).toThrow(/PLATFORM_MCP_ENABLED/);
  });

  it('extends, lowercases, and deduplicates MCP_REDIRECT_HOSTS and MCP_CIMD_HOSTS while rejecting unsafe hosts', () => {
    const cfg = loadMcpConfig({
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
      expect(() => loadMcpConfig({ MCP_REDIRECT_HOSTS: bad })).toThrow(/MCP_REDIRECT_HOSTS/);
      expect(() => loadMcpConfig({ MCP_CIMD_HOSTS: bad })).toThrow(/MCP_CIMD_HOSTS/);
    }
  });

  it('merges MCP_ALLOWED_ORIGINS with ALLOWED_ORIGINS and enforces https and clean origins in production', () => {
    const cfg = loadMcpConfig(
      {
        NODE_ENV: 'production',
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
      expect(() => loadMcpConfig({ NODE_ENV: 'production', MCP_ALLOWED_ORIGINS: bad })).toThrow(/MCP_ALLOWED_ORIGINS/);
    }
  });

  it('validates CRON_SECRET without leaking the secret value in error messages', () => {
    expect(loadMcpConfig({}).cronSecret).toBeUndefined();
    const secret = 's'.repeat(32);
    expect(loadMcpConfig({ CRON_SECRET: secret }).cronSecret).toBe(secret);

    const shortSecret = 'too-short-secret-value';
    expect(() => loadMcpConfig({ CRON_SECRET: shortSecret })).toThrow(/CRON_SECRET/);
    try {
      loadMcpConfig({ CRON_SECRET: shortSecret });
    } catch (e: any) {
      expect(String(e.message)).not.toContain(shortSecret);
    }
    expect(() => loadMcpConfig({ CRON_SECRET: ` ${'a'.repeat(32)}` })).toThrow(/CRON_SECRET/);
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
  it('constructs McpServer, createMcpHandler, and toNodeHandler cleanly', () => {
    const res = verifyMcpSdkRuntime();
    expect(res).toEqual({ ok: true, handlerType: 'function' });
  });
});

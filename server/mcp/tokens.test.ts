import { describe, expect, it } from 'vitest';
import { decodeJwt } from 'jose';
import { TokenService } from '../auth/tokens';
import { MCP_LIMITS } from './config';

const SECRET = 'test-secret-that-is-at-least-32-characters-long';
const TENANT_AUD = 'https://app.example.com/api/mcp';
const PLATFORM_AUD = 'https://app.example.com/api/platform-mcp';

describe('TokenService MCP tokens (S5)', () => {
  const tokens = new TokenService(SECRET);

  it('keeps existing tenant and platform session tokens working', async () => {
    const tTok = await tokens.sign({ kind: 'tenant', uid: 'u1', tid: 't1', v: 'supermarket', sv: 1 });
    const pTok = await tokens.sign({ kind: 'platform', aid: 'a1', sv: 2 });

    expect(await tokens.verifyTenant(tTok)).toEqual({ kind: 'tenant', uid: 'u1', tid: 't1', v: 'supermarket', sv: 1 });
    expect(await tokens.verifyPlatform(pTok)).toEqual({ kind: 'platform', aid: 'a1', sv: 2 });
  });

  it('signs and verifies mcp-tenant tokens with expected audience and 30m TTL', async () => {
    const tok = await tokens.signMcpTenant(
      { gid: 'g1', uid: 'u1', tid: 't1', v: 'cafe', sv: 3, scope: 'erp:read erp:hr' },
      TENANT_AUD,
    );

    const verified = await tokens.verifyMcpTenant(tok, TENANT_AUD);
    expect(verified).toEqual({
      kind: 'mcp-tenant',
      gid: 'g1',
      uid: 'u1',
      tid: 't1',
      v: 'cafe',
      sv: 3,
      scope: 'erp:read erp:hr',
    });

    const decoded = decodeJwt(tok);
    expect(decoded.exp! - decoded.iat!).toBe(MCP_LIMITS.accessTokenTtlSeconds);
    expect(await tokens.verifyMcpTenant(tok, PLATFORM_AUD)).toBeNull();
    expect(await tokens.verifyMcpTenant(tok, 'https://other.example.com/api/mcp')).toBeNull();
  });

  it('signs and verifies mcp-platform tokens without tid', async () => {
    const tok = await tokens.signMcpPlatform(
      { gid: 'g2', aid: 'a1', sv: 4, scope: 'platform:read' },
      PLATFORM_AUD,
    );

    const verified = await tokens.verifyMcpPlatform(tok, PLATFORM_AUD);
    expect(verified).toEqual({
      kind: 'mcp-platform',
      gid: 'g2',
      aid: 'a1',
      sv: 4,
      scope: 'platform:read',
    });

    const decoded = decodeJwt(tok);
    expect(decoded.tid).toBeUndefined();
    expect(decoded.exp! - decoded.iat!).toBe(MCP_LIMITS.accessTokenTtlSeconds);
    expect(await tokens.verifyMcpPlatform(tok, TENANT_AUD)).toBeNull();
  });

  it('rejects every token type outside its own verifier (4 separate keys & audiences)', async () => {
    const tenantSession = await tokens.sign({ kind: 'tenant', uid: 'u1', tid: 't1', v: 'supermarket', sv: 1 });
    const platformSession = await tokens.sign({ kind: 'platform', aid: 'a1', sv: 1 });
    const mcpTenant = await tokens.signMcpTenant(
      { gid: 'g1', uid: 'u1', tid: 't1', v: 'supermarket', sv: 1, scope: 'erp:read' },
      TENANT_AUD,
    );
    const mcpPlatform = await tokens.signMcpPlatform(
      { gid: 'g2', aid: 'a1', sv: 1, scope: 'platform:read' },
      PLATFORM_AUD,
    );

    // Tenant session cannot pass as anything else
    expect(await tokens.verifyPlatform(tenantSession)).toBeNull();
    expect(await tokens.verifyMcpTenant(tenantSession, TENANT_AUD)).toBeNull();
    expect(await tokens.verifyMcpPlatform(tenantSession, PLATFORM_AUD)).toBeNull();

    // Platform session cannot pass as anything else
    expect(await tokens.verifyTenant(platformSession)).toBeNull();
    expect(await tokens.verifyMcpTenant(platformSession, TENANT_AUD)).toBeNull();
    expect(await tokens.verifyMcpPlatform(platformSession, PLATFORM_AUD)).toBeNull();

    // MCP tenant cannot pass as session or MCP platform (even with matching audience)
    expect(await tokens.verifyTenant(mcpTenant)).toBeNull();
    expect(await tokens.verifyPlatform(mcpTenant)).toBeNull();
    expect(await tokens.verifyMcpPlatform(mcpTenant, TENANT_AUD)).toBeNull();
    expect(await tokens.verifyMcpPlatform(mcpTenant, PLATFORM_AUD)).toBeNull();

    // MCP platform cannot pass as session or MCP tenant (even with matching audience)
    expect(await tokens.verifyTenant(mcpPlatform)).toBeNull();
    expect(await tokens.verifyPlatform(mcpPlatform)).toBeNull();
    expect(await tokens.verifyMcpTenant(mcpPlatform, PLATFORM_AUD)).toBeNull();
    expect(await tokens.verifyMcpTenant(mcpPlatform, TENANT_AUD)).toBeNull();
  });
});

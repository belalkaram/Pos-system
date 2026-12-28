// Signed session tokens. Tenant and platform tokens use different keys AND audiences: one can never pass as the other.
import { createHmac } from 'node:crypto';
import { compactVerify, SignJWT, jwtVerify } from 'jose';
import type { Vertical } from '../../core/modules/registry';
import { MCP_LIMITS } from '../mcp/config';
import { SecretBox } from './totp';

export interface TenantClaims { kind: 'tenant'; uid: string; tid: string; v: Vertical; sv: number }
export interface PlatformClaims { kind: 'platform'; aid: string; sv: number }
export interface McpTenantClaims { kind: 'mcp-tenant'; gid: string; uid: string; tid: string; v: Vertical; sv: number; scope: string }
export interface McpPlatformClaims { kind: 'mcp-platform'; gid: string; aid: string; sv: number; scope: string }

const ISSUER = 'smart-erp';
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

export class TokenService {
  private readonly tenantKey: Uint8Array;
  private readonly platformKey: Uint8Array;
  private readonly mcpTenantKey: Uint8Array;
  private readonly mcpPlatformKey: Uint8Array;
  /** seals platform admins' TOTP secrets at rest (key derived from the same secret, separate label) */
  readonly box: SecretBox;

  constructor(secret: string) {
    if (typeof secret !== 'string' || secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
    const derive = (label: string) => new Uint8Array(createHmac('sha256', secret).update(label).digest());
    this.tenantKey = derive('tenant-session-v1');
    this.platformKey = derive('platform-session-v1');
    this.mcpTenantKey = derive('mcp-access-v1');
    this.mcpPlatformKey = derive('mcp-platform-access-v1');
    this.box = new SecretBox(secret);
  }

  sign(claims: TenantClaims | PlatformClaims): Promise<string> {
    const { kind, ...payload } = claims;
    return new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(kind)
      .setIssuedAt()
      .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
      .sign(kind === 'tenant' ? this.tenantKey : this.platformKey);
  }

  async verifyTenant(token: string): Promise<TenantClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.tenantKey, { issuer: ISSUER, audience: 'tenant', algorithms: ['HS256'] });
      const { uid, tid, v, sv } = payload as Record<string, unknown>;
      if (typeof uid !== 'string' || typeof tid !== 'string' || typeof v !== 'string' || typeof sv !== 'number') return null;
      return { kind: 'tenant', uid, tid, v: v as Vertical, sv };
    } catch { return null; }
  }

  async verifyPlatform(token: string): Promise<PlatformClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.platformKey, { issuer: ISSUER, audience: 'platform', algorithms: ['HS256'] });
      const { aid, sv } = payload as Record<string, unknown>;
      if (typeof aid !== 'string' || typeof sv !== 'number') return null;
      return { kind: 'platform', aid, sv };
    } catch { return null; }
  }

  signMcpTenant(claims: Omit<McpTenantClaims, 'kind'>, audienceUrl: string): Promise<string> {
    if (!audienceUrl) throw new Error('audienceUrl is required');
    return new SignJWT({
      gid: claims.gid,
      uid: claims.uid,
      tid: claims.tid,
      v: claims.v,
      sv: claims.sv,
      scope: claims.scope,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(audienceUrl)
      .setIssuedAt()
      .setExpirationTime(`${MCP_LIMITS.accessTokenTtlSeconds}s`)
      .sign(this.mcpTenantKey);
  }

  async verifyMcpTenant(token: string, expectedAudienceUrl: string): Promise<McpTenantClaims | null> {
    if (!expectedAudienceUrl) return null;
    try {
      const { payload } = await jwtVerify(token, this.mcpTenantKey, {
        issuer: ISSUER,
        audience: expectedAudienceUrl,
        algorithms: ['HS256'],
      });
      const { gid, uid, tid, v, sv, scope } = payload as Record<string, unknown>;
      if (
        typeof gid !== 'string' || !gid ||
        typeof uid !== 'string' || !uid ||
        typeof tid !== 'string' || !tid ||
        typeof v !== 'string' || !v ||
        typeof sv !== 'number' ||
        typeof scope !== 'string' || !scope
      ) {
        return null;
      }
      return { kind: 'mcp-tenant', gid, uid, tid, v: v as Vertical, sv, scope };
    } catch {
      return null;
    }
  }

  /** True when we signed this MCP token, even if it expired since: a genuine client, not a guess. Never grants access. */
  async hasMcpSignature(token: string, realm: 'tenant' | 'platform'): Promise<boolean> {
    try {
      await compactVerify(token, realm === 'tenant' ? this.mcpTenantKey : this.mcpPlatformKey, { algorithms: ['HS256'] });
      return true;
    } catch { return false; }
  }

  signMcpPlatform(claims: Omit<McpPlatformClaims, 'kind'>, audienceUrl: string): Promise<string> {
    if (!audienceUrl) throw new Error('audienceUrl is required');
    return new SignJWT({
      gid: claims.gid,
      aid: claims.aid,
      sv: claims.sv,
      scope: claims.scope,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(audienceUrl)
      .setIssuedAt()
      .setExpirationTime(`${MCP_LIMITS.accessTokenTtlSeconds}s`)
      .sign(this.mcpPlatformKey);
  }

  async verifyMcpPlatform(token: string, expectedAudienceUrl: string): Promise<McpPlatformClaims | null> {
    if (!expectedAudienceUrl) return null;
    try {
      const { payload } = await jwtVerify(token, this.mcpPlatformKey, {
        issuer: ISSUER,
        audience: expectedAudienceUrl,
        algorithms: ['HS256'],
      });
      const rec = payload as Record<string, unknown>;
      if (rec.tid !== undefined) return null;
      const { gid, aid, sv, scope } = rec;
      if (
        typeof gid !== 'string' || !gid ||
        typeof aid !== 'string' || !aid ||
        typeof sv !== 'number' ||
        typeof scope !== 'string' || !scope
      ) {
        return null;
      }
      return { kind: 'mcp-platform', gid, aid, sv, scope };
    } catch {
      return null;
    }
  }
}

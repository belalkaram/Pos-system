// Signed session tokens. Tenant and platform tokens use different keys AND audiences: one can never pass as the other.
import { createHmac } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { Vertical } from '../../core/modules/registry';
import { SecretBox } from './totp';

export interface TenantClaims { kind: 'tenant'; uid: string; tid: string; v: Vertical; sv: number }
export interface PlatformClaims { kind: 'platform'; aid: string; sv: number }

const ISSUER = 'smart-erp';
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

export class TokenService {
  private readonly tenantKey: Uint8Array;
  private readonly platformKey: Uint8Array;
  /** seals platform admins' TOTP secrets at rest (key derived from the same secret, separate label) */
  readonly box: SecretBox;

  constructor(secret: string) {
    if (typeof secret !== 'string' || secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
    const derive = (label: string) => new Uint8Array(createHmac('sha256', secret).update(label).digest());
    this.tenantKey = derive('tenant-session-v1');
    this.platformKey = derive('platform-session-v1');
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
}

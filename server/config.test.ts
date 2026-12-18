import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = { DATABASE_URL: 'postgres://u:p@h/db', JWT_SECRET: 'x'.repeat(32), NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://app.example.com' };

describe('loadConfig TRUST_PROXY_HOPS', () => {
  it('defaults to one proxy', () => expect(loadConfig(base).trustProxyHops).toBe(1));
  it('accepts 2 (Vercel rewrite + host load balancer)', () => expect(loadConfig({ ...base, TRUST_PROXY_HOPS: '2' }).trustProxyHops).toBe(2));
  it.each(['-1', '9', 'abc', '1.5'])('rejects %s', (v) => expect(() => loadConfig({ ...base, TRUST_PROXY_HOPS: v })).toThrow(/TRUST_PROXY_HOPS/));
});

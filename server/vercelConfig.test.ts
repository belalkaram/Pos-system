import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WEB_CSP } from './http/app';
import { poolMax } from './db/driver';

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));

describe('vercel.json', () => {
  it('sends OAuth discovery .well-known paths and every /api/* path to the API function', () => {
    expect(vercel.rewrites).toEqual([
      { source: '/.well-known/oauth-protected-resource', destination: '/api' },
      { source: '/.well-known/oauth-protected-resource/(.*)', destination: '/api' },
      { source: '/.well-known/oauth-authorization-server', destination: '/api' },
      { source: '/api/(.*)', destination: '/api' },
    ]);
    expect(vercel.functions['api/index.js']).toBeTruthy();
  });
  it('serves the same CSP as the Express static server', () => {
    const h = vercel.headers[0].headers.find((x: { key: string }) => x.key === 'Content-Security-Policy');
    expect(h.value).toBe(WEB_CSP);
  });
});

describe('poolMax (PG_POOL_MAX)', () => {
  it('keeps the requested size when unset', () => expect(poolMax(5, {})).toBe(5));
  it('defaults to 5', () => expect(poolMax(undefined, {})).toBe(5));
  it('caps the requested size', () => expect(poolMax(5, { PG_POOL_MAX: '2' })).toBe(2));
  it('never raises it', () => expect(poolMax(1, { PG_POOL_MAX: '4' })).toBe(1));
  it.each(['0', 'x', '1.5', ''])('ignores invalid %s', (v) => expect(poolMax(3, { PG_POOL_MAX: v })).toBe(3));
});

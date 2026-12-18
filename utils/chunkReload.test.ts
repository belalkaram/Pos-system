import { describe, expect, it } from 'vitest';
import { allowReload, isChunkLoadError } from './chunkReload';

describe('isChunkLoadError', () => {
  it('recognises the stale-deploy errors from Chrome, Firefox and Safari', () => {
    for (const m of [
      'Failed to fetch dynamically imported module: https://x/assets/Employees-B4efTWEE.js',
      'error loading dynamically imported module: https://x/a.js',
      'Importing a module script failed.',
      'Unable to preload CSS for /assets/index.css',
    ]) expect(isChunkLoadError(new TypeError(m)), m).toBe(true);
  });
  it('ignores ordinary errors', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe('allowReload (no reload loop)', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it('allows the first reload and blocks another within 30 seconds', () => {
    const s = mem();
    expect(allowReload(s, 1_000_000)).toBe(true);
    expect(allowReload(s, 1_010_000)).toBe(false);
    expect(allowReload(s, 1_031_000)).toBe(true);
  });
});

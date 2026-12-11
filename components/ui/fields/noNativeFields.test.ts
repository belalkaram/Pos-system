// Guard: every dropdown and date/month input in the app must use the shared field library
// (components/ui/fields). A native <select> or <input type="date|month"> fails this test.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const SKIP = new Set(['node_modules', '.claude', 'dist', 'dist-server', 'release', '.git', 'coverage']);
const FIELDS = path.resolve(__dirname);

function walk(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP.has(ent.name)) walk(full, out);
    } else if (/\.(tsx|ts)$/.test(ent.name) && !full.startsWith(FIELDS) && !/\.test\.tsx?$/.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('shared field library is used everywhere', () => {
  it('no native <select> or <input type="date|month"> outside components/ui/fields', () => {
    const offenders: string[] = [];
    const nativeSelect = /<select[\s/>]/;
    const nativeDate = /<input\b[^>]*\btype=["'](date|month)["']/s;
    for (const file of walk(ROOT)) {
      // arrow functions inside attributes contain '>' that would end the tag early
      const src = fs.readFileSync(file, 'utf8').replace(/=>/g, '=_');
      if (nativeSelect.test(src) || nativeDate.test(src)) offenders.push(path.relative(ROOT, file));
    }
    expect(offenders).toEqual([]);
  });
});

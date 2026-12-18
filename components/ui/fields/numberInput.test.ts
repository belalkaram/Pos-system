// NumberInput: a zero is a placeholder, never typed text. Also a guard: no native <input type="number"> in the app.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { numberToText, sameNumber } from './logic';

describe('numberToText', () => {
  it('shows nothing for no value and for zero (the placeholder shows 0)', () => {
    for (const v of [undefined, null, '', 0, '0', '0.0', 0.0, NaN, 'abc']) expect(numberToText(v), String(v)).toBe('');
  });
  it('shows other numbers as they are', () => {
    expect(numberToText(10)).toBe('10');
    expect(numberToText('12.50')).toBe('12.50');
    expect(numberToText(-3)).toBe('-3');
    expect(numberToText(0.5)).toBe('0.5');
  });
});

describe('sameNumber (keeps what the user typed while the parent agrees numerically)', () => {
  it('typing 0, 0.5 or 5. does not get rewritten', () => {
    expect(sameNumber('0', 0)).toBe(true);
    expect(sameNumber('0.5', 0.5)).toBe(true);
    expect(sameNumber('5.', 5)).toBe(true);
    expect(sameNumber('', 0)).toBe(true);
    expect(sameNumber('', undefined)).toBe(true);
  });
  it('detects a different number set by the parent (clamp, reset, load)', () => {
    expect(sameNumber('150', 100)).toBe(false);
    expect(sameNumber('7', 0)).toBe(false);
    expect(sameNumber('', 3)).toBe(false);
  });
  it('typing 10 after an empty field gives 10, not 010', () => {
    // field starts empty (value 0); user types "1" then "0": the parent value follows and the text is kept
    expect(numberToText(0)).toBe('');
    expect(sameNumber('1', 1)).toBe(true);
    expect(sameNumber('10', 10)).toBe(true);
  });
});

const ROOT = path.resolve(__dirname, '../../..');
const SKIP = new Set(['node_modules', '.claude', 'dist', 'dist-server', 'release', '.git', 'coverage']);
const FIELDS = path.resolve(__dirname);
function walk(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) { if (!SKIP.has(ent.name)) walk(full, out); }
    else if (/\.tsx$/.test(ent.name) && !full.startsWith(FIELDS) && !/\.test\.tsx$/.test(ent.name)) out.push(full);
  }
  return out;
}

describe('NumberInput is used everywhere', () => {
  it('no native <input type="number"> outside components/ui/fields', () => {
    const offenders: string[] = [];
    const native = /<input\b[^>]*\btype=["']number["']/s;
    for (const file of walk(ROOT)) {
      const src = fs.readFileSync(file, 'utf8').replace(/=>/g, '=_'); // arrows inside attributes contain '>'
      if (native.test(src)) offenders.push(path.relative(ROOT, file));
    }
    expect(offenders).toEqual([]);
  });
});

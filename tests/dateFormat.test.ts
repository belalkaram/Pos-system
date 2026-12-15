import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { AR_GREGORIAN_LOCALE, formatDate, formatTime, formatDateTime } from '../utils/dateFormat';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

describe('dateFormat', () => {
  it('uses ar-SA-u-ca-gregory for AR_GREGORIAN_LOCALE', () => {
    expect(AR_GREGORIAN_LOCALE).toBe('ar-SA-u-ca-gregory');
  });

  it('formats Arabic dates in Gregorian calendar (not Hijri)', () => {
    const out = formatDate('2026-05-15T10:30:00.000Z', 'ar');
    expect(out).toContain('2026');
    expect(out).not.toContain('1447');
    expect(out).not.toContain('1448');
  });

  it('formats English dates in Gregorian calendar', () => {
    const out = formatDate('2026-05-15T10:30:00.000Z', 'en');
    expect(out).toContain('2026');
  });

  it('formats time in both ar and en', () => {
    const arTime = formatTime('2026-05-15T10:30:00.000Z', 'ar', { hour: '2-digit', minute: '2-digit' });
    const enTime = formatTime('2026-05-15T10:30:00.000Z', 'en', { hour: '2-digit', minute: '2-digit' });
    expect(arTime.length).toBeGreaterThan(0);
    expect(enTime.length).toBeGreaterThan(0);
  });

  it('formats dateTime in both ar and en', () => {
    const arDt = formatDateTime('2026-05-15T10:30:00.000Z', 'ar');
    const enDt = formatDateTime('2026-05-15T10:30:00.000Z', 'en');
    expect(arDt).toContain('2026');
    expect(enDt).toContain('2026');
  });

  it('returns empty string for invalid dates', () => {
    expect(formatDate('not-a-date', 'ar')).toBe('');
    expect(formatTime('not-a-date', 'en')).toBe('');
    expect(formatDateTime('not-a-date', 'ar')).toBe('');
  });

  it('R4-5 guard: no page, component, or util passes raw ar-SA to date formatting', () => {
    const root = path.resolve(__dirname, '..');
    const files = [
      ...collectTsFiles(path.join(root, 'pages')),
      ...collectTsFiles(path.join(root, 'components')),
      ...collectTsFiles(path.join(root, 'utils')),
    ];
    const offenders: string[] = [];
    for (const file of files) {
      if (file.endsWith(path.join('utils', 'dateFormat.ts'))) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (file.endsWith(path.join('components', 'dynamic', 'EntityPage.tsx'))) continue; // money formatting only
      if (content.includes("'ar-SA'")) {
        offenders.push(path.relative(root, file));
      }
    }
    expect(offenders).toEqual([]);
  });
});

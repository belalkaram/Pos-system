import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveReportTitle } from '../pages/Reports';

const collectTsxFiles = (dir: string): string[] => {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      files.push(fullPath);
    }
  }
  return files;
};

describe('resolveReportTitle', () => {
  it('returns provided Arabic report name when ar is true instead of falling back', () => {
    expect(resolveReportTitle('تقرير المبيعات', true)).toBe('تقرير المبيعات');
  });

  it('returns provided English report name when ar is false', () => {
    expect(resolveReportTitle('Sales Report', false)).toBe('Sales Report');
  });

  it('falls back to Arabic default when name is undefined and ar is true', () => {
    expect(resolveReportTitle(undefined, true)).toBe('تقرير');
  });

  it('falls back to English default when name is empty and ar is false', () => {
    expect(resolveReportTitle('', false)).toBe('Report');
  });
});

describe('static guard: unparenthesized || or ?? before ar ternary', () => {
  it('has no unparenthesized (|| or ??) followed by ar/isAr/language ternary in pages or components', () => {
    const rootDir = path.resolve(__dirname, '..');
    const tsxFiles = [
      ...collectTsxFiles(path.join(rootDir, 'pages')),
      ...collectTsxFiles(path.join(rootDir, 'components')),
    ];
    const bugPattern = /(\|\||\?\?)\s*(ar|isAr|language\s*===\s*'ar')\s*\?/;
    const matches: string[] = [];

    for (const file of tsxFiles) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (bugPattern.test(line)) {
          matches.push(`${path.relative(rootDir, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    expect(matches).toEqual([]);
  });
});

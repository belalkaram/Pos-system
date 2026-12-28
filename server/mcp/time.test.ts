import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STORE_TIMEZONE,
  previousPeriodRange,
  resolveStoreRange,
  storeDateKey,
  storeHour,
  storeLedgerBounds,
  storeMonthKey,
  timezoneForCountry,
} from './time';

describe('store-timezone range resolver (server/mcp/time.ts)', () => {
  it('maps SA to Asia/Riyadh by default and maps other country codes', () => {
    expect(timezoneForCountry(undefined)).toBe(DEFAULT_STORE_TIMEZONE);
    expect(timezoneForCountry('SA')).toBe('Asia/Riyadh');
    expect(timezoneForCountry('ae')).toBe('Asia/Dubai');
    expect(timezoneForCountry('EG')).toBe('Africa/Cairo');
    expect(timezoneForCountry('XX')).toBe('Asia/Riyadh');
  });

  it('computes Riyadh day boundaries accurately even when process TZ=UTC (22:30Z = 01:30 next day in Riyadh)', () => {
    // 2026-12-28T22:30:00Z is 2026-12-29 01:30:00 in Asia/Riyadh (UTC+3)
    const now = new Date('2026-12-28T22:30:00.000Z');
    const today = resolveStoreRange({ preset: 'today' }, { timezone: 'Asia/Riyadh', now });
    expect(today.fromDate).toBe('2026-12-29');
    expect(today.toDate).toBe('2026-12-29');
    expect(today.range.from?.toISOString()).toBe('2026-12-28T21:00:00.000Z');
    expect(today.range.to?.toISOString()).toBe('2026-12-29T20:59:59.999Z');

    const yesterday = resolveStoreRange({ preset: 'yesterday' }, { timezone: 'Asia/Riyadh', now });
    expect(yesterday.fromDate).toBe('2026-12-28');
    expect(yesterday.range.from?.toISOString()).toBe('2026-12-27T21:00:00.000Z');
    expect(yesterday.range.to?.toISOString()).toBe('2026-12-28T20:59:59.999Z');

    expect(storeDateKey(now, 'Asia/Riyadh')).toBe('2026-12-29');
    expect(storeMonthKey(now, 'Asia/Riyadh')).toBe('2026-12');
    expect(storeHour(now, 'Asia/Riyadh')).toBe(1);
    expect(storeLedgerBounds(today)).toEqual({ from: '2026-12-29', to: '2026-12-29' });
  });

  it('produces identical Riyadh boundaries in a child node process with TZ=UTC', () => {
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `import { resolveStoreRange } from './server/mcp/time.ts';
         const r = resolveStoreRange({ preset: 'today' }, { timezone: 'Asia/Riyadh', now: new Date('2026-12-28T22:30:00.000Z') });
         console.log(JSON.stringify({ fromDate: r.fromDate, from: r.range.from?.toISOString(), to: r.range.to?.toISOString() }));`,
      ],
      { env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8' },
    );
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout.trim())).toEqual({
      fromDate: '2026-12-29',
      from: '2026-12-28T21:00:00.000Z',
      to: '2026-12-29T20:59:59.999Z',
    });
  });

  it('resolves all presets and previousPeriodRange cleanly', () => {
    const now = new Date('2026-03-15T12:00:00.000Z');
    expect(resolveStoreRange({ preset: 'last_7_days' }, { now })).toMatchObject({
      fromDate: '2026-03-09',
      toDate: '2026-03-15',
      days: 7,
    });
    expect(resolveStoreRange({ preset: 'last_30_days' }, { now })).toMatchObject({
      fromDate: '2026-02-14',
      toDate: '2026-03-15',
      days: 30,
    });
    const thisMonth = resolveStoreRange({ preset: 'this_month' }, { now });
    expect(thisMonth.fromDate).toBe('2026-03-01');
    expect(thisMonth.toDate).toBe('2026-03-15');

    const lastMonth = resolveStoreRange({ preset: 'last_month' }, { now });
    expect(lastMonth.fromDate).toBe('2026-02-01');
    expect(lastMonth.toDate).toBe('2026-02-28');

    const thisYear = resolveStoreRange({ preset: 'this_year' }, { now });
    expect(thisYear.fromDate).toBe('2026-01-01');
    expect(thisYear.toDate).toBe('2026-03-15');

    const prev = previousPeriodRange(resolveStoreRange({ from: '2026-03-01', to: '2026-03-10' }));
    expect(prev.fromDate).toBe('2026-02-19');
    expect(prev.toDate).toBe('2026-02-28');
    expect(prev.days).toBe(10);
  });

  it('rejects invalid calendar dates, reversed ranges, and ranges > 366 days', () => {
    expect(() => resolveStoreRange({ from: '2026-02-31', to: '2026-03-01' })).toThrow(/does not exist/);
    expect(() => resolveStoreRange({ from: '2026-03-10', to: '2026-03-01' })).toThrow(/on or before/);
    expect(() => resolveStoreRange({ from: '2025-01-01', to: '2026-01-03' })).toThrow(/366/);
  });
});

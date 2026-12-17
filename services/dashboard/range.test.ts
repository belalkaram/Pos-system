import { describe, expect, it } from 'vitest';
import {
  dateFromParts, resolvePreset, resolveCustom, resolveSpec, inRange, inRangeValue, spanDays, isWholeDays, ledgerBounds, localDateKey, startOfDay, endOfDay,
  RangeSpec,
} from './range';

// Wednesday 17 Dec 2026, 12:00 local
const NOW = new Date(2026, 11, 17, 12, 0, 0, 0);

const emptyCustom = { fromDate: '2026-12-17', fromTime: '00:00', toDate: '2026-12-17', toTime: '23:59' };

describe('presets', () => {
  it('last 7 days covers 7 calendar days ending today (inclusive)', () => {
    const r = resolvePreset('last7', NOW);
    expect(localDateKey(r.from!)).toBe('2026-12-11');
    expect(localDateKey(r.to!)).toBe('2026-12-17');
    expect(spanDays(r)).toBe(7);
  });

  it('last 10 days is 10 days, not 7', () => {
    const r = resolvePreset('last10', NOW);
    expect(localDateKey(r.from!)).toBe('2026-12-08');
    expect(spanDays(r)).toBe(10);
  });

  it('today starts at 00:00 and ends at 23:59:59.999', () => {
    const r = resolvePreset('today', NOW);
    expect(r.from!.getHours()).toBe(0);
    expect(r.to!.getHours()).toBe(23);
    expect(r.to!.getMinutes()).toBe(59);
    expect(isWholeDays(r)).toBe(true);
  });

  it('last month is the full previous calendar month, including 28-31 day months', () => {
    const r = resolvePreset('lastMonth', NOW);
    expect(localDateKey(r.from!)).toBe('2026-11-01');
    expect(localDateKey(r.to!)).toBe('2026-11-30');
    expect(spanDays(r)).toBe(30);
  });

  it('this month runs from the 1st through today', () => {
    const r = resolvePreset('thisMonth', NOW);
    expect(localDateKey(r.from!)).toBe('2026-12-01');
    expect(localDateKey(r.to!)).toBe('2026-12-17');
  });

  it('all time is unbounded', () => {
    expect(resolvePreset('all', NOW)).toEqual({ from: null, to: null });
  });

  it('yesterday across a month boundary', () => {
    const r = resolvePreset('yesterday', new Date(2026, 2, 1, 9, 0));
    expect(localDateKey(r.from!)).toBe('2026-02-28');
    expect(localDateKey(r.to!)).toBe('2026-02-28');
  });
});

describe('custom ranges', () => {
  it('combines date and time for both bounds', () => {
    const r = resolveCustom({ fromDate: '2026-12-10', fromTime: '09:30', toDate: '2026-12-12', toTime: '18:45' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.range.from!.getTime()).toBe(new Date(2026, 11, 10, 9, 30).getTime());
    expect(r.range.to!.getTime()).toBe(new Date(2026, 11, 12, 18, 45).getTime());
  });

  it('rejects dates that JavaScript would roll over (31 Feb)', () => {
    expect(dateFromParts('2026-02-31', '10:00')).toBeNull();
    expect(resolveCustom({ ...emptyCustom, fromDate: '2026-02-31' })).toEqual({ ok: false, error: 'INVALID_DATE' });
  });

  it('rejects malformed times', () => {
    expect(dateFromParts('2026-12-10', '24:00')).toBeNull();
    expect(dateFromParts('2026-12-10', '10:60')).toBeNull();
    expect(dateFromParts('2026-12-10', '9:00')).toBeNull();
  });

  it('rejects a start after the end', () => {
    expect(resolveCustom({ fromDate: '2026-12-12', fromTime: '10:00', toDate: '2026-12-10', toTime: '10:00' }))
      .toEqual({ ok: false, error: 'FROM_AFTER_TO' });
  });

  it('a same-day range with equal times is valid (start == end)', () => {
    const r = resolveCustom({ fromDate: '2026-12-10', fromTime: '10:00', toDate: '2026-12-10', toTime: '10:00' });
    expect(r.ok).toBe(true);
  });

  it('resolveSpec reports the error and returns no bounds for an invalid custom range', () => {
    const spec: RangeSpec = { preset: 'custom', custom: { ...emptyCustom, toDate: '2026-13-01' } };
    const out = resolveSpec(spec, NOW);
    expect(out.error).toBe('INVALID_DATE');
  });

  it('resolveSpec uses the preset when the preset is not custom', () => {
    const out = resolveSpec({ preset: 'last10', custom: emptyCustom }, NOW);
    expect(out.error).toBeNull();
    expect(spanDays(out.range)).toBe(10);
  });
});

describe('inRange boundaries', () => {
  const range = resolveCustom({ fromDate: '2026-12-10', fromTime: '09:00', toDate: '2026-12-10', toTime: '17:00' });
  const r = range.ok ? range.range : { from: null, to: null };

  it('is inclusive at both ends', () => {
    expect(inRange(new Date(2026, 11, 10, 9, 0, 0, 0), r)).toBe(true);
    expect(inRange(new Date(2026, 11, 10, 17, 0, 0, 0), r)).toBe(true);
  });

  it('excludes a moment one millisecond outside either end', () => {
    expect(inRange(new Date(2026, 11, 10, 8, 59, 59, 999), r)).toBe(false);
    expect(inRange(new Date(2026, 11, 10, 17, 0, 0, 1), r)).toBe(false);
  });

  it('rejects invalid timestamps', () => {
    expect(inRange(new Date('not a date'), r)).toBe(false);
  });

  it('unbounded range accepts any valid timestamp', () => {
    expect(inRange(new Date(2000, 0, 1), { from: null, to: null })).toBe(true);
  });
});

describe('inRangeValue', () => {
  const custom = resolveCustom({ fromDate: '2026-12-10', fromTime: '09:00', toDate: '2026-12-12', toTime: '17:00' });
  const r = custom.ok ? custom.range : { from: null, to: null };

  it('compares full timestamps to the millisecond', () => {
    expect(inRangeValue(new Date(2026, 11, 11, 12).toISOString(), r)).toBe(true);
    expect(inRangeValue(new Date(2026, 11, 12, 17, 0, 1).toISOString(), r)).toBe(false);
  });

  it('a day-only value is in range by calendar day', () => {
    expect(inRangeValue('2026-12-10', r)).toBe(true);
    expect(inRangeValue('2026-12-12', r)).toBe(true);
    expect(inRangeValue('2026-12-09', r)).toBe(false);
    expect(inRangeValue('2026-12-13', r)).toBe(false);
  });

  it('empty values are excluded when bounded and included when unbounded', () => {
    expect(inRangeValue(null, r)).toBe(false);
    expect(inRangeValue(undefined, { from: null, to: null })).toBe(true);
  });

  it('uses local time, so a sale just after local midnight stays on its own day', () => {
    const justAfterMidnight = new Date(2026, 11, 11, 0, 30);
    expect(inRangeValue(justAfterMidnight.toISOString(), resolvePreset('lastMonth', NOW))).toBe(false);
    expect(inRangeValue(justAfterMidnight, { from: startOfDay(justAfterMidnight), to: endOfDay(justAfterMidnight) })).toBe(true);
  });
});

describe('ledger bounds', () => {
  it('maps a range to whole local days for the ledger', () => {
    const r = resolvePreset('last7', NOW);
    expect(ledgerBounds(r)).toEqual({ from: '2026-12-11', to: '2026-12-17' });
  });

  it('is empty for all-time', () => {
    expect(ledgerBounds({ from: null, to: null })).toEqual({});
  });

  it('flags partial-day custom ranges as not whole days', () => {
    const r = resolveCustom({ fromDate: '2026-12-10', fromTime: '09:00', toDate: '2026-12-10', toTime: '17:00' });
    expect(r.ok && isWholeDays(r.range)).toBe(false);
  });
});

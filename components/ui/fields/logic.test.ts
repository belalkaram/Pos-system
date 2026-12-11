import React from 'react';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  buildMonthGrid,
  collectOptions,
  defaultWeekStart,
  fieldClassName,
  fieldWrapperClassName,
  findByTypeahead,
  formatDisplayDate,
  formatMonthValue,
  isDateOutOfRange,
  nextEnabledIndex,
  parseISODate,
  parseMonthValue,
  shiftISODate,
  todayISO,
  weekdayOf,
} from './logic';

describe('parseISODate', () => {
  it('accepts real calendar dates, including leap days', () => {
    expect(parseISODate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseISODate('2026-12-31')).toEqual({ year: 2026, month: 12, day: 31 });
  });

  it('rejects impossible or malformed values', () => {
    expect(parseISODate('2025-02-29')).toBeNull();
    expect(parseISODate('2026-13-01')).toBeNull();
    expect(parseISODate('2026-04-31')).toBeNull();
    expect(parseISODate('2026-4-1')).toBeNull();
    expect(parseISODate('')).toBeNull();
    expect(parseISODate(undefined)).toBeNull();
  });
});

describe('display and shifting', () => {
  it('formats dd/mm/yyyy with Latin digits', () => {
    expect(formatDisplayDate('2026-03-05')).toBe('05/03/2026');
    expect(formatDisplayDate('')).toBe('');
  });

  it('shifts across month, year and leap boundaries without drift', () => {
    expect(shiftISODate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftISODate('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftISODate('2024-03-01', -1)).toBe('2024-02-29');
    expect(shiftISODate('2026-01-01', -7)).toBe('2025-12-25');
  });

  it('today is a valid ISO date', () => {
    expect(parseISODate(todayISO())).not.toBeNull();
  });
});

describe('weekday and grid', () => {
  it('computes weekdays (0 = Sunday)', () => {
    expect(weekdayOf(2026, 12, 11)).toBe(5); // Friday
    expect(weekdayOf(2024, 1, 7)).toBe(0); // Sunday
  });

  it('builds 42 cells that start on the requested weekday', () => {
    const sun = buildMonthGrid(2026, 12, 0);
    expect(sun).toHaveLength(42);
    expect(sun[0].iso).toBe('2026-11-29'); // Dec 1 2026 is Tuesday -> grid starts Sunday Nov 29
    expect(sun.find((c) => c.iso === '2026-12-01')?.inMonth).toBe(true);
    expect(sun.find((c) => c.iso === '2026-11-30')?.inMonth).toBe(false);

    const sat = buildMonthGrid(2026, 12, 6);
    expect(sat[0].iso).toBe('2026-11-28'); // Saturday-first week
  });

  it('defaults Arabic locales to a Saturday week start', () => {
    expect(defaultWeekStart('ar')).toBe(6);
    expect(defaultWeekStart('en-US')).toBe(0);
  });

  it('every in-month day appears exactly once', () => {
    const cells = buildMonthGrid(2024, 2, 0).filter((c) => c.inMonth);
    expect(cells).toHaveLength(29);
    expect(new Set(cells.map((c) => c.iso)).size).toBe(29);
  });
});

describe('month values', () => {
  it('parses and formats YYYY-MM', () => {
    expect(parseMonthValue('2026-07')).toEqual({ year: 2026, month: 7 });
    expect(parseMonthValue('2026-13')).toBeNull();
    expect(parseMonthValue('')).toBeNull();
    expect(formatMonthValue({ year: 2026, month: 7 })).toBe('2026-07');
  });

  it('moves across year boundaries', () => {
    expect(addMonths({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(addMonths({ year: 2026, month: 5 }, -17)).toEqual({ year: 2024, month: 12 });
  });
});

describe('range checks', () => {
  it('treats bounds as inclusive and ignores missing bounds', () => {
    expect(isDateOutOfRange('2026-01-01', '2026-01-01', '2026-01-31')).toBe(false);
    expect(isDateOutOfRange('2025-12-31', '2026-01-01')).toBe(true);
    expect(isDateOutOfRange('2026-02-01', undefined, '2026-01-31')).toBe(true);
    expect(isDateOutOfRange('', '2026-01-01')).toBe(false);
  });
});

describe('collectOptions', () => {
  it('reads plain options, mapped arrays, fragments and skips falsy children', () => {
    const show = false;
    const children = [
      React.createElement('option', { key: 'a', value: '' }, '—'),
      show && React.createElement('option', { key: 'x', value: 'x' }, 'hidden'),
      ...['1', '2'].map((v) => React.createElement('option', { key: v, value: v }, `Item ${v}`)),
      React.createElement(React.Fragment, { key: 'f' }, React.createElement('option', { value: 'd', disabled: true }, 'Off')),
    ];
    expect(collectOptions(children)).toEqual([
      { value: '', label: '—', disabled: false },
      { value: '1', label: 'Item 1', disabled: false },
      { value: '2', label: 'Item 2', disabled: false },
      { value: 'd', label: 'Off', disabled: true },
    ]);
  });

  it('uses the text as value when none is given, and stringifies numeric values', () => {
    const items = collectOptions([
      React.createElement('option', { key: 1 }, 'Only text'),
      React.createElement('option', { key: 2, value: 42 }, 'Number'),
    ]);
    expect(items[0].value).toBe('Only text');
    expect(items[1].value).toBe('42');
  });
});

describe('keyboard navigation helpers', () => {
  const items = [
    { value: 'a', label: 'Alpha', disabled: false },
    { value: 'b', label: 'Beta', disabled: true },
    { value: 'c', label: 'Gamma', disabled: false },
  ];

  it('skips disabled items and wraps around', () => {
    expect(nextEnabledIndex(items, 0, 1)).toBe(2);
    expect(nextEnabledIndex(items, 2, 1)).toBe(0);
    expect(nextEnabledIndex(items, 0, -1)).toBe(2);
    expect(nextEnabledIndex([], 0, 1)).toBe(-1);
  });

  it('typeahead finds the next matching label and wraps', () => {
    expect(findByTypeahead(items, 'g', 0)).toBe(2);
    expect(findByTypeahead(items, 'a', 0)).toBe(0);
    expect(findByTypeahead(items, 'b', 0)).toBe(-1); // only a disabled item starts with "b"
    expect(findByTypeahead(items, '', 0)).toBe(-1);
  });
});

describe('field class names', () => {
  it('fills in defaults only for the visual groups the caller left out', () => {
    const plain = fieldClassName('');
    expect(plain).toContain('bg-background');
    expect(plain).toContain('border-cardAccent');
    expect(plain).toContain('rounded-xl');
    expect(plain).toContain('px-[18px] py-2.5');
    expect(plain).toContain('text-textPrimary');

    const custom = fieldClassName('bg-surface border rounded-2xl py-2.5 px-4 text-white');
    expect(custom).not.toContain('bg-background');
    expect(custom).not.toContain('rounded-xl');
    expect(custom).not.toContain('px-[18px] py-2.5');
    expect(custom).not.toContain('text-textPrimary');
    expect(custom).not.toContain('border-cardAccent');
  });

  it('keeps width classes on the wrapper', () => {
    expect(fieldWrapperClassName('w-full h-[56px] flex-1')).toContain('w-full');
    expect(fieldWrapperClassName('w-full h-[56px] flex-1')).toContain('flex-1');
    expect(fieldWrapperClassName('w-full h-[56px] flex-1')).not.toContain('h-[56px]');
    expect(fieldWrapperClassName('bg-surface')).not.toContain('bg-surface');
  });
});

// Pure logic for the shared field library (dropdowns + calendars).
// No DOM access here so it can be unit-tested in Node.
import React from 'react';

export interface YMD {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
}

export interface MonthYM {
  year: number;
  /** 1-12 */
  month: number;
}

export interface GridCell {
  iso: string;
  day: number;
  inMonth: boolean;
}

export interface OptionItem {
  value: string;
  label: string;
  disabled: boolean;
}

const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH_RE = /^(\d{4})-(\d{2})$/;

const pad2 = (n: number) => String(n).padStart(2, '0');
const pad4 = (n: number) => String(n).padStart(4, '0');

export function daysInMonth(year: number, month: number): number {
  // Day 0 of the next (1-based) month is the last day of `month`.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatISODate(year: number, month: number, day: number): string {
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
}

/** Strict parse of "YYYY-MM-DD". Returns null for anything that is not a real calendar date. */
export function parseISODate(value: string | null | undefined): YMD | null {
  if (!value) return null;
  const m = ISO_DATE_RE.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function isoFromYMD(ymd: YMD): string {
  return formatISODate(ymd.year, ymd.month, ymd.day);
}

/** Display form used in the trigger: dd/mm/yyyy (Latin digits, always). */
export function formatDisplayDate(value: string | null | undefined): string {
  const ymd = parseISODate(value);
  if (!ymd) return '';
  return `${pad2(ymd.day)}/${pad2(ymd.month)}/${pad4(ymd.year)}`;
}

/**
 * Builds the object that a change handler receives. Pages read `e.target.value`
 * (and sometimes `e.target.name`), exactly like a native change event.
 */
export function syntheticChange<T extends HTMLElement>(
  value: string,
  name?: string,
  id?: string,
): React.ChangeEvent<T> {
  const target = { value, name, id };
  const event = {
    target,
    currentTarget: target,
    type: 'change',
    bubbles: true,
    defaultPrevented: false,
    timeStamp: Date.now(),
    preventDefault() {},
    stopPropagation() {},
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
    persist() {},
  };
  return event as unknown as React.ChangeEvent<T>;
}

/** Today's date in local time as ISO (YYYY-MM-DD). */
export function todayISO(now: Date = new Date()): string {
  return formatISODate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Shift an ISO date by whole days (UTC arithmetic, no timezone drift). */
export function shiftISODate(iso: string, days: number): string {
  const ymd = parseISODate(iso);
  if (!ymd) return iso;
  const d = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day) + days * DAY_MS);
  return formatISODate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** 0 = Sunday ... 6 = Saturday */
export function weekdayOf(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Saudi/Arabic calendars start the week on Saturday; others on Sunday. */
export function defaultWeekStart(locale: string): number {
  return locale.toLowerCase().startsWith('ar') ? 6 : 0;
}

/** Six full weeks (42 cells) so the calendar height never jumps between months. */
export function buildMonthGrid(year: number, month: number, weekStart = 0): GridCell[] {
  const first = weekdayOf(year, month, 1);
  const offset = (first - weekStart + 7) % 7;
  const start = Date.UTC(year, month - 1, 1 - offset);
  const cells: GridCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start + i * DAY_MS);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    cells.push({ iso: formatISODate(y, m, day), day, inMonth: m === month });
  }
  return cells;
}

/** Week-day header labels in order starting at `weekStart`. */
export function weekdayLabels(locale: string, weekStart: number): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  // 2024-01-07 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => {
    const idx = (weekStart + i) % 7;
    return fmt.format(new Date(Date.UTC(2024, 0, 7 + idx)));
  });
}

export function monthName(locale: string, month: number): string {
  const fmt = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  return fmt.format(new Date(Date.UTC(2024, month - 1, 15)));
}

export function addMonths(ym: MonthYM, delta: number): MonthYM {
  const total = ym.year * 12 + (ym.month - 1) + delta;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

/** Parse "YYYY-MM" (value of an <input type="month">). */
export function parseMonthValue(value: string | null | undefined): MonthYM | null {
  if (!value) return null;
  const m = ISO_MONTH_RE.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

export function formatMonthValue(ym: MonthYM): string {
  return `${pad4(ym.year)}-${pad2(ym.month)}`;
}

/** Compare two ISO dates; works because the format sorts lexicographically. */
export function isDateOutOfRange(iso: string, min?: string, max?: string): boolean {
  if (!parseISODate(iso)) return false;
  if (min && parseISODate(min) && iso < min) return true;
  if (max && parseISODate(max) && iso > max) return true;
  return false;
}

/**
 * Turn the <option> children of a native-style select into plain items.
 * Accepts nested arrays / fragments (e.g. `.map(...)` results) and ignores
 * falsy children (e.g. `{cond && <option/>}`).
 */
export function collectOptions(children: React.ReactNode): OptionItem[] {
  const items: OptionItem[] = [];
  const visit = (node: React.ReactNode) => {
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement(child)) return;
      const props = child.props as { value?: unknown; children?: React.ReactNode; disabled?: boolean; label?: string };
      if (child.type === React.Fragment) {
        visit(props.children);
        return;
      }
      if (child.type !== 'option') return;
      const text = textOf(props.children);
      const value = props.value !== undefined ? String(props.value) : text;
      items.push({ value, label: props.label ?? text, disabled: !!props.disabled });
    });
  };
  visit(children);
  return items;
}

function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement(node)) return textOf((node.props as { children?: React.ReactNode }).children);
  return '';
}

/** Next enabled index moving `dir` (+1/-1) from `from`, wrapping around. -1 when nothing is enabled. */
export function nextEnabledIndex(items: OptionItem[], from: number, dir: 1 | -1): number {
  const n = items.length;
  if (n === 0) return -1;
  let i = from;
  for (let step = 0; step < n; step++) {
    i = (((i + dir) % n) + n) % n;
    if (!items[i].disabled) return i;
  }
  return -1;
}

export function firstEnabledIndex(items: OptionItem[]): number {
  return items.findIndex((o) => !o.disabled);
}

export function lastEnabledIndex(items: OptionItem[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (!items[i].disabled) return i;
  return -1;
}

/**
 * Typeahead: find the first enabled item whose label starts with `query`
 * (case/diacritic-insensitive), searching from `fromIndex` (exclusive) and wrapping.
 */
export function findByTypeahead(items: OptionItem[], query: string, fromIndex: number): number {
  const q = normalizeText(query);
  if (!q || items.length === 0) return -1;
  for (let step = 1; step <= items.length; step++) {
    const i = (fromIndex + step + items.length) % items.length;
    if (!items[i].disabled && normalizeText(items[i].label).startsWith(q)) return i;
  }
  return -1;
}

function normalizeText(s: string): string {
  return s.normalize('NFKD').replace(/[ً-ٰٟ]/g, '').toLowerCase().trim();
}

/**
 * Callers pass their own look (bg/border/padding/rounded/text colour) through className.
 * Only fill in a default for each visual group the caller did not mention, so the
 * library looks right on untouched controls and still respects overrides.
 */
export function fieldClassName(extra: string): string {
  const c = extra ?? '';
  const parts: string[] = [];
  if (!/(^|\s)bg-/.test(c)) parts.push('bg-background');
  if (!/(^|\s)border(\s|$|-)/.test(c)) parts.push('border border-cardAccent');
  if (!/(^|\s)rounded/.test(c)) parts.push('rounded-xl');
  if (!/(^|\s)(p|px|py|pl|pr|pt|pb|ps|pe)-/.test(c)) parts.push('px-[18px] py-2.5');
  if (!/(^|\s)text-(textPrimary|white|black|primary|secondary|red|green|emerald|amber|slate|gray|zinc|blue|accent\w*)(\s|\/|$)/.test(c)) {
    parts.push('text-textPrimary');
  }
  parts.push('font-bold');
  return [
    'flex items-center justify-between gap-2 min-w-0 w-full text-start cursor-pointer outline-none transition-all',
    'focus-visible:ring-1 focus-visible:ring-primary/50 disabled:opacity-50 disabled:cursor-not-allowed',
    ...parts,
    c,
  ].join(' ');
}

/** Classes for the outer wrapper: keep width-related classes from the caller on the wrapper too. */
export function fieldWrapperClassName(extra: string): string {
  const c = extra ?? '';
  const keep = (c.match(/(^|\s)(w-full|flex-1|min-w-0|flex-\[[^\s]+\]|w-\[[^\s]+\])(?=\s|$)/g) ?? []).map((s) => s.trim());
  return ['relative inline-flex max-w-full align-middle', ...keep].join(' ');
}

// ---- NumberInput: a zero is shown as the placeholder, never as typed text ----

/** Text for a numeric value: empty for "no value" and for 0 (the placeholder shows the 0 instead). */
export function numberToText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (Number.isNaN(n) || n === 0) return '';
  return String(v);
}

/** True when what the user typed already means the same number as the value (so the typed text is kept as is). */
export function sameNumber(text: string, v: unknown): boolean {
  const a = text.trim() === '' ? 0 : Number(text);
  const b = v === null || v === undefined || v === '' ? 0 : Number(v);
  return (Number.isNaN(a) ? 0 : a) === (Number.isNaN(b) ? 0 : b);
}

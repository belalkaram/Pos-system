// Date and time ranges for the dashboard and report filters. Pure logic (no DOM), unit-tested.
// All boundaries are local time. A range is inclusive at both ends: [from, to].

export type RangePreset =
  | 'today' | 'yesterday' | 'last7' | 'last10' | 'last30' | 'thisMonth' | 'lastMonth' | 'thisYear' | 'all' | 'custom';

/** Custom bounds as the user typed them: dates "YYYY-MM-DD", times "HH:mm" (local). */
/** Presets in the order shown in the filter. */
export const PRESETS: RangePreset[] = ['today', 'yesterday', 'last7', 'last10', 'last30', 'thisMonth', 'lastMonth', 'thisYear', 'all', 'custom'];

export interface CustomRangeInput {
  fromDate: string;
  fromTime: string;
  toDate: string;
  toTime: string;
}

export interface RangeSpec {
  preset: RangePreset;
  custom: CustomRangeInput;
}

/** null on either side means unbounded. */
export interface ResolvedRange {
  from: Date | null;
  to: Date | null;
}

export type RangeError = 'INVALID_DATE' | 'FROM_AFTER_TO';

export const DAY_MS = 86_400_000;

export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
export const endOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
export const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());

/** "YYYY-MM-DD" in local time. */
export const localDateKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM = /^(\d{2}):(\d{2})$/;

/** Builds a local Date from "YYYY-MM-DD" and "HH:mm"; null when either part is malformed or out of range. */
export function dateFromParts(isoDate: string, time: string): Date | null {
  const m = ISO_DATE.exec(isoDate);
  const t = HHMM.exec(time);
  if (!m || !t) return null;
  const y = Number(m[1]), mo = Number(m[2]) - 1, day = Number(m[3]);
  const hh = Number(t[1]), mm = Number(t[2]);
  if (hh > 23 || mm > 59) return null;
  const d = new Date(y, mo, day, hh, mm, 0, 0);
  // reject 2026-02-31 style dates that JavaScript would roll over
  if (d.getFullYear() !== y || d.getMonth() !== mo || d.getDate() !== day) return null;
  return d;
}

/** Start and end of the local calendar month containing `now`, with `offset` months added. */
function monthBounds(now: Date, offset: number): { from: Date; to: Date } {
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  return { from: startOfDay(first), to: endOfDay(last) };
}

/** Preset ranges are whole calendar days, so "last 7 days" = six days back through today. */
export function resolvePreset(preset: Exclude<RangePreset, 'custom'>, now: Date = new Date()): ResolvedRange {
  switch (preset) {
    case 'today':
      return { from: startOfDay(now), to: endOfDay(now) };
    case 'yesterday': {
      const y = addDays(now, -1);
      return { from: startOfDay(y), to: endOfDay(y) };
    }
    case 'last7':
      return { from: startOfDay(addDays(now, -6)), to: endOfDay(now) };
    case 'last10':
      return { from: startOfDay(addDays(now, -9)), to: endOfDay(now) };
    case 'last30':
      return { from: startOfDay(addDays(now, -29)), to: endOfDay(now) };
    case 'thisMonth': {
      const b = monthBounds(now, 0);
      return { from: b.from, to: endOfDay(now) };
    }
    case 'lastMonth': {
      const b = monthBounds(now, -1);
      return { from: b.from, to: b.to };
    }
    case 'thisYear':
      return { from: startOfDay(new Date(now.getFullYear(), 0, 1)), to: endOfDay(now) };
    case 'all':
      return { from: null, to: null };
  }
}

/** Validates a custom range. Returns the resolved range, or the error to show next to the field. */
export function resolveCustom(c: CustomRangeInput): { ok: true; range: ResolvedRange } | { ok: false; error: RangeError } {
  const from = dateFromParts(c.fromDate, c.fromTime);
  const to = dateFromParts(c.toDate, c.toTime);
  if (!from || !to) return { ok: false, error: 'INVALID_DATE' };
  if (from.getTime() > to.getTime()) return { ok: false, error: 'FROM_AFTER_TO' };
  return { ok: true, range: { from, to } };
}

/**
 * Resolves a spec to concrete bounds. A custom range that is invalid returns `error` and the caller
 * should keep showing the previous result (never silently fall back to another range).
 */
export function resolveSpec(spec: RangeSpec, now: Date = new Date()): { range: ResolvedRange; error: RangeError | null } {
  if (spec.preset !== 'custom') return { range: resolvePreset(spec.preset, now), error: null };
  const r = resolveCustom(spec.custom);
  if (r.ok === true) return { range: r.range, error: null };
  return { range: { from: null, to: null }, error: (r as { error: RangeError }).error };
}

/** Inclusive membership test. Unbounded sides accept everything. */
export function inRange(ts: Date, range: ResolvedRange): boolean {
  const t = ts.getTime();
  if (Number.isNaN(t)) return false;
  if (range.from && t < range.from.getTime()) return false;
  if (range.to && t > range.to.getTime()) return false;
  return true;
}

/**
 * Tests a stored value against a range. Accepts a Date, a full ISO timestamp (compared to the
 * millisecond), or a day-only "YYYY-MM-DD" value (a whole-day record, compared by calendar day).
 * Invalid or empty values are never in range, except when the range is unbounded.
 */
export function inRangeValue(value: Date | string | null | undefined, range: ResolvedRange): boolean {
  if (value === null || value === undefined || value === '') return !range.from && !range.to;
  if (value instanceof Date) return inRange(value, range);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const { from, to } = ledgerBounds(range);
    if (from && value < from) return false;
    if (to && value > to) return false;
    return true;
  }
  return inRange(new Date(value), range);
}

/** Whole local days covered by the range (ledger entries are dated by day, not by time). */
export function ledgerBounds(range: ResolvedRange): { from?: string; to?: string } {
  return {
    ...(range.from ? { from: localDateKey(range.from) } : {}),
    ...(range.to ? { to: localDateKey(range.to) } : {}),
  };
}

/** True when the range starts at 00:00 and ends at 23:59 (so day-granular figures are exact). */
export function isWholeDays(range: ResolvedRange): boolean {
  if (!range.from || !range.to) return true;
  return range.from.getHours() === 0 && range.from.getMinutes() === 0 && range.to.getHours() === 23 && range.to.getMinutes() === 59;
}

/** Number of local calendar days touched by the range; null when unbounded. */
export function spanDays(range: ResolvedRange): number | null {
  if (!range.from || !range.to) return null;
  const a = Date.UTC(range.from.getFullYear(), range.from.getMonth(), range.from.getDate());
  const b = Date.UTC(range.to.getFullYear(), range.to.getMonth(), range.to.getDate());
  return Math.round((b - a) / DAY_MS) + 1;
}

/** A fresh filter state for a preset, dated from today (used as the initial value of each filter). */
export function makeRangeSpec(preset: RangePreset = 'all', now: Date = new Date()): RangeSpec {
  const today = localDateKey(now);
  return { preset, custom: { fromDate: today, fromTime: '00:00', toDate: today, toTime: '23:59' } };
}

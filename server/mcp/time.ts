// Store-timezone date/time boundary resolver for MCP tools and platform metrics.
// Never uses server-local Date getters (getHours/getDate) or services/dashboard/range.ts presets.
import type { ResolvedRange } from '../../services/dashboard/range';
import { MCP_LIMITS } from './config';
import { McpToolUserError } from './contracts';

export const DEFAULT_STORE_TIMEZONE = 'Asia/Riyadh';

const COUNTRY_TIMEZONES: Record<string, string> = {
  SA: 'Asia/Riyadh',
  AE: 'Asia/Dubai',
  KW: 'Asia/Kuwait',
  QA: 'Asia/Qatar',
  BH: 'Asia/Bahrain',
  OM: 'Asia/Muscat',
  EG: 'Africa/Cairo',
  JO: 'Asia/Amman',
  LB: 'Asia/Beirut',
  SY: 'Asia/Damascus',
  IQ: 'Asia/Baghdad',
  YE: 'Asia/Aden',
  PS: 'Asia/Hebron',
  LY: 'Africa/Tripoli',
  TN: 'Africa/Tunis',
  DZ: 'Africa/Algiers',
  MA: 'Africa/Casablanca',
  SD: 'Africa/Khartoum',
  MR: 'Africa/Nouakchott',
  SO: 'Africa/Mogadishu',
  DJ: 'Africa/Djibouti',
  KM: 'Indian/Comoro',
  TR: 'Europe/Istanbul',
  IR: 'Asia/Tehran',
  PK: 'Asia/Karachi',
  IN: 'Asia/Kolkata',
  BD: 'Asia/Dhaka',
  CN: 'Asia/Shanghai',
  JP: 'Asia/Tokyo',
  MY: 'Asia/Kuala_Lumpur',
  ID: 'Asia/Jakarta',
  ZA: 'Africa/Johannesburg',
  NG: 'Africa/Lagos',
  RU: 'Europe/Moscow',
  US: 'America/New_York',
  CA: 'America/Toronto',
  AU: 'Australia/Sydney',
  GB: 'Europe/London',
  CH: 'Europe/Zurich',
  DE: 'Europe/Berlin',
  FR: 'Europe/Paris',
  IT: 'Europe/Rome',
  ES: 'Europe/Madrid',
  NL: 'Europe/Amsterdam',
  BE: 'Europe/Brussels',
  GR: 'Europe/Athens',
};

export function timezoneForCountry(countryCode?: string | null): string {
  const code = (countryCode ?? 'SA').trim().toUpperCase();
  return COUNTRY_TIMEZONES[code] ?? DEFAULT_STORE_TIMEZONE;
}

export const MCP_RANGE_PRESETS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
  'this_year',
] as const;

export type McpRangePreset = (typeof MCP_RANGE_PRESETS)[number];

export interface StoreRangeInput {
  preset?: McpRangePreset;
  from?: string;
  to?: string;
}

export interface ResolvedStoreRange {
  preset?: McpRangePreset;
  timezone: string;
  fromDate: string;
  toDate: string;
  range: ResolvedRange;
  days: number;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function getFormatter(tz: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

function zonedParts(date: Date, tz: string): ZonedParts {
  const parts = getFormatter(tz).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

function formatYmd(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const m = YMD_RE.exec(ymd);
  if (!m) {
    throw new McpToolUserError('INVALID_DATE', `Invalid date format "${ymd}". Expected YYYY-MM-DD.`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new McpToolUserError('INVALID_DATE', `Calendar date "${ymd}" does not exist.`);
  }
  return { year, month, day };
}

function addDaysYmd(ymd: string, delta: number): string {
  const { year, month, day } = parseYmd(ymd);
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return formatYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function daysBetweenInclusive(fromYmd: string, toYmd: string): number {
  const a = parseYmd(fromYmd);
  const b = parseYmd(toYmd);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000) + 1;
}

/** Converts a wall-clock instant in `tz` to a UTC Date using a two-pass offset solver. */
function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  tz: string,
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const p1 = zonedParts(new Date(utcGuess), tz);
  const asUtc1 = Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, p1.second, ms);
  const offset1 = asUtc1 - utcGuess;
  const candidate = utcGuess - offset1;
  const p2 = zonedParts(new Date(candidate), tz);
  const asUtc2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second, ms);
  const offset2 = asUtc2 - candidate;
  return new Date(utcGuess - offset2);
}

export function storeDateKey(value: Date | string, tz: string = DEFAULT_STORE_TIMEZONE): string {
  if (typeof value === 'string' && YMD_RE.test(value)) return value;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new McpToolUserError('INVALID_DATE', 'Invalid timestamp value.');
  }
  const p = zonedParts(d, tz);
  return formatYmd(p.year, p.month, p.day);
}

export function storeMonthKey(value: Date | string, tz: string = DEFAULT_STORE_TIMEZONE): string {
  return storeDateKey(value, tz).slice(0, 7);
}

export function storeHour(value: Date | string, tz: string = DEFAULT_STORE_TIMEZONE): number {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 0;
  return zonedParts(d, tz).hour;
}

export function storeLedgerBounds(range: ResolvedStoreRange): { from: string; to: string } {
  return { from: range.fromDate, to: range.toDate };
}

function buildResolved(
  fromDate: string,
  toDate: string,
  tz: string,
  preset: McpRangePreset | undefined,
  enforceMaxDays: boolean,
): ResolvedStoreRange {
  if (fromDate > toDate) {
    throw new McpToolUserError('INVALID_RANGE', `Start date (${fromDate}) must be on or before end date (${toDate}).`);
  }
  const days = daysBetweenInclusive(fromDate, toDate);
  if (enforceMaxDays && days > MCP_LIMITS.maxReportRangeDays) {
    throw new McpToolUserError(
      'RANGE_TOO_LARGE',
      `Date range (${days} days) exceeds the maximum allowed ${MCP_LIMITS.maxReportRangeDays} days.`,
      `Request at most ${MCP_LIMITS.maxReportRangeDays} days per call.`,
    );
  }
  const f = parseYmd(fromDate);
  const t = parseYmd(toDate);
  return {
    preset,
    timezone: tz,
    fromDate,
    toDate,
    days,
    range: {
      from: zonedWallClockToUtc(f.year, f.month, f.day, 0, 0, 0, 0, tz),
      to: zonedWallClockToUtc(t.year, t.month, t.day, 23, 59, 59, 999, tz),
    },
  };
}

export function resolveStoreRange(
  input: StoreRangeInput = {},
  opts: { timezone?: string; now?: Date; defaultPreset?: McpRangePreset; enforceMaxDays?: boolean } = {},
): ResolvedStoreRange {
  const tz = opts.timezone ?? DEFAULT_STORE_TIMEZONE;
  const now = opts.now ?? new Date();
  const enforceMaxDays = opts.enforceMaxDays ?? true;
  const today = storeDateKey(now, tz);

  if (input.from || input.to) {
    const fromDate = input.from ?? input.to!;
    const toDate = input.to ?? input.from!;
    parseYmd(fromDate);
    parseYmd(toDate);
    return buildResolved(fromDate, toDate, tz, undefined, enforceMaxDays);
  }

  const preset = input.preset ?? opts.defaultPreset ?? 'today';
  const { year, month } = parseYmd(today);
  switch (preset) {
    case 'today':
      return buildResolved(today, today, tz, preset, enforceMaxDays);
    case 'yesterday': {
      const y = addDaysYmd(today, -1);
      return buildResolved(y, y, tz, preset, enforceMaxDays);
    }
    case 'last_7_days':
      return buildResolved(addDaysYmd(today, -6), today, tz, preset, enforceMaxDays);
    case 'last_30_days':
      return buildResolved(addDaysYmd(today, -29), today, tz, preset, enforceMaxDays);
    case 'this_month':
      return buildResolved(formatYmd(year, month, 1), today, tz, preset, enforceMaxDays);
    case 'last_month': {
      const prevFirst = new Date(Date.UTC(year, month - 2, 1));
      const prevLast = new Date(Date.UTC(year, month - 1, 0));
      return buildResolved(
        formatYmd(prevFirst.getUTCFullYear(), prevFirst.getUTCMonth() + 1, 1),
        formatYmd(prevLast.getUTCFullYear(), prevLast.getUTCMonth() + 1, prevLast.getUTCDate()),
        tz,
        preset,
        enforceMaxDays,
      );
    }
    case 'this_year':
      return buildResolved(formatYmd(year, 1, 1), today, tz, preset, enforceMaxDays);
    default:
      throw new McpToolUserError('INVALID_PRESET', `Unsupported date preset: ${String(preset)}`);
  }
}

/**
 * Bounds for comparing the stored date text itself, so Postgres can use the index on it: [from, to).
 * Two days wider than the period on each side, because the text may carry any UTC offset; callers still filter exactly.
 */
export function indexedDateBounds(fromDate: string, toDate: string): { from: string; to: string } {
  const shift = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return { from: shift(fromDate, -2), to: shift(toDate, 3) };
}

export function previousPeriodRange(current: ResolvedStoreRange): ResolvedStoreRange {
  const prevTo = addDaysYmd(current.fromDate, -1);
  const prevFrom = addDaysYmd(prevTo, -(current.days - 1));
  return buildResolved(prevFrom, prevTo, current.timezone, undefined, false);
}

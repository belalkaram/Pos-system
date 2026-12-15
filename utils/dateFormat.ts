export const AR_GREGORIAN_LOCALE = 'ar-SA-u-ca-gregory';

function resolveLocale(language: string): string {
  return language !== 'en' ? AR_GREGORIAN_LOCALE : 'en-US';
}

function toValidDate(value: Date | string | number): Date | null {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Formats a date using Gregorian calendar for both Arabic (`ar-SA-u-ca-gregory`)
 * and English (`en-US`), avoiding Hijri calendar output in `ar-SA`.
 */
export function formatDate(
  value: Date | string | number,
  language: string,
  opts?: Intl.DateTimeFormatOptions,
): string {
  const d = toValidDate(value);
  if (!d) return '';
  return d.toLocaleDateString(resolveLocale(language), { numberingSystem: 'latn', ...opts });
}

/**
 * Formats a time using Gregorian Arabic (`ar-SA-u-ca-gregory`) when `language !== 'en'`,
 * or `en-US` otherwise.
 */
export function formatTime(
  value: Date | string | number,
  language: string,
  opts?: Intl.DateTimeFormatOptions
): string {
  const d = toValidDate(value);
  if (!d) return '';
  return d.toLocaleTimeString(resolveLocale(language), { numberingSystem: 'latn', ...opts });
}

/**
 * Formats both date and time using Gregorian Arabic (`ar-SA-u-ca-gregory`)
 * when `language !== 'en'`, or `en-US` otherwise.
 */
export function formatDateTime(
  value: Date | string | number,
  language: string,
  opts?: Intl.DateTimeFormatOptions,
): string {
  const d = toValidDate(value);
  if (!d) return '';
  return d.toLocaleString(resolveLocale(language), { numberingSystem: 'latn', ...opts });
}

import { describe, expect, it } from 'vitest';
import { applyCountry, applyCurrency, COUNTRIES, CURRENCIES, currencyFields, findCurrency, selectedCountryCode } from './currencies';
import { INITIAL_SETTINGS } from '../constants';

describe('currencies data', () => {
  it('has unique currency and country codes', () => {
    expect(new Set(CURRENCIES.map((c) => c.code)).size).toBe(CURRENCIES.length);
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(COUNTRIES.length);
  });
  it('every country uses a listed currency', () => {
    for (const c of COUNTRIES) expect(findCurrency(c.currency), c.code).toBeTruthy();
  });
  it('default settings are Saudi (CLAUDE.md rule 9)', () => {
    expect(INITIAL_SETTINGS.currencyEn).toBe('SAR');
    expect(INITIAL_SETTINGS.countryCode).toBe('SA');
    expect(currencyFields('SAR')).toEqual({ currencyEn: 'SAR', currencyAr: INITIAL_SETTINGS.currencyAr });
  });
});

describe('choosing a country / currency', () => {
  it('a country sets its code and currency fields together', () => {
    expect(applyCountry('EG')).toEqual({ countryCode: 'EG', currencyEn: 'EGP', currencyAr: 'ج.م' });
    expect(applyCountry('xx')).toBeUndefined();
  });
  it('a currency keeps the country that already uses it, else picks the first one', () => {
    expect(applyCurrency('EUR', 'FR')?.countryCode).toBe('FR');
    expect(applyCurrency('EUR', 'SA')?.countryCode).toBe('DE');
    expect(applyCurrency('nope', 'SA')).toBeUndefined();
  });
  it('shows the stored country only while it matches the stored currency', () => {
    expect(selectedCountryCode({ countryCode: 'FR', currencyEn: 'EUR' })).toBe('FR');
    expect(selectedCountryCode({ countryCode: 'FR', currencyEn: 'USD' })).toBe('US');
    expect(selectedCountryCode({ currencyEn: 'EGP' })).toBe('EG');
    expect(selectedCountryCode({ currencyEn: 'XYZ' })).toBe('');
  });
});

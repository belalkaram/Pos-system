import { describe, it, expect } from 'vitest';
import { cashTender, pressCashKey, sanitizeCash } from './cashTender';

const type = (...keys: string[]) => keys.reduce(pressCashKey, '');

describe('pressCashKey', () => {
  it('builds an amount and deletes the last digit', () => {
    expect(type('1', '5', '0')).toBe('150');
    expect(type('1', '5', 'back')).toBe('1');
    expect(type('back')).toBe('');
  });
  it('allows one decimal point and two decimals only', () => {
    expect(type('.', '5')).toBe('0.5');
    expect(type('1', '.', '.', '2', '5', '9')).toBe('1.25');
  });
  it('has no leading zeros, caps the length and ignores unknown keys', () => {
    expect(type('0', '0', '7')).toBe('7');
    expect(type(...'123456789')).toBe('1234567');
    expect(type('5', '-', 'e')).toBe('5');
  });
});

describe('sanitizeCash', () => {
  it('normalises Arabic digits and separators, drops signs', () => {
    expect(sanitizeCash('١٢٫٥')).toBe('12.5');
    expect(sanitizeCash('-20,75')).toBe('20.75');
    expect(sanitizeCash('abc')).toBe('');
  });
});

describe('cashTender', () => {
  it('computes change without float drift', () => {
    expect(cashTender('100', 99.9)).toEqual({ entered: true, received: 100, change: 0.1, shortfall: 0 });
    expect(cashTender('0.3', 0.1 + 0.2)).toMatchObject({ change: 0, shortfall: 0 });
  });
  it('reports the missing amount', () => {
    expect(cashTender('50', 86.25)).toMatchObject({ change: 0, shortfall: 36.25 });
  });
  it('treats an empty field as nothing entered', () => {
    expect(cashTender('', 40)).toEqual({ entered: false, received: 0, change: 0, shortfall: 0 });
  });
});

import { describe, it, expect } from 'vitest';
import {
  isSaudiVatNumber, normalizeDigits, normalizePhone, sanitizeText, validateField, validateRecord, withCustomFields, type FieldDef,
} from '../core/forms/schema';
import { CUSTOMER_ENTITY, ITEM_ENTITY } from '../core/forms/entities';

const f = (x: Partial<FieldDef>): FieldDef => ({ name: 'f', type: 'text', labelAr: 'الحقل', labelEn: 'Field', ...x });

describe('field validation', () => {
  it('required / empty handling', () => {
    expect(validateField(f({ required: true }), '   ').error).toBe('الحقل مطلوب');
    expect(validateField(f({}), '')).toEqual({ value: null });
    expect(validateField(f({ type: 'boolean' }), undefined)).toEqual({ value: false });
  });

  it('text is sanitised (control chars, bidi overrides, newlines) and length-capped', () => {
    expect(sanitizeText('  a‮b\u0000c\nd ')).toBe('abc d');
    expect(sanitizeText('a\nb', true)).toBe('a\nb');
    expect(validateField(f({ maxLength: 3 }), 'abcd').error).toMatch(/الحد الأقصى 3/);
    expect(validateField(f({}), 'x'.repeat(256)).error).toBeTruthy();
    expect(validateField(f({}), { evil: 1 }).error).toBeTruthy();
  });

  it('numbers, money, percent, integers (incl. Arabic digits)', () => {
    expect(normalizeDigits('١٢٣')).toBe('123');
    expect(validateField(f({ type: 'money' }), '١٥٫٥٠')).toEqual({ value: 15.5 });
    expect(validateField(f({ type: 'money' }), '1.234').error).toMatch(/خانتان/);
    expect(validateField(f({ type: 'money' }), -1).error).toMatch(/لا يقل/);
    expect(validateField(f({ type: 'percent' }), 101).error).toMatch(/لا يزيد/);
    expect(validateField(f({ type: 'integer' }), 1.5).error).toBeTruthy();
    expect(validateField(f({ type: 'number' }), 'NaN').error).toBeTruthy();
    expect(validateField(f({ type: 'number' }), Infinity).error).toBeTruthy();
    expect(validateField(f({ type: 'number' }), '1e9').error).toBeTruthy();
  });

  it('Saudi identifiers and phones', () => {
    expect(isSaudiVatNumber('300000000000003')).toBe(true);
    expect(isSaudiVatNumber('100000000000003')).toBe(false);
    expect(validateField(f({ type: 'vatNumber' }), '٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣')).toEqual({ value: '300000000000003' });
    expect(validateField(f({ type: 'crNumber' }), '123').error).toBeTruthy();
    expect(normalizePhone('0551234567')).toBe('+966551234567');
    expect(normalizePhone('+966 55 123 4567')).toBe('+966551234567');
    expect(normalizePhone('abc')).toBeNull();
  });

  it('dates, emails, selects, relations', () => {
    expect(validateField(f({ type: 'date' }), '2026-02-30').error).toMatch(/غير موجود/);
    expect(validateField(f({ type: 'date' }), '2026-02-28')).toEqual({ value: '2026-02-28' });
    expect(validateField(f({ type: 'email' }), 'A@B.co')).toEqual({ value: 'a@b.co' });
    expect(validateField(f({ type: 'email' }), 'x@<script>.com').error).toBeTruthy();
    const sel = f({ type: 'select', options: [{ value: 'a', labelAr: 'أ', labelEn: 'A' }] });
    expect(validateField(sel, 'b').error).toBeTruthy();
    expect(validateField(f({ type: 'relation' }), "1' OR '1'='1").error).toBeTruthy();
  });
});

describe('record validation', () => {
  it('create: applies defaults, drops unknown / read-only / prototype keys', () => {
    const input = JSON.parse('{"name":"  أحمد ","phone":"0551234567","balance":999999,"isAdmin":true,"__proto__":{"x":1}}');
    const r = validateRecord(CUSTOMER_ENTITY, input, 'create');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ name: 'أحمد', phone: '+966551234567', creditLimit: 0, type: 'individual' });
    expect('balance' in r.value).toBe(false);
    expect(r.unknownFields.sort()).toEqual(['__proto__', 'balance', 'isAdmin'].sort());
    expect(Object.getPrototypeOf(r.value)).toBe(Object.prototype);
  });

  it('create: reports every error in Arabic', () => {
    const r = validateRecord(ITEM_ENTITY, { price: 'abc', taxRate: 200 }, 'create');
    expect(r.ok).toBe(false);
    if (!("errors" in r)) return;
    expect(Object.keys(r.errors).sort()).toEqual(['nameAr', 'price', 'taxRate']);
  });

  it('update: only validates present keys', () => {
    const r = validateRecord(ITEM_ENTITY, { price: 20 }, 'update');
    expect(r).toMatchObject({ ok: true, value: { price: 20 } });
    expect(validateRecord(ITEM_ENTITY, null).ok).toBe(false);
    expect(validateRecord(ITEM_ENTITY, []).ok).toBe(false);
  });
});

describe('tenant custom fields', () => {
  it('accepts valid cf_* fields and rejects unsafe ones', () => {
    const { entity, rejected } = withCustomFields(CUSTOMER_ENTITY, [
      f({ name: 'cf_birthday', type: 'date' }),
      f({ name: 'name', type: 'text' }),
      f({ name: 'cf_x', type: 'text' }), // too short
      f({ name: 'cf_code', type: 'text', pattern: '(a+)+$' }),
      f({ name: 'cf_level', type: 'select' }),
      f({ name: 'cf_ref', type: 'relation' }),
    ]);
    expect(entity.fields.some((x) => x.name === 'cf_birthday' && x.custom)).toBe(true);
    expect(rejected.map((x) => x.reason).sort()).toEqual(['INVALID_NAME', 'INVALID_NAME', 'MISSING_OPTIONS', 'PATTERN_NOT_ALLOWED', 'UNSUPPORTED_TYPE'].sort());
    const r = validateRecord(entity, { name: 'سارة', cf_birthday: '1990-01-01' });
    expect(r).toMatchObject({ ok: true, value: { cf_birthday: '1990-01-01' } });
  });
});

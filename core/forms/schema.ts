// Metadata-driven entity definitions: one definition drives the form, the table AND server-side validation.
// Every function is pure so the same checks run in the renderer, the Electron main process and the API.

export type FieldType =
  | 'text' | 'textarea' | 'number' | 'integer' | 'money' | 'percent' | 'boolean' | 'date'
  | 'email' | 'phone' | 'select' | 'barcode' | 'vatNumber' | 'crNumber' | 'relation';

export interface FieldOption { value: string; labelAr: string; labelEn: string }

export interface FieldDef {
  name: string;
  type: FieldType;
  labelAr: string;
  labelEn: string;
  required?: boolean;
  /** numbers: inclusive bounds */
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  /** regex source (kept as string so definitions stay JSON-serialisable) */
  pattern?: string;
  patternMessageAr?: string;
  options?: readonly FieldOption[];
  /** relation: target resource id */
  relation?: string;
  defaultValue?: unknown;
  /** never accepted from input (computed / system managed) */
  readOnly?: boolean;
  /** shown as a column in generated tables */
  showInTable?: boolean;
  /** tenant-defined custom field */
  custom?: boolean;
}

export interface EntityDef {
  /** = permission resource id */
  resource: string;
  labelAr: string;
  labelEn: string;
  fields: readonly FieldDef[];
}

export type FieldErrors = Record<string, string>;
export type ValidationResult =
  | { ok: true; value: Record<string, unknown>; unknownFields: string[] }
  | { ok: false; errors: FieldErrors; unknownFields: string[] };

const DEFAULT_MAX_TEXT = 255;
const DEFAULT_MAX_TEXTAREA = 4000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// C0/C1 control chars except TAB/LF/CR, plus bidi overrides (used for spoofing) and zero-width chars.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩​﻿]/g;

/** Trim, NFC-normalise and strip control/bidi characters. Newlines kept only for multi-line fields. */
export function sanitizeText(input: string, multiline = false): string {
  let s = input.normalize('NFC').replace(CONTROL, '');
  if (!multiline) s = s.replace(/[\r\n\t]+/g, ' ');
  return s.trim();
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;

/** Convert Arabic-Indic / Persian digits to ASCII so "١٢٣" validates as 123. */
export function normalizeDigits(s: string): string {
  return s.replace(ARABIC_DIGITS, (d) => {
    const c = d.charCodeAt(0);
    return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
  });
}

/** Saudi VAT registration number: 15 digits, starts and ends with 3. */
export function isSaudiVatNumber(v: string): boolean {
  return /^3\d{13}3$/.test(v);
}

/** Saudi commercial registration: 10 digits. */
export function isSaudiCrNumber(v: string): boolean {
  return /^\d{10}$/.test(v);
}

/** Accepts Saudi mobiles (05XXXXXXXX / +9665XXXXXXXX / 9665…) or generic international 7–15 digits with optional '+'. */
export function normalizePhone(v: string): string | null {
  const s = normalizeDigits(v).replace(/[\s\-()]/g, '');
  if (/^05\d{8}$/.test(s)) return '+966' + s.slice(1);
  if (/^(\+?966)5\d{8}$/.test(s)) return '+' + s.replace(/^\+/, '');
  if (/^\+?\d{7,15}$/.test(s)) return s;
  return null;
}

function countDecimals(n: number): number {
  if (Number.isInteger(n)) return 0;
  const s = n.toString();
  if (s.includes('e-')) return Number(s.split('e-')[1]);
  return (s.split('.')[1] ?? '').length;
}

function toNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string') {
    const s = normalizeDigits(raw).replace(/[,\s]/g, '').replace('٫', '.');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Validate one field. Returns the coerced value or an Arabic error message. */
export function validateField(field: FieldDef, raw: unknown): { value?: unknown; error?: string } {
  const label = field.labelAr;
  if (isEmpty(raw)) {
    if (field.required) return { error: `${label} مطلوب` };
    return { value: field.type === 'boolean' ? false : null };
  }

  switch (field.type) {
    case 'text': case 'textarea': case 'barcode': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return { error: `${label}: قيمة غير صالحة` };
      const s = sanitizeText(String(raw), field.type === 'textarea');
      const max = field.maxLength ?? (field.type === 'textarea' ? DEFAULT_MAX_TEXTAREA : field.type === 'barcode' ? 48 : DEFAULT_MAX_TEXT);
      if (field.required && !s) return { error: `${label} مطلوب` };
      if (s.length > max) return { error: `${label}: الحد الأقصى ${max} حرف` };
      if (field.minLength && s.length < field.minLength) return { error: `${label}: الحد الأدنى ${field.minLength} أحرف` };
      if (field.type === 'barcode' && !/^[A-Za-z0-9\-.]+$/.test(s)) return { error: `${label}: أرقام وحروف إنجليزية فقط` };
      if (field.pattern && !new RegExp(field.pattern).test(s)) return { error: field.patternMessageAr ?? `${label}: صيغة غير صحيحة` };
      return { value: s };
    }
    case 'number': case 'integer': case 'money': case 'percent': {
      const n = toNumber(raw);
      if (n === null) return { error: `${label}: يجب أن يكون رقماً` };
      if (field.type === 'integer' && !Number.isInteger(n)) return { error: `${label}: يجب أن يكون رقماً صحيحاً` };
      if (field.type === 'money' && countDecimals(n) > 2) return { error: `${label}: خانتان عشريتان كحد أقصى` };
      const min = field.min ?? (field.type === 'money' || field.type === 'percent' ? 0 : undefined);
      const max = field.max ?? (field.type === 'percent' ? 100 : undefined);
      if (min !== undefined && n < min) return { error: `${label}: لا يقل عن ${min}` };
      if (max !== undefined && n > max) return { error: `${label}: لا يزيد عن ${max}` };
      return { value: n };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { value: raw };
      if (raw === 'true' || raw === 1 || raw === '1') return { value: true };
      if (raw === 'false' || raw === 0 || raw === '0') return { value: false };
      return { error: `${label}: قيمة غير صالحة` };
    }
    case 'date': {
      if (typeof raw !== 'string') return { error: `${label}: تاريخ غير صالح` };
      const s = normalizeDigits(raw.trim());
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (!m) return { error: `${label}: الصيغة YYYY-MM-DD` };
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return { error: `${label}: تاريخ غير موجود` };
      return { value: s };
    }
    case 'email': {
      if (typeof raw !== 'string') return { error: `${label}: بريد غير صالح` };
      const s = sanitizeText(raw).toLowerCase();
      if (s.length > 254 || !EMAIL.test(s)) return { error: `${label}: بريد إلكتروني غير صحيح` };
      return { value: s };
    }
    case 'phone': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return { error: `${label}: رقم غير صالح` };
      const ph = normalizePhone(String(raw));
      if (!ph) return { error: `${label}: رقم جوال غير صحيح` };
      return { value: ph };
    }
    case 'vatNumber': {
      const s = normalizeDigits(String(raw)).replace(/\s/g, '');
      if (!isSaudiVatNumber(s)) return { error: `${label}: 15 رقماً يبدأ وينتهي بـ 3` };
      return { value: s };
    }
    case 'crNumber': {
      const s = normalizeDigits(String(raw)).replace(/\s/g, '');
      if (!isSaudiCrNumber(s)) return { error: `${label}: 10 أرقام` };
      return { value: s };
    }
    case 'select': {
      const s = String(raw);
      if (!field.options?.some((o) => o.value === s)) return { error: `${label}: اختيار غير مسموح` };
      return { value: s };
    }
    case 'relation': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return { error: `${label}: مرجع غير صالح` };
      const s = String(raw).trim();
      if (!/^[A-Za-z0-9_\-:.]{1,64}$/.test(s)) return { error: `${label}: مرجع غير صالح` };
      return { value: s };
    }
    default:
      return { error: `${label}: نوع غير مدعوم` };
  }
}

/**
 * Validate a create/update payload against an entity definition.
 * - unknown keys and prototype-pollution keys are dropped (reported in `unknownFields`)
 * - readOnly fields are never taken from input
 * - mode 'update' validates only the keys present (partial update); 'create' applies required + defaults
 */
export function validateRecord(entity: EntityDef, input: unknown, mode: 'create' | 'update' = 'create'): ValidationResult {
  const unknownFields: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { _form: 'بيانات غير صالحة' }, unknownFields };
  }
  const src = input as Record<string, unknown>;
  const byName = new Map(entity.fields.map((f) => [f.name, f]));
  for (const k of Object.keys(src)) {
    if (FORBIDDEN_KEYS.has(k) || !byName.has(k) || byName.get(k)!.readOnly) unknownFields.push(k);
  }

  const errors: FieldErrors = {};
  const value: Record<string, unknown> = Object.create(null);
  for (const f of entity.fields) {
    if (f.readOnly) continue;
    const present = Object.prototype.hasOwnProperty.call(src, f.name);
    if (mode === 'update' && !present) continue;
    const raw = present ? src[f.name] : f.defaultValue;
    const r = validateField(f, raw);
    if (r.error) errors[f.name] = r.error;
    else value[f.name] = r.value;
  }
  return Object.keys(errors).length ? { ok: false, errors, unknownFields } : { ok: true, value: { ...value }, unknownFields };
}

const CUSTOM_NAME = /^cf_[a-z][a-z0-9_]{1,40}$/;
const CUSTOM_TYPES: readonly FieldType[] = ['text', 'textarea', 'number', 'integer', 'money', 'percent', 'boolean', 'date', 'email', 'phone', 'select'];

/** Add tenant custom fields to a base definition. Invalid or colliding definitions are rejected. */
export function withCustomFields(entity: EntityDef, custom: readonly FieldDef[]): { entity: EntityDef; rejected: { name: string; reason: string }[] } {
  const rejected: { name: string; reason: string }[] = [];
  const names = new Set(entity.fields.map((f) => f.name));
  const accepted: FieldDef[] = [];
  for (const f of custom) {
    const name = String(f?.name ?? '');
    if (!CUSTOM_NAME.test(name)) { rejected.push({ name, reason: 'INVALID_NAME' }); continue; }
    if (names.has(name)) { rejected.push({ name, reason: 'DUPLICATE' }); continue; }
    if (!CUSTOM_TYPES.includes(f.type)) { rejected.push({ name, reason: 'UNSUPPORTED_TYPE' }); continue; }
    if (f.type === 'select' && !f.options?.length) { rejected.push({ name, reason: 'MISSING_OPTIONS' }); continue; }
    if (f.pattern) { rejected.push({ name, reason: 'PATTERN_NOT_ALLOWED' }); continue; } // avoid ReDoS from tenant-supplied regex
    names.add(name);
    accepted.push({ ...f, custom: true, readOnly: false });
  }
  return { entity: { ...entity, fields: [...entity.fields, ...accepted] }, rejected };
}

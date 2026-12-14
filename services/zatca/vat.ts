export type VatCheck = { valid: true } | { valid: false; reason: 'empty' | 'length' | 'digits' | 'prefix_suffix' };

/** Saudi VAT registration number: 15 digits, starting and ending with 3 (ZATCA rule). Separators (spaces/dashes) are tolerated and stripped. */
export const normalizeVatNumber = (v: string): string => (v ?? '').replace(/[\s-]/g, '');

export const checkVatNumber = (raw: string): VatCheck => {
  const v = normalizeVatNumber(raw);
  if (!v) return { valid: false, reason: 'empty' };
  if (!/^\d+$/.test(v)) return { valid: false, reason: 'digits' };
  if (v.length !== 15) return { valid: false, reason: 'length' };
  if (v[0] !== '3' || v[14] !== '3') return { valid: false, reason: 'prefix_suffix' };
  return { valid: true };
};

export const isValidVatNumber = (v: string): boolean => checkVatNumber(v).valid;
export const isValidSaudiVat = isValidVatNumber;

export const VAT_ERROR_AR: Record<string, string> = {
  empty: 'الرقم الضريبي مطلوب',
  length: 'الرقم الضريبي يجب أن يتكون من 15 رقماً',
  digits: 'الرقم الضريبي يجب أن يحتوي أرقاماً فقط',
  prefix_suffix: 'الرقم الضريبي السعودي يبدأ وينتهي بالرقم 3',
};

/** Commercial registration number: 10 digits. */
export const isValidCrNumber = (v: string): boolean => /^\d{10}$/.test((v ?? '').trim());

/** Settings saved by older builds (Egypt defaults) must be replaced explicitly by the user. */
export const isLegacyEgyptSettings = (s: { taxRate?: number; currencyEn?: string }): boolean =>
  s.currencyEn === 'EGP' || s.taxRate === 0.14;

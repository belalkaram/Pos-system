// Retail scanning (R7): plain barcodes and in-store scale labels.
// Scale labels are GS1 variable-measure EAN-13: <20-29><5-digit item code><5-digit value><check digit>,
// e.g. 21 12345 01250 C = item 12345, 1.250 kg.
// The value is a weight in grams (most Saudi supermarket scales) or a price in halalas, set per store.
import { toMinor } from '../money';

export interface ScaleBarcodeConfig {
  /** first digit(s) that mark a scale label (GS1 reserves 2x for in-store use) */
  prefixes: string[];
  /** digits of the item code (PLU) after the prefix */
  itemDigits: number;
  /** what the 5 value digits mean */
  mode: 'weight' | 'price';
}

export const DEFAULT_SCALE_CONFIG: ScaleBarcodeConfig = { prefixes: ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29'], itemDigits: 5, mode: 'weight' };

/** GS1 check digit of the first 12 digits of an EAN-13. */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error('need 12 digits');
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export const isValidEan13 = (code: string) => /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);

export interface ScaleLabel { plu: string; weightKg?: number; priceMinor?: number }

/** Reads a scale label; null when the code is not one (wrong length, prefix or check digit). */
export function parseScaleBarcode(code: string, cfg: ScaleBarcodeConfig = DEFAULT_SCALE_CONFIG): ScaleLabel | null {
  const c = code.trim();
  if (!isValidEan13(c)) return null;
  const prefix = cfg.prefixes.find((p) => c.startsWith(p));
  if (!prefix) return null;
  const valueDigits = 12 - prefix.length - cfg.itemDigits;
  if (valueDigits < 4) return null;
  const plu = c.slice(prefix.length, prefix.length + cfg.itemDigits);
  const value = Number(c.slice(prefix.length + cfg.itemDigits, 12));
  if (!value) return null;
  return cfg.mode === 'weight' ? { plu, weightKg: value / 1000 } : { plu, priceMinor: value };
}

export interface ScannableItem { id: string; basePrice: number; barcode?: string; plu?: string; isWeighted?: boolean; available?: boolean }

export type ScanResult<T> =
  | { ok: true; item: T; quantity: number; source: 'barcode' | 'scale' | 'label' }
  | { ok: false; reason: 'NOT_FOUND' | 'UNAVAILABLE' | 'BAD_PRICE'; message: string };

const plain = (s: string) => s.trim().replace(/^0+(?=\d)/, '');

/**
 * Finds the item for a scanned code. Order: exact barcode, scale label (by PLU), then the labels this app
 * prints (last 8 characters of the id). Weighted items get the weight (or price / unit price) as quantity.
 */
export function resolveScan<T extends ScannableItem>(code: string, items: readonly T[], cfg: ScaleBarcodeConfig = DEFAULT_SCALE_CONFIG): ScanResult<T> {
  const c = code.trim();
  if (!c) return { ok: false, reason: 'NOT_FOUND', message: 'باركود فارغ' };
  const unavailable = (item: T): ScanResult<T> => ({ ok: false, reason: 'UNAVAILABLE', message: 'الصنف غير متاح للبيع' });

  const exact = items.find((i) => i.barcode && i.barcode.trim() === c);
  if (exact) return exact.available === false ? unavailable(exact) : { ok: true, item: exact, quantity: 1, source: 'barcode' };

  const label = parseScaleBarcode(c, cfg);
  if (label) {
    const item = items.find((i) => i.plu && plain(i.plu) === plain(label.plu));
    if (item) {
      if (item.available === false) return unavailable(item);
      if (label.weightKg !== undefined) return { ok: true, item, quantity: label.weightKg, source: 'scale' };
      const unit = toMinor(item.basePrice);
      if (unit <= 0) return { ok: false, reason: 'BAD_PRICE', message: 'سعر الصنف صفر؛ لا يمكن حساب الوزن من سعر الملصق' };
      // price-embedded label: quantity = label price / unit price, to the gram
      return { ok: true, item, quantity: Math.round((label.priceMinor! / unit) * 1000) / 1000, source: 'scale' };
    }
  }

  const printed = c.length >= 6 ? items.find((i) => i.id.slice(-8) === c) : undefined;
  if (printed) return printed.available === false ? unavailable(printed) : { ok: true, item: printed, quantity: 1, source: 'label' };
  return { ok: false, reason: 'NOT_FOUND', message: `لا يوجد صنف بالباركود ${c}` };
}

/**
 * What to print on a label for an item so that resolveScan finds it again: its barcode, else the short code made
 * from its id. A PLU is not printed: it only scans inside a scale label.
 */
export const labelCode = (item: Pick<ScannableItem, 'id' | 'barcode'>): string => item.barcode?.trim() || item.id.slice(-8);

/**
 * Keystroke timing of a hardware scanner (keyboard wedge): characters arrive within a few ms and end with Enter.
 * Feed every key; returns the code when a scan completes, otherwise null. Humans typing are ignored.
 */
export function createScanDetector(opts: { maxGapMs?: number; minLength?: number } = {}) {
  const maxGap = opts.maxGapMs ?? 50;
  const minLength = opts.minLength ?? 6;
  let buf = '';
  let last = 0;
  return (key: string, at: number): string | null => {
    if (at - last > maxGap) buf = '';
    last = at;
    if (key === 'Enter') {
      const code = buf;
      buf = '';
      return code.length >= minLength ? code : null;
    }
    if (key.length === 1) buf += key;
    return null;
  };
}

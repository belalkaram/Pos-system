// Cash received / change logic for the POS keypad. Pure; money math in integer halalas.
import { fromMinor, toMinor } from './money';

const MAX_INTEGER_DIGITS = 7;

/** Apply one keypad key ('0'-'9', '.', 'back') to the typed amount. Invalid keys leave it unchanged. */
export const pressCashKey = (current: string, key: string): string => {
  if (key === 'back') return current.slice(0, -1);
  if (key === '.') return current.includes('.') ? current : `${current || '0'}.`;
  if (!/^[0-9]$/.test(key)) return current;
  const [whole, decimals] = current.split('.');
  if (decimals !== undefined) return decimals.length >= 2 ? current : current + key;
  if (whole === '0') return key;
  return whole.length >= MAX_INTEGER_DIGITS ? current : current + key;
};

/** Clean free text from the physical keyboard (accepts Arabic digits). */
export const sanitizeCash = (raw: string): string =>
  Array.from(raw)
    .map(c => {
      const arabic = '٠١٢٣٤٥٦٧٨٩'.indexOf(c);
      if (arabic >= 0) return String(arabic);
      return c === '٫' || c === ',' ? '.' : c;
    })
    .reduce(pressCashKey, '');

export interface CashTender {
  entered: boolean;
  received: number;
  change: number;
  /** How much is still missing; 0 when nothing was typed. */
  shortfall: number;
}

export const cashTender = (typed: string, total: number): CashTender => {
  const received = Math.max(0, toMinor(parseFloat(typed) || 0));
  const due = toMinor(total);
  const entered = received > 0;
  return {
    entered,
    received: fromMinor(received),
    change: fromMinor(Math.max(0, received - due)),
    shortfall: entered ? fromMinor(Math.max(0, due - received)) : 0,
  };
};

// Sequential, gap-free document numbering per document type (and per device in J1+).
export type DocType = 'sale' | 'purchase' | 'sale_return' | 'purchase_return' | 'credit_note' | 'debit_note' | 'journal';

export type Counters = Record<string, number>;

export const DOC_PREFIX: Record<DocType, string> = {
  sale: 'INV',
  purchase: 'PUR',
  sale_return: 'SRT',
  purchase_return: 'PRT',
  credit_note: 'CN',
  debit_note: 'DN',
  journal: 'JE',
};

export const formatDocNumber = (type: DocType, seq: number, deviceCode?: string): string => {
  const paddedSeq = String(seq).padStart(6, '0');
  return deviceCode ? `${DOC_PREFIX[type]}-${deviceCode}-${paddedSeq}` : `${DOC_PREFIX[type]}-${paddedSeq}`;
};

export const counterKeyFor = (type: DocType, deviceCode?: string): string =>
  deviceCode ? `${deviceCode}:${type}` : type;

/** Returns the number to use and the new counters. Never mutates the input. */
export const allocateNumber = (
  counters: Counters,
  type: DocType,
  deviceCode?: string,
): { number: string; seq: number; counters: Counters } => {
  const key = counterKeyFor(type, deviceCode);
  const seq = (counters[key] ?? 0) + 1;
  return { number: formatDocNumber(type, seq, deviceCode), seq, counters: { ...counters, [key]: seq } };
};

/** Globally unique journal entry id (not derived from sequence number, safe across devices). */
export const newJournalEntryId = (): string => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `je-${globalThis.crypto.randomUUID()}`;
  }
  return `je-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/** Globally unique order id (safe across simultaneous offline/online devices). */
export const newOrderId = (): string => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `ord-${globalThis.crypto.randomUUID()}`;
  }
  return `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/** Short human-readable order number for kitchen & customer display, scoped by device code. */
export const formatOrderDisplayNumber = (seq: number, deviceCode?: string): string => {
  const shortSeq = String(Math.max(1, seq)).padStart(4, '0');
  return deviceCode ? `${deviceCode}-${shortSeq}` : String(Math.max(1, seq));
};

export const orderDisplayLabel = (order: { id: string; orderNumber?: string }): string =>
  order.orderNumber ? `#${order.orderNumber}` : `#${order.id.slice(-4)}`;

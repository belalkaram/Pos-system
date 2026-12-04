// Sequential, gap-free document numbering per document type.
export type DocType = 'sale' | 'purchase' | 'sale_return' | 'purchase_return' | 'credit_note' | 'debit_note' | 'journal';

export type Counters = Partial<Record<DocType, number>>;

export const DOC_PREFIX: Record<DocType, string> = {
  sale: 'INV',
  purchase: 'PUR',
  sale_return: 'SRT',
  purchase_return: 'PRT',
  credit_note: 'CN',
  debit_note: 'DN',
  journal: 'JE',
};

export const formatDocNumber = (type: DocType, seq: number): string =>
  `${DOC_PREFIX[type]}-${String(seq).padStart(6, '0')}`;

/** Returns the number to use and the new counters. Never mutates the input. */
export const allocateNumber = (counters: Counters, type: DocType): { number: string; seq: number; counters: Counters } => {
  const seq = (counters[type] ?? 0) + 1;
  return { number: formatDocNumber(type, seq), seq, counters: { ...counters, [type]: seq } };
};

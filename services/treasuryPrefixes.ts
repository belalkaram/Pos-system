export const TREASURY_PREFIX = {
  SALE: 'TX-S-',
  SALE_RETURN: 'TX-R-',
  PURCHASE: 'TX-P-',
  PURCHASE_RETURN: 'TX-PR-',
  SALARY: 'SAL-',
  LOAN: 'LOAN-',
  ASSET: 'ASSET-',
  SETTLEMENT: 'SET-',
  RECONCILIATION: 'RECON-',
  COMMISSION: 'COMM-',
  TRANSFER: 'TR-',
  SHIFT_VARIANCE: 'VAR-',
  MANUAL_CASH: 'CASH-',
} as const;

export const STOCK_ADJ_PREFIX = {
  COUNT: 'ADJ-CNT-',
  ORDER: 'ADJ-SO-',
  OPENING: 'OPEN-',
  RETURN: 'ret-',
  GENERIC: 'ADJ-',
} as const;

const DOCUMENT_TREASURY_PREFIXES: readonly string[] = [
  TREASURY_PREFIX.SALE,
  TREASURY_PREFIX.SALE_RETURN,
  TREASURY_PREFIX.PURCHASE,
  TREASURY_PREFIX.PURCHASE_RETURN,
  TREASURY_PREFIX.SALARY,
  TREASURY_PREFIX.LOAN,
  TREASURY_PREFIX.ASSET,
  TREASURY_PREFIX.SETTLEMENT,
  TREASURY_PREFIX.RECONCILIATION,
  TREASURY_PREFIX.COMMISSION,
  TREASURY_PREFIX.TRANSFER,
  TREASURY_PREFIX.SHIFT_VARIANCE,
];

export function isManualCashTxId(id: string): boolean {
  return id.startsWith(TREASURY_PREFIX.MANUAL_CASH);
}

export function isDocumentPrefixTxId(id: string): boolean {
  return DOCUMENT_TREASURY_PREFIXES.some((prefix) => id.startsWith(prefix));
}

export function isRevertibleTreasuryTxId(id: string): boolean {
  return id.startsWith(TREASURY_PREFIX.LOAN) || id.startsWith(TREASURY_PREFIX.ASSET);
}

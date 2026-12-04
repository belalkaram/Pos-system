import { buildQrBase64 } from '../services/zatca/tlv';

/**
 * Phase-1 ZATCA QR (Base64 TLV). Kept for backward compatibility with existing callers.
 * Spec-correct implementation lives in services/zatca/tlv.ts (UTF-8 byte lengths, ISO UTC timestamp, 2-decimal amounts).
 */
export const generateZatcaBase64 = (
  sellerName: string,
  taxId: string,
  dateIso: string,
  totalWithTax: string,
  taxAmount: string,
): string => buildQrBase64({ sellerName, vatNumber: taxId, timestamp: dateIso, total: totalWithTax, vatAmount: taxAmount });

export { buildQrBase64, parseTlv } from '../services/zatca/tlv';

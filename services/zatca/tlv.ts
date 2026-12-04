// ZATCA e-invoice QR (TLV, Base64). Phase 1 tags 1-5; phase 2 adds tags 6-9 for simplified invoices.
import { round2 } from '../money';

const enc = new TextEncoder();

/** Tag(1 byte) | Length(1 byte, 0-255) | Value(UTF-8 bytes). Length is in BYTES, not characters. */
export const tlv = (tag: number, value: string | Uint8Array): Uint8Array => {
  const bytes = typeof value === 'string' ? enc.encode(value) : value;
  if (!Number.isInteger(tag) || tag < 1 || tag > 255) throw new Error(`Invalid TLV tag ${tag}`);
  if (bytes.length > 255) throw new Error(`TLV value for tag ${tag} is ${bytes.length} bytes; the QR spec allows at most 255 (single length byte)`);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = tag; out[1] = bytes.length; out.set(bytes, 2);
  return out;
};

export const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

export const toBase64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};

export const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

/** ISO-8601 UTC without milliseconds: 2022-04-25T15:30:00Z */
export const zatcaTimestamp = (d: string | Date): string => {
  const date = typeof d === 'string' ? new Date(d) : d;
  if (isNaN(date.getTime())) throw new Error(`Invalid invoice timestamp: ${String(d)}`);
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
};

/** "115" | 115 | "115.5" -> "115.00" */
export const amount2 = (v: string | number): string => {
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n)) throw new Error(`Invalid amount: ${v}`);
  return round2(n).toFixed(2);
};

export interface QrFields {
  sellerName: string;
  vatNumber: string;
  timestamp: string | Date;
  total: string | number; // incl. VAT
  vatAmount: string | number;
  // Phase 2 (simplified invoices): invoice hash (base64 text), ECDSA signature, public key, cert stamp signature (raw bytes)
  invoiceHash?: string;
  signature?: Uint8Array;
  publicKey?: Uint8Array;
  certificateSignature?: Uint8Array;
}

export const buildQrBytes = (f: QrFields): Uint8Array => concat([
  tlv(1, f.sellerName), tlv(2, f.vatNumber), tlv(3, zatcaTimestamp(f.timestamp)), tlv(4, amount2(f.total)), tlv(5, amount2(f.vatAmount)),
  ...(f.invoiceHash ? [tlv(6, f.invoiceHash)] : []),
  ...(f.signature ? [tlv(7, f.signature)] : []),
  ...(f.publicKey ? [tlv(8, f.publicKey)] : []),
  ...(f.certificateSignature ? [tlv(9, f.certificateSignature)] : []),
]);

export const buildQrBase64 = (f: QrFields): string => toBase64(buildQrBytes(f));

/** Decode for verification/tests: returns tag -> bytes. */
export const parseTlv = (bytes: Uint8Array): Map<number, Uint8Array> => {
  const m = new Map<number, Uint8Array>();
  let i = 0;
  while (i < bytes.length) {
    const tag = bytes[i], len = bytes[i + 1];
    if (i + 2 + len > bytes.length) throw new Error('Truncated TLV');
    m.set(tag, bytes.slice(i + 2, i + 2 + len));
    i += 2 + len;
  }
  return m;
};

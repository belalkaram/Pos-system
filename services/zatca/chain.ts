// Invoice counter value (ICV) and previous-invoice-hash (PIH) chain, prepared for phase-2 reporting.
//
// IMPORTANT: ZATCA computes the invoice hash over the C14N11-canonicalised XML with the UBLExtensions,
// Signature and QR elements removed. This module hashes the exact string it is given; canonicalisation and
// element stripping are NOT implemented, so the hashes here are NOT yet acceptable to ZATCA.
import { toBase64, concat } from './tlv';
import { sha256, toHex } from './sha256';

const enc = new TextEncoder();

/** Base64(SHA-256(xml bytes)). */
export const hashInvoiceXml = (xml: string): string => toBase64(sha256(enc.encode(xml)));

/** PIH of the very first invoice: base64 of the HEX text of SHA-256("0") (as published in ZATCA's samples). */
export const FIRST_PIH = toBase64(enc.encode(toHex(sha256(enc.encode('0')))));

export interface ChainState { icv: number; lastHash: string }
export const initialChain = (): ChainState => ({ icv: 0, lastHash: FIRST_PIH });

export interface ChainLink { icv: number; pih: string }

/** Reserve the next ICV/PIH for an invoice about to be issued. */
export const nextLink = (s: ChainState): ChainLink => ({ icv: s.icv + 1, pih: s.lastHash });

/** After the invoice XML (built with the link above) is final, advance the chain with its hash. */
export const advance = (s: ChainState, link: ChainLink, invoiceHash: string): ChainState => {
  if (link.icv !== s.icv + 1) throw new Error(`ICV out of sequence: expected ${s.icv + 1}, got ${link.icv}`);
  return { icv: link.icv, lastHash: invoiceHash };
};

/** Verify a stored list of {icv, pih, hash} is gap-free and correctly linked. */
export const verifyChain = (docs: { icv: number; pih: string; hash: string }[]): { ok: boolean; brokenAt?: number } => {
  let prev = FIRST_PIH;
  for (let i = 0; i < docs.length; i++) {
    if (docs[i].icv !== i + 1 || docs[i].pih !== prev) return { ok: false, brokenAt: i + 1 };
    prev = docs[i].hash;
  }
  return { ok: true };
};

export { concat };

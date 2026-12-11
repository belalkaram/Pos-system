// Two-step sign-in for platform admins: TOTP (RFC 6238 - HMAC-SHA1, 30 s, 6 digits), the codes authenticator apps
// (Google Authenticator, Microsoft Authenticator, 1Password...) show. No dependency: node:crypto only.
// The shared secret is stored sealed (AES-256-GCM, key derived from JWT_SECRET); recovery codes are stored hashed.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;
const DIGITS = 6;

export function base32Encode(buf: Uint8Array): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('invalid base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** 160-bit secret, base32 (what the user types if they cannot scan the QR code). */
export const newSecret = () => base32Encode(randomBytes(20));

export function codeAt(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const off = h[h.length - 1] & 15;
  const n = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}

export const stepOf = (nowMs: number) => Math.floor(nowMs / 1000 / STEP_SECONDS);

/**
 * The step matched (±1 step for clock drift), or null. A step at or before `lastStep` is refused, so a code
 * seen once (shoulder-surfed, phished, replayed) cannot be used again.
 */
export function verifyCode(secretB32: string, code: string, nowMs: number, lastStep: number | null): number | null {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = stepOf(nowMs);
  for (const step of [now, now - 1, now + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    const want = Buffer.from(codeAt(secretB32, step));
    if (timingSafeEqual(want, Buffer.from(c))) return step;
  }
  return null;
}

export const otpauthUrl = (issuer: string, account: string, secretB32: string) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;

// ---- recovery codes: 10 one-time codes (xxxxx-xxxxx), only their SHA-256 is stored (they are random, not passwords)
export const RECOVERY_PATTERN = /^[a-z0-9]{5}-[a-z0-9]{5}$/;
export function newRecoveryCodes(n = 10): string[] {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: n }, () => {
    const b = randomBytes(10);
    const s = [...b].map((x) => alphabet[x % alphabet.length]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
export const hashRecovery = (code: string) => createHash('sha256').update(code.trim().toLowerCase()).digest('hex');

// ---- sealing the TOTP secret at rest
export class SecretBox {
  private readonly key: Buffer;
  constructor(masterSecret: string) {
    if (typeof masterSecret !== 'string' || masterSecret.length < 32) throw new Error('secret box needs a 32+ character secret');
    this.key = createHmac('sha256', masterSecret).update('platform-totp-seal-v1').digest();
  }
  seal(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${body.toString('base64url')}`;
  }
  open(sealed: string | null | undefined): string | null {
    if (!sealed) return null;
    const [v, iv, tag, body] = sealed.split('.');
    if (v !== 'v1' || !iv || !tag || body === undefined) return null;
    try {
      const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
      d.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
    } catch { return null; }
  }
}

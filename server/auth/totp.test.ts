import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, codeAt, hashRecovery, newRecoveryCodes, newSecret, otpauthUrl, RECOVERY_PATTERN, SecretBox, stepOf, verifyCode } from './totp';

// RFC 6238 appendix B: SHA-1 seed "12345678901234567890", 8-digit codes; the last 6 digits are the 6-digit code
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vectors', () => {
    expect(codeAt(RFC_SECRET, stepOf(59_000))).toBe('287082');          // 94287082
    expect(codeAt(RFC_SECRET, stepOf(1_111_111_109_000))).toBe('081804'); // 07081804
    expect(codeAt(RFC_SECRET, stepOf(1_234_567_890_000))).toBe('005924'); // 89005924
    expect(codeAt(RFC_SECRET, stepOf(20_000_000_000_000))).toBe('353130'); // 65353130
  });

  it('base32 round trip', () => {
    const s = newSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
  });

  it('accepts the current code and one step of clock drift, refuses others and replays', () => {
    const s = newSecret();
    const now = 1_800_000_000_000;
    const step = stepOf(now);
    expect(verifyCode(s, codeAt(s, step), now, null)).toBe(step);
    expect(verifyCode(s, codeAt(s, step - 1), now, null)).toBe(step - 1);
    expect(verifyCode(s, codeAt(s, step + 1), now, null)).toBe(step + 1);
    expect(verifyCode(s, codeAt(s, step - 2), now, null)).toBeNull();
    expect(verifyCode(s, codeAt(s, step), now, step)).toBeNull(); // already used
    expect(verifyCode(s, 'abcdef', now, null)).toBeNull();
    expect(verifyCode(s, '12345', now, null)).toBeNull();
  });

  it('otpauth URL for authenticator apps', () => {
    expect(otpauthUrl('Smart ERP', 'a@b.c', 'ABC')).toBe('otpauth://totp/Smart%20ERP%3Aa%40b.c?secret=ABC&issuer=Smart%20ERP&algorithm=SHA1&digits=6&period=30');
  });

  it('recovery codes are random, well-formed and stored as hashes', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(RECOVERY_PATTERN);
    expect(hashRecovery(' ' + codes[0].toUpperCase() + ' ')).toBe(hashRecovery(codes[0]));
    expect(hashRecovery(codes[0])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the secret is sealed: unreadable without the key, tamper-evident', () => {
    const box = new SecretBox('x'.repeat(40));
    const sealed = box.seal('JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.open(sealed)).toBe('JBSWY3DPEHPK3PXP');
    expect(new SecretBox('y'.repeat(40)).open(sealed)).toBeNull();
    const parts = sealed.split('.');
    expect(box.open([parts[0], parts[1], parts[2], parts[3].slice(0, -2) + 'AA'].join('.'))).toBeNull();
    expect(box.open(null)).toBeNull();
  });
});

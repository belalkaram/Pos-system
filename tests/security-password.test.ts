import { describe, it, expect } from 'vitest';
// @ts-ignore CJS module
import { hashPassword, verifyPassword, isHashed, validateNewPassword } from '../security/password';

describe('password hashing', () => {
  it('hashes with a random salt and verifies', async () => {
    const a = await hashPassword('S3cret-pass');
    const b = await hashPassword('S3cret-pass');
    expect(a).not.toBe(b);
    expect(isHashed(a)).toBe(true);
    expect(a).not.toContain('S3cret-pass');
    expect(await verifyPassword('S3cret-pass', a)).toBe(true);
    expect(await verifyPassword('wrong', a)).toBe(false);
  });
  it('never accepts plaintext as a stored value', async () => {
    expect(await verifyPassword('123456', '123456')).toBe(false);
  });
  it('validates new passwords', () => {
    expect(validateNewPassword('123456').ok).toBe(false);
    expect(validateNewPassword('short').ok).toBe(false);
    expect(validateNewPassword('password1').ok).toBe(false);
    expect(validateNewPassword('Good-Pass-9').ok).toBe(true);
  });
});

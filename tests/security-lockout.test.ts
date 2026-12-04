import { describe, it, expect } from 'vitest';
// @ts-ignore CJS module
import { createLockout } from '../security/lockout';

describe('lockout', () => {
  it('locks after max failures and unlocks after the window', () => {
    let t = 1000;
    const l = createLockout({ maxAttempts: 3, lockMs: 60000, now: () => t });
    expect(l.fail('Bob').locked).toBe(false);
    expect(l.fail('bob').locked).toBe(false);
    const r = l.fail('BOB');
    expect(r.locked).toBe(true);
    expect(l.check('bob').retryAfterMs).toBe(60000);
    t += 61000;
    expect(l.check('bob').locked).toBe(false);
  });
  it('success resets the counter', () => {
    const l = createLockout({ maxAttempts: 2 });
    l.fail('a'); l.success('a'); l.fail('a');
    expect(l.check('a').locked).toBe(false);
  });
});

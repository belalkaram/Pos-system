'use strict';
// In-memory login throttling: lock a username after N consecutive failures.

function createLockout({ maxAttempts = 5, lockMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
  const entries = new Map(); // key -> { fails, lockedUntil }
  const norm = (k) => String(k || '').trim().toLowerCase();

  function check(key) {
    const e = entries.get(norm(key));
    if (e && e.lockedUntil > now()) return { locked: true, retryAfterMs: e.lockedUntil - now() };
    return { locked: false, retryAfterMs: 0 };
  }
  function fail(key) {
    const k = norm(key);
    let e = entries.get(k);
    if (!e || (e.lockedUntil && e.lockedUntil <= now())) e = { fails: 0, lockedUntil: 0 };
    e.fails += 1;
    if (e.fails >= maxAttempts) { e.lockedUntil = now() + lockMs; e.fails = 0; }
    entries.set(k, e);
    return check(k);
  }
  function success(key) { entries.delete(norm(key)); }
  return { check, fail, success };
}

module.exports = { createLockout };

'use strict';
// Password hashing with Node's built-in scrypt (salted). Main-process only.
const crypto = require('crypto');

const PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };
const PREFIX = 'scrypt';
const MIN_LENGTH = 8;
const COMMON = new Set(['123456', '12345678', '123456789', 'password', 'password1', 'admin', 'admin123', '11111111', 'qwertyui', '00000000']);

function scrypt(password, salt, params) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, params.keylen, { N: params.N, r: params.r, p: params.p, maxmem: 128 * params.N * params.r * 2 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Format: scrypt$N$r$p$saltB64$hashB64 */
async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) throw new Error('password required');
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, PARAMS);
  return [PREFIX, PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

function isHashed(stored) {
  return typeof stored === 'string' && stored.startsWith(PREFIX + '$') && stored.split('$').length === 6;
}

async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || !isHashed(stored)) return false;
  const [, N, r, p, saltB64, hashB64] = stored.split('$');
  const expected = Buffer.from(hashB64, 'base64');
  const params = { N: Number(N), r: Number(r), p: Number(p), keylen: expected.length };
  if (!params.N || !params.r || !params.p || !expected.length) return false;
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), params);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** Constant-ish time compare for legacy plaintext values (migration only). */
function safeEqualPlain(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function validateNewPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_LENGTH) return { ok: false, code: 'WEAK_PASSWORD', reason: `كلمة المرور يجب ألا تقل عن ${MIN_LENGTH} أحرف` };
  if (COMMON.has(password.toLowerCase())) return { ok: false, code: 'WEAK_PASSWORD', reason: 'كلمة المرور شائعة وسهلة التخمين' };
  return { ok: true };
}

function isWeakLegacy(password) {
  return !validateNewPassword(password).ok;
}

module.exports = { hashPassword, verifyPassword, isHashed, safeEqualPlain, validateNewPassword, isWeakLegacy, MIN_LENGTH };

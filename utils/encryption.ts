/**
 * Encryption utility — credential handling REMOVED from the renderer.
 *
 * The previous implementation relied on `window.require('crypto')` (needs nodeIntegration),
 * a hard-coded fallback key, base64 "encryption" and unsalted SHA-256 password hashes.
 * Passwords are now hashed with scrypt in the Electron main process (see security/password.js).
 * These functions fail loudly so nothing silently falls back to weak crypto.
 */

const removed = (name: string): never => {
  throw new Error(`utils/encryption.${name} was removed: handle credentials in the main process (security/password.js)`);
};

/** @deprecated removed — use main-process auth. */
export function encrypt(_plainText: string): string { return removed('encrypt'); }
/** @deprecated removed — use main-process auth. */
export function decrypt(_encryptedText: string): string { return removed('decrypt'); }
/** @deprecated removed — use main-process auth (scrypt). */
export function hashPassword(_password: string): string { return removed('hashPassword'); }
/** @deprecated removed — use main-process auth (scrypt). */
export function verifyPassword(_password: string, _storedHash: string): boolean { return removed('verifyPassword'); }

/** Cryptographically secure random hex string (WebCrypto, works in browser and Electron). */
export function generateSecureId(length: number = 16): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export default { encrypt, decrypt, hashPassword, verifyPassword, generateSecureId };

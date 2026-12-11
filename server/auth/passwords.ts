// Same scrypt format as the desktop app (security/password.js) so existing hashes stay valid after migration.
// @ts-ignore CJS module shared with the Electron main process
import * as pw from '../../security/password.js';

export const hashPassword: (p: string) => Promise<string> = pw.hashPassword;
export const verifyPassword: (p: string, stored: string) => Promise<boolean> = pw.verifyPassword;
export const validateNewPassword: (p: string) => { ok: boolean; code?: string; reason?: string } = pw.validateNewPassword;

/** A real hash of a random value: verifying against it costs the same as a real user ⇒ no timing oracle. */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(`dummy-${Math.random()}-${Date.now()}`);
  return dummy;
}

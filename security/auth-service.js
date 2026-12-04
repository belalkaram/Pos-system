'use strict';
// Main-process authentication service. Credentials live in a separate
// auth.json (scrypt hashes only); the session lives in memory only.
const fs = require('fs');
const path = require('path');
const { hashPassword, verifyPassword, safeEqualPlain, validateNewPassword, isWeakLegacy } = require('./password');
const { createLockout } = require('./lockout');
const { normalizeRole } = require('./roles');
const { stripEmployee } = require('./sanitize');

const DEFAULT_LEGACY_ADMIN_PASSWORD = '123456';
const norm = (u) => String(u || '').trim().toLowerCase();

/**
 * @param {object} opts
 * @param {string} opts.storePath          path of auth.json
 * @param {() => ({settings?:object, employees?:object[]}|null)} opts.loadLegacy  reads current DB snapshot (may contain legacy plaintext)
 * @param {object} [opts.lockout]
 */
function createAuthService({ storePath, loadLegacy, lockout = createLockout(), log = () => {} }) {
  let store = null;
  let session = null;

  function load() {
    if (store) return store;
    try { store = JSON.parse(fs.readFileSync(storePath, 'utf8')); } catch { store = null; }
    if (!store || typeof store !== 'object') store = {};
    store.admin = store.admin || null;     // { username, hash }
    store.users = store.users || {};       // usernameLower -> { hash, mustChange }
    return store;
  }
  function save() {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmp = storePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, storePath);
  }
  function legacy() {
    try { return loadLegacy() || {}; } catch (e) { log('loadLegacy failed: ' + e.message); return {}; }
  }
  const legacyAdminUsername = (l) => norm((l.settings && l.settings.adminUsername) || 'admin');
  const legacyAdminPassword = (l) => (l.settings && l.settings.adminPassword) || '';

  /** Hash every legacy plaintext credential once, so later saves can safely blank them. */
  async function migrateLegacy() {
    load();
    const l = legacy();
    let changed = false;
    const adminPw = legacyAdminPassword(l);
    if (!store.admin && adminPw && !safeEqualPlain(adminPw, DEFAULT_LEGACY_ADMIN_PASSWORD)) {
      store.admin = { username: legacyAdminUsername(l), hash: await hashPassword(adminPw) };
      changed = true;
    }
    for (const e of l.employees || []) {
      const u = norm(e.username);
      const pw = e.password || e.passwordEncrypted;
      if (!u || !pw || store.users[u]) continue;
      store.users[u] = { hash: await hashPassword(pw), mustChange: isWeakLegacy(pw) };
      changed = true;
    }
    if (changed) save();
  }

  function needsSetup() {
    load();
    return !store.admin;
  }

  function publicSession() {
    return session ? { ...session } : null;
  }

  async function setup({ username, password }) {
    await migrateLegacy();
    if (!needsSetup()) return { ok: false, code: 'ALREADY_SETUP' };
    const u = norm(username) || legacyAdminUsername(legacy());
    const v = validateNewPassword(password);
    if (!v.ok) return v;
    store.admin = { username: u, hash: await hashPassword(password) };
    save();
    const l = legacy();
    session = { username: u, role: 'admin', displayName: (l.settings && l.settings.restaurantNameAr) || 'مدير النظام', employee: null, mustChangePassword: false };
    return { ok: true, session: publicSession() };
  }

  async function login({ username, password }) {
    const u = norm(username);
    if (typeof password !== 'string' || !u) return { ok: false, code: 'INVALID' };
    await migrateLegacy();
    if (needsSetup()) return { ok: false, code: 'SETUP_REQUIRED' };
    const lk = lockout.check(u);
    if (lk.locked) return { ok: false, code: 'LOCKED', retryAfterMs: lk.retryAfterMs };

    const l = legacy();
    let record = null; // { hash, role, displayName, employee, mustChange }
    if (store.admin && u === store.admin.username) {
      record = { hash: store.admin.hash, role: 'admin', displayName: (l.settings && l.settings.restaurantNameAr) || 'مدير النظام', employee: null, mustChange: false };
    } else if (store.users[u]) {
      const emp = (l.employees || []).find((e) => norm(e.username) === u);
      if (emp && emp.status !== 'inactive' && emp.status !== 'terminated') {
        record = { hash: store.users[u].hash, role: normalizeRole(emp.role), displayName: emp.nameAr || emp.username, employee: stripEmployee(emp), mustChange: !!store.users[u].mustChange };
      }
    }
    // Always run one scrypt verification so unknown users cost the same time.
    const ok = await verifyPassword(password, record ? record.hash : store.admin.hash) && !!record;
    if (!ok) {
      const after = lockout.fail(u);
      return after.locked ? { ok: false, code: 'LOCKED', retryAfterMs: after.retryAfterMs } : { ok: false, code: 'INVALID' };
    }
    lockout.success(u);
    session = { username: u, role: record.role, displayName: record.displayName, employee: record.employee, mustChangePassword: record.mustChange };
    return { ok: true, session: publicSession() };
  }

  function logout() { session = null; return { ok: true }; }
  function getSession() { return publicSession(); }

  async function changePassword({ oldPassword, newPassword }) {
    if (!session) return { ok: false, code: 'UNAUTHENTICATED' };
    load();
    const rec = session.role === 'admin' && store.admin && store.admin.username === session.username ? store.admin : store.users[session.username];
    if (!rec || !(await verifyPassword(oldPassword, rec.hash))) return { ok: false, code: 'INVALID' };
    const v = validateNewPassword(newPassword);
    if (!v.ok) return v;
    rec.hash = await hashPassword(newPassword);
    if ('mustChange' in rec) rec.mustChange = false;
    session.mustChangePassword = false;
    save();
    return { ok: true, session: publicSession() };
  }

  /** Admin-only (enforced at the IPC layer): set/reset an employee's password. */
  async function setUserPassword({ username, password }) {
    load();
    const u = norm(username);
    if (!u) return { ok: false, code: 'INVALID' };
    const v = validateNewPassword(password);
    if (!v.ok) return v;
    store.users[u] = { hash: await hashPassword(password), mustChange: false };
    save();
    return { ok: true };
  }

  function renameUser({ from, to }) {
    load();
    const f = norm(from), t = norm(to);
    if (!f || !t) return { ok: false, code: 'INVALID' };
    if (f === t) return { ok: true };
    if (store.users[t] || (store.admin && store.admin.username === t)) return { ok: false, code: 'USERNAME_TAKEN' };
    if (store.users[f]) { store.users[t] = store.users[f]; delete store.users[f]; save(); }
    return { ok: true };
  }

  async function setAdminCredentials({ currentPassword, username, newPassword }) {
    load();
    if (!store.admin || !(await verifyPassword(currentPassword, store.admin.hash))) return { ok: false, code: 'INVALID' };
    const u = norm(username) || store.admin.username;
    if (u !== store.admin.username && store.users[u]) return { ok: false, code: 'USERNAME_TAKEN' };
    if (newPassword) {
      const v = validateNewPassword(newPassword);
      if (!v.ok) return v;
      store.admin.hash = await hashPassword(newPassword);
    }
    store.admin.username = u;
    if (session && session.role === 'admin') session.username = u;
    save();
    return { ok: true, session: publicSession() };
  }

  return { needsSetup: () => needsSetup(), setup, login, logout, getSession, changePassword, setUserPassword, renameUser, setAdminCredentials, migrateLegacy };
}

module.exports = { createAuthService };

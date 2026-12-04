'use strict';
/**
 * File-level backup helpers (no Electron dependency).
 *  - automatic backups: consistent copy of the live DB via `VACUUM INTO` (rotating, keep N)
 *  - manual export/import: full JSON snapshot (all tables incl. kv_store)
 *  - restore: validated + atomic; a safety copy of the current DB is taken first
 */
const fs = require('fs');
const path = require('path');
const { createStore } = require('./store');
const { LATEST_VERSION } = require('./migrations');

const AUTO_RE = /^auto_backup_.*\.db$/;

function stamp(d = new Date()) {
  return d.toISOString().replace(/[:.]/g, '-').slice(0, 23);
}

function sqlQuote(p) { return `'${String(p).replace(/'/g, "''")}'`; }

/** Consistent single-file copy of the database (works while the DB is open, WAL included). */
function copyDb(db, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  db.exec(`VACUUM INTO ${sqlQuote(destPath)}`);
  return destPath;
}

/** Keep only the newest `keep` automatic backups. Returns removed file names. */
function rotate(dir, keep) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(f => AUTO_RE.test(f)).sort().reverse();
  const removed = [];
  for (const f of files.slice(Math.max(1, keep))) {
    try { fs.unlinkSync(path.join(dir, f)); removed.push(f); } catch { /* ignore */ }
  }
  return removed;
}

function autoBackup(db, dir, { keep = 7, now = new Date() } = {}) {
  const file = path.join(dir, `auto_backup_${stamp(now)}.db`);
  copyDb(db, file);
  const removed = rotate(dir, keep);
  return { path: file, removed };
}

function listBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => /\.(db|json)$/.test(f))
    .map(f => { const st = fs.statSync(path.join(dir, f)); return { name: f, path: path.join(dir, f), size: st.size, mtime: st.mtimeMs }; })
    .sort((a, b) => b.mtime - a.mtime);
}

function exportToFile(store, filePath, extraMeta = {}) {
  const snap = store.exportSnapshot({ source: 'electron-app', ...extraMeta });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snap), 'utf8');
  fs.renameSync(tmp, filePath);
  return { path: filePath, bytes: fs.statSync(filePath).size };
}

/**
 * Restore from a JSON file (new snapshot format or legacy entity blob).
 * 1. parse + validate (nothing touched on failure)  2. safety copy of current DB  3. atomic import.
 */
function importFromFile(store, filePath, { safetyDir } = {}) {
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch (e) { throw new Error(`Cannot read backup file: ${e.message}`); }

  const isSnap = store.isSnapshot(parsed);
  if (isSnap) store.validateSnapshot(parsed);

  let safety = null;
  if (safetyDir) safety = copyDb(store.db, path.join(safetyDir, `pre_restore_${stamp()}.db`));
  if (isSnap) store.importSnapshot(parsed);
  else store.importLegacyBlob(parsed);
  return { safetyCopy: safety, format: isSnap ? 'snapshot' : 'legacy' };
}

/** Restore from an automatic .db backup file (opened read-only, integrity-checked, version-checked). */
function restoreFromDbFile(store, dbFile, { safetyDir, openDb } = {}) {
  const Database = openDb || require('better-sqlite3');
  const src = new Database(dbFile, { readonly: true, fileMustExist: true });
  let snap;
  try {
    const check = src.pragma('integrity_check', { simple: true });
    if (check !== 'ok') throw new Error(`Backup file failed integrity check: ${check}`);
    const v = src.pragma('user_version', { simple: true });
    if (v !== LATEST_VERSION) throw new Error(`Backup schema version ${v} differs from current ${LATEST_VERSION}`);
    snap = createStore(src).exportSnapshot({ source: 'db-copy' });
  } finally { src.close(); }
  store.validateSnapshot(snap);
  let safety = null;
  if (safetyDir) safety = copyDb(store.db, path.join(safetyDir, `pre_restore_${stamp()}.db`));
  store.importSnapshot(snap);
  return { safetyCopy: safety, format: 'db-copy' };
}

module.exports = { copyDb, rotate, autoBackup, listBackups, exportToFile, importFromFile, restoreFromDbFile, stamp };

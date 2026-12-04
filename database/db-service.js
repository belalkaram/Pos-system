'use strict';
/**
 * Electron-side database service: opens SQLite in userData, runs migrations, exposes the store.
 * All logic lives in migrations.js / store.js / backup.js (Electron-free, unit-tested).
 */
const path = require('path');
const fs = require('fs');
const { migrate } = require('./migrations');
const { createStore } = require('./store');

let db = null;
let store = null;
let dbPath = null;

function getUserDataPath() {
  const { app } = require('electron');
  return app.getPath('userData');
}

/** Idempotent. `opts.dbPath` allows tests / tools to open another file (or ':memory:'). */
function initDatabase(opts = {}) {
  if (db) return true;
  try {
    const Database = require('better-sqlite3');
    if (opts.dbPath) {
      dbPath = opts.dbPath;
    } else {
      const dir = getUserDataPath();
      fs.mkdirSync(dir, { recursive: true });
      dbPath = path.join(dir, 'pos_system.db');
    }
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    const res = migrate(db);
    store = createStore(db);
    console.log(`Database ready at ${dbPath} (schema v${res.to}${res.applied.length ? `, applied ${res.applied.join(',')}` : ''})`);
    return true;
  } catch (error) {
    console.error('Database initialization failed:', error);
    db = null; store = null;
    return false;
  }
}

function getStore() {
  if (!store) initDatabase();
  if (!store) throw new Error('Database is not available');
  return store;
}

function getDb() { getStore(); return db; }
function getDbPath() { return dbPath; }

function closeDatabase() {
  if (db) { try { db.close(); } catch { /* ignore */ } }
  db = null; store = null;
}

// Backwards-compatible API used by older IPC handlers
function loadAllData() {
  try { return getStore().loadAll(); } catch (e) { console.error('Error loading data', e); return null; }
}
function saveBulk(data) {
  try { getStore().saveAll(data); return true; } catch (e) { console.error('Bulk save error', e); return false; }
}

module.exports = { initDatabase, closeDatabase, getStore, getDb, getDbPath, loadAllData, saveBulk };

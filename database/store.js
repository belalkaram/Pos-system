'use strict';
/**
 * Data store on top of an open better-sqlite3 handle (no Electron dependency => testable under Node).
 *  - loadAll / saveAll : entity tables with transactional diff-sync by id
 *  - kv_store          : generic key/value collections (localStorage write-through target)
 *  - counters          : atomic sequential numbering
 *  - snapshot export/import : full logical backup of every table, validated and atomic
 */

const { ENTITIES, SETTINGS_SPEC, toRow, fromRow } = require('./mappers');
const { currentVersion } = require('./migrations');

const SNAPSHOT_FORMAT = 'pos-backup';
const ORDER_COUNTER = 'order';

// Non-entity tables included in every snapshot
const AUX_TABLES = ['settings', 'counters', 'kv_store', 'meta'];

function quoteIdent(s) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new Error(`Unsafe identifier: ${s}`);
  return `"${s}"`;
}

function createStore(db) {
  const colsCache = new Map();
  function tableColumns(table) {
    if (!colsCache.has(table)) {
      colsCache.set(table, db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all().map(c => c.name));
    }
    return colsCache.get(table);
  }

  // ---------------------------------------------------------------- meta / counters
  function getMeta(key) {
    const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return r ? r.value : null;
  }
  function setMeta(key, value) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  }
  function getCounter(name) {
    const r = db.prepare('SELECT value FROM counters WHERE name = ?').get(name);
    return r ? r.value : 0;
  }
  /** Atomically increments and returns the new value. */
  function nextCounter(name) {
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1').run(name);
      return getCounter(name);
    });
    return tx();
  }
  /** Raise a counter to at least `value` (never lowers it). */
  function raiseCounter(name, value) {
    db.prepare('INSERT INTO counters (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = MAX(value, excluded.value)').run(name, value);
  }

  // ---------------------------------------------------------------- diff sync
  /**
   * Make table contents equal to `list` (by id): upsert new/changed rows, delete rows absent from `list`.
   * An empty list therefore empties the table. Unchanged rows are not rewritten.
   */
  function syncTable(spec, list) {
    const table = quoteIdent(spec.table);
    const cols = spec.fields.map(fd => fd.col).filter(c => c !== 'id');
    const existing = new Map(db.prepare(`SELECT * FROM ${table}`).all().map(r => [r.id, r]));

    const upsert = db.prepare(
      `INSERT INTO ${table} (id, sort_order, ${cols.join(', ')}) VALUES (@id, @sort_order, ${cols.map(c => '@' + c).join(', ')})
       ON CONFLICT(id) DO UPDATE SET sort_order = excluded.sort_order, ${cols.map(c => `${c} = excluded.${c}`).join(', ')}`
    );
    const del = db.prepare(`DELETE FROM ${table} WHERE id = ?`);

    const stats = { inserted: 0, updated: 0, deleted: 0, unchanged: 0, skipped: 0 };
    const keep = new Set();
    list.forEach((entity, index) => {
      if (!entity || entity.id === undefined || entity.id === null || entity.id === '') { stats.skipped++; return; }
      const row = { ...toRow(spec, entity), sort_order: index };
      keep.add(row.id);
      const old = existing.get(row.id);
      if (!old) { upsert.run(row); stats.inserted++; return; }
      const same = old.sort_order === row.sort_order && cols.every(c => old[c] === row[c]);
      if (same) { stats.unchanged++; return; }
      upsert.run(row); stats.updated++;
    });
    for (const id of existing.keys()) {
      if (!keep.has(id)) { del.run(id); stats.deleted++; }
    }
    return stats;
  }

  function saveSettings(settings) {
    const row = toRow(SETTINGS_SPEC, settings);
    const cols = SETTINGS_SPEC.fields.map(fd => fd.col);
    db.prepare(
      `INSERT INTO settings (id, ${cols.join(', ')}) VALUES (1, ${cols.map(c => '@' + c).join(', ')})
       ON CONFLICT(id) DO UPDATE SET ${cols.map(c => `${c} = excluded.${c}`).join(', ')}`
    ).run(row);
  }

  /**
   * Persist the renderer's whole state. Keys that are not arrays/objects are skipped (a missing key never deletes data);
   * an EMPTY array does delete everything in that table.
   * `activeShift` + `shiftHistory` are merged into the single `shifts` table.
   */
  function saveAll(data) {
    if (!data || typeof data !== 'object') throw new Error('saveAll: data must be an object');
    const stats = {};
    const tx = db.transaction(() => {
      for (const [key, spec] of Object.entries(ENTITIES)) {
        if (key === 'shifts') continue;
        if (Array.isArray(data[key])) stats[key] = syncTable(spec, data[key]);
      }
      if (Array.isArray(data.shiftHistory)) {
        const all = [...data.shiftHistory];
        if (data.activeShift && !all.some(s => s && s.id === data.activeShift.id)) all.push(data.activeShift);
        stats.shifts = syncTable(ENTITIES.shifts, all);
      }
      if (data.settings && typeof data.settings === 'object') saveSettings(data.settings);
      const n = Number(data.nextOrderNumber);
      if (Number.isFinite(n) && n > 0) raiseCounter(ORDER_COUNTER, Math.trunc(n));
      setMeta('data_initialized', '1');
    });
    tx();
    return stats;
  }

  /** Returns null for a never-saved DB so the renderer keeps its own defaults/localStorage data (AuthContext also treats null as "fall back to localStorage"). */
  function loadAll() {
    if (getMeta('data_initialized') !== '1') return null;
    const out = {};
    for (const [key, spec] of Object.entries(ENTITIES)) {
      if (key === 'shifts') continue;
      out[key] = db.prepare(`SELECT * FROM ${quoteIdent(spec.table)} ORDER BY sort_order, rowid`).all().map(r => fromRow(spec, r));
    }
    const shifts = db.prepare('SELECT * FROM shifts ORDER BY sort_order, rowid').all().map(r => fromRow(ENTITIES.shifts, r));
    out.activeShift = shifts.find(s => s.status === 'open') || null;
    out.shiftHistory = shifts.filter(s => s !== out.activeShift);
    const settingsRow = db.prepare('SELECT * FROM settings WHERE id = 1').get();
    out.settings = settingsRow ? fromRow(SETTINGS_SPEC, settingsRow) : undefined;
    out.nextOrderNumber = Math.max(1, getCounter(ORDER_COUNTER));
    return out;
  }

  // ---------------------------------------------------------------- kv_store
  function kvGetAll() {
    const out = {};
    for (const r of db.prepare('SELECT key, value FROM kv_store').all()) out[r.key] = r.value;
    return out;
  }
  function kvSet(key, value) {
    db.prepare(`INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, datetime('now'))
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(String(key), String(value));
  }
  function kvRemove(key) { db.prepare('DELETE FROM kv_store WHERE key = ?').run(String(key)); }
  function kvClear() { db.prepare('DELETE FROM kv_store').run(); }
  /** Insert only keys that do not exist yet (used by the one-time localStorage migration). Returns count inserted. */
  function kvSetManyIfAbsent(obj) {
    const stmt = db.prepare("INSERT OR IGNORE INTO kv_store (key, value) VALUES (?, ?)");
    let n = 0;
    db.transaction(() => { for (const [k, v] of Object.entries(obj)) n += stmt.run(String(k), String(v)).changes; })();
    return n;
  }

  // ---------------------------------------------------------------- snapshots (backup)
  function snapshotTables() {
    return [...Object.values(ENTITIES).map(s => s.table), ...AUX_TABLES];
  }

  function exportSnapshot(extraMeta = {}) {
    const tables = {};
    for (const t of snapshotTables()) {
      const q = tableColumns(t).includes('sort_order') ? ' ORDER BY sort_order, rowid' : '';
      tables[t] = db.prepare(`SELECT * FROM ${quoteIdent(t)}${q}`).all();
    }
    return {
      meta: { format: SNAPSHOT_FORMAT, schemaVersion: currentVersion(db), createdAt: new Date().toISOString(), ...extraMeta },
      tables,
    };
  }

  /** Throws a descriptive Error if the snapshot cannot be restored by this build. Does not touch the DB. */
  function validateSnapshot(snap) {
    if (!snap || typeof snap !== 'object') throw new Error('Backup is not a JSON object');
    if (!snap.meta || snap.meta.format !== SNAPSHOT_FORMAT) throw new Error('Not a POS backup file (missing/unknown format)');
    const version = currentVersion(db);
    if (snap.meta.schemaVersion !== version) {
      throw new Error(`Backup schema version ${snap.meta.schemaVersion} is not compatible with database version ${version}`);
    }
    if (!snap.tables || typeof snap.tables !== 'object') throw new Error('Backup has no tables section');
    const known = new Set(snapshotTables());
    for (const name of Object.keys(snap.tables)) {
      if (!known.has(name)) throw new Error(`Backup contains unknown table "${name}"`);
    }
    for (const t of known) {
      const rows = snap.tables[t];
      if (!Array.isArray(rows)) throw new Error(`Backup is missing table "${t}"`);
      const cols = new Set(tableColumns(t));
      rows.forEach((row, i) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${t}[${i}] is not an object`);
        for (const k of Object.keys(row)) if (!cols.has(k)) throw new Error(`${t}[${i}] has unknown column "${k}"`);
        const pk = t === 'counters' ? 'name' : (t === 'kv_store' || t === 'meta') ? 'key' : 'id';
        if (row[pk] === undefined || row[pk] === null) throw new Error(`${t}[${i}] is missing "${pk}"`);
      });
    }
    return true;
  }

  /** Replace ALL data with the snapshot, atomically (any failure rolls back and leaves the DB untouched). */
  function importSnapshot(snap) {
    validateSnapshot(snap);
    const tx = db.transaction(() => {
      for (const t of snapshotTables()) {
        db.prepare(`DELETE FROM ${quoteIdent(t)}`).run();
        const rows = snap.tables[t];
        if (!rows.length) continue;
        // use the union of columns present in each row (missing => NULL / default)
        for (const row of rows) {
          const keys = Object.keys(row);
          db.prepare(`INSERT INTO ${quoteIdent(t)} (${keys.map(quoteIdent).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
            .run(...keys.map(k => row[k]));
        }
      }
      // settings is a single mandatory row
      if (!db.prepare('SELECT 1 FROM settings WHERE id = 1').get()) db.prepare('INSERT INTO settings (id) VALUES (1)').run();
    });
    tx();
    return { tables: snapshotTables().length };
  }

  /** Old pre-v1 export format: { categories:[...], menuItems:[...], ..., kvKey: ... } (entity-level). */
  function importLegacyBlob(blob) {
    if (!blob || typeof blob !== 'object' || Array.isArray(blob)) throw new Error('Legacy backup is not an object');
    const known = Object.keys(ENTITIES).concat(['settings', 'activeShift', 'shiftHistory', 'nextOrderNumber']);
    if (!known.some(k => blob[k] !== undefined)) throw new Error('File does not look like a POS backup');
    const data = { ...blob };
    delete data.backupMeta;
    return saveAll(data);
  }

  function isSnapshot(obj) { return !!(obj && obj.meta && obj.meta.format === SNAPSHOT_FORMAT); }

  return {
    db, getMeta, setMeta, getCounter, nextCounter, raiseCounter,
    syncTable, saveAll, loadAll, saveSettings,
    kvGetAll, kvSet, kvRemove, kvClear, kvSetManyIfAbsent,
    exportSnapshot, validateSnapshot, importSnapshot, importLegacyBlob, isSnapshot,
  };
}

module.exports = { createStore, SNAPSHOT_FORMAT, ORDER_COUNTER };

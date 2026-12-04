'use strict';
/**
 * IPC handlers for the data layer (db-* and backup-* channels) + automatic backups.
 * Registered from electron-main.js with a single call:
 *     require('./database/ipc').registerDataIpc({ ipcMain, dialog, app, log: writeLog });
 *
 * Channels (all `ipcRenderer.invoke`):
 *   db-read                       -> loadAll() result; null for a never-saved DB; REJECTS on error
 *   db-write(data)                -> true | false     (transactional diff-sync)
 *   db-next-counter(name)         -> number           (atomic sequential numbering)
 *   db-kv-bootstrap(localEntries) -> { entries, migrated }  (one-time import of localStorage, returns whole kv_store)
 *   db-kv-set(key, value) / db-kv-remove(key) / db-kv-clear()
 *   backup-export                 -> { success, path } | { canceled } | { success:false, error }
 *   backup-restore                -> { success, format, safetyCopy } | { canceled } | { success:false, error }
 *   backup-auto-run               -> { success, path } | { success:false, skipped } (manual trigger of the rotating backup)
 *   backup-list                   -> [{ name, path, size, mtime }]
 */
const path = require('path');
const dbService = require('./db-service');
const backup = require('./backup');

const AUTO_KEEP = 10;
const AUTO_MIN_INTERVAL_MS = 30 * 60 * 1000; // never write more than one automatic backup per 30 min
const AUTO_TIMER_MS = 6 * 60 * 60 * 1000;

function registerDataIpc({ ipcMain, dialog, app, log = () => {}, service = dbService, autoTimer = true }) {
  const backupDir = () => path.join(app.getPath('userData'), 'backups');
  let lastAutoAt = 0;

  const handle = (channel, fn) => {
    if (ipcMain.removeHandler) ipcMain.removeHandler(channel); // supersede legacy handlers still present in electron-main.js
    ipcMain.handle(channel, async (event, ...args) => {
      try { return await fn(...args); }
      catch (e) { log(`IPC ${channel} ERROR: ${e && e.message}`); return fallbackFor(channel, e); }
    });
  };

  function fallbackFor(channel, e) {
    if (channel === 'db-write') return false;
    if (channel === 'db-read') throw e; // renderer must NOT mistake a read failure for an empty DB (it would then overwrite it)
    return { success: false, ok: false, error: e && e.message ? e.message : String(e) };
  }

  function runAutoBackup({ force = false } = {}) {
    try {
      const settings = service.getDb().prepare('SELECT auto_backup FROM settings WHERE id = 1').get();
      if (!force && settings && settings.auto_backup === 0) return { success: false, skipped: 'disabled' };
      if (!force && Date.now() - lastAutoAt < AUTO_MIN_INTERVAL_MS) return { success: false, skipped: 'recent' };
      const r = backup.autoBackup(service.getDb(), backupDir(), { keep: AUTO_KEEP });
      lastAutoAt = Date.now();
      log(`Auto backup: ${r.path} (removed ${r.removed.length} old)`);
      return { success: true, path: r.path };
    } catch (e) {
      log(`Auto backup failed: ${e.message}`);
      return { success: false, error: e.message };
    }
  }

  service.initDatabase();

  // ---- core data
  handle('db-read', () => service.getStore().loadAll());
  handle('db-write', (data) => { service.getStore().saveAll(data); return true; });
  handle('db-next-counter', (name) => service.getStore().nextCounter(String(name)));

  // ---- kv store (localStorage write-through)
  handle('db-kv-bootstrap', (localEntries) => {
    const store = service.getStore();
    let migrated = 0;
    if (store.getMeta('kv_migrated') !== '1') {
      if (localEntries && typeof localEntries === 'object') migrated = store.kvSetManyIfAbsent(localEntries);
      store.setMeta('kv_migrated', '1');
    }
    return { entries: store.kvGetAll(), migrated };
  });
  handle('db-kv-set', (key, value) => { service.getStore().kvSet(key, value); return true; });
  handle('db-kv-remove', (key) => { service.getStore().kvRemove(key); return true; });
  handle('db-kv-clear', () => { service.getStore().kvClear(); return true; });

  // ---- backups
  handle('backup-export', async () => {
    const res = await dialog.showSaveDialog({
      title: 'حفظ النسخة الاحتياطية',
      defaultPath: `pos_backup_${backup.stamp().slice(0, 19)}.json`,
      filters: [{ name: 'POS Backup (JSON)', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { success: false, canceled: true };
    const out = backup.exportToFile(service.getStore(), res.filePath, { app: 'SmartAccountantPOS' });
    log(`Backup exported to ${out.path} (${out.bytes} bytes)`);
    return { success: true, path: out.path };
  });

  handle('backup-restore', async () => {
    const res = await dialog.showOpenDialog({
      title: 'استعادة من نسخة احتياطية',
      filters: [{ name: 'POS Backup', extensions: ['json', 'db'] }],
      properties: ['openFile'],
      defaultPath: backupDir(),
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { success: false, canceled: true };
    const file = res.filePaths[0];
    const opts = { safetyDir: path.join(backupDir(), 'safety') };
    const out = file.toLowerCase().endsWith('.db')
      ? backup.restoreFromDbFile(service.getStore(), file, opts)
      : backup.importFromFile(service.getStore(), file, opts);
    log(`Restored from ${file} (${out.format}); safety copy ${out.safetyCopy}`);
    return { success: true, format: out.format, safetyCopy: out.safetyCopy };
  });

  handle('backup-auto-run', () => runAutoBackup({ force: true }));
  handle('backup-list', () => backup.listBackups(backupDir()));

  // ---- automatic backup: shortly after start, every 6h, and when the app quits
  let timer = null;
  if (autoTimer) {
    setTimeout(() => runAutoBackup(), 15 * 1000).unref?.();
    timer = setInterval(() => runAutoBackup(), AUTO_TIMER_MS);
    timer.unref?.();
    if (app.on) {
      app.on('before-quit', () => runAutoBackup());
      app.on('will-quit', () => { clearInterval(timer); service.closeDatabase(); });
    }
  }

  return { runAutoBackup };
}

module.exports = { registerDataIpc };

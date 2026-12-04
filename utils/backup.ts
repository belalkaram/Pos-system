/**
 * Backup client for Smart Accountant POS.
 *
 * Electron: the main process owns everything (database/ipc.js) - it exports/imports a validated snapshot of ALL SQLite
 * tables (entities, settings, counters, kv_store), takes a safety copy before restoring and rolls back on failure.
 * Browser (dev/demo only): falls back to a JSON file of the localStorage contents.
 */

export interface BackupResult {
    ok: boolean;
    canceled?: boolean;
    path?: string;
    error?: string;
}

export interface BackupFileInfo {
    name: string;
    path: string;
    size: number;
    mtime: number;
}

const ipc = () => (window as any).ipcRenderer;

function downloadAsFile(data: object, filename: string): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function promptFileInput(): Promise<string> {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.onchange = (e: any) => {
            const file = e.target.files?.[0];
            if (!file) return resolve('');
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => resolve('');
            reader.readAsText(file);
        };
        input.click();
    });
}

/** Browser fallback: everything currently in localStorage. */
function localStorageDump(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k === 'pos_encryption_key') continue;
        const v = localStorage.getItem(k) as string;
        try { out[k] = JSON.parse(v); } catch { out[k] = v; }
    }
    return out;
}

/** Export a full backup. Electron: save dialog + snapshot of all tables. Browser: JSON download. */
export async function createBackupDetailed(): Promise<BackupResult> {
    const api = ipc();
    if (api) {
        try {
            const r = await api.invoke('backup-export');
            if (r?.success) return { ok: true, path: r.path };
            if (r?.canceled) return { ok: false, canceled: true };
            return { ok: false, error: r?.error || 'Backup failed' };
        } catch (e: any) {
            return { ok: false, error: e?.message || String(e) };
        }
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `pos_backup_${timestamp}.json`;
    downloadAsFile({ ...localStorageDump(), backupMeta: { version: '3.0.0', createdAt: new Date().toISOString(), source: 'browser' } }, filename);
    return { ok: true, path: filename };
}

/**
 * Restore a backup. Electron: validated + atomic in the main process (safety copy first). The caller must reload the
 * window on success so every context re-reads the restored database. Browser: writes keys back into localStorage.
 */
export async function restoreBackupDetailed(): Promise<BackupResult> {
    const api = ipc();
    if (api) {
        try {
            const r = await api.invoke('backup-restore');
            if (r?.success) return { ok: true, path: r.safetyCopy };
            if (r?.canceled) return { ok: false, canceled: true };
            return { ok: false, error: r?.error || 'Restore failed' };
        } catch (e: any) {
            return { ok: false, error: e?.message || String(e) };
        }
    }
    const text = await promptFileInput();
    if (!text) return { ok: false, canceled: true };
    try {
        const data = JSON.parse(text);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Not a backup file');
        const keys = Object.keys(data).filter(k => k !== 'backupMeta' && k !== 'timestamp');
        if (!keys.length) throw new Error('Backup file is empty');
        // validate everything first, write afterwards (no half-applied restore)
        const serialized = keys.map(k => [k, typeof data[k] === 'string' ? data[k] : JSON.stringify(data[k])] as const);
        const previous = serialized.map(([k]) => [k, localStorage.getItem(k)] as const);
        try {
            for (const [k, v] of serialized) localStorage.setItem(k, v);
        } catch (e) {
            for (const [k, v] of previous) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
            throw e;
        }
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e?.message || String(e) };
    }
}

/** Electron only: run the rotating automatic backup now. */
export async function runAutoBackupNow(): Promise<BackupResult> {
    const api = ipc();
    if (!api) return { ok: false, error: 'Automatic backups need the desktop app' };
    const r = await api.invoke('backup-auto-run');
    return r?.success ? { ok: true, path: r.path } : { ok: false, error: r?.error || r?.skipped };
}

/** Electron only: list backup files in the app's backups folder (newest first). */
export async function listBackups(): Promise<BackupFileInfo[]> {
    const api = ipc();
    if (!api) return [];
    try { return (await api.invoke('backup-list')) || []; } catch { return []; }
}

/** Legacy signature used by pages/Settings.tsx: path on success, null when canceled, throws on failure. */
export async function createBackup(): Promise<string | null> {
    const r = await createBackupDetailed();
    if (r.ok) return r.path || '';
    if (r.canceled) return null;
    throw new Error(r.error);
}

/** Legacy signature used by pages/Settings.tsx: true on success, false when canceled, throws on failure. */
export async function restoreBackup(): Promise<boolean> {
    const r = await restoreBackupDetailed();
    if (r.ok) return true;
    if (r.canceled) return false;
    throw new Error(r.error);
}

export default { createBackup, restoreBackup, createBackupDetailed, restoreBackupDetailed, runAutoBackupNow, listBackups };

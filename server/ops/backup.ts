// Backups: every database (platform directory, the 3 vertical hubs, every store) or one store on demand.
// Layout: <dir>/<YYYY-MM-DD_HHmmss>[-<label>]/<db>.<ext> + manifest.json (sha256 + size per file).
// Retention: whole run folders older than keepDays are removed (never the run just written).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Topology } from '../db/topology';
import { AppError } from '../http/errors';
import { findTenantVertical } from '../platform/tenants';

export interface BackupFile { db: string; file: string; bytes: number; sha256: string }
export interface BackupRun { folder: string; startedAt: string; files: BackupFile[]; failed: { db: string; error: string }[]; pruned: string[] }

const RUN_NAME = /^(\d{4}-\d{2}-\d{2})_(\d{6})(-[a-z0-9_-]{1,64})?$/;

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Which cluster + database names to back up. */
async function targets(topo: Topology, only?: { tenantId: string }): Promise<{ cluster: string; db: string }[]> {
  if (only) {
    const v = await findTenantVertical(topo, only.tenantId);
    const hub = await topo.hub(v);
    const { rows } = await hub.query<{ db_name: string; server_key: string; status: string }>('SELECT db_name, server_key, status FROM tenant_databases WHERE tenant_id = $1', [only.tenantId]);
    if (!rows[0] || rows[0].status !== 'ready') throw new AppError(409, 'TENANT_NOT_READY', 'قاعدة المتجر غير جاهزة للنسخ');
    return [{ cluster: rows[0].server_key, db: rows[0].db_name }];
  }
  const out: { cluster: string; db: string }[] = [];
  for (const key of topo.clusterKeys()) {
    for (const db of await topo.cluster(key).listDatabases(topo.prefix)) out.push({ cluster: key, db });
  }
  return out;
}

export async function runBackup(topo: Topology, opts: { dir: string; keepDays?: number; tenantId?: string; label?: string; now?: Date }): Promise<BackupRun> {
  const startedAt = opts.now ?? new Date();
  const name = `${stamp(startedAt)}${opts.label ? `-${opts.label.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 64)}` : ''}`;
  const folder = path.join(path.resolve(opts.dir), name);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const run: BackupRun = { folder, startedAt: startedAt.toISOString(), files: [], failed: [], pruned: [] };
  for (const t of await targets(topo, opts.tenantId ? { tenantId: opts.tenantId } : undefined)) {
    const cluster = topo.cluster(t.cluster);
    const file = path.join(folder, `${t.db}.${cluster.dumpExtension}`);
    try {
      await cluster.dumpDatabase(t.db, file);
      run.files.push({ db: t.db, file: path.basename(file), bytes: fs.statSync(file).size, sha256: sha256(file) });
    } catch (e: any) {
      fs.rmSync(file, { force: true });
      run.failed.push({ db: t.db, error: String(e?.message ?? e).slice(0, 300) });
    }
  }
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ startedAt: run.startedAt, finishedAt: new Date().toISOString(), files: run.files, failed: run.failed }, null, 2));
  if (opts.keepDays && !opts.tenantId) run.pruned = pruneBackups(opts.dir, opts.keepDays, startedAt, name);
  return run;
}

/** Remove run folders older than keepDays (by the date in their name). */
export function pruneBackups(dir: string, keepDays: number, now = new Date(), keep?: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const limit = now.getTime() - keepDays * 86_400_000;
  const removed: string[] = [];
  for (const entry of fs.readdirSync(dir)) {
    const m = RUN_NAME.exec(entry);
    if (!m || entry === keep) continue;
    const t = Date.parse(`${m[1]}T${m[2].slice(0, 2)}:${m[2].slice(2, 4)}:${m[2].slice(4, 6)}Z`);
    if (Number.isFinite(t) && t < limit) {
      fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
      removed.push(entry);
    }
  }
  return removed;
}

/** Backups that contain one database (newest first) - for the Super Admin store page. */
export function listBackupsFor(dir: string, db: string) {
  if (!fs.existsSync(dir)) return [];
  const out: { run: string; at: string; bytes: number; sha256: string }[] = [];
  for (const entry of fs.readdirSync(dir).filter((e) => RUN_NAME.test(e)).sort().reverse()) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, entry, 'manifest.json'), 'utf8')) as { startedAt: string; files: BackupFile[] };
      const f = m.files.find((x) => x.db === db);
      if (f) out.push({ run: entry, at: m.startedAt, bytes: f.bytes, sha256: f.sha256 });
    } catch { /* incomplete run */ }
    if (out.length >= 50) break;
  }
  return out;
}

/** Verify a run: every file listed in the manifest exists and matches its checksum. */
export function verifyBackup(folder: string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const m = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')) as { files: BackupFile[] };
  for (const f of m.files) {
    const p = path.join(folder, f.file);
    if (!fs.existsSync(p)) problems.push(`${f.file}: missing`);
    else if (sha256(p) !== f.sha256) problems.push(`${f.file}: checksum mismatch`);
  }
  return { ok: problems.length === 0, problems };
}

/** Database name of one store (404 when the store is unknown). */
export async function tenantDbName(topo: Topology, tenantId: string): Promise<string> {
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new AppError(404, 'NOT_FOUND', 'غير موجود');
  const v = await findTenantVertical(topo, tenantId);
  const { rows } = await (await topo.hub(v)).query<{ db_name: string }>('SELECT db_name FROM tenant_databases WHERE tenant_id = $1', [tenantId]);
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'غير موجود');
  return rows[0].db_name;
}

type Log = (level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>) => void;

/** In-process schedule: first run 5 minutes after start, then every intervalHours. Never overlaps itself. */
export function startBackupSchedule(topo: Topology, cfg: { dir: string; intervalHours: number; keepDays: number }, log: Log): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runBackup(topo, { dir: cfg.dir, keepDays: cfg.keepDays });
      log(r.failed.length ? 'error' : 'info', 'backup finished', {
        folder: r.folder, files: r.files.length, bytes: r.files.reduce((s, f) => s + f.bytes, 0), failed: r.failed, pruned: r.pruned.length,
      });
    } catch (e: any) {
      log('error', 'backup crashed', { error: String(e?.message ?? e) });
    } finally { running = false; }
  };
  const first = setTimeout(tick, 5 * 60_000);
  const every = setInterval(tick, cfg.intervalHours * 3_600_000);
  first.unref(); every.unref();
  log('info', 'automatic backups on', { dir: cfg.dir, intervalHours: cfg.intervalHours, keepDays: cfg.keepDays });
  return () => { clearTimeout(first); clearInterval(every); };
}

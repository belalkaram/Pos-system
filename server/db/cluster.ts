// A "cluster" = one Postgres server that can create databases. Production: node-postgres.
// Tests/dev: PGlite, where each database is an isolated in-process Postgres instance.
import { pgDb, pgliteDb, type Db } from './driver';
import { assertSafeIdentifier, quoteIdent } from './identifiers';

export interface Cluster {
  readonly key: string;
  databaseExists(name: string): Promise<boolean>;
  /** CREATE DATABASE if missing. Returns true if it was created now. */
  createDatabase(name: string): Promise<boolean>;
  dropDatabase(name: string): Promise<void>;
  /** databases whose name starts with prefix (ops tooling / test cleanup) */
  listDatabases(prefix: string): Promise<string[]>;
  /** A pooled connection to one database. Callers own it and must close() it. */
  connect(name: string, opts?: { max?: number }): Db;
  /** Full logical backup of one database into `file` (pg_dump custom format / PGlite data-dir tarball). */
  dumpDatabase(name: string, file: string): Promise<void>;
  /** file extension written by dumpDatabase */
  readonly dumpExtension: string;
  dispose(): Promise<void>;
}

function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = '/' + assertSafeIdentifier(db);
  return u.toString();
}

/**
 * @param adminUrl connection string of a role with CREATEDB; its database part is replaced per database.
 * @param maintenanceDb database used for CREATE/DROP DATABASE (default "postgres"; Neon: "neondb").
 */
export function pgCluster(key: string, adminUrl: string, maintenanceDb = 'postgres'): Cluster {
  const admin = pgDb(`${key}:${maintenanceDb}`, withDatabase(adminUrl, maintenanceDb), { max: 2 });
  const exists = async (name: string) =>
    (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [assertSafeIdentifier(name)])).rows.length > 0;
  return {
    key,
    databaseExists: exists,
    async createDatabase(name) {
      if (await exists(name)) return false;
      try {
        await admin.exec(`CREATE DATABASE ${quoteIdent(name)}`);
        return true;
      } catch (e: any) {
        if (e?.code === '42P04') return false; // duplicate_database: created concurrently
        throw e;
      }
    },
    async dropDatabase(name) {
      await admin.exec(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
    },
    async listDatabases(prefix) {
      const { rows } = await admin.query<{ datname: string }>(
        "SELECT datname FROM pg_database WHERE starts_with(datname, $1) ORDER BY datname", [prefix]);
      return rows.map((r) => r.datname);
    },
    connect: (name, opts) => pgDb(name, withDatabase(adminUrl, name), { max: opts?.max ?? 5 }),
    dumpExtension: 'dump',
    async dumpDatabase(name, file) {
      // the password goes through the environment, never the command line (visible to other processes)
      const u = new URL(withDatabase(adminUrl, assertSafeIdentifier(name)));
      const password = decodeURIComponent(u.password);
      u.password = '';
      const { spawn } = await import('node:child_process');
      await new Promise<void>((resolve, reject) => {
        const p = spawn(process.env.PG_DUMP || 'pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${file}`, `--dbname=${u.toString()}`], {
          env: { ...process.env, ...(password ? { PGPASSWORD: password } : {}) }, stdio: ['ignore', 'ignore', 'pipe'],
        });
        let err = '';
        p.stderr.on('data', (d) => { err += d.toString(); });
        p.on('error', (e) => reject(new Error(`pg_dump not available (${e.message}); set PG_DUMP to its path`)));
        p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump failed (${code}): ${err.slice(0, 500)}`))));
      });
    },
    dispose: () => admin.close(),
  };
}

/**
 * In-process cluster (no Postgres server needed): tests (in memory) and local development (dataDir: one folder per
 * database, kept between runs). Never used in production (config refuses it).
 */
export async function pgliteCluster(key = 'main', dataDir?: string): Promise<Cluster> {
  const { PGlite } = await import('@electric-sql/pglite');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dbs = new Map<string, InstanceType<typeof PGlite>>();
  const dirOf = (name: string) => path.join(dataDir!, name);
  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    // reopen databases created in earlier runs
    for (const name of fs.readdirSync(dataDir)) {
      if (!/^[a-z][a-z0-9_]{0,62}$/.test(name) || !fs.statSync(dirOf(name)).isDirectory()) continue;
      const lite = new PGlite(dirOf(name));
      await lite.waitReady;
      dbs.set(name, lite);
    }
  }
  return {
    key,
    databaseExists: async (name) => dbs.has(assertSafeIdentifier(name)),
    async createDatabase(name) {
      assertSafeIdentifier(name);
      if (dbs.has(name)) return false;
      const lite = dataDir ? new PGlite(dirOf(name)) : new PGlite();
      await lite.waitReady;
      dbs.set(name, lite);
      return true;
    },
    async dropDatabase(name) {
      const lite = dbs.get(name);
      dbs.delete(name);
      await lite?.close();
      if (dataDir) fs.rmSync(dirOf(assertSafeIdentifier(name)), { recursive: true, force: true });
    },
    listDatabases: async (prefix) => [...dbs.keys()].filter((n) => n.startsWith(prefix)).sort(),
    connect(name) {
      const lite = dbs.get(assertSafeIdentifier(name));
      if (!lite) throw Object.assign(new Error(`database "${name}" does not exist`), { code: '3D000' });
      const db = pgliteDb(name, lite);
      return { ...db, close: async () => {} }; // the cluster owns the instance
    },
    dumpExtension: 'tar.gz',
    async dumpDatabase(name, file) {
      const lite = dbs.get(assertSafeIdentifier(name));
      if (!lite) throw Object.assign(new Error(`database "${name}" does not exist`), { code: '3D000' });
      const blob = await lite.dumpDataDir('gzip');
      fs.writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
    },
    async dispose() {
      await Promise.all([...dbs.values()].map((l) => l.close()));
      dbs.clear();
    },
  };
}

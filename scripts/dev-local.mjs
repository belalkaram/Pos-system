#!/usr/bin/env node
// One command for local development of the web platform:  npm run dev:local
//   1. secrets: .data/dev.env (generated once, random, git-ignored - never committed, never defaults)
//   2. database: a private local PostgreSQL in .data/pg (if PostgreSQL is installed) - otherwise the embedded
//      PGlite in .data/pglite (nothing to install). Force one with DEV_DB=postgres|pglite.
//   3. bootstrap: platform directory + 3 vertical hubs + migrations, Super Admin, one demo store per vertical
//   4. runs the API (tsx watch, :8080) and the UI (vite, :3000) together; Ctrl+C stops everything.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, '.data');
const envFile = path.join(dataDir, 'dev.env');
const PG_PORT = Number(process.env.DEV_PG_PORT) || 55433;
const WEB_PORT = Number(process.env.DEV_WEB_PORT) || 3000;
const API_PORT = Number(process.env.DEV_API_PORT) || 8080;
const node = process.execPath;
// nearest node_modules that has the package: a git worktree uses the one of its main checkout
function pkgFile(...parts) {
  for (let dir = root; ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'node_modules', ...parts);
    if (fs.existsSync(file)) return file;
    if (dir === path.dirname(dir)) return path.join(root, 'node_modules', ...parts);
  }
}
const TSX = pkgFile('tsx', 'dist', 'cli.mjs');
const VITE = pkgFile('vite', 'bin', 'vite.js');

const say = (m) => console.log(`\x1b[36m[dev]\x1b[0m ${m}`);
const fail = (m) => { console.error(`\x1b[31m[dev] ${m}\x1b[0m`); process.exit(1); };
const rand = (n) => crypto.randomBytes(n).toString('base64url');
const strongPassword = () => `Dv-${rand(12)}9!`;

// ------------------------------------------------------------------ secrets
function readEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function writeEnv(file, env) {
  fs.writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
}

fs.mkdirSync(dataDir, { recursive: true });
const env = readEnv(envFile);
let firstRun = false;
const ensure = (k, make) => { if (!env[k]) { env[k] = make(); firstRun = true; } };
ensure('JWT_SECRET', () => rand(48));
ensure('PLATFORM_ADMIN_EMAIL', () => 'admin@platform.local');
ensure('PLATFORM_ADMIN_PASSWORD', strongPassword);
ensure('DEMO_OWNER_PASSWORD', strongPassword);
ensure('DEV_PG_PASSWORD', () => rand(24));
ensure('DB_PREFIX', () => 'dev_');

// ------------------------------------------------------------------ database
function findPgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  if (process.platform === 'win32') {
    const base = 'C:/Program Files/PostgreSQL';
    if (fs.existsSync(base)) {
      const versions = fs.readdirSync(base).filter((v) => fs.existsSync(path.join(base, v, 'bin', 'pg_ctl.exe'))).sort((a, b) => Number(b) - Number(a));
      if (versions.length) return path.join(base, versions[0], 'bin');
    }
    return null;
  }
  const r = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
const exe = (bin, name) => path.join(bin, process.platform === 'win32' ? `${name}.exe` : name);

let stopDb = () => {};
let pgDump; // pg_dump next to the server we start, so backups work without PATH changes
const mode = process.env.DEV_DB ?? (findPgBin() ? 'postgres' : 'pglite');
if (mode === 'postgres') {
  const bin = findPgBin();
  if (!bin) fail('DEV_DB=postgres but PostgreSQL was not found (set PG_BIN to its bin folder)');
  pgDump = exe(bin, 'pg_dump');
  const pgData = path.join(dataDir, 'pg');
  if (!fs.existsSync(path.join(pgData, 'PG_VERSION'))) {
    say(`creating a private PostgreSQL cluster in .data/pg (port ${PG_PORT}, localhost only)`);
    const pw = path.join(dataDir, '.pgpw');
    fs.writeFileSync(pw, env.DEV_PG_PASSWORD, { mode: 0o600 });
    const r = spawnSync(exe(bin, 'initdb'), ['-D', pgData, '-U', 'erp', '-A', 'scram-sha-256', `--pwfile=${pw}`, '-E', 'UTF8', '--no-locale'], { stdio: 'inherit' });
    fs.rmSync(pw, { force: true });
    if (r.status !== 0) fail('initdb failed');
  }
  const status = spawnSync(exe(bin, 'pg_ctl'), ['-D', pgData, 'status'], { encoding: 'utf8' });
  if (status.status !== 0) {
    const r = spawnSync(exe(bin, 'pg_ctl'), ['-D', pgData, '-l', path.join(dataDir, 'pg.log'), '-o', `-p ${PG_PORT} -c listen_addresses=localhost`, '-w', 'start'], { stdio: 'inherit' });
    if (r.status !== 0) fail('could not start PostgreSQL - see .data/pg.log');
    stopDb = () => spawnSync(exe(bin, 'pg_ctl'), ['-D', pgData, 'stop', '-m', 'fast'], { stdio: 'ignore' });
  }
  env.DATABASE_URL = `postgres://erp:${encodeURIComponent(env.DEV_PG_PASSWORD)}@localhost:${PG_PORT}/postgres`;
} else {
  env.DATABASE_URL = 'pglite:.data/pglite';
  say('PostgreSQL not found - using the embedded database (PGlite) in .data/pglite');
}
writeEnv(envFile, env);

const childEnv = {
  ...process.env, ...env, NODE_ENV: 'development', PORT: String(API_PORT), API_URL: `http://127.0.0.1:${API_PORT}`,
  ALLOWED_ORIGINS: `http://localhost:${WEB_PORT},http://127.0.0.1:${WEB_PORT}`,
  BACKUP_DIR: process.env.BACKUP_DIR ?? path.join(dataDir, 'backups'),
  ...(pgDump && !process.env.PG_DUMP ? { PG_DUMP: pgDump } : {}),
};

// ------------------------------------------------------------------ bootstrap (idempotent)
function cli(args) {
  const r = spawnSync(node, [TSX, 'server/cli.ts', ...args], { cwd: root, env: childEnv, encoding: 'utf8' });
  if (r.status !== 0) { stopDb(); fail(`platform ${args[0]} failed:\n${r.stderr || r.stdout}`); }
  return r.stdout.trim();
}
{
  // runs before the API starts, so it is safe with the single-process PGlite too
  say('bootstrap: platform directory + hubs + migrations');
  cli(['migrate-all']);
  cli(['ensure-admin', '--email', env.PLATFORM_ADMIN_EMAIL, '--name', 'Platform Owner']);
  for (const [vertical, slug, name] of [['restaurant', 'demo-restaurant', 'مطعم تجريبي'], ['supermarket', 'demo-market', 'سوبر ماركت تجريبي'], ['cafe', 'demo-cafe', 'كافيه تجريبي']]) {
    cli(['ensure-tenant', '--vertical', vertical, '--slug', slug, '--name', name]);
  }
}

// ------------------------------------------------------------------ run
const procs = [];
function run(label, color, args, extraEnv = {}) {
  const p = spawn(node, args, { cwd: root, env: { ...childEnv, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = `\x1b[${color}m[${label}]\x1b[0m `;
  const pipe = (s) => s.on('data', (d) => process.stdout.write(d.toString().split(/\r?\n/).filter(Boolean).map((l) => tag + l).join('\n') + '\n'));
  pipe(p.stdout); pipe(p.stderr);
  p.on('exit', (code) => { if (!stopping) { say(`${label} exited (${code}); stopping`); shutdown(); } });
  procs.push(p);
}
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const p of procs) p.kill();
  stopDb();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

run('api', '35', [TSX, 'watch', 'server/index.ts']);
run('web', '32', [VITE, '--port', String(WEB_PORT), '--strictPort']);

// sample data for the demo stores, once the API answers (idempotent: re-runs only add what is missing)
(async () => {
  for (let i = 0; i < 120 && !stopping; i++) {
    try { if ((await fetch(`http://127.0.0.1:${API_PORT}/api/health`)).ok) break; } catch { /* API still starting */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (stopping) return;
  const seed = spawn(node, ['--import', 'tsx', 'scripts/seed-demo-data.ts'], {
    cwd: root, env: { ...childEnv, WEB_ORIGIN: `http://localhost:${WEB_PORT}` }, stdio: 'inherit',
  });
  seed.on('exit', (code) => say(code === 0
    ? `demo data ready - sign in at http://localhost:${WEB_PORT}/#/login/demo`
    : `demo data seeding failed (exit ${code}); the stores still work - fix the error above and restart npm run dev:local`));
})();

console.log(`
\x1b[1mSmart ERP - local development\x1b[0m
  Web app ............ http://localhost:${WEB_PORT}
  Super Admin ........ http://localhost:${WEB_PORT}/#/platform   (${env.PLATFORM_ADMIN_EMAIL})
  Demo stores ........ demo-restaurant · demo-market · demo-cafe   (username: owner)
  Demo login page .... http://localhost:${WEB_PORT}/#/login/demo   (all demo accounts + passwords, dev only)
  Database ........... ${mode === 'postgres' ? `PostgreSQL on localhost:${PG_PORT} (.data/pg)` : 'embedded PGlite (.data/pglite)'}
  Passwords .......... in .data/dev.env (PLATFORM_ADMIN_PASSWORD, DEMO_OWNER_PASSWORD) - local only, git-ignored
  Ctrl+C stops everything.
`);

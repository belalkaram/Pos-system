// Backups: all databases / one store, checksums, retention, Super Admin endpoints.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { listBackupsFor, pruneBackups, runBackup, verifyBackup } from './backup';

describe('backup retention (no database)', () => {
  it('removes only run folders older than keepDays, never other folders', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-prune-'));
    for (const d of ['2026-11-01_020000', '2026-12-01_020000', '2026-12-08_020000-manual', 'not-a-backup', '2026-11-30_020000']) fs.mkdirSync(path.join(dir, d));
    const removed = pruneBackups(dir, 7, new Date('2026-12-09T03:00:00Z'));
    expect(removed.sort()).toEqual(['2026-11-01_020000', '2026-11-30_020000', '2026-12-01_020000']);
    expect(fs.readdirSync(dir).sort()).toEqual(['2026-12-08_020000-manual', 'not-a-backup']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `b${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`backups on ${backend.name}`, () => {
    let h: Harness;
    let root: Client;
    let dir: string;
    const ids: string[] = [];

    beforeAll(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
      h = await startHarness({ real: backend.real, backupDir: dir });
      root = h.client();
      await root.request('POST', '/api/platform/auth/login', ADMIN);
      for (const [vertical, slug] of [['supermarket', 'bk-market'], ['cafe', 'bk-cafe']]) {
        const r = await root.request('POST', '/api/platform/tenants', {
          vertical, slug, name: slug, planId: 'pro', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: 'Owner-Pass-2026', mustChangePassword: false },
        });
        expect(r.status).toBe(201);
        ids.push(r.body.data.id);
      }
    }, 120_000);
    afterAll(async () => { await h?.close(); fs.rmSync(dir, { recursive: true, force: true }); }, 120_000);

    it('backs up every database with a manifest that verifies', async () => {
      const r = await runBackup(h.topo, { dir, keepDays: 14 });
      expect(r.failed).toEqual([]);
      const names = r.files.map((f) => f.db);
      expect(names).toContain(h.topo.directoryName);
      expect(names.filter((n) => n.includes('_hub_')).length).toBe(3);
      expect(names.filter((n) => n.includes('_t_')).length).toBe(2);
      expect(r.files.every((f) => f.bytes > 0 && /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
      expect(verifyBackup(r.folder)).toEqual({ ok: true, problems: [] });
      // tampering is detected
      fs.appendFileSync(path.join(r.folder, r.files[0].file), 'x');
      expect(verifyBackup(r.folder).ok).toBe(false);
    }, 120_000);

    it('a store backup contains only that store, and the Super Admin can run and list it', async () => {
      const post = await root.request('POST', `/api/platform/tenants/${ids[0]}/backups`);
      expect(post.status, JSON.stringify(post.body)).toBe(201);
      const runDir = path.join(dir, post.body.data.run);
      const manifest = JSON.parse(fs.readFileSync(path.join(runDir, 'manifest.json'), 'utf8'));
      expect(manifest.files).toHaveLength(1);
      expect(manifest.files[0].db).toMatch(/_t_sm_/);
      const list = (await root.request('GET', `/api/platform/tenants/${ids[0]}/backups`)).body.data;
      expect(list.enabled).toBe(true);
      expect(list.runs.map((x: any) => x.run)).toContain(post.body.data.run);
      // the cafe's list does not show the market's manual backup
      const cafe = (await root.request('GET', `/api/platform/tenants/${ids[1]}/backups`)).body.data.runs.map((x: any) => x.run);
      expect(cafe).not.toContain(post.body.data.run);
      expect(listBackupsFor(dir, manifest.files[0].db).length).toBeGreaterThanOrEqual(1);
      const audit = (await root.request('GET', '/api/platform/audit')).body.data;
      expect(audit.some((a: any) => a.action === 'tenant.backup')).toBe(true);
    }, 120_000);

    it.runIf(!!backend.real)('a store dump restores into a fresh database with its data', async () => {
      const store = h.client();
      await store.request('POST', '/api/auth/login', { tenant: 'bk-market', username: 'owner', password: 'Owner-Pass-2026' });
      await store.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: 'r1', seq: 1, data: { id: 'r1', items: [{ nameAr: 'x', totalItemPrice: 11.5, quantity: 1 }], subtotal: 10, discount: 0, serviceCharge: 0, tax: 1.5, total: 11.5, paymentMethod: 'cash', type: 'takeaway', status: 'completed' } }] } }, values: {} });
      const run = (await root.request('POST', `/api/platform/tenants/${ids[0]}/backups`)).body.data.run;
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, run, 'manifest.json'), 'utf8'));
      const cluster = h.topo.cluster('main');
      const target = `${h.topo.prefix}restore_check`;
      await cluster.dropDatabase(target);
      await cluster.createDatabase(target);
      const u = new URL(backend.real!.adminUrl); u.pathname = '/' + target;
      const { spawnSync } = await import('node:child_process');
      const r = spawnSync(process.env.PG_RESTORE || 'pg_restore', ['--no-owner', '--no-privileges', '--exit-on-error', `--dbname=${u}`, path.join(dir, run, manifest.files[0].file)], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      const db = cluster.connect(target, { max: 1 });
      try {
        expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE username = 'owner'")).rows[0].n).toBe(1);
        expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM bridge_records WHERE collection = 'orders'")).rows[0].n).toBe(1);
      } finally { await db.close(); await cluster.dropDatabase(target); }
    }, 120_000);

    it('store sessions and anonymous callers cannot trigger backups; unknown stores are 404', async () => {
      const store = h.client();
      await store.request('POST', '/api/auth/login', { tenant: 'bk-market', username: 'owner', password: 'Owner-Pass-2026' });
      expect((await store.request('POST', `/api/platform/tenants/${ids[0]}/backups`)).status).toBe(401);
      expect((await h.client().request('POST', `/api/platform/tenants/${ids[0]}/backups`)).status).toBe(401);
      expect((await root.request('POST', '/api/platform/tenants/00000000-0000-4000-8000-000000000000/backups')).status).toBe(404);
    });
  });
}

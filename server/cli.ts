// Operations CLI.
//   npm run platform -- bootstrap
//   npm run platform -- migrate-all
//   npm run platform -- create-admin --email a@b.c --name "Name"      (password from PLATFORM_ADMIN_PASSWORD, never argv)
//   npm run platform -- list-databases
//   npm run platform -- backup [--tenant <uuid>] [--dir <path>] [--keep-days 14]   (BACKUP_DIR / BACKUP_KEEP_DAYS env)
//   npm run platform -- verify-backup --path <run folder>
import { loadConfig, resolveClusters } from './config';
import { Topology } from './db/topology';
import { bootstrapPlatform, createPlatformAdmin, migrateAllTenants } from './platform/bootstrap';
import { createTenant } from './platform/provisioning';
import { refreshPlatformMetrics } from './platform/metrics';
import { VERTICAL_IDS, type Vertical } from '../core/modules/registry';
import { runBackup, verifyBackup } from './ops/backup';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const cmd = process.argv[2];
  const cfg = loadConfig();
  const clusters = await resolveClusters(cfg);
  const topo = new Topology({ clusters, prefix: cfg.prefix });
  try {
    switch (cmd) {
      case 'bootstrap': {
        const r = await bootstrapPlatform(topo);
        console.table(r.map((x) => ({ db: x.db, applied: x.applied.join(', ') || '-', skipped: x.skipped })));
        break;
      }
      case 'migrate-all': {
        await bootstrapPlatform(topo);
        const r = await migrateAllTenants(topo);
        console.table(r.ok.map((x) => ({ db: x.db, applied: x.applied.join(', ') || '-' })));
        if (r.failed.length) { console.error('FAILED:'); console.table(r.failed); process.exitCode = 2; }
        break;
      }
      case 'create-admin': {
        const email = arg('email'); const name = arg('name'); const password = process.env.PLATFORM_ADMIN_PASSWORD;
        if (!email || !name || !password) throw new Error('usage: create-admin --email <email> --name <name>  (PLATFORM_ADMIN_PASSWORD env)');
        await bootstrapPlatform(topo);
        console.log('created platform admin', await createPlatformAdmin(topo, { email, name, password }));
        break;
      }
      case 'ensure-admin': {
        // idempotent: creates the admin only when no platform admin exists yet (used by npm run dev:local)
        const email = arg('email'); const name = arg('name') ?? 'Platform Owner'; const password = process.env.PLATFORM_ADMIN_PASSWORD;
        if (!email || !password) throw new Error('usage: ensure-admin --email <email> [--name <name>]  (PLATFORM_ADMIN_PASSWORD env)');
        await bootstrapPlatform(topo);
        const { rows } = await topo.directory().query<{ n: number }>('SELECT count(*)::int AS n FROM platform_admins');
        if (rows[0].n > 0) console.log('platform admin exists - unchanged');
        else console.log('created platform admin', await createPlatformAdmin(topo, { email, name, password }));
        break;
      }
      case 'ensure-tenant': {
        // idempotent demo store for local development: owner = 'owner', password from DEMO_OWNER_PASSWORD (must change at first login)
        const vertical = arg('vertical') as Vertical; const slug = arg('slug'); const name = arg('name') ?? slug; const password = process.env.DEMO_OWNER_PASSWORD;
        if (!VERTICAL_IDS.includes(vertical) || !slug || !password) throw new Error('usage: ensure-tenant --vertical <supermarket|restaurant|cafe> --slug <slug> [--name <name>]  (DEMO_OWNER_PASSWORD env)');
        await bootstrapPlatform(topo);
        // demo owners do not have to change the password: the dev login page shows it, and changing it would break that page
        const known = await topo.directory().query<{ tenant_id: string }>('SELECT tenant_id FROM tenant_directory WHERE slug = $1', [slug]);
        if (known.rows.length) {
          const db = await topo.tenant(known.rows[0].tenant_id, vertical);
          await db.query(`UPDATE users SET must_change_password = false WHERE lower(username) = 'owner' AND must_change_password`);
          console.log(`tenant ${slug} exists - unchanged (demo owner: no forced password change)`);
          break;
        }
        const r = await createTenant(topo, { vertical, slug, name: name!, planId: 'pro', status: 'active', owner: { username: 'owner', displayName: 'المالك', password, mustChangePassword: false } }, 'cli:dev');
        console.log(`created tenant ${slug}`, r.dbName);
        break;
      }
      case 'backup': {
        const dir = arg('dir') ?? process.env.BACKUP_DIR;
        if (!dir) throw new Error('usage: backup [--tenant <uuid>] --dir <path> [--keep-days N]  (or BACKUP_DIR env)');
        const keepDays = Number(arg('keep-days') ?? process.env.BACKUP_KEEP_DAYS ?? 14);
        const r = await runBackup(topo, { dir, keepDays, tenantId: arg('tenant'), label: arg('tenant') ? 'tenant' : undefined });
        console.log(`backup -> ${r.folder}`);
        console.table(r.files.map((f) => ({ db: f.db, bytes: f.bytes, sha256: f.sha256.slice(0, 16) })));
        if (r.pruned.length) console.log('pruned:', r.pruned.join(', '));
        if (r.failed.length) { console.error('FAILED:'); console.table(r.failed); process.exitCode = 2; }
        break;
      }
      case 'verify-backup': {
        const p = arg('path');
        if (!p) throw new Error('usage: verify-backup --path <run folder>');
        const v = verifyBackup(p);
        console.log(v.ok ? 'backup OK' : 'backup BROKEN:');
        for (const p2 of v.problems) console.error(`  ${p2}`);
        if (!v.ok) process.exitCode = 2;
        break;
      }
      case 'list-databases': {
        for (const [key, c] of Object.entries(clusters)) console.log(key, await c.listDatabases(cfg.prefix));
        break;
      }
      case 'refresh-metrics': {
        const full = process.argv.includes('--full');
        const r = await refreshPlatformMetrics(topo, { full });
        console.log('metrics refresh:', { skipped: r.skipped, reason: r.reason, processed: r.processed, succeeded: r.succeeded, durationMs: r.durationMs });
        if (r.unavailableVerticals.length) {
          console.error('UNREADABLE HUBS:', r.unavailableVerticals.join(', '));
          process.exitCode = 2;
        }
        if (r.failed.length) {
          console.error('FAILED:');
          console.table(r.failed);
          process.exitCode = 2;
        }
        break;
      }
      default:
        console.log('commands: bootstrap | migrate-all | create-admin | ensure-admin | ensure-tenant | list-databases | backup | verify-backup | refresh-metrics');
        process.exitCode = 1;
    }
  } finally {
    await topo.close();
  }
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });

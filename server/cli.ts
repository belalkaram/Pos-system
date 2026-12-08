// Operations CLI.
//   npm run platform -- bootstrap
//   npm run platform -- migrate-all
//   npm run platform -- create-admin --email a@b.c --name "Name"      (password from PLATFORM_ADMIN_PASSWORD, never argv)
//   npm run platform -- list-databases
import { loadConfig } from './config';
import { Topology } from './db/topology';
import { bootstrapPlatform, createPlatformAdmin, migrateAllTenants } from './platform/bootstrap';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const cmd = process.argv[2];
  const cfg = loadConfig();
  const topo = new Topology({ clusters: cfg.clusters, prefix: cfg.prefix });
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
      case 'list-databases': {
        for (const [key, c] of Object.entries(cfg.clusters)) console.log(key, await c.listDatabases(cfg.prefix));
        break;
      }
      default:
        console.log('commands: bootstrap | migrate-all | create-admin | list-databases');
        process.exitCode = 1;
    }
  } finally {
    await topo.close();
  }
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });

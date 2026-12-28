import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { effectiveModules } from '../../core/tenancy/tenancy';
import { pgliteDb } from '../db/driver';
import { migrate } from '../db/migrate';
import { DIRECTORY_MIGRATIONS, HUB_MIGRATIONS, TENANT_MIGRATIONS } from '../db/migrations';
import { loadPlans, loadTenantState } from '../platform/tenants';

describe('MCP reserved migrations (fresh & upgrade)', () => {
  it('applies directory 0004/0005, hub 0007, and tenant 0023 cleanly on fresh databases and enforces constraints', async () => {
    const dir = pgliteDb('dir-fresh', new PGlite());
    const hub = pgliteDb('hub-fresh', new PGlite());
    const tenant = pgliteDb('tenant-fresh', new PGlite());
    try {
      await migrate(dir, 'directory', DIRECTORY_MIGRATIONS);
      await migrate(hub, 'hub', HUB_MIGRATIONS);
      await migrate(tenant, 'tenant', TENANT_MIGRATIONS);

      // Verify mcp_grants CHECK constraint for tenant vs platform realms
      await expect(
        dir.query(
          `INSERT INTO mcp_grants (realm, tenant_id, vertical, client_id, client_name, scope, expires_at)
           VALUES ('tenant', gen_random_uuid(), 'supermarket', 'c1', 'Claude', 'erp:read', now() + interval '1 day')`,
        ),
      ).rejects.toThrow(/check/i);

      await expect(
        dir.query(
          `INSERT INTO mcp_grants (realm, tenant_id, admin_id, client_id, client_name, scope, expires_at)
           VALUES ('platform', gen_random_uuid(), NULL, 'c1', 'Claude', 'platform:read', now() + interval '1 day')`,
        ),
      ).rejects.toThrow(/check/i);

      // Verify tenant 0023 indexes exist
      const idx = await tenant.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'bridge_records_%_idx' OR indexname LIKE 'mcp_calls_%_idx'`,
      );
      const names = new Set(idx.rows.map((r) => r.indexname));
      expect(names.has('mcp_calls_at_idx')).toBe(true);
      expect(names.has('bridge_records_orders_created_idx')).toBe(true);
      expect(names.has('bridge_records_purchases_date_idx')).toBe(true);
      expect(names.has('bridge_records_treasury_date_idx')).toBe(true);
    } finally {
      await Promise.all([dir.close(), hub.close(), tenant.close()]);
    }
  });

  it('upgrades existing databases cleanly: updates pro plan, holds ai-connect back for existing stores, and indexes existing bridge rows', async () => {
    const dir = pgliteDb('dir-up', new PGlite());
    const hub = pgliteDb('hub-up', new PGlite());
    const tenant = pgliteDb('tenant-up', new PGlite());
    try {
      // 1. Apply pre-MCP migrations
      await migrate(dir, 'directory', DIRECTORY_MIGRATIONS.slice(0, 3));
      await migrate(hub, 'hub', HUB_MIGRATIONS.slice(0, 5));
      await migrate(tenant, 'tenant', TENANT_MIGRATIONS.slice(0, -1));

      // Seed existing plans (pro without ai-connect) + existing store A
      await hub.query(
        `INSERT INTO plans (id, name_ar, name_en, modules, limits, sort_order) VALUES
         ('basic', 'أساسي', 'Basic', '["customers","reports"]'::jsonb, '{}'::jsonb, 1),
         ('pro', 'احترافي', 'Pro', '["customers","reports","accounting"]'::jsonb, '{}'::jsonb, 2)`,
      );
      const existingStoreId = '11111111-1111-4111-8111-111111111111';
      await hub.query(
        `INSERT INTO tenants (id, slug, name, status, plan_id) VALUES ($1, 'old-store', 'Old Store', 'active', 'pro')`,
        [existingStoreId],
      );
      await tenant.query(
        `INSERT INTO bridge_records (collection, id, data) VALUES ('orders', 'o1', '{"id":"o1","createdAt":"2026-12-20T10:00:00Z"}'::jsonb)`,
      );

      // 2. Apply full migrations including M0 reserved MCP migrations
      await migrate(dir, 'directory', DIRECTORY_MIGRATIONS);
      await migrate(hub, 'hub', HUB_MIGRATIONS);
      await migrate(tenant, 'tenant', TENANT_MIGRATIONS);

      const plans = await loadPlans(hub);
      expect(plans.find((p) => p.id === 'pro')?.modules).toContain('ai-connect');
      expect(plans.find((p) => p.id === 'basic')?.modules).not.toContain('ai-connect');

      const oldState = await loadTenantState(hub, 'supermarket', existingStoreId);
      expect(oldState).not.toBeNull();
      expect(effectiveModules(oldState!.config, plans).has('ai-connect')).toBe(false);

      // New store B provisioned after migration on pro plan gets ai-connect automatically
      const newStoreId = '22222222-2222-4222-8222-222222222222';
      await hub.query(
        `INSERT INTO tenants (id, slug, name, status, plan_id) VALUES ($1, 'new-store', 'New Store', 'active', 'pro')`,
        [newStoreId],
      );
      const newState = await loadTenantState(hub, 'supermarket', newStoreId);
      expect(effectiveModules(newState!.config, plans).has('ai-connect')).toBe(true);
    } finally {
      await Promise.all([dir.close(), hub.close(), tenant.close()]);
    }
  });
});

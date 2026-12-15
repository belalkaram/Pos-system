import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { findHubForPath, buildHubs, resolveHubTabsForPath } from '../core/modules/hubs';
import { canAccessPath } from '../core/modules/navigation';
import { compilePermissions } from '../core/permissions/engine';
import { ROLE_TEMPLATES } from '../core/roles/templates';
import { effectiveModules } from '../core/tenancy/tenancy';

describe('H3-d: Legacy routes redirected to modern screens', () => {
  it('resolves /warehouses, /treasury, and /settings to their owning hubs', () => {
    const ownerCtx = {
      permissions: compilePermissions([ROLE_TEMPLATES.owner]),
      modules: effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'enterprise', status: 'active' }),
    };
    const hubs = buildHubs(ownerCtx, { isWeb: true });

    expect(findHubForPath('/warehouses', hubs)?.id).toBe('inventory');
    expect(findHubForPath('/treasury', hubs)?.id).toBe('treasury');
    expect(findHubForPath('/settings', hubs)?.id).toBe('settings');

    expect(canAccessPath(ownerCtx, '/warehouses')).toBe(true);
    expect(canAccessPath(ownerCtx, '/treasury')).toBe(true);
    expect(canAccessPath(ownerCtx, '/settings')).toBe(true);
  });

  it('removes legacy Warehouses.tsx, Treasury.tsx, and Settings.tsx and avoids localStorage.clear in Settings/', () => {
    const root = process.cwd();
    expect(fs.existsSync(path.join(root, 'pages/Warehouses.tsx'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'pages/Treasury.tsx'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'pages/Settings.tsx'))).toBe(false);

    const settingsDir = path.join(root, 'pages/Settings');
    for (const file of fs.readdirSync(settingsDir)) {
      if (!file.endsWith('.tsx') && !file.endsWith('.ts')) continue;
      const content = fs.readFileSync(path.join(settingsDir, file), 'utf8');
      expect(content.includes('localStorage.clear('), `Found localStorage.clear in ${file}`).toBe(false);
    }
  });

  it('R5-6: shows active المخازن tab in inventory hub on /warehouses for inventory_manager without branches permission', () => {
    const enterpriseModules = effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'enterprise', status: 'active' });
    const invCtx = {
      permissions: compilePermissions([ROLE_TEMPLATES.inventory_manager]),
      modules: enterpriseModules,
    };
    const invHub = buildHubs(invCtx, { isWeb: true }).find((h) => h.id === 'inventory')!;
    expect(invHub).toBeDefined();
    expect(canAccessPath(invCtx, '/warehouses')).toBe(true);

    const onWarehouses = resolveHubTabsForPath(invHub, '/warehouses');
    const whTab = onWarehouses.find((t) => t.path === '/warehouses');
    expect(whTab).toBeDefined();
    expect(whTab?.labelAr).toBe('المخازن');

    const onBalances = resolveHubTabsForPath(invHub, '/inventory/balances');
    expect(onBalances.some((t) => t.path === '/warehouses')).toBe(false);

    const ownerCtx = {
      permissions: compilePermissions([ROLE_TEMPLATES.owner]),
      modules: enterpriseModules,
    };
    const ownerInvHub = buildHubs(ownerCtx, { isWeb: true }).find((h) => h.id === 'inventory')!;
    const ownerOnWarehouses = resolveHubTabsForPath(ownerInvHub, '/warehouses');
    expect(ownerOnWarehouses.some((t) => t.path === '/warehouses')).toBe(false);
    expect(ownerOnWarehouses.some((t) => t.coveredPageIds.includes('basic-data.branches'))).toBe(true);
  });
});

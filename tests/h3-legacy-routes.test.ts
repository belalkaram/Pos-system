import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { findHubForPath, buildHubs } from '../core/modules/hubs';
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
});

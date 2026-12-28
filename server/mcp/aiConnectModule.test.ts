import { describe, expect, it } from 'vitest';
import { buildHubs } from '../../core/modules/hubs';
import { canAccessPath, type AccessContext } from '../../core/modules/navigation';
import { compilePermissions } from '../../core/permissions/engine';
import { ROLE_TEMPLATES } from '../../core/roles/templates';
import { effectiveModules } from '../../core/tenancy/tenancy';
import { permissionCatalog } from '../tenant/admin';

function makeOwnerCtx(overrides: Partial<AccessContext> = {}): AccessContext {
  return {
    permissions: compilePermissions([ROLE_TEMPLATES.owner]),
    modules: effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'pro', status: 'active' }),
    ...overrides,
  };
}

describe('ai-connect module, ownerOnly, and permissionCatalog', () => {
  it('denies /settings/ai-connect when isOwner is undefined or false even with superuser role', () => {
    expect(canAccessPath(makeOwnerCtx(), '/settings/ai-connect')).toBe(false);
    expect(canAccessPath(makeOwnerCtx({ isOwner: false }), '/settings/ai-connect')).toBe(false);
  });

  it('allows /settings/ai-connect when isOwner is true and module + page are enabled, and denies when disabled', () => {
    expect(canAccessPath(makeOwnerCtx({ isOwner: true }), '/settings/ai-connect')).toBe(true);

    const noModule = makeOwnerCtx({
      isOwner: true,
      modules: effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'basic', status: 'active' }),
    });
    expect(canAccessPath(noModule, '/settings/ai-connect')).toBe(false);

    const pageDisabled = makeOwnerCtx({
      isOwner: true,
      disabledPages: new Set(['settings.ai-connect']),
    });
    expect(canAccessPath(pageDisabled, '/settings/ai-connect')).toBe(false);
  });

  it('hides settings.ai-connect on desktop or non-owner and shows it on web for owner', () => {
    const ownerWeb = buildHubs(makeOwnerCtx({ isOwner: true }), { isWeb: true }).find((h) => h.id === 'settings')!;
    expect(ownerWeb.tabs.some((t) => t.pageId === 'settings.ai-connect')).toBe(true);

    const ownerDesktop = buildHubs(makeOwnerCtx({ isOwner: true }), { isWeb: false }).find((h) => h.id === 'settings')!;
    expect(ownerDesktop.tabs.some((t) => t.pageId === 'settings.ai-connect')).toBe(false);

    const nonOwnerWeb = buildHubs(makeOwnerCtx({ isOwner: false }), { isWeb: true }).find((h) => h.id === 'settings')!;
    expect(nonOwnerWeb.tabs.some((t) => t.pageId === 'settings.ai-connect')).toBe(false);
  });

  it('excludes ai_connect from permissionCatalog so it cannot be granted to staff roles', () => {
    const fakePrincipal = {
      permissions: compilePermissions([ROLE_TEMPLATES.owner]),
      tenant: {
        modules: effectiveModules({ id: 't1', vertical: 'supermarket', planId: 'pro', status: 'active' }),
        features: { disabledResources: new Set<string>() },
      },
    } as any;

    const catalog = permissionCatalog(fakePrincipal);
    const allResourceIds = catalog.flatMap((m) => m.resources.map((r) => r.id));
    expect(allResourceIds).not.toContain('ai_connect');
  });
});

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
// @ts-ignore CJS
import { authorize, normalizeRole, CHANNEL_POLICY } from '../security/roles';
// @ts-ignore CJS
import { stripCredentials } from '../security/sanitize';
// @ts-ignore CJS
import { installIpcGuard, isTrustedUrl } from '../security/ipc-guard';
import { canAccessPath, isRoleAllowed, ROLE_HOME, ROUTE_GROUPS, PATH_GROUPS } from '../security/routeGuard';

const cashier = { role: 'cashier' }; const admin = { role: 'admin' };

describe('IPC authorisation', () => {
  it('denies unauthenticated callers except public channels', () => {
    expect(authorize('db-read', null)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
    expect(authorize('auth-login', null).ok).toBe(true);
  });
  it('cashier cannot call admin IPC', () => {
    for (const ch of ['backup-restore', 'backup-export', 'backup-create', 'open-data-folder', 'auth-set-user-password', 'auth-set-admin-credentials']) {
      expect(authorize(ch, cashier)).toEqual({ ok: false, code: 'FORBIDDEN' });
      expect(authorize(ch, admin).ok).toBe(true);
    }
    expect(authorize('db-write', cashier).ok).toBe(true);
  });
  it('unknown channels are denied, prefixed new channels follow prefix rules', () => {
    expect(authorize('evil', admin).ok).toBe(false);
    expect(authorize('db-save-order', cashier).ok).toBe(true);
    expect(authorize('backup-whatever', cashier).ok).toBe(false);
  });
  it('maps Arabic and unknown roles', () => {
    expect(normalizeRole('محاسب')).toBe('accountant');
    expect(normalizeRole('Admin')).toBe('admin');
    expect(normalizeRole('hacker')).toBe('cashier');
  });
  it('preload whitelist regex covers every policy channel', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
    const m = src.match(/ALLOWED_CHANNEL\s*=\s*(\/.+\/)\s*;/);
    expect(m).toBeTruthy();
    const re = new RegExp((m as RegExpMatchArray)[1].slice(1, -1));
    for (const ch of Object.keys(CHANNEL_POLICY)) expect(re.test(ch)).toBe(true);
    expect(re.test('shell-exec')).toBe(false);
  });
});

describe('ipc guard', () => {
  function setup(session: any) {
    const handlers: Record<string, Function> = {};
    const ipcMain: any = { handle: (c: string, h: Function) => { handlers[c] = h; } };
    installIpcGuard(ipcMain, { getSession: () => session, isDev: false });
    return { ipcMain, handlers };
  }
  const ev = { sender: {}, senderFrame: { url: 'file:///app/dist/index.html' } };
  it('blocks forbidden roles and untrusted senders, strips credentials', async () => {
    const { ipcMain, handlers } = setup({ role: 'cashier' });
    ipcMain.handle('backup-restore', async () => 'secret');
    await expect(handlers['backup-restore'](ev)).rejects.toThrow('FORBIDDEN');
    ipcMain.handle('db-read', async () => ({ employees: [{ id: 1, password: '123456' }], settings: { adminPassword: 'x' } }));
    const out = await handlers['db-read'](ev);
    expect(out.employees[0].password).toBe('');
    expect(out.settings.adminPassword).toBe('');
    await expect(handlers['db-read']({ sender: {}, senderFrame: { url: 'https://evil.com/' } })).rejects.toThrow('FORBIDDEN');
  });
  it('trusted urls', () => {
    expect(isTrustedUrl('http://localhost:3000/', true)).toBe(true);
    expect(isTrustedUrl('http://localhost:3000/', false)).toBe(false);
  });
  it('stripCredentials blanks passwords', () => {
    expect(stripCredentials({ employees: [{ password: 'a', passwordEncrypted: 'b', nameAr: 'x' }] }).employees[0]).toEqual({ password: '', passwordEncrypted: '', nameAr: 'x' });
  });
});

describe('route guard', () => {
  it('cashier cannot reach settings, employees, accounting, super-admin', () => {
    for (const p of ['/settings', '/settings/users', '/employees', '/hr/payroll', '/accounting/journal', '/super-admin', '/super-admin/tenants', '/reports']) {
      expect(canAccessPath('cashier', p)).toBe(false);
    }
    expect(canAccessPath('cashier', '/pos')).toBe(true);
  });
  it('super-admin is admin only', () => {
    expect(canAccessPath('admin', '/super-admin')).toBe(true);
    expect(canAccessPath('manager', '/super-admin')).toBe(false);
  });
  it('manager can access dashboard, pos, and invoices, but not settings, accounting, or hr', () => {
    for (const p of ['/', '/pos', '/pos/shifts', '/invoices/sales', '/invoices/purchases']) {
      expect(canAccessPath('manager', p), p).toBe(true);
    }
    for (const p of ['/settings', '/accounting/journal', '/hr/employees', '/super-admin']) {
      expect(canAccessPath('manager', p), p).toBe(false);
    }
  });
  it('no role means no access', () => {
    expect(canAccessPath(null, '/pos')).toBe(false);
    expect(isRoleAllowed(undefined, ['admin'])).toBe(false);
  });
  it('every role home page is accessible to that role (no redirect loop)', () => {
    for (const [role, home] of Object.entries(ROLE_HOME)) expect(canAccessPath(role as any, home)).toBe(true);
  });
  it('path table references existing groups', () => {
    for (const [, g] of PATH_GROUPS) expect(ROUTE_GROUPS[g]).toBeDefined();
  });
});

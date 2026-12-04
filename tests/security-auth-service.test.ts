import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
// @ts-ignore CJS
import { createAuthService } from '../security/auth-service';
// @ts-ignore CJS
import { createLockout } from '../security/lockout';

let dir: string; let legacy: any;
const make = () => createAuthService({ storePath: path.join(dir, 'auth.json'), loadLegacy: () => legacy, lockout: createLockout({ maxAttempts: 3 }) });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
  legacy = { settings: { adminUsername: 'admin', adminPassword: '123456', restaurantNameAr: 'مطعم' }, employees: [] };
});

describe('auth service', () => {
  it('forces setup when only the default 123456 admin exists; default never logs in', async () => {
    const a = make();
    expect(await a.login({ username: 'admin', password: '123456' })).toMatchObject({ ok: false, code: 'SETUP_REQUIRED' });
    expect((await a.setup({ username: 'admin', password: '123456' })).ok).toBe(false);
    const r = await a.setup({ username: 'admin', password: 'Strong-Pass-1' });
    expect(r.ok).toBe(true);
    expect(a.getSession().role).toBe('admin');
    expect((await a.setup({ username: 'x', password: 'Another-Pass-2' })).code).toBe('ALREADY_SETUP');
  });

  it('stores only hashes on disk', async () => {
    const a = make();
    await a.setup({ username: 'admin', password: 'Strong-Pass-1' });
    const raw = fs.readFileSync(path.join(dir, 'auth.json'), 'utf8');
    expect(raw).not.toContain('Strong-Pass-1');
    expect(raw).toContain('scrypt$');
  });

  it('migrates legacy plaintext employee passwords and flags weak ones', async () => {
    legacy.employees = [{ id: '1', username: 'Mohamed', password: '123456', role: 'كاشير', nameAr: 'محمد', status: 'active' }];
    const a = make();
    await a.setup({ username: 'admin', password: 'Strong-Pass-1' });
    a.logout();
    const r = await a.login({ username: 'mohamed', password: '123456' });
    expect(r.ok).toBe(true);
    expect(r.session.role).toBe('cashier');
    expect(r.session.mustChangePassword).toBe(true);
    expect(r.session.employee.password).toBe('');
    expect(fs.readFileSync(path.join(dir, 'auth.json'), 'utf8')).not.toMatch(/"123456"/);
  });

  it('migrates a custom legacy admin password', async () => {
    legacy.settings.adminPassword = 'My-Old-Custom-Pass';
    const a = make();
    expect(a.needsSetup()).toBe(true);
    await a.migrateLegacy();
    expect(a.needsSetup()).toBe(false);
    expect((await a.login({ username: 'admin', password: 'My-Old-Custom-Pass' })).ok).toBe(true);
  });

  it('locks out after repeated failures even for the right password', async () => {
    const a = make();
    await a.setup({ username: 'admin', password: 'Strong-Pass-1' });
    a.logout();
    for (let i = 0; i < 2; i++) expect((await a.login({ username: 'admin', password: 'bad' })).code).toBe('INVALID');
    expect((await a.login({ username: 'admin', password: 'bad' })).code).toBe('LOCKED');
    expect((await a.login({ username: 'admin', password: 'Strong-Pass-1' })).code).toBe('LOCKED');
    expect(a.getSession()).toBeNull();
  });

  it('deleted/inactive employees cannot log in; admin can set and rename users', async () => {
    const a = make();
    await a.setup({ username: 'admin', password: 'Strong-Pass-1' });
    legacy.employees = [{ id: '2', username: 'sara', role: 'manager', nameAr: 'سارة', status: 'active' }];
    expect((await a.setUserPassword({ username: 'sara', password: 'weak' })).ok).toBe(false);
    expect((await a.setUserPassword({ username: 'sara', password: 'Sara-Pass-77' })).ok).toBe(true);
    a.renameUser({ from: 'sara', to: 'sara2' });
    legacy.employees[0].username = 'sara2';
    a.logout();
    expect((await a.login({ username: 'sara2', password: 'Sara-Pass-77' })).session.role).toBe('manager');
    legacy.employees = [];
    expect((await a.login({ username: 'sara2', password: 'Sara-Pass-77' })).ok).toBe(false);
  });

  it('changePassword requires the old password', async () => {
    const a = make();
    await a.setup({ username: 'admin', password: 'Strong-Pass-1' });
    expect((await a.changePassword({ oldPassword: 'nope', newPassword: 'Newer-Pass-2' })).ok).toBe(false);
    expect((await a.changePassword({ oldPassword: 'Strong-Pass-1', newPassword: 'Newer-Pass-2' })).ok).toBe(true);
    a.logout();
    expect((await a.login({ username: 'admin', password: 'Newer-Pass-2' })).ok).toBe(true);
  });
});

// Two-step sign-in for platform admins, end to end over HTTP (PGlite, and real Postgres when TEST_PG_ADMIN_URL is set).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { codeAt, stepOf } from './totp';

const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `t${Date.now().toString(36)}_` } });

const EMAIL = 'tfa@platform.test';
const PW = 'Tfa-Pass-2026-x';
const nowCode = (secret: string, ahead = 0) => codeAt(secret, stepOf(Date.now()) + ahead);
/** a 6-digit code that is valid at no step near now */
function wrongCode(secret: string) {
  const s = stepOf(Date.now());
  const bad = new Set([s - 2, s - 1, s, s + 1, s + 2].map((x) => codeAt(secret, x)));
  let n = 0;
  while (bad.has(String(n).padStart(6, '0'))) n++;
  return String(n).padStart(6, '0');
}

for (const backend of backends) {
  describe(`platform admin two-step sign-in on ${backend.name}`, () => {
    let h: Harness;
    let root: Client;
    let tfaId: string;
    const login = async (body: Record<string, unknown>) => {
      const c = h.client();
      return { c, r: await c.request('POST', '/api/platform/auth/login', body) };
    };

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      root = (await login({ email: ADMIN.email, password: ADMIN.password })).c;
      const add = await root.request('POST', '/api/platform/admins', { email: EMAIL, name: 'مشرف بخطوتين', password: PW });
      expect(add.status, JSON.stringify(add.body)).toBe(201);
      tfaId = add.body.data.id;
    }, 120_000);
    afterAll(async () => { await h?.close(); }, 120_000);

    it('setup -> enable -> sign-in needs the code; codes and recovery codes work once; secrets are not stored in clear', async () => {
      const { c: a } = await login({ email: EMAIL, password: PW });
      expect((await a.request('GET', '/api/platform/me/2fa')).body.data).toEqual({ enabled: false, recoveryCodesLeft: 0 });

      // enabling needs a started setup and a right code
      expect((await a.request('POST', '/api/platform/me/2fa/enable', { code: '123456' })).status).toBe(409);
      const setup = (await a.request('POST', '/api/platform/me/2fa/setup')).body.data;
      expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(setup.otpauthUrl).toContain(`secret=${setup.secret}`);
      expect(setup.otpauthUrl).toContain(encodeURIComponent(EMAIL));
      expect((await a.request('POST', '/api/platform/me/2fa/enable', { code: wrongCode(setup.secret) })).status).toBe(422);
      const en = await a.request('POST', '/api/platform/me/2fa/enable', { code: nowCode(setup.secret) });
      expect(en.status, JSON.stringify(en.body)).toBe(200);
      const recovery: string[] = en.body.data.recoveryCodes;
      expect(recovery).toHaveLength(10);
      // this session continues (fresh token); a second setup is refused while enabled
      expect((await a.request('GET', '/api/platform/me/2fa')).body.data).toEqual({ enabled: true, recoveryCodesLeft: 10 });
      expect((await a.request('POST', '/api/platform/me/2fa/setup')).status).toBe(409);

      const { rows } = await h.topo.directory().query<any>('SELECT totp_secret, totp_pending, recovery_codes FROM platform_admins WHERE id = $1', [tfaId]);
      expect(rows[0].totp_pending).toBeNull();
      expect(String(rows[0].totp_secret)).not.toContain(setup.secret);
      expect(JSON.stringify(rows[0].recovery_codes)).not.toContain(recovery[0]);

      // password alone is not enough; a wrong password never reveals that a code would be asked
      expect((await login({ email: EMAIL, password: PW })).r.body.error.code).toBe('TOTP_REQUIRED');
      expect((await login({ email: EMAIL, password: 'Wrong-Pass-2026' })).r.body.error.code).not.toBe('TOTP_REQUIRED');
      expect((await login({ email: EMAIL, password: PW, code: wrongCode(setup.secret) })).r.body.error.code).toBe('TOTP_INVALID');
      expect((await login({ email: 'x', password: 'y', code: nowCode(setup.secret, 1) })).r.status).toBe(401);

      const code = nowCode(setup.secret, 1);
      const ok = await login({ email: EMAIL, password: PW, code });
      expect(ok.r.status, JSON.stringify(ok.r.body)).toBe(200);
      expect((await ok.c.request('GET', '/api/platform/tenants')).status).toBe(200);
      // the same code again is a replay
      expect((await login({ email: EMAIL, password: PW, code })).r.body.error.code).toBe('TOTP_INVALID');

      // a recovery code works once (any case / spacing)
      expect((await login({ email: EMAIL, password: PW, code: ` ${recovery[0].toUpperCase()} ` })).r.status).toBe(200);
      expect((await login({ email: EMAIL, password: PW, code: recovery[0] })).r.body.error.code).toBe('TOTP_INVALID');
      expect((await a.request('GET', '/api/platform/me/2fa')).body.data.recoveryCodesLeft).toBe(9);

      const list = (await root.request('GET', '/api/platform/admins')).body.data;
      expect(list.find((x: any) => x.id === tfaId).twoFactor).toBe(true);
      expect(list.find((x: any) => x.email === ADMIN.email).twoFactor).toBe(false);

      // turning it off needs the password and a code
      expect((await a.request('POST', '/api/platform/me/2fa/disable', { password: 'Wrong-Pass-2026', code: recovery[1] })).status).toBe(422);
      expect((await a.request('POST', '/api/platform/me/2fa/disable', { password: PW, code: wrongCode(setup.secret) })).status).toBe(422);
      expect((await a.request('POST', '/api/platform/me/2fa/disable', { password: PW, code: recovery[1] })).status).toBe(200);
      expect((await login({ email: EMAIL, password: PW })).r.status).toBe(200);

      const audit = (await root.request('GET', '/api/platform/audit?limit=50')).body;
      const actions = (audit.data ?? audit).map((x: any) => x.action);
      expect(actions).toEqual(expect.arrayContaining(['admin.2fa_enabled', 'admin.2fa_disabled']));
    }, 120_000);

    it('another admin resets it for a lost phone: sessions end, password alone works again; never for yourself', async () => {
      const { c: a } = await login({ email: EMAIL, password: PW });
      const setup = (await a.request('POST', '/api/platform/me/2fa/setup')).body.data;
      expect((await a.request('POST', '/api/platform/me/2fa/enable', { code: nowCode(setup.secret) })).status).toBe(200);
      expect((await a.request('POST', `/api/platform/admins/${tfaId}/reset-2fa`)).status).toBe(403);

      const r = await root.request('POST', `/api/platform/admins/${tfaId}/reset-2fa`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect((await a.request('GET', '/api/platform/tenants')).status).toBe(401);
      expect((await login({ email: EMAIL, password: PW })).r.status).toBe(200);
      expect((await root.request('POST', `/api/platform/admins/${tfaId}/reset-2fa`)).status).toBe(409);
    }, 120_000);

    it('wrong codes count toward the account lock', async () => {
      const { c: a } = await login({ email: EMAIL, password: PW });
      const setup = (await a.request('POST', '/api/platform/me/2fa/setup')).body.data;
      expect((await a.request('POST', '/api/platform/me/2fa/enable', { code: nowCode(setup.secret) })).status).toBe(200);
      const bad = wrongCode(setup.secret);
      for (let i = 0; i < 5; i++) await login({ email: EMAIL, password: PW, code: bad });
      expect((await login({ email: EMAIL, password: PW, code: nowCode(setup.secret, 1) })).r.status).toBe(423);
    }, 120_000);
  });
}

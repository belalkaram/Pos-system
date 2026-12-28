// Every main staff role opens the pages of the store: no crash, no script error and no refused request.
import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';

const password = process.env.DEMO_OWNER_PASSWORD
  ?? /^DEMO_OWNER_PASSWORD=(.+)$/m.exec(fs.readFileSync('.data/dev.env', 'utf8'))![1].trim();
const PAGES = ['', 'pos', 'pos/shifts', 'pos/tables', 'kitchen', 'invoices/sales', 'invoices/sales-returns', 'invoices/purchases',
  'inventory/balances', 'inventory/count', 'treasury/cash', 'accounting/journal', 'customers/receipts', 'reports', 'settings/users'];

for (const [store, roles] of [['demo-market', ['branch_manager', 'inventory_manager', 'accountant', 'purchasing_officer']], ['demo-restaurant', ['waiter', 'chef']]] as const) {
  test(`${store}: staff roles`, async ({ page, browser }) => {
    const headers = { origin: new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin };
    const signedIn = await page.request.post('/api/auth/login', { headers, data: { tenant: store, username: 'owner', password } });
    expect(signedIn.status()).toBe(200);
    const branch = (await (await page.request.get('/api/admin/users')).json()).data[0].branchIds[0];
    const problems = new Set<string>();
    for (const role of roles) {
      const username = `${role.slice(0, 6)}${Date.now().toString(36)}`;
      const secret = `St-${crypto.randomBytes(9).toString('base64url')}7!`;
      const made = await page.request.post('/api/admin/users', { headers, data: { username, displayName: role, password: secret, roles: [role], branchIds: [branch], mustChangePassword: false } });
      expect(made.status(), await made.text()).toBe(201);
      const ctx = await browser.newContext();
      const tab = await ctx.newPage();
      let at = 'login';
      tab.on('pageerror', (e) => problems.add(`${role} ${at}: ${e.message.slice(0, 150)}`));
      tab.on('response', (r) => { if (r.status() >= 400 && at !== 'login') problems.add(`${role} ${at}: ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
      await tab.goto('/#/login');
      const inputs = tab.locator('form input');
      await inputs.nth(2).waitFor();
      await inputs.nth(0).fill(store);
      await inputs.nth(1).fill(username);
      await inputs.nth(2).fill(secret);
      await tab.locator('form button:not([type="button"])').first().click();
      await tab.waitForURL((u) => !u.hash.includes('/login'));
      for (at of PAGES) {
        await tab.goto(`/#/${at}`);
        await tab.waitForTimeout(500);
        const text = await tab.locator('body').innerText();
        if (/حدث خطأ في هذه الصفحة/.test(text) || text.trim().length < 40) problems.add(`${role} ${at}: broken page`);
      }
      await ctx.close();
      // active users count against the plan of the demo store
      const off = await page.request.patch(`/api/admin/users/${(await made.json()).data.id}`, { headers, data: { isActive: false } });
      expect(off.status(), await off.text()).toBe(200);
    }
    expect([...problems]).toEqual([]);
  });
}

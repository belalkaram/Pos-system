// A cashier with a real till: a promotion on a table whose bill is split goes through at the right money, while the
// same session cannot sell below the catalogue. Needs `npm run dev:local`.
import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';

const password = process.env.DEMO_OWNER_PASSWORD
  ?? /^DEMO_OWNER_PASSWORD=(.+)$/m.exec(fs.readFileSync('.data/dev.env', 'utf8'))![1].trim();

test('a split table bill with a promotion is accepted from a cashier, a lowered price is not', async ({ page, browser }) => {
  const headers = { origin: new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin };
  const run = Date.now().toString(36);
  const secret = `St-${crypto.randomBytes(9).toString('base64url')}7!`;
  const owner = async (method: string, url: string, data?: unknown) => {
    const r = await page.request.fetch(url, { method, data, headers });
    expect(r.ok(), `${method} ${url}: ${r.status()} ${await r.text()}`).toBe(true);
    return r.json().catch(() => null);
  };
  await owner('POST', '/api/auth/login', { tenant: 'demo-restaurant', username: 'owner', password });
  const state = async () => (await owner('GET', '/api/bridge/state')).collections;
  const before = await state();
  const plain = before.menuItems.map((r: any) => r.data).filter((m: any) => m.available !== false && !m.variants?.length && !m.addons?.length && m.basePrice > 0);
  const items = (await owner('GET', '/api/data/items?limit=1000')).data;
  const [promoted, other] = plain;
  const tableName = `ط ${run}`;
  await owner('POST', '/api/bridge/sync', { collections: { tables: { upsert: [{ id: `t${run}`, seq: Date.now(), data: { id: `t${run}`, name: tableName, status: 'available', capacity: 4 } }] } } });
  const promo = (await owner('POST', '/api/data/promotions', { name: `عرض ${run}`, kind: 'percent', value: 25, itemId: items.find((i: any) => i.nameAr === promoted.nameAr).id, isActive: true })).data;
  const branch = (await owner('GET', '/api/admin/users')).data[0].branchIds[0];
  const user = (await owner('POST', '/api/admin/users', { username: `till${run}`, displayName: 'كاشير تجربة', password: secret, roles: ['cashier'], branchIds: [branch], mustChangePassword: false })).data;

  const ctx = await browser.newContext();
  try {
    const till = await ctx.newPage();
    await till.goto('/#/login');
    const inputs = till.locator('form input');
    await inputs.nth(2).waitFor();
    await inputs.nth(0).fill('demo-restaurant');
    await inputs.nth(1).fill(`till${run}`);
    await inputs.nth(2).fill(secret);
    await till.locator('form button:not([type="button"])').first().click();
    await till.waitForURL((u) => !u.hash.includes('/login'));
    const promos = till.waitForResponse((r) => r.url().includes('/api/pos/promotions'));
    await till.goto('/#/pos');
    await promos;
    await till.getByRole('button', { name: 'تأكيد البدء' }).click();
    await till.getByRole('button', { name: 'صالة', exact: true }).click();
    await till.getByLabel('الطاولة', { exact: true }).click();
    await till.getByRole('option', { name: tableName }).click();
    for (const m of [promoted, other]) await till.locator('.pos-tile', { hasText: m.nameAr }).first().click();
    await till.getByRole('button', { name: /إرسال للمطبخ/ }).click();

    const paid = async () => (await state()).orders.map((o: any) => o.data).filter((o: any) => o.tableId === `t${run}`);
    for (const m of [other, promoted]) { // first the item WITHOUT a promotion: it carries its share of the discount
      await till.getByRole('button', { name: 'تقسيم', exact: true }).click();
      const row = till.locator('[role="dialog"] div.flex', { hasText: m.nameAr }).filter({ has: till.getByRole('button', { name: 'الكل' }) }).last();
      await row.getByRole('button', { name: 'الكل' }).click();
      const n = (await paid()).length;
      await till.getByRole('button', { name: 'دفع نقدي' }).click();
      await expect.poll(async () => (await paid()).length).toBe(n + 1);
      await till.keyboard.press('Escape');
    }
    const orders = await paid();
    const discount = orders.reduce((n: number, o: any) => n + o.discount, 0);
    expect(orders.find((o: any) => o.items[0].id === other.id).discount).toBeGreaterThan(0);
    expect(discount).toBeGreaterThan(0);

    // same session, edited request
    const cheap = { ...orders[0], id: `x${run}`, invoiceNumber: `X-${run}`, tableId: undefined, type: 'takeaway', discount: 0, items: [{ ...orders[0].items[0], totalItemPrice: 1 }], subtotal: 0.87, serviceCharge: 0, tax: 0.13, total: 1 };
    const r = await ctx.request.post('/api/bridge/sync', { headers, data: { collections: { orders: { upsert: [{ id: cheap.id, seq: Date.now(), data: cheap }] } } } });
    expect((await r.json()).rejected.map((x: any) => x.code)).toEqual(['PRICE_NOT_ALLOWED']);
    expect((await state()).orders.some((o: any) => o.id === cheap.id)).toBe(false);
  } finally {
    await ctx.close();
    await owner('PATCH', `/api/admin/users/${user.id}`, { isActive: false });
    await owner('PATCH', `/api/data/promotions/${promo.id}`, { isActive: false, version: promo.version });
  }
});

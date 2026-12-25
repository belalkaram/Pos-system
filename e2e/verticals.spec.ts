// The new till features in a real browser: modifiers with a required choice, a delivery with a zone fee up to the
// driver settlement, a table reservation, and an expired item refused to a cashier. Needs `npm run dev:local`.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const password = process.env.DEMO_OWNER_PASSWORD
  ?? /^DEMO_OWNER_PASSWORD=(.+)$/m.exec(fs.readFileSync(path.resolve('.data/dev.env'), 'utf8'))![1].trim();
const run = Date.now().toString(36);
const staffPassword = `St-${crypto.randomBytes(9).toString('base64url')}7!`;

async function signIn(page: Page, store: string, user = 'owner', pass = password) {
  await page.goto('/#/login');
  const inputs = page.locator('form input');
  await inputs.nth(2).waitFor();
  await inputs.nth(0).fill(store);
  await inputs.nth(1).fill(user);
  await inputs.nth(2).fill(pass);
  await page.locator('form button:not([type="button"])').first().click();
  await page.waitForURL((u) => !u.hash.includes('/login'));
}
const headers = { origin: new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin };
async function call(api: APIRequestContext, method: string, url: string, data?: unknown) {
  const r = await api.fetch(url, { method, data, headers });
  expect(r.ok(), `${method} ${url}: ${r.status()} ${await r.text()}`).toBe(true);
  return r.json().catch(() => null);
}
async function openTill(page: Page) {
  await page.goto('/#/pos');
  await page.locator('.pos-tile').first().waitFor();
  const open = page.getByRole('button', { name: 'فتح وردية' });
  if (await open.count()) {
    // the window is already open for a cashier
    if (!(await page.getByRole('button', { name: 'تأكيد البدء' }).isVisible())) await open.first().click();
    await page.getByRole('button', { name: 'تأكيد البدء' }).click();
    await expect(page.getByRole('button', { name: 'تأكيد البدء' })).toBeHidden();
  }
}
async function payCash(page: Page) {
  await page.locator('.pos-keys button:has-text("بالضبط")').first().click();
  await page.locator('button.pos-pay.cash').click();
  await expect(page.locator('[role="dialog"] iframe').or(page.locator('h3:has-text("تم بنجاح!")')).first()).toBeVisible();
}

test('restaurant: modifiers, delivery, driver settlement and reservation', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page, 'demo-restaurant');
  const api = page.request;
  const state = async () => (await call(api, 'GET', '/api/bridge/state')).collections;
  const item = (await state()).menuItems.map((r: any) => r.data).find((m: any) => m.nameAr === 'كبسة دجاج');
  const group = (await call(api, 'POST', '/api/pos/modifiers/groups', {
    nameAr: `الأرز ${run}`, min: 1, max: 1, options: [{ nameAr: 'أرز أبيض', price: 0 }, { nameAr: 'أرز بسمتي', price: 4 }],
  })).data;
  await call(api, 'PUT', `/api/pos/modifiers/items/${encodeURIComponent(item.id)}`, { groupIds: [group.id] });
  await call(api, 'POST', '/api/data/delivery_zones', { name: `حي ${run}`, fee: 11.5, isActive: true });
  await call(api, 'POST', '/api/data/drivers', { name: `سائق ${run}`, phone: '0500000000', isActive: true });

  await openTill(page);
  await page.reload();
  await page.locator('.pos-tile').first().waitFor();
  await page.locator('.pos-tile', { hasText: 'كبسة دجاج' }).click();
  const add = page.getByRole('button', { name: /تأكيد الإضافة/ });
  await expect(add).toBeVisible();
  // the required choice cannot be skipped
  if (await add.isEnabled()) { await add.click(); await expect(add).toBeVisible(); }
  await page.getByRole('button', { name: /أرز بسمتي/ }).click();
  await add.click();
  await page.getByRole('button', { name: 'دليفري', exact: true }).click();
  await page.getByLabel('اسم المستلم').fill(`عميل ${run}`);
  await page.getByLabel('الجوال').fill('0555555555');
  await page.getByLabel('العنوان').fill('شارع التجربة');
  await page.getByLabel('منطقة التوصيل').click();
  await page.getByRole('option', { name: new RegExp(`حي ${run}`) }).click();
  await payCash(page);

  await expect.poll(async () => (await state()).orders?.filter((o: any) => o.data.delivery?.name === `عميل ${run}`).length).toBe(1);
  const order = (await state()).orders.find((o: any) => o.data.delivery?.name === `عميل ${run}`).data;
  expect(order.total).toBeCloseTo(item.basePrice + 4 + 11.5, 2);
  const cash = (await state()).treasury.filter((t: any) => t.data.referenceId === order.id);
  expect(cash.map((t: any) => t.data.amount)).toEqual([order.total]);

  const delivery = (await call(api, 'GET', '/api/pos/delivery')).data.find((d: any) => d.orderRef === order.id);
  expect(delivery).toMatchObject({ status: 'pending', fee: 11.5, cashDue: order.total });
  await page.goto('/#/delivery');
  await expect(page.getByText(`عميل ${run}`)).toBeVisible();
  const driver = (await call(api, 'GET', '/api/pos/delivery/options')).data.drivers.find((d: any) => d.name === `سائق ${run}`);
  await call(api, 'PATCH', `/api/pos/delivery/${delivery.id}`, { status: 'assigned', driverId: driver.id });
  await call(api, 'PATCH', `/api/pos/delivery/${delivery.id}`, { status: 'out' });
  await call(api, 'PATCH', `/api/pos/delivery/${delivery.id}`, { status: 'delivered' });
  await page.goto('/#/delivery/settlement');
  await expect(page.getByText(`سائق ${run}`).first()).toBeVisible();
  expect((await call(api, 'POST', '/api/pos/delivery/settle', { ids: [delivery.id] })).data).toEqual({ settled: 1, amount: order.total });

  const at = new Date(Date.now() + 30 * 60_000).toISOString();
  await call(api, 'POST', '/api/pos/reservations', { name: `حجز ${run}`, phone: '0500000001', guests: 4, startsAt: at, durationMinutes: 60 });
  await page.goto('/#/pos/reservations');
  await expect(page.getByText(`حجز ${run}`)).toBeVisible();
  await call(api, 'PUT', `/api/pos/modifiers/items/${encodeURIComponent(item.id)}`, { groupIds: [] });
  expect(errors).toEqual([]);
});

test('supermarket: an expired item is refused to a cashier, and an ordinary sale is saved', async ({ page, browser }) => {
  await signIn(page, 'demo-market');
  const api = page.request;
  const items = (await call(api, 'GET', '/api/data/items?limit=1000')).data;
  const [bad, good] = items;
  await call(api, 'POST', '/api/data/batches', { itemId: bad.id, batchNo: `X${run}`, expiresOn: '2026-01-01', quantity: 5 });
  const branch = (await call(api, 'GET', '/api/admin/users')).data[0].branchIds[0];
  const staff = await call(api, 'POST', '/api/admin/users', { username: `till${run}`, displayName: 'كاشير تجربة', password: staffPassword, roles: ['cashier'], branchIds: [branch], mustChangePassword: false });

  const ctx = await browser.newContext();
  try {
    const till = await ctx.newPage();
    const errors: string[] = [];
    till.on('pageerror', (e) => errors.push(e.message));
    await signIn(till, 'demo-market', `till${run}`, staffPassword);
    await openTill(till);
    await till.waitForTimeout(1500);
    await till.locator('.pos-tile', { hasText: bad.nameAr }).first().click();
    await expect(till.getByText(/منتهية الصلاحية/).first()).toBeVisible();
    await till.locator('.pos-tile', { hasText: good.nameAr }).first().click();
    await payCash(till);
    const mine = async () => (await call(ctx.request, 'GET', '/api/bridge/state')).collections;
    await expect.poll(async () => (await mine()).orders?.filter((o: any) => o.data.items.some((l: any) => l.nameAr === good.nameAr)).length ?? 0).toBeGreaterThan(0);
    expect((await mine()).treasury?.length ?? 0).toBeGreaterThan(0);
    // what a cashier may not open
    await till.goto('/#/settings/users');
    await expect(till.getByText('المستخدمون والصلاحيات')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
    // active users count against the plan of the demo store
    await call(api, 'PATCH', `/api/admin/users/${staff.data.id}`, { isActive: false });
  }
});

// Opens every page of the three verticals as the owner, on a desktop and a phone, and fails on a crash, a server
// error, a script error or content that leaves the screen. Needs `npm run dev:local`:
//   E2E_BASE_URL=http://localhost:3000 npx playwright test e2e/pages.spec.ts
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const password = process.env.DEMO_OWNER_PASSWORD
  ?? /^DEMO_OWNER_PASSWORD=(.+)$/m.exec(fs.readFileSync(path.resolve('.data/dev.env'), 'utf8'))![1].trim();
const SHOTS = process.env.E2E_SHOTS;

const app = fs.readFileSync(path.resolve('App.tsx'), 'utf8');
const ROUTES = [...new Set([...app.matchAll(/<Route (?:key=\{path\} )?path="([^"]+)"/g)].map((m) => m[1].replace(/^\//, ''))
  .concat(['delivery', 'delivery/settlement', 'delivery/drivers', 'delivery/zones'])
  .filter((r) => r && !r.includes('*') && !r.startsWith('login') && r !== 'presentation'))];

async function login(page: Page, store: string, language: 'ar' | 'en') {
  await page.addInitScript((l) => localStorage.setItem('app_language', l), language);
  await page.goto('/#/login');
  const inputs = page.locator('form input');
  await inputs.nth(2).waitFor();
  await inputs.nth(0).fill(store);
  await inputs.nth(1).fill('owner');
  await inputs.nth(2).fill(password);
  await page.locator('form button:not([type="button"])').first().click();
  await page.waitForURL((u) => !u.hash.includes('/login'));
}

/** Visible elements outside the screen that no scroll area contains. */
const outside = () => {
  const w = document.documentElement.clientWidth;
  const bad: string[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('main *, .pos-root *, #root > div *'))) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || (r.left >= -2 && r.right <= w + 2)) continue;
    let p: HTMLElement | null = el; let ok = false;
    while (p && p !== document.body) {
      const s = getComputedStyle(p);
      if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX) || s.position === 'fixed' || s.visibility === 'hidden') { ok = true; break; }
      p = p.parentElement;
    }
    if (!ok) bad.push(`${el.tagName}.${String(el.className).slice(0, 60)}`);
  }
  if (document.documentElement.scrollWidth > w + 2) bad.push(`page is ${document.documentElement.scrollWidth}px wide`);
  // the top bar hides what does not fit, so its buttons are checked on their own
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('header button'))) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.left < -2 || r.right > w + 2)) bad.push(`top bar button cut off: ${(el.textContent || el.title).slice(0, 20)}`);
  }
  return bad.slice(0, 3);
};

for (const store of ['demo-restaurant', 'demo-market', 'demo-cafe']) {
  for (const [device, width, height, language] of [['desktop', 1280, 800, 'ar'], ['phone', 375, 812, 'ar'], ['english', 1280, 800, 'en']] as const) {
    test(`${store} ${device}`, async ({ page }) => {
      test.setTimeout(600_000);
      await page.setViewportSize({ width, height });
      const problems: string[] = [];
      let route = 'login';
      page.on('pageerror', (e) => problems.push(`${route}: script error ${e.message.slice(0, 200)}`));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`${route}: console ${m.text().slice(0, 200)}`); });
      page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && route !== 'login') problems.push(`${route}: ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
      await login(page, store, language);
      for (route of ROUTES) {
        await page.goto(`/#/${route}`);
        await page.waitForTimeout(250);
        await page.waitForFunction(() => !document.querySelector('.animate-spin'), undefined, { timeout: 5_000 }).catch(() => problems.push(`${route}: still loading after 5 s`));
        await page.waitForTimeout(250);
        const text = await page.locator('body').innerText();
        if (text.trim().length < 40) problems.push(`${route}: blank page`);
        if (/حدث خطأ في هذه الصفحة|An error occurred on this page/i.test(text)) problems.push(`${route}: error screen`);
        for (const o of await page.evaluate(outside)) problems.push(`${route}: outside the screen: ${o}`);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, store, device, `${route.replace(/\//g, '_')}.jpg`), type: 'jpeg', quality: 45 });
      }
      expect([...new Set(problems)]).toEqual([]);
    });
  }
}

import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

function readDevOwnerPassword(): string {
  if (process.env.DEMO_OWNER_PASSWORD) return process.env.DEMO_OWNER_PASSWORD;
  const envPath = path.resolve(process.cwd(), '.data/dev.env');
  const raw = fs.readFileSync(envPath, 'utf8');
  const match = raw.match(/^DEMO_OWNER_PASSWORD=(.+)$/m);
  if (!match) throw new Error('DEMO_OWNER_PASSWORD not found in .data/dev.env');
  return match[1].trim();
}

const STORE_SLUG = 'demo-restaurant';
const USERNAME = 'owner';
const PASSWORD = readDevOwnerPassword();

async function loginToPos(page: Page) {
  await page.goto('/#/login');
  await page.locator('input[placeholder*="demo"], input[name="store"], input').nth(0).waitFor({ state: 'visible' });

  // Fill store, username, password by labels/placeholders
  const inputs = page.locator('form input');
  const count = await inputs.count();
  // Login form in web mode: Store (0), Username (1), Password (2)
  if (count >= 3) {
    await inputs.nth(0).fill(STORE_SLUG);
    await inputs.nth(1).fill(USERNAME);
    await inputs.nth(2).fill(PASSWORD);
  } else {
    throw new Error(`Unexpected login input count: ${count}`);
  }
  await page.locator('form button:not([type="button"])').first().click();
  await page.waitForURL((url) => !url.hash.includes('/login'), { timeout: 20_000 });
  await page.goto('/#/pos');
  await page.locator('.pos-tile').first().waitFor({ state: 'visible', timeout: 20_000 });
}

async function ensureShiftOpen(page: Page) {
  const openShiftBtn = page.locator('button.pos-pill.is-on:has-text("فتح وردية"), button.pos-pill.is-on:has-text("Open Shift")');
  if ((await openShiftBtn.count()) > 0) {
    await openShiftBtn.first().click();
    const confirmBtn = page.locator('button:has-text("تأكيد البدء"), button:has-text("Confirm Start")');
    await confirmBtn.waitFor({ state: 'visible' });
    await confirmBtn.click();
    await page.locator('button:has-text("تأكيد البدء"), button:has-text("Confirm Start")').waitFor({ state: 'hidden' });
  }
}

async function completeCashSale(page: Page): Promise<{ modalInvoiceText: string; receiptInvoiceText: string }> {
  await page.locator('.pos-tile').first().click();
  // If customization modal opens, confirm add
  const confirmAdd = page.locator('button:has-text("تأكيد الإضافة"), button:has-text("Confirm Add")');
  if (await confirmAdd.isVisible({ timeout: 400 }).catch(() => false)) {
    await confirmAdd.click();
  }
  await page.locator('.pos-keys button:has-text("بالضبط"), .pos-keys button:has-text("Exact")').first().click();
  await page.locator('button.pos-pay.cash').click();

  const viewerDialog = page.locator('[role="dialog"]').filter({ has: page.locator('iframe') }).first();
  const successHeading = page.locator('h3:has-text("تم بنجاح!"), h3:has-text("Success!")');

  await Promise.race([
    viewerDialog.waitFor({ state: 'visible', timeout: 15_000 }),
    successHeading.waitFor({ state: 'visible', timeout: 15_000 }),
  ]);

  let printedInViewer = '';
  let modalInvoiceText = '';

  if (await viewerDialog.isVisible().catch(() => false)) {
    const iframeLoc = viewerDialog.frameLocator('iframe').first();
    printedInViewer = await iframeLoc.locator('body').evaluate((body) => {
      const spans = Array.from(body.querySelectorAll('span, td, p, div'));
      for (let i = 0; i < spans.length; i++) {
        const txt = (spans[i].textContent || '').trim();
        if (/^رقم الفاتورة:?$|^Invoice #:?$/.test(txt) && spans[i + 1]) {
          return (spans[i + 1].textContent || '').trim();
        }
      }
      return '';
    }).catch(() => '');
    const viewerClose = viewerDialog.getByRole('button', { name: /إغلاق|Close/ }).first();
    await viewerClose.click();
    await viewerDialog.waitFor({ state: 'hidden' });
  }

  // Hidden print ReceiptTemplate contains the exact invoice number rendered for print
  const receiptTplText = await page.evaluate(() => {
    const tpl = document.querySelector('.receipt-template');
    if (!tpl) return '';
    const spans = Array.from(tpl.querySelectorAll('span'));
    const idx = spans.findIndex((s) => /رقم الفاتورة|Invoice #/.test(s.textContent || ''));
    return idx >= 0 && spans[idx + 1] ? (spans[idx + 1].textContent || '').trim() : '';
  });

  if (await successHeading.isVisible().catch(() => false)) {
    const modalInvoiceSpan = successHeading.locator('..').locator('p span');
    modalInvoiceText = (await modalInvoiceSpan.innerText()).trim();
    await page.locator('button:has-text("جديد"), button:has-text("New")').click();
    await successHeading.waitFor({ state: 'hidden' });
  }

  const receiptInvoiceText = printedInViewer || receiptTplText;
  return { modalInvoiceText: modalInvoiceText || receiptInvoiceText, receiptInvoiceText };
}

async function fetchServerSnapshot(page: Page) {
  return page.evaluate(async () => {
    const [stateRes, kvRes] = await Promise.all([
      fetch('/api/bridge/state', { credentials: 'include' }),
      fetch('/api/bridge/kv', { credentials: 'include' }),
    ]);
    const state = await stateRes.json();
    const kv = await kvRes.json();
    const orders: any[] = state.collections?.orders?.map((r: any) => r.data) ?? [];
    const inventory: any[] = state.collections?.inventory?.map((r: any) => r.data) ?? [];
    const activeShift = state.values?.activeShift ?? null;
    let journalEntries: any[] = [];
    try {
      journalEntries = JSON.parse((kv.data ?? kv).journal_entries || '[]');
    } catch {
      journalEntries = [];
    }
    return { orders, inventory, activeShift, journalEntries };
  });
}

test.describe('J1 + J2 + Round 5 E2E Integrity (Edge + Postgres)', () => {
  test('10 concurrent sales from 2 devices + 20 offline sales surviving reload & context reopen', async ({ browser }) => {
    const ctxA: BrowserContext = await browser.newContext();
    const ctxB: BrowserContext = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await loginToPos(pageA);
      await ensureShiftOpen(pageA);
      await loginToPos(pageB);
      // Reload B so both share any opened shift if needed
      await pageB.reload();
      await pageB.locator('.pos-tile').first().waitFor({ state: 'visible' });

      const before = await fetchServerSnapshot(pageA);
      const beforeOrderIds = new Set(before.orders.map((o: any) => o.id));
      const beforeInvCount = before.orders.length;
      const beforeJournalCount = before.journalEntries.length;

      // 1. 10 concurrent sales (5 on Device A, 5 on Device B)
      const [salesA, salesB] = await Promise.all([
        (async () => {
          const list = [];
          for (let i = 0; i < 5; i++) list.push(await completeCashSale(pageA));
          return list;
        })(),
        (async () => {
          const list = [];
          for (let i = 0; i < 5; i++) list.push(await completeCashSale(pageB));
          return list;
        })(),
      ]);

      // Wait for both clients to sync to server
      await expect
        .poll(async () => (await fetchServerSnapshot(pageA)).orders.length, { timeout: 25_000 })
        .toBe(beforeInvCount + 10);

      const afterConcurrent = await fetchServerSnapshot(pageA);
      const newConcurrentOrders = afterConcurrent.orders.filter((o: any) => !beforeOrderIds.has(o.id));
      expect(newConcurrentOrders).toHaveLength(10);

      const concurrentNumbers = new Set(newConcurrentOrders.map((o: any) => o.invoiceNumber));
      expect(concurrentNumbers.size).toBe(10);

      // Every printed receipt & modal invoice number must match a saved invoiceNumber (never #nextOrderNumber or UUID)
      for (const s of [...salesA, ...salesB]) {
        expect(s.receiptInvoiceText).toMatch(/^INV-\d{2}-\d{6}$/);
        expect(s.modalInvoiceText).toBe(s.receiptInvoiceText);
        expect(concurrentNumbers.has(s.receiptInvoiceText)).toBe(true);
      }

      expect(afterConcurrent.journalEntries.length).toBe(beforeJournalCount + 10);

      // Record stock & shift delta (for reporting)
      const totalNewAmount = newConcurrentOrders.reduce((s: number, o: any) => s + Number(o.total || 0), 0);
      const shiftTotalBefore = Number(before.activeShift?.totalSales || 0);
      const shiftTotalAfter = Number(afterConcurrent.activeShift?.totalSales || 0);
      const sumStock = (inv: any[]) =>
        inv.reduce(
          (acc, item) =>
            acc + Object.values(item.warehouseQuantities || {}).reduce((s: number, q: any) => s + Number(q || 0), 0),
          0,
        );
      const stockTotalBefore = sumStock(before.inventory);
      const stockTotalAfter = sumStock(afterConcurrent.inventory);
      console.log('[E2E METRICS] Concurrent 10 sales:', {
        shiftTotalBefore,
        shiftTotalAfter,
        expectedShiftDelta: totalNewAmount,
        actualShiftDelta: Number((shiftTotalAfter - shiftTotalBefore).toFixed(2)),
        stockTotalBefore,
        stockTotalAfter,
        actualStockDelta: Number((stockTotalAfter - stockTotalBefore).toFixed(4)),
      });

      expect(shiftTotalAfter - shiftTotalBefore).toBeCloseTo(totalNewAmount, 2);

      // 2. 20 offline sales on Device B + reload offline + close context & reopen + reconnect
      await ctxB.route('**/api/**', (route) => route.abort('internetdisconnected'));
      await ctxB.setOffline(true);

      const offlineSales: Array<{ modalInvoiceText: string; receiptInvoiceText: string }> = [];
      for (let i = 0; i < 20; i++) {
        offlineSales.push(await completeCashSale(pageB));
      }

      // Reload page while offline (API remains disconnected via route abort; verify outbox & counters survive reload)
      await ctxB.setOffline(false);
      await pageB.reload({ waitUntil: 'domcontentloaded' });
      await pageB.waitForTimeout(1000);
      const pendingOrders = await pageB.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('smart-pos-outbox'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        const batches = await new Promise<any[]>((ok, no) => { const r = db.transaction('batches').objectStore('batches').getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        db.close();
        return new Set(batches.flatMap((b) => (b.collections?.orders?.upsert ?? []).map((u: any) => u.id))).size;
      });
      expect(pendingOrders).toBe(20);
      await ctxB.setOffline(true);

      // Save storageState, close ctxB, reopen ctxB2 with same storageState
      const storageFile = path.resolve(process.cwd(), '.data/e2e-ctxB-state.json');
      await ctxB.storageState({ path: storageFile, indexedDB: true });
      await ctxB.close();

      const ctxB2 = await browser.newContext({ storageState: storageFile });
      const pageB2 = await ctxB2.newPage();
      await pageB2.goto('/#/pos');
      await pageB2.locator('.pos-tile').first().waitFor({ state: 'visible', timeout: 20_000 });

      // Wait for all 20 offline orders + 20 journal entries to flush to server
      await expect
        .poll(async () => (await fetchServerSnapshot(pageA)).orders.length, { timeout: 30_000 })
        .toBe(beforeInvCount + 30);

      await expect
        .poll(async () => (await fetchServerSnapshot(pageA)).journalEntries.length, { timeout: 30_000 })
        .toBe(beforeJournalCount + 30);

      const afterOffline = await fetchServerSnapshot(pageA);
      const allNewOrders = afterOffline.orders.filter((o: any) => !beforeOrderIds.has(o.id));
      expect(allNewOrders).toHaveLength(30);
      const allNumbers = new Set(allNewOrders.map((o: any) => o.invoiceNumber));
      expect(allNumbers.size).toBe(30);

      // 3. Next sale on Device B2 gets a brand-new invoice number never issued before
      const nextSale = await completeCashSale(pageB2);
      expect(nextSale.receiptInvoiceText).toMatch(/^INV-\d{2}-\d{6}$/);
      expect(allNumbers.has(nextSale.receiptInvoiceText)).toBe(false);

      await expect
        .poll(async () => (await fetchServerSnapshot(pageA)).orders.length, { timeout: 20_000 })
        .toBe(beforeInvCount + 31);

      await ctxB2.close();
      fs.rmSync(storageFile, { force: true });
    } finally {
      await ctxA.close().catch(() => {});
    }
  });
});

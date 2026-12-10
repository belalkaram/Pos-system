// Sales invoices sent by POS screens are checked on the server (services/orderCheck.ts) before they are stored.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { calculateTotals } from '../../services/totals';

const PW = 'Owner-Pass-2026';
const H = { 'x-client-id': 'pos-device-0001' };
const sale = (id: string, price: number, taxRate = 0.15, extra: Record<string, unknown> = {}) => {
  const t = calculateTotals({ itemsGross: price, taxRate, pricesIncludeTax: true });
  return { id, items: [{ nameAr: 'قهوة', totalItemPrice: price, quantity: 1 }], subtotal: t.subtotal, discount: 0, serviceCharge: 0, tax: t.tax, total: t.total, paymentMethod: 'cash', type: 'takeaway', status: 'pending', ...extra };
};
const push = (c: Client, data: Record<string, unknown>, values?: Record<string, unknown>) =>
  c.request('POST', '/api/bridge/sync', { collections: { orders: { upsert: [{ id: String(data.id), seq: 1, data }] } }, values }, H);

const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `o${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`server check of sales invoices on ${backend.name}`, () => {
    let h: Harness;
    let owner: Client;

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      const root = h.client();
      await root.request('POST', '/api/platform/auth/login', ADMIN);
      const r = await root.request('POST', '/api/platform/tenants', {
        vertical: 'cafe', slug: 'chk-cafe', name: 'chk', planId: 'pro', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
      });
      expect(r.status).toBe(201);
      owner = h.client();
      await owner.request('POST', '/api/auth/login', { tenant: 'chk-cafe', username: 'owner', password: PW });
    }, 120_000);
    afterAll(async () => { await h?.close(); }, 120_000);

    it('stores an invoice whose totals match its lines and the store VAT', async () => {
      const r = await push(owner, sale('101', 23));
      expect(r.status).toBe(200);
      expect(r.body.rejected).toEqual([]);
      const st = (await owner.request('GET', '/api/bridge/state')).body;
      expect(st.collections.orders.map((o: any) => o.id)).toContain('101');
    });

    it('refuses an invoice with a lowered total, keeps it in the audit log and reports it', async () => {
      const r = await push(owner, { ...sale('102', 100), total: 10 });
      expect(r.status).toBe(200);
      expect(r.body.rejected).toEqual([expect.objectContaining({ collection: 'orders', id: '102', code: 'ORDER_TOTALS_MISMATCH' })]);
      const st = (await owner.request('GET', '/api/bridge/state')).body;
      expect(st.collections.orders.map((o: any) => o.id)).not.toContain('102');
      const audit = (await owner.request('GET', '/api/admin/audit?limit=20')).body;
      const rows = audit.data ?? audit;
      expect(rows.some((a: any) => a.action === 'order_rejected' && a.record_id === '102' || a.recordId === '102')).toBe(true);
    });

    it('uses the VAT rate the store saved, not the one the screen used', async () => {
      const r = await push(owner, sale('103', 105, 0.05));
      expect(r.body.rejected.map((x: any) => x.id)).toEqual(['103']);
    });

    it('a status update of an existing invoice is not re-checked after the store changes its rates', async () => {
      // owner changes VAT to 5%: the stored invoice 101 (15%) can still move through the kitchen
      const s = await owner.request('POST', '/api/bridge/sync', { values: { settings: { taxRate: 0.05, serviceRate: 0 } } }, H);
      expect(s.status).toBe(200);
      const r = await push(owner, sale('101', 23, 0.15, { status: 'completed' }));
      expect(r.body.rejected).toEqual([]);
      // and new invoices now follow the new rate
      expect((await push(owner, sale('104', 105, 0.05))).body.rejected).toEqual([]);
      expect((await push(owner, sale('105', 115, 0.15))).body.rejected.map((x: any) => x.id)).toEqual(['105']);
    });
  });
}

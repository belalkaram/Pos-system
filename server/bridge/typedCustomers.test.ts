// Customers: one table for the legacy screens (bridge) and the typed API (/api/data).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pgliteDb } from '../db/driver';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';

const PW = 'Owner-Pass-2026';
const H = (clientId: string) => ({ 'x-client-id': clientId });

describe('migration 0004 moves legacy customers into the typed table', () => {
  it('keeps ids, converts balances to halalas, preserves legacy-only fields and empties the bridge copy', async () => {
    const db = pgliteDb('t', new PGlite());
    await migrate(db, 'tenant', TENANT_MIGRATIONS.filter((m) => m.id < '0004'));
    await db.query(`INSERT INTO bridge_records (collection, id, seq, data) VALUES
      ('customers', 'CUST-1', 1, '{"id":"CUST-1","name":"أحمد","phone":"0551","address":"الرياض","balance":12.35,"tag":"vip"}'),
      ('customers', 'CUST-2', 2, '{"id":"CUST-2","name":"","phone":"","balance":"oops"}'),
      ('orders', 'O-1', 1, '{"id":"O-1","customerId":"CUST-1"}')`);
    await migrate(db, 'tenant', TENANT_MIGRATIONS);
    const { rows } = await db.query<any>('SELECT name, phone, address, balance, bridge_id, bridge_data FROM customers ORDER BY bridge_seq');
    expect(rows).toEqual([
      { name: 'أحمد', phone: '0551', address: 'الرياض', balance: '1235', bridge_id: 'CUST-1', bridge_data: { tag: 'vip' } },
      { name: '—', phone: null, address: null, balance: '0', bridge_id: 'CUST-2', bridge_data: {} },
    ].map((r) => ({ ...r, balance: expect.anything() })));
    expect(Number(rows[0].balance)).toBe(1235);
    expect(Number(rows[1].balance)).toBe(0);
    expect((await db.query<any>("SELECT count(*)::int AS n FROM bridge_records WHERE collection = 'customers'")).rows[0].n).toBe(0);
    expect((await db.query<any>("SELECT count(*)::int AS n FROM bridge_records WHERE collection = 'orders'")).rows[0].n).toBe(1);
    await db.close();
  });
});

const backends: { name: string; real?: { adminUrl: string; prefix: string } }[] = [{ name: 'pglite' }];
if (process.env.TEST_PG_ADMIN_URL) backends.push({ name: 'postgres', real: { adminUrl: process.env.TEST_PG_ADMIN_URL, prefix: `c${Date.now().toString(36)}_` } });

for (const backend of backends) {
  describe(`customers shared by the bridge and /api/data on ${backend.name}`, () => {
    let h: Harness;
    let owner: Client;
    let tablet: Client;
    let other: Client;

    beforeAll(async () => {
      h = await startHarness({ real: backend.real });
      const root = h.client();
      await root.request('POST', '/api/platform/auth/login', ADMIN);
      for (const slug of ['cust-a', 'cust-b']) {
        const r = await root.request('POST', '/api/platform/tenants', {
          vertical: 'supermarket', slug, name: slug, planId: 'pro', status: 'active', owner: { username: 'owner', displayName: 'المالك', password: PW, mustChangePassword: false },
        });
        expect(r.status).toBe(201);
      }
      owner = h.client(); tablet = h.client(); other = h.client();
      await owner.request('POST', '/api/auth/login', { tenant: 'cust-a', username: 'owner', password: PW });
      await tablet.request('POST', '/api/auth/login', { tenant: 'cust-a', username: 'owner', password: PW });
      await other.request('POST', '/api/auth/login', { tenant: 'cust-b', username: 'owner', password: PW });
    }, 120_000);
    afterAll(async () => { await h?.close(); }, 120_000);

    it('a customer saved by a legacy screen is a real typed record (legacy id and fields kept)', async () => {
      const s = await owner.request('POST', '/api/bridge/sync', {
        collections: { customers: { upsert: [{ id: 'CUST-100', seq: 5, data: { id: 'CUST-100', name: 'مؤسسة النور', phone: '0550000001', address: 'جدة', balance: 250.5 } }] } },
      }, H('owner-tab-0001'));
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      const list = (await owner.request('GET', '/api/data/customers?q=النور')).body;
      expect(list.total).toBe(1);
      expect(list.data[0]).toMatchObject({ name: 'مؤسسة النور', phone: '0550000001', address: 'جدة', balance: 250.5 });
      const state = (await tablet.request('GET', '/api/bridge/state')).body;
      expect(state.collections.customers).toEqual([{ id: 'CUST-100', seq: 5, data: { id: 'CUST-100', name: 'مؤسسة النور', phone: '0550000001', address: 'جدة', balance: 250.5, creditLimit: 0 } }]);
    });

    it('round-trips customer creditLimit between bridge sync and typed /api/data', async () => {
      const rev = (await tablet.request('GET', '/api/bridge/state')).body.rev;
      const s = await owner.request('POST', '/api/bridge/sync', {
        collections: { customers: { upsert: [{ id: 'CUST-CL', seq: 9, data: { id: 'CUST-CL', name: 'عميل آجل', phone: '0550000099', balance: 120, creditLimit: 5000 } }] } },
      }, H('owner-tab-0001'));
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      const list = (await owner.request('GET', '/api/data/customers?q=آجل')).body;
      expect(list.total).toBe(1);
      expect(list.data[0].creditLimit).toBe(5000);
      const state = (await tablet.request('GET', '/api/bridge/state')).body;
      expect(state.collections.customers.find((c: any) => c.id === 'CUST-CL').data.creditLimit).toBe(5000);

      const upd = await owner.request('PATCH', `/api/data/customers/${list.data[0].id}`, { creditLimit: 7500, version: list.data[0].version });
      expect(upd.status, JSON.stringify(upd.body)).toBe(200);
      const ch = (await tablet.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('tablet-dev-01'))).body;
      expect(ch.collections.customers.upsert.find((u: any) => u.id === 'CUST-CL').data.creditLimit).toBe(7500);
      await owner.request('POST', '/api/bridge/sync', { collections: { customers: { delete: ['CUST-CL'] } } }, H('owner-tab-0001'));
    });

    it('typed API changes reach the legacy screens of other devices (create, update, delete)', async () => {
      const rev = (await tablet.request('GET', '/api/bridge/state')).body.rev;
      const created = (await owner.request('POST', '/api/data/customers', { name: 'عميل من الواجهة الجديدة', phone: '0551112222' })).body.data;
      let ch = (await tablet.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('tablet-dev-01'))).body;
      expect(ch.collections.customers.upsert.map((u: any) => u.id)).toContain(created.id);
      const upd = await owner.request('PATCH', `/api/data/customers/${created.id}`, { phone: '0559998888', version: created.version });
      expect(upd.status, JSON.stringify(upd.body)).toBe(200);
      ch = (await tablet.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('tablet-dev-01'))).body;
      expect(ch.collections.customers.upsert.find((u: any) => u.id === created.id).data.phone).toBe('+966559998888');
      expect((await owner.request('DELETE', `/api/data/customers/${created.id}`)).status).toBe(204);
      ch = (await tablet.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('tablet-dev-01'))).body;
      expect(ch.collections.customers.delete).toContain(created.id);
      expect((await tablet.request('GET', '/api/bridge/state')).body.collections.customers.map((c: any) => c.id)).not.toContain(created.id);
    });

    it('legacy edits and deletes update the same row; the writer does not get its own change back', async () => {
      const rev = (await tablet.request('GET', '/api/bridge/state')).body.rev;
      await owner.request('POST', '/api/bridge/sync', {
        collections: { customers: { upsert: [{ id: 'CUST-100', seq: 5, data: { id: 'CUST-100', name: 'مؤسسة النور', phone: '0550000001', address: 'جدة', balance: 100 } }] } },
        // an existing balance moves only with its journal entry (R6): a receipt of 150.5
        journalEntries: [{ id: 'je-receipt', entryNumber: 'JE-1', date: '2026-12-01', status: 'posted', partyType: 'customer', partyId: 'CUST-100', lines: [
          { accountId: '1110', accountCode: '1110', accountName: 'نقدية', debit: 150.5, credit: 0 },
          { accountId: '1130', accountCode: '1130', accountName: 'عملاء', debit: 0, credit: 150.5 },
        ] }],
      }, H('owner-tab-0001'));
      const own = (await owner.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('owner-tab-0001'))).body.collections.customers;
      // its own write is not echoed back (other writers' recent changes may still be listed)
      expect((own?.upsert ?? []).map((u: any) => u.id)).not.toContain('CUST-100');
      const seen = (await tablet.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('tablet-dev-01'))).body.collections.customers;
      expect(seen.upsert[0].data.balance).toBe(100);
      const typed = (await owner.request('GET', '/api/data/customers?q=النور')).body.data;
      expect(typed).toHaveLength(1);
      expect(typed[0].balance).toBe(100);
      await owner.request('POST', '/api/bridge/sync', { collections: { customers: { delete: ['CUST-100'] } } }, H('owner-tab-0001'));
      expect((await owner.request('GET', '/api/data/customers?q=النور')).body.total).toBe(0);
      expect((await tablet.request('GET', `/api/bridge/changes?since=${rev}`, undefined, H('tablet-dev-01'))).body.collections.customers.delete).toContain('CUST-100');
    });

    it('another store never sees these customers on either path', async () => {
      await owner.request('POST', '/api/bridge/sync', { collections: { customers: { upsert: [{ id: 'CUST-200', seq: 6, data: { id: 'CUST-200', name: 'عميل المتجر أ', phone: '', balance: 0 } }] } } }, H('owner-tab-0001'));
      expect((await other.request('GET', '/api/data/customers')).body.total).toBe(0);
      expect((await other.request('GET', '/api/bridge/state')).body.collections.customers).toBeUndefined();
      expect((await other.request('GET', '/api/bridge/changes?since=0', undefined, H('other-dev-001'))).body.collections.customers).toBeUndefined();
    });
  });
}

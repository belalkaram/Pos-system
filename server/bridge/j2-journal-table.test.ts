import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startHarness, type Client, type Harness } from '../testing/harness';
import { migrate } from '../db/migrate';
import { TENANT_MIGRATIONS } from '../db/migrations';
import { ACC, buildDefaultChart } from '../../services/accounting/chart';
import { trialBalance } from '../../services/accounting/reports';
import { newJournalEntryId, newOrderId } from '../../services/numbering';

const PW = 'Owner-Pass-2026';

describe('J2: journal_entries table, atomic sync with documents, and migration 0009', () => {
  let h: Harness;
  let root: Client;
  let owner: Client;

  beforeAll(async () => {
    h = await startHarness();
    root = h.client();
    expect((await root.request('POST', '/api/platform/auth/login', { email: ADMIN.email, password: ADMIN.password })).status).toBe(200);

    const created = await root.request('POST', '/api/platform/tenants', {
      vertical: 'supermarket',
      slug: 'j2-market',
      name: 'سوبرماركت ج٢',
      planId: 'enterprise',
      status: 'active',
      owner: { username: 'owner', displayName: 'المالك', password: PW },
    });
    expect(created.status).toBe(201);

    owner = h.client();
    await owner.request('POST', '/api/auth/login', { tenant: 'j2-market', username: 'owner', password: PW });
    await owner.request('POST', '/api/me/password', { oldPassword: PW, newPassword: `${PW}-new` });
    await owner.request('POST', '/api/auth/login', { tenant: 'j2-market', username: 'owner', password: `${PW}-new` });
  });

  afterAll(async () => {
    await h.close();
  });

  it('0009_journal_entries_table migrates existing bridge_kv entries preserving trial balance and read-only legacy kv', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite();
    const db = {
      name: 'pglite-j2-test',
      close: async () => { await pg.close(); },
      exec: async (sql: string) => { await pg.exec(sql); },
      async query<T = any>(sql: string, params: unknown[] = []) {
        const res = await pg.query<T>(sql, params as any[]);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
      async tx<T>(fn: (q: any) => Promise<T>): Promise<T> {
        return pg.transaction(async (t) => fn({
          exec: async (sql: string) => { await t.exec(sql); },
          query: async (sql: string, params: unknown[] = []) => {
            const res = await t.query(sql, params as any[]);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          },
        }));
      },
    };
    try {
      const idx0009 = TENANT_MIGRATIONS.findIndex((m) => m.id === '0009_journal_entries_table');
      expect(idx0009).toBeGreaterThan(0);
      await migrate(db, 'tenant', TENANT_MIGRATIONS.slice(0, idx0009));

      const legacyEntries = [
        {
          id: 'je-1',
          entryNumber: 'JE-000001',
          date: '2026-01-10',
          description: 'مبيعات قديمة',
          status: 'posted' as const,
          createdAt: '2026-01-10T10:00:00Z',
          lines: [
            { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 115, credit: 0 },
            { accountId: ACC.SALES, accountCode: ACC.SALES, accountName: 'Sales', debit: 0, credit: 100 },
            { accountId: ACC.VAT_OUTPUT, accountCode: ACC.VAT_OUTPUT, accountName: 'VAT', debit: 0, credit: 15 },
          ],
        },
        {
          id: 'je-2',
          entryNumber: 'JE-000002',
          date: '2026-01-11',
          description: 'إيجار',
          status: 'posted' as const,
          createdAt: '2026-01-11T10:00:00Z',
          lines: [
            { accountId: ACC.RENT, accountCode: ACC.RENT, accountName: 'Rent', debit: 50, credit: 0 },
            { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 0, credit: 50 },
          ],
        },
      ];
      await db.query("INSERT INTO bridge_kv (key, value) VALUES ('journal_entries', $1)", [JSON.stringify(legacyEntries)]);

      const accounts = buildDefaultChart();
      const beforeTb = trialBalance(accounts, legacyEntries);

      // Run migration 0009
      await migrate(db, 'tenant', TENANT_MIGRATIONS);

      const tblRows = await db.query<any>('SELECT id, entry_number, entry_date, status, lines FROM journal_entries ORDER BY id');
      expect(tblRows.rows).toHaveLength(2);
      expect(tblRows.rows.map((r) => r.id)).toEqual(['je-1', 'je-2']);

      const migratedEntries = tblRows.rows.map((r) => ({
        id: r.id,
        entryNumber: r.entry_number,
        date: r.entry_date,
        description: '',
        status: r.status,
        createdAt: '2026-01-10T10:00:00Z',
        lines: r.lines,
      }));
      const afterTb = trialBalance(accounts, migratedEntries);
      expect(afterTb).toEqual(beforeTb);

      // Legacy bridge_kv row stays untouched as read-only backup
      const kvRow = await db.query<{ value: string }>("SELECT value FROM bridge_kv WHERE key = 'journal_entries'");
      expect(JSON.parse(kvRow.rows[0].value)).toHaveLength(2);
    } finally {
      await db.close();
    }
  });

  it('saves journal entries atomically with orders, rejects unbalanced/immutable/orphan entries, and flags closed-period entries for review', async () => {
    const ordId = newOrderId();
    const jeId = newJournalEntryId();
    const goodOrder = {
      id: ordId,
      orderNumber: '01-0001',
      invoiceNumber: 'INV-01-000001',
      items: [{ id: 'm1', nameAr: 'شاي', nameEn: 'Tea', basePrice: 10, quantity: 1, totalItemPrice: 10, selectedAddons: [] }],
      subtotal: 8.7,
      discount: 0,
      tax: 1.3,
      serviceCharge: 0,
      total: 10,
      paymentMethod: 'cash',
      type: 'takeaway',
      status: 'completed',
      createdAt: '2026-12-15T10:00:00Z',
    };
    const goodJe = {
      id: jeId,
      entryNumber: 'JE-01-000001',
      date: '2026-12-15',
      description: 'مبيعات',
      status: 'posted',
      sourceType: 'sale',
      sourceId: ordId,
      createdAt: '2026-12-15T10:00:00Z',
      lines: [
        { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 10, credit: 0 },
        { accountId: ACC.SALES, accountCode: ACC.SALES, accountName: 'Sales', debit: 0, credit: 8.7 },
        { accountId: ACC.VAT_OUTPUT, accountCode: ACC.VAT_OUTPUT, accountName: 'VAT', debit: 0, credit: 1.3 },
      ],
    };

    // 1. Atomic save + idempotent retry
    const res1 = await owner.request('POST', '/api/bridge/sync', {
      collections: { orders: { upsert: [{ id: ordId, seq: 1, data: goodOrder }] } },
      journalEntries: [goodJe],
    });
    expect(res1.status).toBe(200);
    expect(res1.body.rejected ?? []).toEqual([]);

    const retry = await owner.request('POST', '/api/bridge/sync', {
      journalEntries: [goodJe],
    });
    expect(retry.status).toBe(200);
    expect(retry.body.rejected ?? []).toEqual([]);

    // 2. Reject modifying posted entry
    const tamperJe = await owner.request('POST', '/api/bridge/sync', {
      journalEntries: [{
        ...goodJe,
        lines: [
          { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 20, credit: 0 },
          { accountId: ACC.SALES, accountCode: ACC.SALES, accountName: 'Sales', debit: 0, credit: 20 },
        ],
      }],
    });
    expect(tamperJe.status).toBe(200);
    expect(tamperJe.body.rejected[0].code).toBe('IMMUTABLE_ENTRY');

    // 3. Reject unbalanced entry
    const unbalancedId = newJournalEntryId();
    const unbalRes = await owner.request('POST', '/api/bridge/sync', {
      journalEntries: [{
        ...goodJe,
        id: unbalancedId,
        entryNumber: 'JE-01-000002',
        lines: [
          { accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 10, credit: 0 },
          { accountId: ACC.SALES, accountCode: ACC.SALES, accountName: 'Sales', debit: 0, credit: 9 },
        ],
      }],
    });
    expect(unbalRes.body.rejected[0].code).toBe('UNBALANCED_ENTRY');

    // 4. Rejecting an order prevents its orphan journal entry from being stored
    const badOrdId = newOrderId();
    const orphanJeId = newJournalEntryId();
    const orphanRes = await owner.request('POST', '/api/bridge/sync', {
      collections: {
        orders: { upsert: [{ id: badOrdId, seq: 1, data: { ...goodOrder, id: badOrdId, total: 999 } }] },
      },
      journalEntries: [{ ...goodJe, id: orphanJeId, entryNumber: 'JE-01-000003', sourceId: badOrdId }],
    });
    expect(orphanRes.body.rejected.some((r: any) => r.collection === 'orders' && r.id === badOrdId)).toBe(true);
    expect(orphanRes.body.rejected.some((r: any) => r.collection === 'journal_entries' && r.id === orphanJeId && r.code === 'SOURCE_REJECTED')).toBe(true);

    // 5. Closed period: sale succeeds and entry is flagged needsReview=true, reviewReason='period_closed'
    await owner.request('PUT', '/api/bridge/kv/accounting_lock', { value: JSON.stringify({ closedThrough: '2026-12-31' }) });
    const closedOrdId = newOrderId();
    const closedJeId = newJournalEntryId();
    const closedRes = await owner.request('POST', '/api/bridge/sync', {
      collections: {
        orders: { upsert: [{ id: closedOrdId, seq: 2, data: { ...goodOrder, id: closedOrdId, invoiceNumber: 'INV-01-000002' } }] },
      },
      journalEntries: [{ ...goodJe, id: closedJeId, entryNumber: 'JE-01-000004', sourceId: closedOrdId, date: '2026-12-10' }],
    });
    expect(closedRes.status).toBe(200);
    expect(closedRes.body.rejected ?? []).toEqual([]);

    const kvRes = await owner.request('GET', '/api/bridge/kv');
    const savedEntries: any[] = JSON.parse(kvRes.body.data.journal_entries);
    expect(savedEntries.find((e) => e.id === orphanJeId)).toBeUndefined();
    const flagged = savedEntries.find((e) => e.id === closedJeId);
    expect(flagged?.needsReview).toBe(true);
    expect(flagged?.reviewReason).toBe('period_closed');

    // 6. Legacy PUT /api/bridge/kv/journal_entries inserts only non-existing entries
    const legacyPutId = newJournalEntryId();
    const legacyPut = await owner.request('PUT', '/api/bridge/kv/journal_entries', {
      value: JSON.stringify([
        { ...goodJe, lines: [{ accountId: ACC.CASH, accountCode: ACC.CASH, accountName: 'Cash', debit: 99, credit: 0 }, { accountId: ACC.SALES, accountCode: ACC.SALES, accountName: 'Sales', debit: 0, credit: 99 }] },
        { ...goodJe, id: legacyPutId, entryNumber: 'JE-01-000005', sourceId: undefined, date: '2027-01-02' },
      ]),
    });
    expect(legacyPut.status).toBe(200);
    const kvRes2 = await owner.request('GET', '/api/bridge/kv');
    const entries2: any[] = JSON.parse(kvRes2.body.data.journal_entries);
    expect(entries2.find((e) => e.id === jeId)?.lines[0].debit).toBe(10); // untouched
    expect(entries2.find((e) => e.id === legacyPutId)).toBeDefined(); // inserted
  });
});

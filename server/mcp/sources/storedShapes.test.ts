// Every field the catalogue declares must exist in what the screens really store (fix B1).
// Samples are typed with the app's own types where one is exported; the others copy the literal the screen writes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import type { CancelledDoc } from '../../../services/business';
import { commissionId, type PaidCommission } from '../../../services/salesTeam';
import { createBridgeSample } from './storedShapes.samples';
import { pgliteDb, type Db } from '../../db/driver';
import { migrate } from '../../db/migrate';
import { TENANT_MIGRATIONS } from '../../db/migrations';
import { MODULES } from '../../../core/modules/registry';
import type { McpContext, TenantMcpScope } from '../contracts';
import { readTx } from '../readTx';
import { DATA_SOURCES } from './catalog';
import { executeAggregateRecords, executeGetRecord, executeQueryRecords } from './read';

const cancelled: CancelledDoc = {
  id: 'o-9', type: 'sale', number: 'INV-9', date: '2026-12-01T08:00:00.000Z', total: 90,
  deletedAt: '2026-12-02T08:00:00.000Z', deletedBy: 'المالك', reason: 'خطأ',
};
const paid: PaidCommission = { id: commissionId('agent-1', '2026-11'), paidDate: '2026-12-01', amount: 150.5 };

const KV: Record<string, unknown> = {
  ...createBridgeSample(),
  deleted_invoices: [cancelled],
  sales_commissions_paid: [paid],
};

describe('MCP catalogue fields match the stored data (B1)', () => {
  let db: Db;
  let ctx: McpContext;

  beforeAll(async () => {
    db = pgliteDb('mcp-shapes', new PGlite());
    await migrate(db, 'tenant', TENANT_MIGRATIONS);
    for (const [key, value] of Object.entries(KV)) {
      await db.query('INSERT INTO bridge_kv (key, value) VALUES ($1, $2)', [
        key,
        typeof value === 'string' ? value : JSON.stringify(value),
      ]);
    }
    await db.query(
      `INSERT INTO items (name_ar, name_en, price, bridge_id, bridge_data) VALUES
       ('قهوة', 'Coffee', 1500, 'm-1', '{"recipe":[{"inventoryItemId":"raw-1","quantity":0.02,"unit":"kg"}]}'),
       ('ماء', 'Water', 200, 'm-2', '{"recipe":[]}'),
       ('عصير', 'Juice', 300, 'm-3', '{}')`,
    );
    ctx = {
      realm: 'tenant', grantId: 'g', clientId: 'c', clientName: 'c', tenantId: 't', vertical: 'supermarket',
      userId: 'u', username: 'owner', displayName: 'Owner', isOwner: true,
      scopes: new Set<TenantMcpScope>(['erp:read', 'erp:hr', 'erp:contacts']),
      modules: new Set(MODULES.map((m) => m.id)),
      disabledResources: new Set<string>(),
      store: {
        tenantId: 't', slug: 's', name: 'S', vertical: 'supermarket', planId: 'pro', status: 'active',
        countryCode: 'SA', timezone: 'Asia/Riyadh', currency: 'SAR', currencyAr: 'ر.س', vatRate: 15,
      },
      runReadOnly: (fn) => readTx(db, fn),
    } as McpContext;
  });
  afterAll(() => db.close());

  const kvSources = DATA_SOURCES.filter((s) => s.storage === 'bridge_kv' || s.id === 'recipes');

  it.each(kvSources.map((s) => s.id))('%s: every declared field has a value in a stored record', async (id) => {
    const src = DATA_SOURCES.find((s) => s.id === id)!;
    const { rows } = await executeQueryRecords(ctx, { source: id });
    expect(rows.length).toBeGreaterThan(0);
    const empty = src.fields.map((f) => f.name).filter((name) => rows.every((r) => r[name] === null));
    expect(empty).toEqual([]);
    const got = await executeGetRecord(ctx, { source: id, id: String(rows[0].id) });
    expect(got.record).toEqual(rows[0]);
    if (src.dateField) {
      const ranged = await executeQueryRecords(ctx, { source: id, dateRange: { from: '2026-01-01', to: '2026-12-31' } });
      expect(ranged.rows.length).toBeGreaterThan(0);
    }
  });

  it('computes the installment remainder and keeps one reconciliation per bank', async () => {
    const inst = await executeAggregateRecords(ctx, { source: 'installments', op: 'sum', field: 'remainingAmount' });
    expect(inst.rows[0].value).toBe(700.1);
    const rec = await executeQueryRecords(ctx, { source: 'reconciliation', sort: { field: 'bankId', dir: 'asc' } });
    expect(rec.rows.map((r) => [r.bankId, r.bankBalance])).toEqual([['bank-1', 5000], ['default', 100]]);
  });

  it('lists only the items that have a recipe', async () => {
    const { rows } = await executeQueryRecords(ctx, { source: 'recipes' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'm-1', ingredientCount: 1 });
  });

  it('reads the agent and month of a paid commission from its id', async () => {
    const { rows } = await executeQueryRecords(ctx, { source: 'commissions' });
    expect(rows[0]).toMatchObject({ agentId: 'agent-1', month: '2026-11', amount: 150.5, paidDate: '2026-12-01' });
  });
});

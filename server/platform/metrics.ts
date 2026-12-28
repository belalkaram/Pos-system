// Pre-aggregates per-store daily totals into directory.platform_daily_metrics and platform_store_stats (§14.3, ADR-0010).
// Never uses topo.tenant() (avoids evicting live tenant pools); opens a dedicated max:1 connection per store,
// verifies tenant_info, reads inside readTx (READ ONLY), and always closes the connection in finally.
import { timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { VERTICAL_IDS, type Vertical } from '../../core/modules/registry';
import { orderNetMinor, orderNetVatMinor, paymentSplit, refundMinor } from '../../services/dashboard/aggregates';
import { toMinor } from '../../services/money';
import type { PurchaseDoc } from '../../services/business';
import type { Order } from '../../types';
import { runOauthCleanup } from '../mcp/oauth/cleanup';
import { readTx } from '../mcp/readTx';
import { indexedDateBounds, resolveStoreRange, storeDateKey, timezoneForCountry } from '../mcp/time';
import type { Db } from '../db/driver';
import type { Topology } from '../db/topology';

export type MetricsLog = (level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>) => void;

const defaultLog: MetricsLog = (level, msg, meta) => {
  process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...(meta ?? {}) }) + '\n');
};

const LOCK_KEY = 'platform_metrics_refresh_lock';
const LOCK_TTL_MINUTES = 10;
const FULL_REFRESH_MAX_AGE_MS = 7 * 86_400_000;
const DEFAULT_WINDOW_DAYS = 35;
const MAX_CONCURRENCY = 2;

export interface StoreRefreshFailure {
  tenantId: string;
  slug: string;
  vertical: Vertical;
  error: string;
}

export interface MetricsRefreshResult {
  skipped: boolean;
  reason?: string;
  processed: number;
  succeeded: number;
  failed: StoreRefreshFailure[];
  /** Verticals whose hub could not be read, so none of their stores were refreshed. */
  unavailableVerticals: Vertical[];
  durationMs: number;
}

interface StoreTarget {
  tenantId: string;
  slug: string;
  vertical: Vertical;
  serverKey: string;
  dbName: string;
  lastSuccessAt: Date | null;
  lastFullAt: Date | null;
}

interface DailyAccumulator {
  orders: number;
  netSales: number;
  refunds: number;
  discounts: number;
  vat: number;
  cash: number;
  card: number;
  credit: number;
  purchases: number;
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function emptyAcc(): DailyAccumulator {
  return { orders: 0, netSales: 0, refunds: 0, discounts: 0, vat: 0, cash: 0, card: 0, credit: 0, purchases: 0 };
}

async function acquireLock(dirDb: Db): Promise<boolean> {
  const { rows } = await dirDb.query<{ key: string }>(
    `INSERT INTO rate_limits (key, hits, reset_at)
     VALUES ($1, 1, now() + make_interval(mins => $2))
     ON CONFLICT (key) DO UPDATE
       SET hits = 1, reset_at = now() + make_interval(mins => $2)
       WHERE rate_limits.reset_at < now()
     RETURNING key`,
    [LOCK_KEY, LOCK_TTL_MINUTES],
  );
  return rows.length > 0;
}

async function releaseLock(dirDb: Db): Promise<void> {
  await dirDb.query('DELETE FROM rate_limits WHERE key = $1', [LOCK_KEY]).catch(() => {});
}

async function collectTargets(
  topo: Topology,
  log: MetricsLog,
): Promise<{ targets: StoreTarget[]; unavailableVerticals: Vertical[] }> {
  const dirDb = topo.directory();
  const statsRes = await dirDb.query<{
    tenant_id: string;
    last_success_at: string | Date | null;
    last_full_at: string | Date | null;
  }>('SELECT tenant_id::text, last_success_at, last_full_at FROM platform_store_stats');

  const statsMap = new Map(
    statsRes.rows.map((r) => [
      r.tenant_id,
      {
        lastSuccessAt: r.last_success_at ? new Date(r.last_success_at) : null,
        lastFullAt: r.last_full_at ? new Date(r.last_full_at) : null,
      },
    ]),
  );

  const targets: StoreTarget[] = [];
  const unavailableVerticals: Vertical[] = [];
  for (const vertical of VERTICAL_IDS) {
    let rows: { tenant_id: string; slug: string; server_key: string; db_name: string }[];
    try {
      const hub = await topo.hub(vertical);
      ({ rows } = await hub.query<(typeof rows)[number]>(
      `SELECT t.id::text AS tenant_id, t.slug, td.server_key, td.db_name
         FROM tenants t
         JOIN tenant_databases td ON td.tenant_id = t.id
        WHERE t.deleted_at IS NULL
          AND td.status = 'ready'
          AND t.status IN ('trial', 'active', 'past_due', 'suspended')`,
      ));
    } catch (err: any) {
      log('error', 'platform metrics hub could not be read', { vertical, error: String(err?.message ?? err) });
      unavailableVerticals.push(vertical);
      continue;
    }

    for (const r of rows) {
      const st = statsMap.get(r.tenant_id);
      targets.push({
        tenantId: r.tenant_id,
        slug: r.slug,
        vertical,
        serverKey: r.server_key,
        dbName: r.db_name,
        lastSuccessAt: st?.lastSuccessAt ?? null,
        lastFullAt: st?.lastFullAt ?? null,
      });
    }
  }

  targets.sort((a, b) => {
    const ta = a.lastSuccessAt ? a.lastSuccessAt.getTime() : 0;
    const tb = b.lastSuccessAt ? b.lastSuccessAt.getTime() : 0;
    return ta - tb;
  });

  return { targets, unavailableVerticals };
}

async function refreshSingleStore(
  topo: Topology,
  target: StoreTarget,
  forceFull: boolean,
): Promise<void> {
  const dirDb = topo.directory();
  const isFull =
    forceFull ||
    !target.lastFullAt ||
    Date.now() - target.lastFullAt.getTime() > FULL_REFRESH_MAX_AGE_MS;

  const storeDb = topo.cluster(target.serverKey).connect(target.dbName, { max: 1 });
  try {
    const aggregated = await readTx(storeDb, async (q) => {
      const idRes = await q.query<{ tenant_id: string; vertical: string }>(
        'SELECT tenant_id::text, vertical FROM tenant_info WHERE id = 1',
      );
      if (
        idRes.rows[0]?.tenant_id !== target.tenantId ||
        idRes.rows[0]?.vertical !== target.vertical
      ) {
        throw new Error('IDENTITY_MISMATCH');
      }

      // Resolve store timezone & currency
      const settingsVal = await q.query<{ value: Record<string, unknown> | null }>(
        "SELECT value FROM bridge_values WHERE key = 'settings' LIMIT 1",
      );
      const settingsTbl = await q.query<{ key: string; value: unknown }>(
        "SELECT key, value FROM settings WHERE key IN ('countryCode', 'currency')",
      );
      const tblMap = Object.fromEntries(settingsTbl.rows.map((r) => [r.key, r.value]));
      const bv = settingsVal.rows[0]?.value ?? {};

      const countryCode =
        typeof bv.countryCode === 'string'
          ? bv.countryCode
          : typeof tblMap.countryCode === 'string'
            ? tblMap.countryCode
            : 'SA';
      const currency =
        typeof bv.currencyEn === 'string' && bv.currencyEn.trim()
          ? bv.currencyEn.trim().toUpperCase()
          : typeof tblMap.currency === 'string' && tblMap.currency.trim()
            ? tblMap.currency.trim().toUpperCase()
            : 'SAR';

      const tz = timezoneForCountry(countryCode);
      const today = storeDateKey(new Date(), tz);
      const fromDate = isFull ? '1970-01-01' : addDaysYmd(today, -(DEFAULT_WINDOW_DAYS - 1));
      const toDate = today;

      // The daily refresh reads its window through the date indexes; only the weekly full run reads everything
      const bounds = indexedDateBounds(fromDate, toDate);
      const ordersRes = await q.query<{ data: Order }>(
        `SELECT data - 'items' AS data FROM bridge_records
          WHERE collection = 'orders'${isFull ? '' : ` AND data->>'createdAt' >= $1 AND data->>'createdAt' < $2`}`,
        isFull ? [] : [bounds.from, bounds.to],
      );
      const purchasesRes = await q.query<{ data: PurchaseDoc }>(
        `SELECT data - 'items' AS data FROM bridge_records
          WHERE collection = 'purchases'${isFull ? '' : ` AND data->>'date' >= $1 AND data->>'date' < $2`}`,
        isFull ? [] : [bounds.from, bounds.to],
      );

      const daily = new Map<string, DailyAccumulator>();
      const getAcc = (day: string) => {
        let a = daily.get(day);
        if (!a) {
          a = emptyAcc();
          daily.set(day, a);
        }
        return a;
      };

      for (const row of ordersRes.rows) {
        const o = row.data;
        if (!o || o.status === 'cancelled' || !o.createdAt) continue;
        let day: string;
        try {
          day = storeDateKey(o.createdAt, tz);
        } catch {
          continue;
        }
        if (!isFull && (day < fromDate || day > toDate)) continue;

        const acc = getAcc(day);
        acc.orders += 1;
        acc.netSales += orderNetMinor(o);
        acc.refunds += refundMinor(o);
        acc.discounts += toMinor(Number(o.discount ?? 0));
        acc.vat += orderNetVatMinor(o);

        const split = paymentSplit([o], { from: undefined, to: undefined });
        acc.cash += split.cashMinor;
        acc.card += split.cardMinor;
        acc.credit += split.creditMinor;
      }

      for (const row of purchasesRes.rows) {
        const p = row.data;
        if (p?.status === 'cancelled') continue;
        if (!p || typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(p.date)) continue;
        const day = p.date.slice(0, 10);
        if (!isFull && (day < fromDate || day > toDate)) continue;
        const acc = getAcc(day);
        acc.purchases += Math.max(0, toMinor(Number(p.totalAmount ?? 0)) - toMinor(Number(p.refunded ?? 0)));
      }

      const [usersR, branchesR, itemsR, customersR, lastOrderR, lastActR] = await Promise.all([
        q.query<{ v: number }>('SELECT count(*)::int AS v FROM users WHERE is_active'),
        q.query<{ v: number }>('SELECT count(*)::int AS v FROM branches WHERE is_active'),
        q.query<{ v: number }>('SELECT count(*)::int AS v FROM items WHERE deleted_at IS NULL'),
        q.query<{ v: number }>('SELECT count(*)::int AS v FROM customers WHERE deleted_at IS NULL'),
        q.query<{ v: string | null }>(
          `SELECT data->>'createdAt' AS v FROM bridge_records
            WHERE collection = 'orders' AND data->>'createdAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
            ORDER BY data->>'createdAt' DESC LIMIT 1`,
        ),
        q.query<{ v: string | null }>('SELECT max(at)::text AS v FROM audit_log'),
      ]);

      let databaseBytes = 0;
      try {
        const dbSizeR = await q.query<{ v: string | number | null }>(
          'SELECT pg_database_size(current_database())::bigint AS v',
        );
        databaseBytes = Number(dbSizeR.rows[0]?.v ?? 0);
      } catch {
        databaseBytes = 0;
      }

      return {
        currency,
        fromDate,
        toDate,
        daily,
        stats: {
          users: Number(usersR.rows[0]?.v ?? 0),
          branches: Number(branchesR.rows[0]?.v ?? 0),
          items: Number(itemsR.rows[0]?.v ?? 0),
          customers: Number(customersR.rows[0]?.v ?? 0),
          lastOrderAt: lastOrderR.rows[0]?.v ? new Date(lastOrderR.rows[0].v).toISOString() : null,
          lastActivityAt: lastActR.rows[0]?.v ? new Date(lastActR.rows[0].v).toISOString() : null,
          databaseBytes,
        },
      };
    });

    await dirDb.tx(async (dq) => {
      if (isFull) {
        await dq.query('DELETE FROM platform_daily_metrics WHERE tenant_id = $1', [target.tenantId]);
      } else {
        await dq.query(
          'DELETE FROM platform_daily_metrics WHERE tenant_id = $1 AND day >= $2::date AND day <= $3::date',
          [target.tenantId, aggregated.fromDate, aggregated.toDate],
        );
      }

      for (const [day, acc] of aggregated.daily.entries()) {
        await dq.query(
          `INSERT INTO platform_daily_metrics (
             tenant_id, vertical, day, currency, orders, net_sales, refunds,
             discounts, vat, cash, card, credit, purchases, computed_at
           ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())`,
          [
            target.tenantId,
            target.vertical,
            day,
            aggregated.currency,
            acc.orders,
            acc.netSales,
            acc.refunds,
            acc.discounts,
            acc.vat,
            acc.cash,
            acc.card,
            acc.credit,
            acc.purchases,
          ],
        );
      }

      await dq.query(
        `INSERT INTO platform_store_stats (
           tenant_id, users, branches, items, customers, last_order_at, last_activity_at,
           database_bytes, last_success_at, last_error, last_full_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz,
           $8, now(), NULL, CASE WHEN $9 THEN now() ELSE NULL END, now()
         )
         ON CONFLICT (tenant_id) DO UPDATE SET
           users = EXCLUDED.users,
           branches = EXCLUDED.branches,
           items = EXCLUDED.items,
           customers = EXCLUDED.customers,
           last_order_at = EXCLUDED.last_order_at,
           last_activity_at = EXCLUDED.last_activity_at,
           database_bytes = EXCLUDED.database_bytes,
           last_success_at = now(),
           last_error = NULL,
           last_full_at = CASE WHEN $9 THEN now() ELSE platform_store_stats.last_full_at END,
           updated_at = now()`,
        [
          target.tenantId,
          aggregated.stats.users,
          aggregated.stats.branches,
          aggregated.stats.items,
          aggregated.stats.customers,
          aggregated.stats.lastOrderAt,
          aggregated.stats.lastActivityAt,
          aggregated.stats.databaseBytes,
          isFull,
        ],
      );
    });
  } catch (err: any) {
    const errMsg = String(err?.message ?? err).slice(0, 500);
    await dirDb
      .query(
        `INSERT INTO platform_store_stats (tenant_id, last_error, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE SET last_error = EXCLUDED.last_error, updated_at = now()`,
        [target.tenantId, errMsg],
      )
      .catch(() => {});
    throw err;
  } finally {
    await storeDb.close().catch(() => {});
  }
}

export async function refreshPlatformMetrics(
  topo: Topology,
  opts: { full?: boolean; maxStores?: number; log?: MetricsLog } = {},
): Promise<MetricsRefreshResult> {
  const started = Date.now();
  const log = opts.log ?? defaultLog;
  const dirDb = topo.directory();

  const acquired = await acquireLock(dirDb);
  if (!acquired) {
    return {
      skipped: true,
      reason: 'locked',
      processed: 0,
      succeeded: 0,
      failed: [],
      unavailableVerticals: [],
      durationMs: Date.now() - started,
    };
  }

  try {
    const { targets: allTargets, unavailableVerticals } = await collectTargets(topo, log);
    const targets = opts.maxStores ? allTargets.slice(0, opts.maxStores) : allTargets;
    let cursor = 0;
    let succeeded = 0;
    const failed: StoreRefreshFailure[] = [];

    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= targets.length) return;
        const target = targets[idx];
        try {
          await refreshSingleStore(topo, target, Boolean(opts.full));
          succeeded += 1;
        } catch (err: any) {
          const error = String(err?.message ?? err);
          failed.push({ tenantId: target.tenantId, slug: target.slug, vertical: target.vertical, error });
          log('warn', 'platform metrics store refresh failed', {
            tenantId: target.tenantId,
            slug: target.slug,
            error,
          });
        }
      }
    };

    const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, Math.max(1, targets.length)) }, () => worker());
    await Promise.all(workers);

    return {
      skipped: false,
      processed: targets.length,
      succeeded,
      failed,
      unavailableVerticals,
      durationMs: Date.now() - started,
    };
  } finally {
    await releaseLock(dirDb);
  }
}

/** In-process hourly schedule for VPS deployments (mirrors startBackupSchedule). */
export function startMetricsSchedule(
  topo: Topology,
  opts: { intervalMinutes?: number } = {},
  log: MetricsLog = defaultLog,
): () => void {
  let running = false;
  const intervalMs = (opts.intervalMinutes ?? 60) * 60_000;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await refreshPlatformMetrics(topo, { log });
      log(r.failed.length || r.unavailableVerticals.length ? 'warn' : 'info', 'platform metrics refresh finished', {
        skipped: r.skipped,
        processed: r.processed,
        succeeded: r.succeeded,
        failedCount: r.failed.length,
        unavailableVerticals: r.unavailableVerticals,
        durationMs: r.durationMs,
      });
    } catch (e: any) {
      log('error', 'platform metrics schedule crashed', { error: String(e?.message ?? e) });
    } finally {
      running = false;
    }
  };

  const first = setTimeout(tick, 2 * 60_000);
  const every = setInterval(tick, intervalMs);
  first.unref();
  every.unref();
  log('info', 'platform metrics schedule started', { intervalMinutes: opts.intervalMinutes ?? 60 });
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

function checkBearerSecret(authHeader: string | undefined, expectedSecret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7);
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Mounts GET /api/internal/metrics-refresh for Vercel Cron (Authorization: Bearer <CRON_SECRET>). */
export function mountMetricsCronRoute(
  app: Express,
  deps: { topo: Topology; cfg: { cronSecret?: string }; log?: MetricsLog },
): void {
  app.get('/api/internal/metrics-refresh', async (req: Request, res: Response) => {
    if (!deps.cfg.cronSecret) {
      res.status(503).json({ error: 'CRON_SECRET_NOT_CONFIGURED' });
      return;
    }
    if (!checkBearerSecret(req.headers.authorization, deps.cfg.cronSecret)) {
      res.status(401).json({ error: 'UNAUTHORIZED' });
      return;
    }
    const cleanup = await runOauthCleanup(deps.topo.directory());
    const full = req.query.full === 'true';
    const result = await refreshPlatformMetrics(deps.topo, {
      full,
      maxStores: 10,
      log: deps.log,
    });
    res.status(200).json({ ...result, oauthCleanup: cleanup });
  });
}

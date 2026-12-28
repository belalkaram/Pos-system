// Refuses new invoices priced below what the store set: a line under the catalogue / price list / customer price
// needs pos:price_override, a discount beyond the promotions and the customer's own discount needs pos:discount.
// Prices of the last days stay valid (table price_versions, filled by triggers) for tills that were offline.
import { can } from '../../core/permissions/engine';
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import type { SyncBody } from '../bridge/service';
import { DELIVERY_ITEM_ID } from '../../services/delivery';
import { fromMinor, toMinor } from '../../services/money';
import { discountProblem, priceProblem, type ItemVersion, type Line, type SaleFacts } from '../../services/pos/saleRules';
import type { Promotion } from '../../services/pos/promotions';

const HOUR = 3600 * 1000;
/** a price that was replaced stays acceptable this long: open tables, held carts, tills without a connection */
const OLD_PRICE_GRACE_MS = 72 * HOUR;
/** the date on the invoice comes from the till: believe it for at most this long (price_versions keeps 10 days) */
const MAX_BACKDATE_MS = 7 * 24 * HOUR;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, any>;
type Upsert = { id: string; data: Record<string, any> };
const lines = (v: unknown): Line[] => (Array.isArray(v) ? v.filter((x) => !!x && typeof x === 'object') : []);
const list = (v: unknown): any[] => {
  try { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x.filter((e) => !!e && typeof e === 'object') : []; } catch { return []; }
};
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' });

const issuedAt = (o: Record<string, any>) => {
  const now = Date.now();
  const t = Date.parse(String(o.issuedAt ?? o.createdAt ?? ''));
  return Number.isFinite(t) ? Math.max(now - MAX_BACKDATE_MS, Math.min(t, now)) : now;
};

async function versions(q: Queryable, kind: string, since: Date, refs?: string[]): Promise<{ ref: string; data: any }[]> {
  const { rows } = await q.query<{ ref: string; data: any }>(
    `SELECT ref, data FROM price_versions WHERE kind = $1 AND valid_until > $2 ${refs ? 'AND ref = ANY($3::text[])' : ''}`,
    refs ? [kind, since, refs] : [kind, since]);
  return rows;
}

const itemVersion = (r: Row): ItemVersion => ({
  price: fromMinor(Number(r.price)), categoryId: r.category_id ?? null, variants: list(r.variants), addons: list(r.addons),
});

async function loadItems(q: Queryable, refs: string[], since: Date): Promise<SaleFacts['items']> {
  const cols = "id, bridge_id, price, category_id, bridge_data->'variants' AS variants, bridge_data->'addons' AS addons";
  const found = new Map<string, Row>();
  const load = async (ids: string[], live: string) => {
    if (!ids.length) return;
    const { rows } = await q.query<Row>(`SELECT ${cols} FROM items WHERE (bridge_id = ANY($1::text[]) OR id = ANY($2::uuid[])) ${live}`,
      [ids, ids.filter((x) => UUID.test(x))]);
    for (const r of rows) for (const k of [r.bridge_id, r.id]) if (k && !found.has(k)) found.set(k, r);
  };
  await load(refs, 'AND deleted_at IS NULL');
  await load(refs.filter((r) => !found.has(r)), 'ORDER BY deleted_at DESC'); // deleted while a till was offline
  const old = await versions(q, 'item', since, [...new Set([...found.values()].map((r) => String(r.id)))]);
  return new Map(refs.filter((r) => found.has(r)).map((r) => {
    const row = found.get(r)!;
    return [r, { key: String(row.id), versions: [itemVersion(row), ...old.filter((v) => v.ref === row.id).map((v) => itemVersion(v.data))] }];
  }));
}

async function loadFacts(q: Queryable, p: TenantPrincipal, order: Record<string, any>, rest: Line[]): Promise<SaleFacts> {
  const at = issuedAt(order);
  const since = new Date(at - OLD_PRICE_GRACE_MS);
  const all = [...lines(order.items), ...rest];
  const features = p.tenant.features;
  const optionIds = [...new Set(all.flatMap((l) => lines(l.selectedAddons)).filter((a) => a.groupId && UUID.test(String(a.id))).map((a) => String(a.id)))];
  const options = new Map<string, number[]>();
  if (optionIds.length) {
    const now = await q.query<Row>('SELECT id, price FROM modifier_options WHERE id = ANY($1::uuid[])', [optionIds]);
    for (const r of [...now.rows, ...(await versions(q, 'option', since, optionIds)).map((v) => v.data)]) {
      options.set(r.id, [...(options.get(r.id) ?? []), fromMinor(Number(r.price))]);
    }
  }
  const saved = async (key: string, on: boolean) => {
    if (!on) return [];
    const now = await q.query<{ value: string }>('SELECT value FROM bridge_kv WHERE key = $1', [key]);
    return [...now.rows.map((r) => r.value), ...(await versions(q, 'kv', since, [key])).map((v) => v.data.value)].map(list);
  };
  const pageOn = (page: string) => p.tenant.modules.has(page.split('.')[0] as never) && !features.disabledPages.has(page);
  const customers = !!order.customerId && features.capabilities.has('pos.customer_pricing');
  // the till chooses among all lists; field sales use them without the till's capability
  const lists = features.capabilities.has('pos.price_list_select') || (can(p.permissions, 'mobile_operations', 'create') && pageOn('basic-data.price-lists'));
  let promotions: Promotion[] = [];
  if (Number(order.discount) > 0 && p.tenant.modules.has('promotions') && !features.disabledResources.has('promotions')) {
    const now = await q.query<Row>('SELECT * FROM promotions');
    promotions = [...now.rows, ...(await versions(q, 'promotion', since)).map((v) => v.data)].filter((r) => r.is_active && !r.deleted_at).map((r) => ({
      id: r.id, name: r.name, kind: r.kind, value: r.value == null ? null : Number(r.value), buyQty: r.buy_qty, getQty: r.get_qty,
      itemId: r.item_id, categoryId: r.category_id, startsOn: r.starts_on, endsOn: r.ends_on, isActive: true,
    }));
  }
  return {
    items: await loadItems(q, [...new Set(all.map((l) => String(l.id ?? '')).filter((x) => x && x !== DELIVERY_ITEM_ID))], since),
    options,
    customerPrices: await saved('customer_prices', customers && pageOn('customers.pricing')),
    priceLists: await saved('price_lists', lists),
    customerDiscounts: await saved('customer_discounts', customers && Number(order.discount) > 0 && pageOn('customers.discounts')),
    promotions,
    days: [...new Set([-2, 0, 2].map((h) => day.format(at + h * HOUR)))], // a till near midnight or in a neighbouring time zone
  };
}

/** Reason the delivery fee is below the fee of the chosen zone, or null. */
async function feeProblem(q: Queryable, order: Record<string, any>): Promise<string | null> {
  const zone = order.delivery?.zoneId;
  if (order.type !== 'delivery' || typeof zone !== 'string' || !UUID.test(zone)) return null;
  const now = await q.query<Row>('SELECT fee FROM delivery_zones WHERE id = $1', [zone]);
  if (!now.rows.length) return null;
  const old = await versions(q, 'zone', new Date(issuedAt(order) - OLD_PRICE_GRACE_MS), [zone]);
  const min = Math.min(...[...now.rows, ...old.map((v) => v.data)].map((r) => Number(r.fee)));
  const fee = lines(order.items).filter((l) => l.id === DELIVERY_ITEM_ID).reduce((n, l) => n + toMinor(Number(l.totalItemPrice) * Number(l.quantity)), 0);
  return fee < min ? `رسوم التوصيل ${fromMinor(fee)} أقل من رسوم المنطقة ${fromMinor(min)}` : null;
}

/** Problems of NEW invoices by order id. Changes of a stored invoice are guarded by bridgeGuard. */
export async function salePricingProblems(q: Queryable, p: TenantPrincipal, fresh: Upsert[], sent: SyncBody): Promise<Map<string, { code: string; reason: string }>> {
  const out = new Map<string, { code: string; reason: string }>();
  const anyPrice = can(p.permissions, 'pos', 'price_override');
  const anyDiscount = can(p.permissions, 'pos', 'discount') || can(p.permissions, 'sales_invoices', 'discount');
  if (anyPrice && anyDiscount) return out;
  for (const { id, data: o } of fresh) {
    if (o.status === 'cancelled') continue; // carries no money and can never be reopened
    const discounted = !anyDiscount && Number(o.discount) > 0;
    let rest: Line[] = [];
    if (discounted && o.tableId) {
      const table = sent.collections?.tables?.upsert?.find((t) => t.id === String(o.tableId))?.data as Row | undefined;
      rest = lines(table?.tab?.batches).flatMap((b) => lines(b.lines));
    }
    const facts = await loadFacts(q, p, o, rest);
    const price = anyPrice ? null : priceProblem(o, facts) ?? await feeProblem(q, o);
    if (price) { out.set(id, { code: 'PRICE_NOT_ALLOWED', reason: price }); continue; }
    const discount = discounted ? discountProblem(o, facts, rest) : null;
    if (discount) out.set(id, { code: 'DISCOUNT_NOT_ALLOWED', reason: discount });
  }
  return out;
}

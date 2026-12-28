// Modifier groups (G2): management, linking to menu items, what the sales screen loads, and the review of the
// choices on new invoices. Item and stock ids are the ids the POS knows (legacy text ids), see migration 0016.
import { can, type Action } from '../../core/permissions/engine';
import type { CartItem } from '../../types';
import { fromMinor, toMinor } from '../../services/money';
import { modifierDifferences, NO_MODIFIERS, type ModifierConfig, type ModifierGroup } from '../../services/pos/modifiers';
import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import { AppError, forbidden, notFound } from '../http/errors';

export interface AdminModifierGroup extends ModifierGroup {
  sort: number;
  active: boolean;
  options: (ModifierGroup['options'][number] & { active: boolean })[];
}

const invalid = (message: string) => new AppError(422, 'VALIDATION_FAILED', message);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const enabled = (p: TenantPrincipal) => p.tenant.modules.has('modifiers') && !p.tenant.features.disabledResources.has('modifiers');
function need(p: TenantPrincipal, resource: string, action: Action) {
  if (!can(p.permissions, resource, action)) throw forbidden();
}
function needOn(p: TenantPrincipal) {
  if (!enabled(p)) throw new AppError(403, 'FEATURE_DISABLED', 'هذا القسم غير مفعّل لمتجرك');
}
const audit = (q: Queryable, p: TenantPrincipal, action: string, resource: string, id: string | null, changes: unknown, ip?: string) =>
  q.query('INSERT INTO audit_log (user_id, action, resource, record_id, changes, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [p.userId, action, resource, id, JSON.stringify(changes), ip ?? null]);

async function loadGroups(q: Queryable, activeOnly: boolean): Promise<AdminModifierGroup[]> {
  const groups = await q.query<Record<string, any>>(
    `SELECT * FROM modifier_groups WHERE deleted_at IS NULL ${activeOnly ? 'AND is_active' : ''} ORDER BY sort_order, created_at, id`);
  const options = await q.query<Record<string, any>>(
    `SELECT * FROM modifier_options WHERE deleted_at IS NULL ${activeOnly ? 'AND is_active' : ''} ORDER BY sort_order, created_at, id`);
  return groups.rows.map((g) => ({
    id: g.id, nameAr: g.name_ar, nameEn: g.name_en, min: g.min_select, max: g.max_select, sort: g.sort_order, active: g.is_active,
    options: options.rows.filter((o) => o.group_id === g.id).map((o) => ({
      id: o.id, nameAr: o.name_ar, nameEn: o.name_en, price: fromMinor(Number(o.price)), active: o.is_active,
      inventoryItemId: o.inventory_item_id, inventoryQty: o.inventory_qty == null ? null : Number(o.inventory_qty), inventoryUnit: o.inventory_unit,
    })),
  }));
}

async function loadLinks(q: Queryable): Promise<Record<string, string[]>> {
  const { rows } = await q.query<{ item_id: string; group_id: string }>('SELECT item_id, group_id FROM item_modifier_groups ORDER BY item_id, sort_order, group_id');
  const items: Record<string, string[]> = {};
  for (const r of rows) (items[r.item_id] ??= []).push(r.group_id);
  return items;
}

/** What the sales screen loads. Anyone who may sell gets it; an empty answer when the store has it switched off. */
export async function posModifiers(p: TenantPrincipal): Promise<ModifierConfig> {
  if (!can(p.permissions, 'pos', 'create') && !can(p.permissions, 'modifiers', 'view')) throw forbidden();
  if (!enabled(p)) return NO_MODIFIERS;
  return { groups: await loadGroups(p.db, true), items: await loadLinks(p.db) };
}

/** Management screen and item form: everything, including inactive groups and options. */
export async function adminModifiers(p: TenantPrincipal): Promise<{ groups: AdminModifierGroup[]; items: Record<string, string[]> }> {
  if (!can(p.permissions, 'modifiers', 'view') && !can(p.permissions, 'items', 'update')) throw forbidden();
  needOn(p);
  return { groups: await loadGroups(p.db, false), items: await loadLinks(p.db) };
}

interface OptionInput { id?: string; nameAr: string; nameEn: string; price: number; itemId: string | null; qty: number | null; unit: string | null; active: boolean }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, lo: number, hi: number, what: string) => {
  if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) throw invalid(`${what} غير صالح`);
  return v as number;
};

function parseGroup(input: unknown) {
  if (!input || typeof input !== 'object') throw invalid('بيانات غير صالحة');
  const g = input as Record<string, unknown>;
  const nameAr = text(g.nameAr, 80);
  if (!nameAr) throw invalid('اسم المجموعة مطلوب');
  const min = int(g.min ?? 0, 0, 50, 'الحد الأدنى');
  const max = int(g.max ?? 1, 1, 50, 'الحد الأقصى');
  if (min > max) throw invalid('الحد الأدنى أكبر من الحد الأقصى');
  if (!Array.isArray(g.options) || g.options.length === 0 || g.options.length > 50) throw invalid('أضف خياراً واحداً على الأقل (بحد أقصى 50)');
  const options = g.options.map((raw): OptionInput => {
    const o = (raw ?? {}) as Record<string, unknown>;
    const name = text(o.nameAr, 80);
    if (!name) throw invalid('اسم الخيار مطلوب');
    const price = Number(o.price ?? 0);
    if (!Number.isFinite(price) || price < 0 || price > 100_000) throw invalid('سعر الخيار لا يكون سالباً');
    const itemId = text(o.inventoryItemId, 200) || null;
    const qty = itemId ? Number(o.inventoryQty) : null;
    if (itemId && !(Number.isFinite(qty) && qty! > 0 && qty! <= 100_000)) throw invalid('أدخل كمية الخامة المستهلكة');
    return {
      ...(typeof o.id === 'string' && UUID.test(o.id) ? { id: o.id } : {}),
      nameAr: name, nameEn: text(o.nameEn, 80) || name, price, itemId, qty, unit: itemId ? text(o.inventoryUnit, 20) || null : null, active: o.active !== false,
    };
  });
  return { nameAr, nameEn: text(g.nameEn, 80) || nameAr, min, max, sort: int(g.sort ?? 0, 0, 100_000, 'الترتيب'), active: g.active !== false, options };
}

/** Create (no id) or replace a group with its options; option ids are kept so open carts stay matched. */
export async function saveModifierGroup(p: TenantPrincipal, id: string | null, input: unknown, ip?: string): Promise<AdminModifierGroup> {
  need(p, 'modifiers', id ? 'update' : 'create');
  needOn(p);
  if (id && !UUID.test(id)) throw notFound();
  const g = parseGroup(input);
  const saved = await p.db.tx(async (q) => {
    const values = [g.nameAr, g.nameEn, g.min, g.max, g.sort, g.active];
    const r = id
      ? await q.query<{ id: string }>(
        'UPDATE modifier_groups SET name_ar = $1, name_en = $2, min_select = $3, max_select = $4, sort_order = $5, is_active = $6, updated_at = now() WHERE id = $7 AND deleted_at IS NULL RETURNING id', [...values, id])
      : await q.query<{ id: string }>('INSERT INTO modifier_groups (name_ar, name_en, min_select, max_select, sort_order, is_active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', values);
    const groupId = r.rows[0]?.id;
    if (!groupId) throw notFound();
    const kept: string[] = [];
    for (const [sort, o] of g.options.entries()) {
      const fields = [o.nameAr, o.nameEn, toMinor(o.price), o.itemId, o.qty, o.unit, sort, o.active, groupId];
      const updated = o.id
        ? await q.query<{ id: string }>(
          'UPDATE modifier_options SET name_ar = $1, name_en = $2, price = $3, inventory_item_id = $4, inventory_qty = $5, inventory_unit = $6, sort_order = $7, is_active = $8, deleted_at = NULL WHERE group_id = $9 AND id = $10 RETURNING id', [...fields, o.id])
        : { rows: [] as { id: string }[] };
      const row = updated.rows[0] ?? (await q.query<{ id: string }>(
        'INSERT INTO modifier_options (name_ar, name_en, price, inventory_item_id, inventory_qty, inventory_unit, sort_order, is_active, group_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id', fields)).rows[0];
      kept.push(row.id);
    }
    await q.query('UPDATE modifier_options SET deleted_at = now() WHERE group_id = $1 AND deleted_at IS NULL AND NOT (id = ANY($2::uuid[]))', [groupId, kept]);
    await audit(q, p, id ? 'update' : 'create', 'modifiers', groupId, g, ip);
    return groupId;
  });
  return (await loadGroups(p.db, false)).find((x) => x.id === saved)!;
}

/** Soft delete: old invoices keep their own copy of the choice. */
export async function deleteModifierGroup(p: TenantPrincipal, id: string, ip?: string): Promise<void> {
  need(p, 'modifiers', 'delete');
  needOn(p);
  if (!UUID.test(id)) throw notFound();
  await p.db.tx(async (q) => {
    const r = await q.query('UPDATE modifier_groups SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id', [id]);
    if (!r.rows.length) throw notFound();
    await q.query('DELETE FROM item_modifier_groups WHERE group_id = $1', [id]);
    await audit(q, p, 'delete', 'modifiers', id, {}, ip);
  });
}

/** Which groups one menu item asks about, in order. */
export async function setItemModifierGroups(p: TenantPrincipal, itemId: string, input: unknown, ip?: string): Promise<void> {
  if (!can(p.permissions, 'items', 'update') && !can(p.permissions, 'items', 'create') && !can(p.permissions, 'modifiers', 'update')) throw forbidden();
  needOn(p);
  const ids = (input as { groupIds?: unknown } | null)?.groupIds;
  if (!itemId || itemId.length > 200 || !Array.isArray(ids) || ids.length > 30 || !ids.every((x) => typeof x === 'string' && UUID.test(x))) {
    throw invalid('بيانات غير صالحة');
  }
  await p.db.tx(async (q) => {
    await q.query('DELETE FROM item_modifier_groups WHERE item_id = $1', [itemId]);
    for (const [sort, groupId] of [...new Set(ids as string[])].entries()) {
      const r = await q.query(
        'INSERT INTO item_modifier_groups (item_id, group_id, sort_order) SELECT $1, id, $3 FROM modifier_groups WHERE id = $2 AND deleted_at IS NULL RETURNING group_id',
        [itemId, groupId, sort]);
      if (!r.rows.length) throw invalid('مجموعة غير موجودة');
    }
    await audit(q, p, 'update', 'item_modifiers', itemId, { groupIds: ids }, ip);
  });
}

/**
 * New invoices only: record (never refuse) choices that differ from the current settings, because a till that was
 * offline may hold an older price.
 */
export async function auditModifierChoices(q: Queryable, p: TenantPrincipal, orders: Record<string, unknown>[], ip?: string): Promise<void> {
  if (!orders.length || !enabled(p)) return;
  const config: ModifierConfig = { groups: await loadGroups(q, true), items: await loadLinks(q) };
  if (!config.groups.length) return;
  for (const order of orders) {
    const lines = (Array.isArray(order.items) ? order.items : []).filter((l): l is CartItem => !!l && typeof l === 'object');
    const differences = modifierDifferences(lines, config);
    if (differences.length) await audit(q, p, 'modifier_mismatch', 'orders', String(order.id), { differences: differences.slice(0, 20) }, ip);
  }
}

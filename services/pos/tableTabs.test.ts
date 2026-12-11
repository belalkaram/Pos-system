import { describe, expect, it } from 'vitest';
import type { CartItem, Table } from '../../types';
import {
  billTotals, equalShares, freeTable, hasTab, lineKey, mergeLines, mergeTabs, pendingBatches, removeFromTab,
  sendToTable, setBatchStatus, tabLines, takeLines, transferTab,
} from './tableTabs';

const line = (id: string, price: number, quantity: number, extra: Partial<CartItem> = {}): CartItem => ({
  id, nameAr: id, nameEn: id, basePrice: price, categoryId: 'c', image: 'data:image/png;base64,AAAA', available: true,
  variants: [], addons: [], quantity, notes: '', selectedAddons: [], totalItemPrice: price, ...extra,
} as CartItem);

const T = (id: string, o: Partial<Table> = {}): Table => ({ id, name: id, capacity: 4, status: 'available', ...o });
const NOW = '2026-12-11T12:00:00.000Z';

const send = (t: Table, lines: CartItem[], id = 'b1') => {
  const r = sendToTable(t, lines, NOW, id);
  if (!r.ok) throw new Error((r as { error: string }).error);
  return r.value;
};

describe('table tabs', () => {
  it('sending a round opens the tab, occupies the table and drops pictures', () => {
    const t = send(T('t1'), [line('latte', 15, 2), line('cake', 12, 1)]);
    expect(t.status).toBe('occupied');
    expect(hasTab(t)).toBe(true);
    expect(t.tab!.batches[0].status).toBe('pending');
    expect(t.tab!.batches[0].lines.every((l) => l.image === '')).toBe(true);
    expect(tabLines(t).map((l) => [l.id, l.quantity])).toEqual([['latte', 2], ['cake', 1]]);
  });

  it('a second round is a new batch; same lines combine on the bill', () => {
    let t = send(T('t1'), [line('latte', 15, 1)]);
    t = send(t, [line('latte', 15, 2)], 'b2');
    expect(t.tab!.batches).toHaveLength(2);
    expect(tabLines(t)).toHaveLength(1);
    expect(tabLines(t)[0].quantity).toBe(3);
  });

  it('size, add-ons, note and price keep lines apart', () => {
    const a = line('latte', 15, 1);
    const big = line('latte', 19, 1, { selectedVariant: { id: 'L', nameAr: 'كبير', nameEn: 'L', price: 4 } });
    const noted = line('latte', 15, 1, { notes: 'بدون سكر' });
    expect(new Set([lineKey(a), lineKey(big), lineKey(noted)]).size).toBe(3);
    expect(mergeLines([a, big, noted, { ...a }])).toHaveLength(3);
  });

  it('refuses empty rounds and a table busy with a paid kitchen order', () => {
    expect(sendToTable(T('t1'), [], NOW, 'b').ok).toBe(false);
    const busy = T('t1', { status: 'occupied', currentOrderId: '17' });
    expect(sendToTable(busy, [line('x', 1, 1)], NOW, 'b')).toEqual({ ok: false, error: 'table_busy' });
  });

  it('kitchen status per round; pending rounds are listed', () => {
    let t = send(T('t1'), [line('a', 5, 1)]);
    t = send(t, [line('b', 5, 1)], 'b2');
    t = setBatchStatus(t, 'b1', 'served');
    expect(pendingBatches(t).map((b) => b.id)).toEqual(['b2']);
  });

  it('transfer moves the bill to an empty table only', () => {
    const from = send(T('t1'), [line('a', 5, 1)]);
    const r = transferTab(from, T('t2'));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value[0].status).toBe('available');
      expect(r.value[0].tab).toBeUndefined();
      expect(tabLines(r.value[1])[0].id).toBe('a');
    }
    expect(transferTab(from, send(T('t3'), [line('b', 1, 1)]))).toEqual({ ok: false, error: 'target_busy' });
    expect(transferTab(T('t4'), T('t5'))).toEqual({ ok: false, error: 'no_tab' });
  });

  it('merge puts both bills on the target and frees the source', () => {
    const a = send(T('t1'), [line('latte', 15, 1)]);
    const b = send(T('t2'), [line('latte', 15, 2), line('cake', 12, 1)], 'b9');
    const r = mergeTabs(a, b);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const [target, source] = r.value;
      expect(tabLines(target).map((l) => [l.id, l.quantity])).toEqual([['latte', 3], ['cake', 1]]);
      expect(source.status).toBe('available');
      expect(hasTab(source)).toBe(false);
    }
    expect(mergeTabs(a, a).ok).toBe(false);
  });

  it('split by items: take part, keep the rest; bad picks are refused', () => {
    const lines = [line('latte', 15, 3), line('cake', 12, 1)];
    const r = takeLines(lines, [1, 1]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.taken.map((l) => [l.id, l.quantity])).toEqual([['latte', 1], ['cake', 1]]);
      expect(r.value.rest.map((l) => [l.id, l.quantity])).toEqual([['latte', 2]]);
    }
    expect(takeLines(lines, [4, 0])).toEqual({ ok: false, error: 'bad_quantity' });
    expect(takeLines(lines, [0, 0])).toEqual({ ok: false, error: 'nothing_selected' });
    expect(takeLines(lines, [-1, 0])).toEqual({ ok: false, error: 'bad_quantity' });
  });

  it('paying part removes it from the oldest rounds first; paying all frees the table', () => {
    let t = send(T('t1'), [line('latte', 15, 1)]);
    t = send(t, [line('latte', 15, 2), line('cake', 12, 1)], 'b2');
    const part = removeFromTab(t, [line('latte', 15, 2)]);
    expect(part.ok).toBe(true);
    if (!part.ok) return;
    expect(part.value.tab!.batches.map((b) => b.id)).toEqual(['b2']);
    expect(tabLines(part.value).map((l) => [l.id, l.quantity])).toEqual([['latte', 1], ['cake', 1]]);
    const all = removeFromTab(part.value, tabLines(part.value));
    expect(all.ok && all.value.status).toBe('available');
    expect(all.ok && all.value.tab).toBeUndefined();
    expect(removeFromTab(part.value, [line('latte', 15, 5)])).toEqual({ ok: false, error: 'not_on_table' });
  });

  it('bill totals are halala-exact with VAT-inclusive prices and dine-in service', () => {
    const t = billTotals([line('latte', 15, 2), line('cake', 12, 1)], { taxRate: 0.15, serviceRate: 0 }, true);
    expect(t.total).toBe(42);
    expect(Math.round((t.subtotal + t.serviceCharge + t.tax) * 100)).toBe(4200);
    const s = billTotals([line('a', 100, 1)], { taxRate: 0.15, serviceRate: 0.1 }, true);
    expect(Math.round((s.subtotal + s.serviceCharge + s.tax) * 100)).toBe(Math.round(s.total * 100));
  });

  it('equal shares add up to the total exactly', () => {
    expect(equalShares(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(equalShares(10, 4).reduce((a, b) => a + b, 0)).toBeCloseTo(10, 10);
    expect(equalShares(5, 0)).toEqual([5]);
  });

  it('freeing clears the bill', () => {
    const t = freeTable(send(T('t1'), [line('a', 1, 1)]));
    expect(t).toEqual(T('t1'));
  });
});

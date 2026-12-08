import { describe, expect, it } from 'vitest';
import { diffCollection, emptySnapshot, mergeRemote, snapshotFrom } from './sync';

const rows = (...ids: string[]) => ids.map((id, i) => ({ id, seq: i + 1, data: { id, v: 0 } }));

describe('web bridge diff', () => {
  it('first sync uploads everything in order', () => {
    const { diff, next } = diffCollection(emptySnapshot(), [{ id: 'a' }, { id: 'b' }]);
    expect(diff.upsert!.map((u) => [u.id, u.seq])).toEqual([['a', 1], ['b', 2]]);
    expect(diff.delete).toBeUndefined();
    expect(next.order).toEqual(['a', 'b']);
  });

  it('sends nothing when nothing changed', () => {
    const snap = snapshotFrom(rows('a', 'b'));
    expect(diffCollection(snap, [{ id: 'a', v: 0 }, { id: 'b', v: 0 }]).diff).toEqual({});
  });

  it('sends only edited, added and deleted records', () => {
    const snap = snapshotFrom(rows('a', 'b', 'c'));
    const { diff } = diffCollection(snap, [{ id: 'a', v: 1 }, { id: 'c', v: 0 }, { id: 'd', v: 0 }]);
    expect(diff.upsert!.map((u) => u.id)).toEqual(['a', 'd']);
    expect(diff.delete).toEqual(['b']);
  });

  it('prepend / insert / append keep the server order without renumbering existing records', () => {
    const snap = snapshotFrom(rows('a', 'b'));
    const { diff } = diffCollection(snap, [{ id: 'new0', v: 0 }, { id: 'a', v: 0 }, { id: 'mid', v: 0 }, { id: 'b', v: 0 }, { id: 'end', v: 0 }]);
    const seq = Object.fromEntries(diff.upsert!.map((u) => [u.id, u.seq]));
    expect(Object.keys(seq).sort()).toEqual(['end', 'mid', 'new0']);
    expect(seq.new0).toBeLessThan(1);
    expect(seq.mid).toBeGreaterThan(1);
    expect(seq.mid).toBeLessThan(2);
    expect(seq.end).toBeGreaterThan(2);
  });

  it('a real re-order renumbers the collection', () => {
    const snap = snapshotFrom(rows('a', 'b', 'c'));
    const { diff } = diffCollection(snap, [{ id: 'c', v: 0 }, { id: 'a', v: 0 }, { id: 'b', v: 0 }]);
    expect(diff.upsert!.map((u) => [u.id, u.seq])).toEqual([['c', 1], ['a', 2], ['b', 3]]);
  });

  it('records without id get positional ids; duplicates are not sent twice', () => {
    const { diff } = diffCollection(emptySnapshot(), [{ name: 'x' }, { id: 'a' }, { id: 'a' }]);
    expect(diff.upsert!.map((u) => u.id)).toEqual(['__idx_0', 'a']);
  });
});

describe('web bridge merge of remote changes', () => {
  it('updates in place, removes deletes and inserts new records by server order', () => {
    const snap = snapshotFrom(rows('a', 'b', 'c'));
    const local = [{ id: 'a', v: 0 }, { id: 'b', v: 0 }, { id: 'c', v: 0 }];
    const { items, snapshot } = mergeRemote(local, {
      upsert: [{ id: 'b', seq: 2, data: { id: 'b', v: 9 } }, { id: 'x', seq: 2.5, data: { id: 'x', v: 1 } }],
      delete: ['a'],
    }, snap);
    expect(items).toEqual([{ id: 'b', v: 9 }, { id: 'x', v: 1 }, { id: 'c', v: 0 }]);
    expect(snapshot.order).toEqual(['b', 'x', 'c']);
    // after merging, the next local diff has nothing to send back (no echo)
    expect(diffCollection(snapshot, items).diff).toEqual({});
  });

  it('keeps local records that are not on the server yet', () => {
    const snap = snapshotFrom(rows('a'));
    const { items } = mergeRemote([{ id: 'a', v: 0 }, { id: 'local', v: 5 }], { upsert: [{ id: 'r', seq: 7, data: { id: 'r' } }] }, snap);
    expect(items.map((i: any) => i.id)).toEqual(['a', 'r', 'local']);
  });
});

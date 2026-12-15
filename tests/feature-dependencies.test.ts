import { describe, it, expect } from 'vitest';
import {
  ALL_PAGES,
  CAPABILITIES,
  CAPABILITY_BY_ID,
  MODULE_BY_ID,
  MODULES,
  PAGE_BY_ID,
  type DependencyDef,
} from '../core/modules/registry';

function resolveTarget(target: string): { exists: boolean; isLocked: boolean } {
  if (target.startsWith('module:')) {
    const m = MODULE_BY_ID.get(target.slice(7));
    return { exists: !!m, isLocked: !!m?.core };
  }
  if (target.startsWith('page:')) {
    const pg = PAGE_BY_ID.get(target.slice(5));
    return { exists: !!pg, isLocked: pg?.lock === 'locked' };
  }
  if (target.startsWith('cap:')) {
    const c = CAPABILITY_BY_ID.get(target.slice(4));
    return { exists: !!c, isLocked: false };
  }
  return { exists: false, isLocked: false };
}

function collectHardGraph(): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  const add = (from: string, deps?: readonly DependencyDef[]) => {
    const edges = graph.get(from) ?? [];
    for (const d of deps ?? []) {
      if (d.kind === 'hard') edges.push(d.target);
    }
    graph.set(from, edges);
  };
  for (const m of MODULES) {
    const mKey = `module:${m.id}`;
    add(mKey, m.dependsOn);
    for (const req of m.requires ?? []) {
      graph.get(mKey)!.push(`module:${req}`);
    }
    for (const pg of m.pages) {
      add(`page:${pg.id}`, pg.dependsOn);
    }
  }
  for (const c of CAPABILITIES) {
    const cKey = `cap:${c.id}`;
    add(cKey, c.dependsOn);
    graph.get(cKey)!.push(`page:${c.pageId}`);
  }
  return graph;
}

describe('feature dependencies (F2)', () => {
  it('every dependency target resolves to an existing module, page, or capability', () => {
    let totalDeps = 0;
    for (const m of MODULES) {
      for (const d of m.dependsOn ?? []) {
        totalDeps++;
        expect(resolveTarget(d.target).exists, `module ${m.id} -> ${d.target}`).toBe(true);
        expect(d.impactAr.trim().length).toBeGreaterThan(0);
      }
    }
    for (const pg of ALL_PAGES) {
      for (const d of pg.dependsOn ?? []) {
        totalDeps++;
        expect(resolveTarget(d.target).exists, `page ${pg.id} -> ${d.target}`).toBe(true);
        expect(d.impactAr.trim().length).toBeGreaterThan(0);
      }
    }
    for (const c of CAPABILITIES) {
      for (const d of c.dependsOn ?? []) {
        totalDeps++;
        expect(resolveTarget(d.target).exists, `cap ${c.id} -> ${d.target}`).toBe(true);
        expect(d.impactAr.trim().length).toBeGreaterThan(0);
      }
    }
    expect(totalDeps).toBe(54);
  });

  it('has no cycles in hard dependencies', () => {
    const graph = collectHardGraph();
    const state = new Map<string, 'visiting' | 'done'>();

    const dfs = (node: string) => {
      const s = state.get(node);
      if (s === 'visiting') throw new Error(`Hard dependency cycle detected at ${node}`);
      if (s === 'done') return;
      state.set(node, 'visiting');
      for (const next of graph.get(node) ?? []) dfs(next);
      state.set(node, 'done');
    };

    for (const node of graph.keys()) dfs(node);
  });

  it('no locked page has a hard dependency on a non-locked page or non-core module', () => {
    for (const pg of ALL_PAGES) {
      if (pg.lock !== 'locked') continue;
      for (const d of pg.dependsOn ?? []) {
        if (d.kind === 'hard') {
          expect(resolveTarget(d.target).isLocked, `locked page ${pg.id} hard-depends on unlocked ${d.target}`).toBe(true);
        }
      }
    }
  });
});

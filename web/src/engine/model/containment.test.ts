// SPDX-License-Identifier: GPL-3.0-only
// Goal 3 slices 1, 2 and 7 (docs/archive/ux-adoption-plan.md): automatic
// membership from geometry. Enclosure including touching edges, smallest-area
// parent with a document-order tie-break, cycle-safe candidates, bounded depth,
// idempotence, drag-direction independence, unrelated membership survival, and
// the delete/clipboard clean-ups.
import { describe, expect, it } from 'vitest';
import type { Rect } from '../render/viewport';
import { parsePDL } from '../format/parser';
import { printDoc } from '../format/printer';
import { MAX_BOUNDARY_DEPTH, parentMap } from './parents';
import {
  candidateParents,
  chooseParent,
  encloses,
  isUsableRect,
  pruneMembership,
  reconcileContainment,
  remapMembership,
  type ContainmentResult,
} from './containment';
import type { Doc, Obj } from './types';

const HEAD = 'pcd 1.0\n\n';

const parse = (text: string): Doc => {
  const res = parsePDL(HEAD + text);
  expect(res.doc, JSON.stringify(res.diagnostics)).not.toBeNull();
  return res.doc as Doc;
};

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

const geo = (entries: Record<string, Rect>): Map<string, Rect> => new Map(Object.entries(entries));

/** Untouched objects keep their identity, so the result can be snapshotted cheaply. */
const ids = (result: ContainmentResult): string[] => [...result.changedIds].sort();

/** parentMap only reads `objects`, so a projection over a result needs no full doc. */
const asDoc = (objects: Obj[]): Doc => ({
  irVersion: 16,
  formatVersion: '1.0',
  imports: [],
  icons: [],
  objects,
  links: [],
  flows: [],
});

const parents = (result: ContainmentResult): Map<string, string> => new Map(parentMap(asDoc(result.objects)));

const apply = (doc: Doc, result: ContainmentResult): Doc => ({ ...doc, objects: result.objects });

const byId = (doc: Doc, id: string): Obj => doc.objects.find((object) => object.id === id) as Obj;

describe('enclosure geometry (§3.4 rule 1)', () => {
  it('accepts full containment, including edges that merely touch', () => {
    expect(encloses(rect(0, 0, 100, 100), rect(10, 10, 20, 20))).toBe(true);
    expect(encloses(rect(0, 0, 100, 100), rect(0, 0, 100, 100))).toBe(true);
    expect(encloses(rect(0, 0, 100, 100), rect(80, 80, 20, 20))).toBe(true);
    expect(encloses(rect(0, 0, 100, 100), rect(0, 40, 100, 20))).toBe(true);
  });

  it('rejects partial overlap, disjoint areas and overhangs of one unit', () => {
    expect(encloses(rect(0, 0, 100, 100), rect(50, 50, 60, 20))).toBe(false);
    expect(encloses(rect(0, 0, 100, 100), rect(200, 200, 10, 10))).toBe(false);
    expect(encloses(rect(0, 0, 100, 100), rect(-1, 10, 20, 20))).toBe(false);
    expect(encloses(rect(0, 0, 100, 100), rect(10, 10, 20, 91))).toBe(false);
  });

  it('rejects zero-size and non-finite geometry in either position', () => {
    expect(encloses(rect(0, 0, 0, 100), rect(0, 0, 0, 0))).toBe(false);
    expect(encloses(rect(0, 0, 100, 100), rect(10, 10, 0, 20))).toBe(false);
    expect(encloses(rect(0, 0, Number.NaN, 100), rect(10, 10, 5, 5))).toBe(false);
    expect(encloses(rect(0, 0, 100, 100), rect(10, 10, Number.POSITIVE_INFINITY, 5))).toBe(false);
    expect(encloses(undefined, rect(10, 10, 5, 5))).toBe(false);
    expect(isUsableRect(rect(0, 0, 1, 1))).toBe(true);
    expect(isUsableRect(rect(0, 0, 0, 1))).toBe(false);
  });
});

describe('smallest enclosing parent (§3.4 rules 1–3)', () => {
  const nested = parse(
    'group outer "Outer" { contains inner }\n' +
      'group inner "Inner" { contains api }\n' +
      'component api "API"\n',
  );
  const boxes = geo({
    outer: rect(0, 0, 400, 300),
    inner: rect(20, 20, 200, 150),
    api: rect(40, 40, 80, 50),
  });

  it('picks the innermost enclosing boundary for a nested member', () => {
    expect(chooseParent(nested, boxes, 'api')?.id).toBe('inner');
    expect(candidateParents(nested, boxes, 'api').map((group) => group.id)).toEqual(['inner', 'outer']);
  });

  it('falls back to the outer boundary once the member leaves the inner one', () => {
    const moved = geo({ ...Object.fromEntries(boxes), api: rect(250, 40, 80, 50) });
    expect(chooseParent(nested, moved, 'api')?.id).toBe('outer');
    const result = reconcileContainment(nested, moved, ['api']);
    expect(ids(result)).toEqual(['api', 'inner', 'outer']);
    expect(byId(apply(nested, result), 'inner').contains).toEqual([]);
    expect(byId(apply(nested, result), 'outer').contains).toEqual(['inner', 'api']);
  });

  it('resolves equal areas by document order, not by drag order', () => {
    const doc = parse('group first "First"\ngroup second "Second"\ncomponent a "A"\n');
    const equal = geo({
      first: rect(0, 0, 100, 100),
      second: rect(0, 0, 100, 100),
      a: rect(10, 10, 10, 10),
    });
    expect(candidateParents(doc, equal, 'a').map((group) => group.id)).toEqual(['first', 'second']);
    expect(chooseParent(doc, equal, 'a')?.id).toBe('first');
    const reordered = parse('group second "Second"\ngroup first "First"\ncomponent a "A"\n');
    expect(chooseParent(reordered, equal, 'a')?.id).toBe('second');
  });

  it('ignores non-group objects, however tightly they enclose', () => {
    const doc = parse('system box "Box"\ncomponent a "A"\n');
    const boxes2 = geo({ box: rect(0, 0, 200, 200), a: rect(10, 10, 10, 10) });
    expect(candidateParents(doc, boxes2, 'a')).toEqual([]);
    expect(chooseParent(doc, boxes2, 'a')).toBeUndefined();
  });

  it('has no effect for partial overlap, zero size or missing geometry', () => {
    const outsider = parse('group g "G"\ncomponent a "A"\n');
    const partial = geo({ g: rect(0, 0, 100, 100), a: rect(50, 50, 100, 100) });
    expect(reconcileContainment(outsider, partial, ['a']).changedIds).toEqual([]);
    const member = parse('group g "G" { contains a }\ncomponent a "A"\n');
    const zero = geo({ g: rect(0, 0, 100, 100), a: rect(10, 10, 0, 0) });
    const zeroResult = reconcileContainment(member, zero, ['a']);
    expect(zeroResult.changedIds).toEqual([]);
    expect(zeroResult.objects).toBe(member.objects);
    const missing = geo({ g: rect(0, 0, 100, 100) });
    expect(reconcileContainment(member, missing, ['a']).changedIds).toEqual([]);
  });

  it('drops membership once the object is fully outside every boundary', () => {
    const doc = parse('group g "G" { contains a }\ncomponent a "A"\n');
    const outside = geo({ g: rect(0, 0, 100, 100), a: rect(400, 400, 40, 40) });
    const result = reconcileContainment(doc, outside, ['a']);
    expect(byId(apply(doc, result), 'g').contains).toEqual([]);
    expect([...result.changedIds].sort()).toEqual(['a', 'g']);
  });
});

describe('cycle-safe candidates and bounded depth (§3.4 rules 4–6)', () => {
  it('never proposes a candidate that would close a cycle', () => {
    const doc = parse('group a "A" { contains b }\ngroup b "B"\n');
    const loop = geo({ a: rect(10, 10, 100, 100), b: rect(0, 0, 200, 200) });
    // `b` encloses `a`, but making `b` the parent of `a` would close a -> b -> a.
    expect(candidateParents(doc, loop, 'a').map((group) => group.id)).toEqual([]);
    expect(reconcileContainment(doc, loop, ['a']).changedIds).toEqual([]);
  });

  it('refuses a candidate whose nesting would exceed the boundary depth limit', () => {
    const groups = Array.from({ length: MAX_BOUNDARY_DEPTH + 2 }, (_, index) => `g${index}`);
    const text = groups
      .map((id, index) =>
        index === groups.length - 1
          ? `group ${id} "G${index}"\n`
          : `group ${id} "G${index}" { contains ${groups[index + 1]} }\n`,
      )
      .join('');
    const doc = parse(text);
    const boxes: Record<string, Rect> = {};
    groups.forEach((id, index) => {
      boxes[id] = rect(index, index, 500 - index, 500 - index);
    });
    const deepest = groups[groups.length - 1] as string;
    const shallowest = groups[MAX_BOUNDARY_DEPTH - 1] as string;
    const member = parse('component leaf "Leaf"\n').objects[0] as Obj;
    const withLeaf: Doc = { ...doc, objects: [...doc.objects, member] };
    const leaf = rect(60, 60, 10, 10);
    const geometry = geo({ ...boxes, leaf });
    // The deepest groups already sit at the limit, so the parent is the last one
    // that still leaves room for one more level.
    expect(chooseParent(withLeaf, geometry, 'leaf')?.id).toBe(shallowest);
    expect(chooseParent(withLeaf, geometry, 'leaf')?.id).not.toBe(deepest);
  });

  it('accounts for the member\u2019s own subtree, not just its own level', () => {
    const chain = Array.from({ length: MAX_BOUNDARY_DEPTH }, (_, index) => `g${index}`);
    const text = chain
      .map((id, index) =>
        index === chain.length - 1 ? `group ${id} "G"\n` : `group ${id} "G" { contains ${chain[index + 1]} }\n`,
      )
      .join('');
    // The member is a group with a child, so taking the innermost parent would
    // need two further levels.
    const doc = parse(`${text}group member "Member" { contains child }\ncomponent child "Child"\n`);
    const boxes: Record<string, Rect> = {};
    chain.forEach((id, index) => {
      boxes[id] = rect(index, index, 600 - index, 600 - index);
    });
    boxes.member = rect(60, 60, 20, 20);
    boxes.child = rect(62, 62, 10, 10);
    expect(chooseParent(doc, geo(boxes), 'member')?.id).toBe(chain[chain.length - 2]);
  });

  it('survives an already cyclic document instead of recursing', () => {
    const doc = parse('group a "A" { contains b }\ngroup b "B" { contains a }\n');
    const loop = geo({ a: rect(0, 0, 100, 100), b: rect(10, 10, 20, 20) });
    expect(() => candidateParents(doc, loop, 'a')).not.toThrow();
    expect(() => reconcileContainment(doc, loop, ['a', 'b'])).not.toThrow();
  });
});

describe('reconciliation is idempotent and drag-direction independent', () => {
  const doc = parse('group g "G" { contains a }\ncomponent a "A"\ncomponent b "B"\n');

  it('repeating the same gesture changes nothing', () => {
    const geometry = geo({ g: rect(0, 0, 300, 300), a: rect(10, 10, 40, 40), b: rect(100, 100, 40, 40) });
    const first = reconcileContainment(doc, geometry, ['a', 'b']);
    expect([...ids(first)]).toEqual(['b', 'g']);
    const settled = apply(doc, first);
    const second = reconcileContainment(settled, geometry, ['a', 'b']);
    expect(second.changedIds).toEqual([]);
    expect(printDoc({ ...settled, objects: second.objects })).toBe(printDoc(settled));
  });

  it('produces the same document whether the object enters from the left or from below', () => {
    const target = geo({ g: rect(0, 0, 300, 300), a: rect(10, 100, 40, 40) });
    const fromLeft = apply(doc, reconcileContainment(doc, geo({ g: rect(0, 0, 300, 300), a: rect(400, 100, 40, 40) }), ['a']));
    const leftThen = apply(fromLeft, reconcileContainment(fromLeft, target, ['a']));
    const fromBelow = apply(doc, reconcileContainment(doc, geo({ g: rect(0, 0, 300, 300), a: rect(10, 400, 40, 40) }), ['a']));
    const belowThen = apply(fromBelow, reconcileContainment(fromBelow, target, ['a']));
    expect(parents({ objects: belowThen.objects, changedIds: [] })).toEqual(parents({ objects: leftThen.objects, changedIds: [] }));
    expect(printDoc(belowThen)).toBe(printDoc(leftThen));
  });

  it('keeps unrelated manual membership and unrelated geometry untouched', () => {
    const manual = parse(
      'group g "G" { contains a }\ngroup other "Other" { contains c }\ncomponent a "A"\ncomponent b "B"\ncomponent c "C"\n',
    );
    const geometry = geo({
      g: rect(0, 0, 200, 200),
      other: rect(1000, 0, 200, 200),
      a: rect(10, 10, 40, 40),
      b: rect(20, 20, 40, 40),
      c: rect(5000, 5000, 40, 40), // manual membership, geometry says otherwise
    });
    const result = reconcileContainment(manual, geometry, ['b']);
    expect(byId(apply(manual, result), 'other').contains).toEqual(['c']);
    expect(parentMap(asDoc(result.objects)).get('c')).toBe('other');
    expect(result.objects.filter((object) => object.id !== 'g')).toEqual(
      manual.objects.filter((object) => object.id !== 'g'),
    );
  });

  it('reconciles a multi-selection in one result with a stable changed-id list', () => {
    const multi = parse('group g "G"\ncomponent a "A"\ncomponent b "B"\n');
    const geometry = geo({ g: rect(0, 0, 300, 300), a: rect(10, 10, 40, 40), b: rect(100, 100, 40, 40) });
    const result = reconcileContainment(multi, geometry, ['b', 'a', 'b']);
    expect(byId(apply(multi, result), 'g').contains).toEqual(['a', 'b']);
    expect([...result.changedIds].sort()).toEqual(['a', 'b', 'g']);
  });

  it('is side-effect free: the input document is untouched and results are fresh', () => {
    const geometry = geo({ g: rect(0, 0, 300, 300), a: rect(10, 10, 40, 40), b: rect(50, 50, 40, 40) });
    const before = printDoc(doc);
    const snapshot = structuredClone(doc);
    const result = reconcileContainment(doc, geometry, ['b']);
    expect(printDoc(doc)).toBe(before);
    expect(doc).toEqual(snapshot);
    expect(result.objects).not.toBe(doc.objects);
    expect(byId(apply(doc, result), 'b')).toBe(byId(doc, 'b')); // unchanged object identity
  });
});

describe('delete and clipboard cleanup (slice 7)', () => {
  it('drops membership that points at a deleted or pasted-away object', () => {
    const doc = parse('group g "G" { contains a b }\ncomponent a "A"\ncomponent b "B"\n');
    const survivors = doc.objects.filter((object) => object.id !== 'b');
    const pruned = pruneMembership(survivors);
    expect(byId(apply(doc, pruned), 'g').contains).toEqual(['a']);
    expect(pruned.changedIds).toEqual(['g']);
    expect(pruneMembership(pruned.objects).changedIds).toEqual([]);
  });

  it('remaps duplicated ids and keeps only members that travelled with the copy', () => {
    const doc = parse('group g "G" { contains a outside }\ncomponent a "A"\ncomponent outside "O"\n');
    const copy = doc.objects.filter((object) => object.id === 'g' || object.id === 'a').map((o) => ({ ...o }));
    const result = remapMembership(copy, new Map([['g', 'g2'], ['a', 'a2']]));
    expect(byId({ ...doc, objects: result.objects }, 'g2').contains).toEqual(['a2']);
    expect(result.changedIds).toEqual(['g2', 'a2']);
  });

  it('leaves lists without stale ids identical', () => {
    const doc = parse('group g "G" { contains a }\ncomponent a "A"\n');
    expect(pruneMembership(doc.objects)).toMatchObject({ changedIds: [] });
    expect(pruneMembership(doc.objects).objects).toEqual(doc.objects);
  });
});

describe('property: random geometry stays stable, enclosed and acyclic', () => {
  // Deterministic PRNG so a failure is reproducible.
  const random = (seed: number): (() => number) => {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  };

  it('is idempotent, keeps every chosen parent enclosing and never cycles', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const next = random(seed);
      const boxes = new Map<string, Rect>();
      const objects: Obj[] = [];
      for (let index = 0; index < 6; index += 1) {
        const x = Math.floor(next() * 200);
        const y = Math.floor(next() * 200);
        boxes.set(`o${index}`, rect(x, y, 20 + Math.floor(next() * 120), 20 + Math.floor(next() * 120)));
        objects.push({ kind: index % 2 === 0 ? 'group' : 'component', id: `o${index}`, pos: { line: 1, col: 1 } });
      }
      const doc: Doc = asDoc(objects);
      const first = reconcileContainment(doc, boxes, objects.map((object) => object.id));
      const settled: Doc = { ...doc, objects: first.objects };
      expect(reconcileContainment(settled, boxes, objects.map((object) => object.id)).changedIds).toEqual([]);
      const map = parentMap(settled);
      for (const [member, parent] of map) {
        expect(encloses(boxes.get(parent), boxes.get(member))).toBe(true);
      }
      for (const id of map.keys()) {
        const seen = new Set<string>([id]);
        let current = map.get(id);
        while (current !== undefined) {
          expect(seen.has(current)).toBe(false);
          seen.add(current);
          current = map.get(current);
        }
      }
    }
  });
});

// SPDX-License-Identifier: GPL-3.0-only
// Goal 3 slices 3–6 (docs/UX-ADOPTION-IMPLEMENTATION-PLAN.md): the four ordering
// commands on the stable visual order, block moves for multi-selection, untouched
// explicit z, the safe-integer normalisation policy, and automatic boundary
// stacking at creation.
import { describe, expect, it } from 'vitest';
import { parsePDL } from '../format/parser';
import { printDoc } from '../format/printer';
import {
  MAX_Z,
  bringForward,
  bringToFront,
  normalizeStacking,
  sendBackward,
  sendToBack,
  stackBoundaryBelowContents,
  stackObjects,
  visualOrder,
  type StackingResult,
} from './stackingOps';
import type { Doc } from './types';

const parse = (text: string): Doc => {
  const res = parsePDL(`pcd 1.0\n\n${text}`);
  expect(res.doc, JSON.stringify(res.diagnostics)).not.toBeNull();
  return res.doc as Doc;
};

/** `visualOrder` only reads `objects`, so a result can be projected without a doc. */
const asDoc = (objects: Doc['objects']): Doc => ({
  irVersion: 16,
  formatVersion: '1.0',
  imports: [],
  icons: [],
  objects,
  links: [],
  flows: [],
});

const order = (result: StackingResult): string[] => visualOrder(asDoc(result.objects));
const byId = (holder: { objects: Doc['objects'] }, id: string) =>
  holder.objects.find((object) => object.id === id);

const apply = (doc: Doc, result: StackingResult): Doc => ({ ...doc, objects: result.objects });

describe('stable visual order', () => {
  it('sorts on (z, document index) and treats Auto as zero', () => {
    const objects = [
      { id: 'auto', z: undefined },
      { id: 'front', z: 2 },
      { id: 'back', z: -2 },
      { id: 'tie', z: 2 },
    ];
    expect(stackObjects(objects).map((object) => object.id)).toEqual(['back', 'auto', 'front', 'tie']);
  });

  it('returns an all-Auto document unchanged, so printing stays byte-identical', () => {
    const objects = [{ id: 'a', z: undefined }, { id: 'b', z: undefined }];
    expect(stackObjects(objects)).toBe(objects);
  });
});

describe('bring to front / send to back', () => {
  const doc = parse('component a "A"\ncomponent b "B"\ncomponent c "C"\n');

  it('moves the selection above and below every other object', () => {
    const front = bringToFront(doc, ['a']);
    expect(order(front)).toEqual(['b', 'c', 'a']);
    expect(byId(apply(doc, front), 'a')?.z).toBe(1);
    const back = sendToBack(doc, ['c']);
    expect(order(back)).toEqual(['c', 'a', 'b']);
    expect(byId(apply(doc, back), 'c')?.z).toBe(-1);
  });

  it('is a no-op when the block is already at the extreme', () => {
    const front = bringToFront(doc, ['c']);
    expect(front.changedIds).toEqual([]);
    expect(front.objects).toBe(doc.objects);
    const back = sendToBack(doc, ['a']);
    expect(back.changedIds).toEqual([]);
  });

  it('never touches the z of objects that did not move', () => {
    const stacked = parse('component a "A" { z 5 }\ncomponent b "B" { z -3 }\ncomponent c "C" { z 0 }\n');
    const result = bringToFront(stacked, ['a']);
    expect(result.changedIds).toEqual([]); // a is already on top
    const raised = bringToFront(stacked, ['b']);
    expect(byId(apply(stacked, raised), 'a')?.z).toBe(5);
    expect(byId(apply(stacked, raised), 'c')?.z).toBe(0);
    expect(visualOrder(apply(stacked, raised))).toEqual(['c', 'a', 'b']);
  });

  it('records an explicit z for an Auto object that is ordered', () => {
    const auto = parse('component a "A"\ncomponent b "B"\n');
    const result = bringToFront(auto, ['a']);
    expect(result.changedIds).toEqual(['a']);
    expect(byId(apply(auto, result), 'a')?.z).toBe(1);
    expect(byId(apply(auto, result), 'b')?.z).toBeUndefined();
  });
});

describe('bring forward / send backward cross one neighbour', () => {
  const doc = parse('component a "A"\ncomponent b "B"\ncomponent c "C"\n');

  it('swaps with exactly one visual neighbour', () => {
    const forward = bringForward(doc, ['a']);
    expect(order(forward)).toEqual(['b', 'a', 'c']);
    const backward = sendBackward(doc, ['c']);
    expect(order(backward)).toEqual(['a', 'c', 'b']);
  });

  it('is disabled at the ends and for empty selections', () => {
    expect(bringForward(doc, ['c']).changedIds).toEqual([]);
    expect(sendBackward(doc, ['a']).changedIds).toEqual([]);
    expect(bringForward(doc, []).changedIds).toEqual([]);
    expect(bringToFront(doc, ['nope']).changedIds).toEqual([]);
  });

  it('keeps equal-z and Auto document order stable for untouched objects', () => {
    const mixed = parse('component a "A" { z 2 }\ncomponent b "B"\ncomponent c "C" { z 2 }\ncomponent d "D"\n');
    expect(visualOrder(mixed)).toEqual(['b', 'd', 'a', 'c']);
    const result = bringForward(mixed, ['b']);
    expect(order(result)).toEqual(['d', 'b', 'a', 'c']);
    const after = apply(mixed, result);
    expect(byId(after, 'd')?.z).toBeUndefined();
    expect(byId(after, 'a')?.z).toBe(2);
    expect(byId(after, 'c')?.z).toBe(2);
  });
});

describe('multi-selection block moves', () => {
  const doc = parse('component a "A"\ncomponent b "B"\ncomponent c "C"\ncomponent d "D"\ncomponent e "E"\n');

  it('moves as one block and keeps internal order', () => {
    const front = bringToFront(doc, ['b', 'd']);
    expect(order(front)).toEqual(['a', 'c', 'e', 'b', 'd']);
    const back = sendToBack(doc, ['d', 'b']);
    expect(order(back)).toEqual(['b', 'd', 'a', 'c', 'e']);
  });

  it('makes a non-contiguous selection contiguous at its destination', () => {
    const forward = bringForward(doc, ['a', 'c']);
    expect(order(forward)).toEqual(['b', 'd', 'a', 'c', 'e']);
    const backward = sendBackward(doc, ['b', 'd']);
    expect(order(backward)).toEqual(['b', 'd', 'a', 'c', 'e']);
  });

  it('crosses only one neighbour however many members are selected', () => {
    const forward = bringForward(doc, ['b', 'c']);
    expect(order(forward)).toEqual(['a', 'd', 'b', 'c', 'e']);
  });
});

describe('safe-integer normalisation', () => {
  const extreme = parse(`component a "A" { z ${MAX_Z} }\ncomponent b "B" { z ${MAX_Z} }\ncomponent c "C"\n`);

  it('renumbers instead of overflowing when raising at the limit', () => {
    const result = bringForward(extreme, ['a']);
    expect(result.changedIds).not.toEqual([]);
    const zs = result.objects.map((object) => object.z);
    expect(zs.every((z) => Number.isSafeInteger(z))).toBe(true);
    expect(new Set(zs).size).toBe(zs.length);
    expect(order(result)).toEqual(['c', 'b', 'a']);
    expect(result.objects.some((object) => object.z === Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('preserves the relative order of objects it renumbers', () => {
    const result = normalizeStacking(extreme);
    expect(order(result)).toEqual(['c', 'a', 'b']);
    expect(apply(extreme, result).objects.map((object) => object.z)).toEqual([1, 2, 0]);
  });

  it('renumbers on underflow at the negative limit', () => {
    const low = parse(`component a "A" { z ${-MAX_Z} }\ncomponent b "B" { z ${-MAX_Z} }\ncomponent c "C"\n`);
    const result = sendToBack(low, ['c']);
    expect(result.objects.every((object) => Number.isSafeInteger(object.z))).toBe(true);
    expect(order(result)).toEqual(['c', 'a', 'b']);
  });
});

describe('automatic stacking for a new boundary (§3, automatic stacking)', () => {
  it('places a new boundary below the contents it encloses', () => {
    const doc = parse('group g "G" { contains a }\ncomponent a "A" { z 4 }\n');
    const result = stackBoundaryBelowContents(doc, 'g');
    expect(byId(apply(doc, result), 'g')?.z).toBe(3);
    expect(result.changedIds).toEqual(['g']);
  });

  it('places a new outer boundary below its child boundary', () => {
    const doc = parse('group outer "Outer" { contains inner }\ngroup inner "Inner" { contains a }\ncomponent a "A"\n');
    const withInner = apply(doc, stackBoundaryBelowContents(doc, 'inner'));
    const withOuter = apply(withInner, stackBoundaryBelowContents(withInner, 'outer'));
    expect(byId(withOuter, 'outer')?.z).toBeLessThan(byId(withOuter, 'inner')?.z as number);
    expect(byId(withOuter, 'inner')?.z).toBeLessThan(byId(withOuter, 'a')?.z ?? 0);
    expect(visualOrder(withOuter)).toEqual(['outer', 'inner', 'a']);
  });

  it('does nothing for an empty or missing group', () => {
    const doc = parse('group g "G"\ncomponent a "A"\n');
    expect(stackBoundaryBelowContents(doc, 'g').changedIds).toEqual([]);
    expect(stackBoundaryBelowContents(doc, 'ghost').changedIds).toEqual([]);
  });
});

describe('operations are deterministic and side-effect free', () => {
  const doc = parse('group g "G" { contains a }\ncomponent a "A" { z 3 }\ncomponent b "B"\ncomponent c "C" { z -1 }\n');

  it('returns equal results for equal input without mutating it', () => {
    const snapshot = printDoc(doc);
    const first = bringForward(doc, ['b']);
    const second = bringForward(doc, ['b']);
    expect(first).toEqual(second);
    expect(printDoc(doc)).toBe(snapshot);
    expect(first.objects).not.toBe(doc.objects);
    expect(byId(first, 'a')).toBe(byId(doc, 'a'));
    expect(byId(first, 'c')).toBe(byId(doc, 'c'));
  });

  it('is idempotent once the block reaches the extreme', () => {
    const front = bringToFront(doc, ['b']);
    const again = bringToFront(apply(doc, front), ['b']);
    expect(again.changedIds).toEqual([]);
  });

  it('keeps the object list in document order', () => {
    const result = sendToBack(doc, ['a']);
    expect(result.objects.map((object) => object.id)).toEqual(doc.objects.map((object) => object.id));
  });
});

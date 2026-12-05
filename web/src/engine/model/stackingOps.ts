// SPDX-License-Identifier: GPL-3.0-only
// Visual stacking order and the four ordering commands (FILE-FORMAT §3, user
// rule "Ordering commands"): *Bring to front*, *Bring forward*, *Send backward*
// and *Send to back*.
//
// One projection answers "what is painted on top": a stable sort on
// `(z ?? 0, document index)`. Every operation here is pure and immutable — it
// returns a fresh `objects` array plus the ids whose stacking actually changed,
// so a caller can commit one undo step and nothing else.
//
// No DOM, Preact or storage: the canvas, the properties panel, the context menu
// and later the CLI all call the same functions.

import { isBoundaryKind } from './types';
import type { Doc, Obj } from './types';

/** Largest magnitude `z` a document may store without losing precision. */
export const MAX_Z = Number.MAX_SAFE_INTEGER;

/** Effective stacking key: Auto is `0` and keeps document order. */
export const effectiveZ = (object: { z?: number }): number => object.z ?? 0;

/**
 * Bottom-to-top object projection with stable document-order ties. An all-Auto
 * document returns the input array unchanged, so files that never used explicit
 * ordering stay byte-identical.
 */
export function stackObjects<T extends { z?: number }>(objects: T[]): T[] {
  if (objects.every((object) => object.z === undefined)) return objects;
  return objects
    .map((object, index) => ({ object, index }))
    .sort((a, b) => effectiveZ(a.object) - effectiveZ(b.object) || a.index - b.index)
    .map(({ object }) => object);
}

/** The single typed result every stacking operation returns. */
export interface StackingResult {
  /** Object list in document order; unchanged objects keep their identity. */
  objects: Obj[];
  /** Ids whose `z` changed. Empty means "no committed change". */
  changedIds: string[];
}

/** Bottom-to-top visual order of a document, as object ids. */
export function visualOrder(doc: Doc): string[] {
  return stackObjects(doc.objects).map((object) => object.id);
}

/** `true` when both lists are the same ids in the same order. */
const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

const unchanged = (objects: Obj[]): StackingResult => ({ objects, changedIds: [] });

/**
 * Renumber every explicit `z` to consecutive integers in the current visual
 * order. The documented escape hatch for the safe-integer limits: relative order
 * is preserved, and no stored value becomes `Infinity`, wraps, or collides.
 */
export function normalizeStacking(doc: Doc): StackingResult {
  return normalizeOrdered(doc.objects, visualOrder(doc));
}

/** Selection in current visual order (lowest first) plus that whole order. */
function selection(doc: Doc, ids: Iterable<string>): { order: string[]; moved: string[] } {
  const wanted = new Set(ids);
  const order = visualOrder(doc);
  return { order, moved: order.filter((id) => wanted.has(id)) };
}

const without = (order: readonly string[], removed: ReadonlySet<string>): string[] =>
  order.filter((id) => !removed.has(id));

/**
 * Write `newOrder` into the document by giving only the moved block an explicit
 * `z`. Objects that did not move keep their value unless the block leaves no
 * integer gap above it — then the run above is renumbered consecutively (its
 * relative order preserved). If the arithmetic would leave the safe-integer
 * range, the whole document is normalised in the new visual order instead.
 */
function applyOrder(doc: Doc, newOrder: string[], movedIds: readonly string[]): StackingResult {
  const moved = new Set(movedIds);
  if (moved.size === 0) return unchanged(doc.objects);
  // Already where the command asks: write nothing, so no redundant `z` appears.
  if (sameOrder(newOrder, visualOrder(doc))) return unchanged(doc.objects);
  if (moved.size === newOrder.length) return unchanged(doc.objects);
  const byId = new Map(doc.objects.map((object) => [object.id, object]));
  const z = (id: string): number => effectiveZ(byId.get(id) as Obj);
  const start = newOrder.findIndex((id) => moved.has(id));
  const block = newOrder.filter((id) => moved.has(id));
  const above = newOrder.slice(start + block.length);
  const rest = newOrder.filter((id) => !moved.has(id));
  const lowest = Math.min(...rest.map((id) => z(id)));
  const base = start === 0 ? lowest - block.length : z(newOrder[start - 1] as string) + 1;
  // Range checks subtract first: `base + 1 - 1` rounds back into range at 2^53.
  if (base < -MAX_Z || base > MAX_Z - block.length + 1) return normalizeOrdered(doc.objects, newOrder);
  const top = base + block.length - 1;
  const squeeze = above.some((id) => z(id) <= top);
  if (squeeze && above.length > MAX_Z - top) return normalizeOrdered(doc.objects, newOrder);
  const next = new Map<string, number>();
  block.forEach((id, index) => next.set(id, base + index));
  if (squeeze) above.forEach((id, index) => next.set(id, top + 1 + index));
  return writeZ(doc.objects, next);
}

/** Assign `z` only to the listed ids, leaving every other object untouched. */
function writeZ(objects: Obj[], z: ReadonlyMap<string, number>): StackingResult {
  const changed = new Set<string>();
  const next = objects.map((object) => {
    const value = z.get(object.id);
    if (value === undefined || object.z === value) return object;
    changed.add(object.id);
    return { ...object, z: value };
  });
  if (changed.size === 0) return unchanged(objects);
  return { objects: next, changedIds: [...changed] };
}

/** Normalise the whole document against an already-decided visual order. */
function normalizeOrdered(objects: Obj[], newOrder: string[]): StackingResult {
  const rank = new Map(newOrder.map((id, index) => [id, index]));
  const changed = new Set<string>();
  const next = objects.map((object) => {
    const z = rank.get(object.id) ?? 0;
    if (object.z === z) return object;
    changed.add(object.id);
    return { ...object, z };
  });
  if (changed.size === 0) return unchanged(objects);
  return { objects: next, changedIds: [...changed] };
}

/**
 * *Bring to front*: the selection becomes the topmost block. The block keeps its
 * internal order and becomes contiguous.
 */
export function bringToFront(doc: Doc, ids: Iterable<string>): StackingResult {
  const { order, moved } = selection(doc, ids);
  if (moved.length === 0) return unchanged(doc.objects);
  return applyOrder(doc, [...without(order, new Set(moved)), ...moved], moved);
}

/** *Send to back*: the selection becomes the bottom-most block. */
export function sendToBack(doc: Doc, ids: Iterable<string>): StackingResult {
  const { order, moved } = selection(doc, ids);
  if (moved.length === 0) return unchanged(doc.objects);
  return applyOrder(doc, [...moved, ...without(order, new Set(moved))], moved);
}

/**
 * *Bring forward*: the block crosses exactly one visual neighbour — the first
 * object above it. A selection already at the top is a no-op.
 */
export function bringForward(doc: Doc, ids: Iterable<string>): StackingResult {
  const { order, moved } = selection(doc, ids);
  if (moved.length === 0) return unchanged(doc.objects);
  const movedSet = new Set(moved);
  const highest = order.lastIndexOf(moved[moved.length - 1] as string);
  const neighbour = order.slice(highest + 1).find((id) => !movedSet.has(id));
  if (neighbour === undefined) return unchanged(doc.objects);
  const rest = without(order, movedSet);
  const at = rest.indexOf(neighbour) + 1;
  return applyOrder(doc, [...rest.slice(0, at), ...moved, ...rest.slice(at)], moved);
}

/**
 * *Send backward*: the block crosses exactly one visual neighbour — the first
 * object below it. A selection already at the bottom is a no-op.
 */
export function sendBackward(doc: Doc, ids: Iterable<string>): StackingResult {
  const { order, moved } = selection(doc, ids);
  if (moved.length === 0) return unchanged(doc.objects);
  const movedSet = new Set(moved);
  const lowest = order.indexOf(moved[0] as string);
  const neighbour = [...order.slice(0, lowest)].reverse().find((id) => !movedSet.has(id));
  if (neighbour === undefined) return unchanged(doc.objects);
  const rest = without(order, movedSet);
  const at = rest.indexOf(neighbour);
  return applyOrder(doc, [...rest.slice(0, at), ...moved, ...rest.slice(at)], moved);
}

/**
 * Automatic stacking for a boundary that was just drawn around fully enclosed
 * contents (FILE-FORMAT §3, "Automatic stacking"): the boundary takes a `z`
 * directly below every member, so its fill can never paint over them and a new
 * outer boundary sits below its child boundary. A later explicit choice is never
 * rewritten — this only runs at creation.
 */
export function stackBoundaryBelowContents(doc: Doc, boundaryId: string): StackingResult {
  const boundary = doc.objects.find((object) => object.id === boundaryId && isBoundaryKind(object.kind));
  const ids = new Set(doc.objects.map((object) => object.id));
  const members = (boundary?.contains ?? []).filter((id) => id !== boundaryId && ids.has(id));
  if (boundary === undefined || members.length === 0) return unchanged(doc.objects);
  const byId = new Map(doc.objects.map((object) => [object.id, object]));
  const z = Math.min(...members.map((id) => effectiveZ(byId.get(id) as Obj))) - 1;
  if (z < -MAX_Z) return normalizeOrdered(doc.objects, visualOrder(doc));
  return writeZ(doc.objects, new Map([[boundaryId, z]]));
}

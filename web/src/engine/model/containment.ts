// SPDX-License-Identifier: GPL-3.0-only
// Automatic membership from geometry (FILE-FORMAT §3.4, "Automatic membership
// from the canvas"). Drawing, moving or resizing an object or a boundary
// reconsiders only the objects that gesture touched; this module is that rule,
// once, without a DOM.
//
// The rules it encodes:
// 1. a candidate parent is a boundary (`group`, `container` or `component`) that
//    **fully encloses** the object, edges that merely touch included;
// 2. the smallest-area candidate wins, so an object inside two nested boundaries
//    belongs to the inner one;
// 3. equal areas resolve by document order (the earlier boundary wins), so the
//    result never depends on the order objects were dragged;
// 4. partial overlap, an empty intersection, unusable geometry or a candidate
//    that would close a membership cycle has no effect at all;
// 5. repeating the gesture is idempotent, and unrelated memberships survive;
// 6. nesting stays inside the boundary depth limit.
//
// Everything here is pure: geometry comes in as a map, objects and changed ids go
// out. No Preact, no DOM, no storage.

import type { Rect } from '../render/viewport';
import { MAX_BOUNDARY_DEPTH, ancestorsOf, childrenMap, parentMap } from './parents';
import { isBoundaryKind } from './types';
import type { Doc, Obj } from './types';

/** The projection itself lives in `parents.ts`; boundaries ask it, never re-derive it. */
export { parentMap } from './parents';
export type { ParentMap } from './parents';

/** The single typed result every containment operation returns. */
export interface ContainmentResult {
  /** Object list in document order; unchanged objects keep their identity. */
  objects: Obj[];
  /** Ids whose membership changed: the moved member and the boundaries it entered/left. */
  changedIds: string[];
}

/** Canvas geometry by object id, as the layout/render layer already knows it. */
export type GeometryMap = ReadonlyMap<string, Rect>;

/** Zero-size, negative and non-finite rectangles cannot enclose or be enclosed. */
export function isUsableRect(rect: Rect | undefined): rect is Rect {
  return (
    rect !== undefined &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.w) &&
    Number.isFinite(rect.h) &&
    rect.w > 0 &&
    rect.h > 0
  );
}

/** Enclosed area of a rectangle in document units. */
export const rectArea = (rect: Rect): number => rect.w * rect.h;

/**
 * `true` when `outer` fully contains `inner`. Edges that merely touch count as
 * enclosure; partial overlap and disjoint rectangles do not. Unusable geometry
 * encloses nothing.
 */
export function encloses(outer: Rect | undefined, inner: Rect | undefined): boolean {
  if (!isUsableRect(outer) || !isUsableRect(inner)) return false;
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.w >= inner.x + inner.w &&
    outer.y + outer.h >= inner.y + inner.h
  );
}

/** Document-order index of every object id. */
const orderIndex = (doc: Doc): Map<string, number> =>
  new Map(doc.objects.map((object, index) => [object.id, index]));

/**
 * Longest membership chain below `id` (0 = leaf). Cycle-safe: a repeated node
 * contributes no depth, so a broken file cannot recurse forever.
 */
function subtreeHeight(doc: Doc, id: string): number {
  const children = childrenMap(doc);
  const seen = new Set<string>([id]);
  const walk = (node: string): number => {
    let height = 0;
    for (const child of children.get(node) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      height = Math.max(height, walk(child) + 1);
    }
    return height;
  };
  return walk(id);
}

/** Everything the candidate scan reads, computed once per reconciliation. */
interface CandidateContext {
  doc: Doc;
  geometry: GeometryMap;
  index: Map<string, number>;
  byId: Map<string, Obj>;
}

/**
 * Boundaries that may become `id`'s direct parent, best first: fully enclosing,
 * usable geometry, no cycle, and nesting that still fits the depth limit. Sorted
 * by (area, document order).
 */
export function candidateParents(
  doc: Doc,
  geometry: GeometryMap,
  id: string,
): Obj[] {
  const object = doc.objects.find((candidate) => candidate.id === id);
  if (object === undefined || !isUsableRect(geometry.get(id))) return [];
  const ctx: CandidateContext = {
    doc,
    geometry,
    index: orderIndex(doc),
    byId: new Map(doc.objects.map((candidate) => [candidate.id, candidate])),
  };
  const height = subtreeHeight(doc, id);
  const inner = geometry.get(id) as Rect;
  return doc.objects
    .filter((candidate) => isEligibleParent(ctx, candidate, id, inner, height))
    .sort((a, b) => {
      const byArea = rectArea(geometry.get(a.id) as Rect) - rectArea(geometry.get(b.id) as Rect);
      return byArea !== 0 ? byArea : (ctx.index.get(a.id) ?? 0) - (ctx.index.get(b.id) ?? 0);
    });
}

/** One candidate against every rule: group, not self, enclosed, acyclic, in depth. */
function isEligibleParent(
  ctx: CandidateContext,
  candidate: Obj,
  id: string,
  inner: Rect,
  height: number,
): boolean {
  if (!isBoundaryKind(candidate.kind) || candidate.id === id) return false;
  const rect = ctx.geometry.get(candidate.id);
  if (!isUsableRect(rect) || !encloses(rect, inner)) return false;
  const ancestors = ancestorsOf(ctx.doc, candidate.id);
  if (ancestors.includes(id)) return false; // the object is above the candidate: a cycle
  return ancestors.length + 1 + height <= MAX_BOUNDARY_DEPTH;
}

/**
 * Why a manual parent choice (`Contained by` in the properties panel) is not
 * available: the candidate is the object itself, the choice would close a
 * membership cycle, or the resulting chain would break the nesting limit.
 * Geometry is deliberately not consulted — a manual choice is the author's
 * decision and the next geometry gesture recalculates it (FILE-FORMAT §3.4,
 * rule 6).
 */
export type ParentBlock = 'self' | 'cycle' | 'depth';

export function parentBlock(doc: Doc, id: string, boundaryId: string): ParentBlock | undefined {
  if (id === boundaryId) return 'self';
  const ancestors = ancestorsOf(doc, boundaryId);
  if (ancestors.includes(id)) return 'cycle';
  return ancestors.length + 1 + subtreeHeight(doc, id) <= MAX_BOUNDARY_DEPTH ? undefined : 'depth';
}

/** The chosen direct parent of `id`, or `undefined` when nothing valid encloses it. */
export function chooseParent(doc: Doc, geometry: GeometryMap, id: string): Obj | undefined {
  return candidateParents(doc, geometry, id)[0];
}

/** Deduplicated affected ids that exist in the document, in document order. */
function affectedObjects(doc: Doc, ids: Iterable<string>): string[] {
  const wanted = new Set(ids);
  return doc.objects.filter((object) => wanted.has(object.id)).map((object) => object.id);
}

/**
 * Reconcile membership for the objects a gesture touched.
 *
 * Only the affected objects are reconsidered: their chosen parent is the smallest
 * fully enclosing group that keeps the document acyclic and within the depth
 * limit, and every other membership stays exactly as authored. An object with
 * unusable geometry (zero size, missing rect) is left alone, and repeating the
 * same reconciliation returns no further change — a drag away and back restores
 * the same document.
 *
 * The result is immutable: unchanged objects keep their identity, changed groups
 * get a new `contains` list, and `changedIds` is the single value a caller needs
 * for selection, dirty tracking and a single undo entry.
 */
export function reconcileContainment(
  doc: Doc,
  geometry: GeometryMap,
  touched: Iterable<string>,
): ContainmentResult {
  const ids = affectedObjects(doc, touched).filter((id) => isUsableRect(geometry.get(id)));
  if (ids.length === 0) return { objects: doc.objects, changedIds: [] };
  const targets = new Map<string, string>();
  for (const id of ids) {
    const parent = chooseParent(doc, geometry, id);
    if (parent !== undefined) targets.set(id, parent.id);
  }
  const before = parentMap(doc);
  const changed = new Set<string>();
  const considered = new Set(ids);
  const objects = doc.objects.map((object) => {
    const contains = reconcileBoundary(object, ids, targets, considered);
    if (contains === undefined) return object;
    changed.add(object.id);
    return contains;
  });
  for (const id of ids) {
    if (before.get(id) !== targets.get(id)) changed.add(id);
  }
  if (changed.size === 0) return { objects: doc.objects, changedIds: [] };
  return { objects, changedIds: orderOf(doc, changed) };
}

/**
 * One boundary's `contains` list after reconciliation, or `undefined` when the list
 * is unchanged. Members the gesture did not touch are kept verbatim, including
 * their order and any pre-existing duplication the author still has to fix.
 */
function reconcileBoundary(
  object: Obj,
  ids: readonly string[],
  targets: ReadonlyMap<string, string>,
  considered: ReadonlySet<string>,
): Obj | undefined {
  if (!isBoundaryKind(object.kind)) return undefined;
  const current = object.contains ?? [];
  const kept = current.filter((member) => !considered.has(member) || targets.get(member) === object.id);
  const claimed = ids.filter((id) => targets.get(id) === object.id);
  const added = claimed.filter((id) => !kept.includes(id));
  if (added.length === 0 && kept.length === current.length) return undefined;
  return { ...object, contains: [...kept, ...added] };
}

/** Ids sorted back into document order, so callers see a stable list. */
function orderOf(doc: Doc, ids: ReadonlySet<string>): string[] {
  return doc.objects.filter((object) => ids.has(object.id)).map((object) => object.id);
}

/**
 * Delete / clipboard cleanup: drop `contains` entries that no longer name an
 * object in `objects`. A deleted member leaves no stale membership behind, and an
 * unchanged list keeps its object identity.
 */
export function pruneMembership(objects: readonly Obj[]): ContainmentResult {
  const present = new Set(objects.map((object) => object.id));
  return rewriteContains(objects, (member) => (present.has(member) ? member : undefined));
}

/**
 * Duplicate / paste cleanup: give the copied objects their new ids and rewrite
 * `contains` through the same map, dropping any entry whose target did not travel
 * with the copy. A pasted boundary therefore claims only copied members and
 * nothing points back at the source objects.
 */
export function remapMembership(objects: readonly Obj[], ids: ReadonlyMap<string, string>): ContainmentResult {
  const changed = new Set<string>();
  const next = objects.map((object) => {
    const id = ids.get(object.id) ?? object.id;
    const mapped = object.contains?.map((member) => ids.get(member)).filter((member): member is string => member !== undefined);
    const contains = mapped === undefined || sameList(mapped, object.contains ?? []) ? object.contains : unique(mapped);
    if (id === object.id && contains === object.contains) return object;
    changed.add(id);
    return { ...object, id, contains };
  });
  if (changed.size === 0) return { objects: [...objects], changedIds: [] };
  return { objects: next, changedIds: next.filter((object) => changed.has(object.id)).map((object) => object.id) };
}

/** Shared immutable rewrite: `map` returns the new id, or `undefined` to drop. */
function rewriteContains(
  objects: readonly Obj[],
  map: (member: string) => string | undefined,
): ContainmentResult {
  const changed = new Set<string>();
  const next = objects.map((object) => {
    if (object.contains === undefined) return object;
    const mapped = object.contains.map(map).filter((member): member is string => member !== undefined);
    const deduped = mapped.filter((member, index) => mapped.indexOf(member) === index);
    if (sameList(object.contains, deduped)) return object;
    changed.add(object.id);
    return { ...object, contains: deduped };
  });
  if (changed.size === 0) return { objects: [...objects], changedIds: [] };
  return { objects: next, changedIds: next.filter((object) => changed.has(object.id)).map((object) => object.id) };
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** First occurrence of every id, preserving order. */
const unique = (values: readonly string[]): string[] =>
  values.filter((value, index) => values.indexOf(value) === index);

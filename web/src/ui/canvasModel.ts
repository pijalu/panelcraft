// SPDX-License-Identifier: GPL-3.0-only
// Canvas ⇄ document adapters for the pure containment and ordering operations
// (FILE-FORMAT §3, §3.4). The canvas state carries geometry and a flat object
// list; the model operations read a `Doc` and a geometry map. Both directions
// live here, once, so the canvas, the context menu and the properties panel all
// invoke the same Goal 3 implementation instead of a second copy of the rules.
//
// Nothing here re-derives a rule: `reconcileContainment`, `chooseParent` and the
// four ordering commands own the behavior, and this module only projects state
// onto their inputs and their results back onto the canvas.

import { pruneMembership } from '../engine/model/containment';
import { IR_VERSION, FORMAT_VERSION, isBoundaryKind, type Doc, type Obj } from '../engine/model/types';
import type { Rect } from '../engine/render/viewport';
import type { DiagramObject, DiagramState } from './CanvasController';

const POS = { line: 0, col: 0 };

/**
 * Project canvas objects onto the document shape the model operations read.
 * Links are omitted: membership and stacking never look at them.
 */
export function objectsAsDoc(objects: readonly DiagramObject[]): Doc {
  const docs: Obj[] = objects.map((object) => ({
    kind: object.kind,
    id: object.id,
    z: object.z,
    contains: object.contains === undefined ? undefined : [...object.contains],
    pos: POS,
  }));
  return {
    irVersion: IR_VERSION,
    formatVersion: FORMAT_VERSION,
    objects: docs,
    links: [],
    icons: [],
    imports: [],
    flows: [],
  };
}

/** Canvas geometry by object id, the map `reconcileContainment` expects. */
export function geometryOf(objects: readonly DiagramObject[]): Map<string, Rect> {
  return new Map(objects.map((object) => [object.id, {
    x: object.x,
    y: object.y,
    w: object.w,
    h: object.h,
  }]));
}

/**
 * Copy one field of the projected objects back onto the canvas objects.
 * Unchanged objects keep their identity so a caller can compare lists and
 * commit a single undo entry.
 */
export function applyField(
  objects: readonly DiagramObject[],
  projected: readonly Obj[],
  field: 'contains' | 'z',
): DiagramObject[] {
  const byId = new Map(projected.map((object) => [object.id, object]));
  return objects.map((object) => {
    const next = byId.get(object.id);
    if (next === undefined) return object;
    if (field === 'contains') {
      const contains = next.contains;
      const same = contains === undefined
        ? object.contains === undefined
        : object.contains !== undefined
          && contains.length === object.contains.length
          && contains.every((id, index) => object.contains?.[index] === id);
      return same ? object : { ...object, contains: contains === undefined ? undefined : [...contains] };
    }
    return next.z === object.z ? object : { ...object, z: next.z };
  });
}

/** One object's geometry as the model sees it. */
export const rectOfObject = (object: DiagramObject): Rect => ({
  x: object.x,
  y: object.y,
  w: object.w,
  h: object.h,
});

/**
 * Delete cleanup: drop `contains` entries that no longer name an object in the
 * canvas list, through the same prune the model owns.
 */
export function pruneCanvasMembership(objects: DiagramObject[]): DiagramObject[] {
  if (objects.every((object) => object.contains === undefined)) return objects;
  const pruned = pruneMembership(objectsAsDoc(objects).objects);
  return pruned.changedIds.length === 0 ? objects : applyField(objects, pruned.objects, 'contains');
}

/** The id of the boundary that directly owns `id`, or `null` when it is loose. */
export function parentOfObject(state: DiagramState, id: string): string | null {
  for (const object of state.objects) {
    if (!isBoundaryKind(object.kind)) continue;
    if ((object.contains ?? []).includes(id)) return object.id;
  }
  return null;
}

/** Direct members of a boundary, in the order it lists them. */
export function membersOfObject(state: DiagramState, boundaryId: string): string[] {
  const boundary = state.objects.find((object) => object.id === boundaryId);
  const known = new Set(state.objects.map((object) => object.id));
  return (boundary?.contains ?? []).filter((member) => member !== boundaryId && known.has(member));
}

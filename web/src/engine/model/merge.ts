// SPDX-License-Identifier: GPL-3.0-only
// Doc-preserving canvas merge (F-01; review §2 D1/D6/D7/D8).
//
// The canvas is a *view* of the document, never a lossy rewrite of it. A canvas
// interaction may only update the objects/links it actually touches; every
// other construct in the file — flows, layout positions, imports, metadata,
// link tags/waypoints — is carried through untouched. Deleting a connector also
// removes message steps that reference it; renaming one rewrites those steps.
//
// Contract:
//  - objects/links are matched by canvas identity; anonymous links retain
//    their projected #index until a custom flow gives them a persisted id.
//  - the document's section order is preserved; appended ids go last so a
//    canvas edit produces the smallest possible diff.
//  - dashed canvas outlines are folded into the inline `line dashed` style.

import type { Doc, Kind, Link, Obj, Pos, StyleBlock } from './types';
import { isImportRef } from './imports';
import { canvasLinkId, removeLinkReferences, renameLinkId, type LinkRename } from './linkOps';

/** Structural subset of the UI's canvas object (model sits below ui/). */
export interface CanvasObjectLike {
  id: string;
  kind: Kind;
  name?: string;
  description?: string;
  technology?: string;
  tags?: string[];
  dashed?: boolean;
  icon?: string;
  /** Explicit `size <w> <h>` geometry in document units (F-13). */
  size?: { w: number; h: number };
  /** Optional integer stacking override (CX-03). */
  z?: number;
  /** Direct members of a `group` boundary (FILE-FORMAT §3.4). */
  contains?: string[];
  /** Custom key-value properties (F-11). */
  properties?: { key: string; value: string }[];
  /** Style overrides written into the object's `style` block (F-11). */
  style?: { fill?: string; stroke?: string; text?: string; icon?: string };
}

/** Structural subset of the UI's canvas link. */
export interface CanvasLinkLike {
  id: string;
  from: string;
  to: string;
  /** Arrow type (`-requests->`); absent = untyped arrow (F-08). */
  type?: string;
  label?: string;
  dashed?: boolean;
  /** `<->` double-headed link (F-07). */
  bidir?: boolean;
  /** Explicit routing waypoints (F-19). */
  waypoints?: [number, number][];
  /** Normalized perimeter endpoint anchors (CX-01, IR v4). */
  fromAnchor?: number;
  toAnchor?: number;
  allowOverlap?: boolean;
  /** Arrow visual model (F-12). */
  head?: string;
  tail?: string;
  line?: string;
  route?: StyleBlock['route'];
  width?: number;
  /** FLOW-02 playback sparks: count 1..8, speed multiplier 0.25..4. */
  sparks?: number;
  speed?: number;
}

export interface CanvasStateLike {
  objects: CanvasObjectLike[];
  links: CanvasLinkLike[];
  /** One structured id change carried by this emission; never persisted separately. */
  linkRename?: LinkRename;
}

const EMPTY_POS: Pos = { line: 0, col: 0 };

const styleIsEmpty = (s: StyleBlock | undefined): boolean =>
  !s ||
  Object.entries(s).every(
    ([, v]) => v === undefined || v === false || (Array.isArray(v) && v.length === 0),
  );

/**
 * Set/clear one style key, dropping the block when it becomes empty (the
 * printer omits empty blocks, so this keeps output stable — F-05).
 */
function withStyleKey(
  style: StyleBlock | undefined,
  key:
    | 'head' | 'tail' | 'line' | 'route' | 'width' | 'sparks' | 'speed'
    | 'fill' | 'stroke' | 'text' | 'icon',
  value: string | number | boolean | undefined,
): StyleBlock | undefined {
  const next: StyleBlock = { ...(style ?? {}) };
  if (value === undefined) delete next[key];
  else (next as Record<string, unknown>)[key] = value;
  return styleIsEmpty(next) ? undefined : next;
}

/** Assign or drop an optional field so the printer omits absent values. */
function setField<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value === undefined) delete target[key];
  else target[key] = value;
}

function mergeObject(existing: Obj | undefined, c: CanvasObjectLike): Obj {
  const o: Obj = existing ? { ...existing } : { kind: c.kind, id: c.id, pos: EMPTY_POS };
  o.kind = c.kind;
  o.id = c.id;
  setField(o, 'name', c.name);
  setField(o, 'description', c.description);
  setField(o, 'technology', c.technology);
  setField(o, 'icon', c.icon);
  setField(o, 'tags', c.tags && c.tags.length > 0 ? [...c.tags] : undefined);
  // explicit geometry (F-13): written only when the canvas knows it
  setField(o, 'size', c.size === undefined ? undefined : { w: c.size.w, h: c.size.h });
  setField(o, 'z', c.z);
  mergeMembership(o, c.contains);
  // custom properties (F-11): an empty list drops the attribute entirely
  setField(
    o,
    'properties',
    c.properties && c.properties.length > 0
      ? c.properties.map((p) => ({ key: p.key, value: p.value }))
      : undefined,
  );
  // style overrides live in the same block as `dashed`; keep both in sync
  let style = o.style;
  for (const key of ['fill', 'stroke', 'text', 'icon'] as const) {
    style = withStyleKey(style, key, c.style?.[key]);
  }
  if (style === undefined) delete o.style;
  else o.style = style;
  // dashed lives in the style block on disk (D6)
  const dashedStyle = withStyleKey(o.style, 'line', c.dashed === true ? 'dashed' : undefined);
  if (dashedStyle === undefined) delete o.style;
  else o.style = dashedStyle;
  return o;
}

/**
 * Membership (FILE-FORMAT §3.4): the group owns `contains`, so an empty list
 * drops the attribute rather than printing an empty statement. An *absent* list
 * means the canvas does not know the field at all, and then the document keeps
 * what it authored — a partial canvas projection never erases membership.
 */
function mergeMembership(o: Obj, contains: string[] | undefined): void {
  if (contains === undefined) return;
  setField(o, 'contains', contains.length > 0 ? [...contains] : undefined);
}

function mergeLinkStyle(style: StyleBlock | undefined, c: CanvasLinkLike): StyleBlock | undefined {
  let next = withStyleKey(style, 'head', c.head);
  next = withStyleKey(next, 'tail', c.tail);
  next = withStyleKey(next, 'line', c.line ?? (c.dashed === true ? 'dashed' : undefined));
  next = withStyleKey(next, 'route', c.route);
  next = withStyleKey(next, 'width', c.width);
  next = withStyleKey(next, 'sparks', c.sparks);
  return withStyleKey(next, 'speed', c.speed);
}

function mergeLink(existing: Link | undefined, c: CanvasLinkLike): Link {
  const l: Link = existing ? { ...existing } : { from: c.from, to: c.to, pos: EMPTY_POS };
  if (existing === undefined && !c.id.startsWith('#')) l.id = c.id;
  l.from = c.from;
  l.to = c.to;
  // untyped stays untyped: no `uses` default (D7/F-08)
  setField(l, 'type', c.type === undefined || c.type === '' ? undefined : c.type);
  setField(l, 'label', c.label);
  setField(l, 'bidir', c.bidir === true ? true : undefined);
  setField(
    l,
    'waypoints',
    c.waypoints && c.waypoints.length > 0
      ? c.waypoints.map((w) => [w[0], w[1]] as [number, number])
      : undefined,
  );
  setField(l, 'fromAnchor', c.fromAnchor);
  setField(l, 'toAnchor', c.toAnchor);
  setField(l, 'allowOverlap', c.allowOverlap === true ? true : undefined);
  const style = mergeLinkStyle(l.style, c);
  if (style === undefined) delete l.style;
  else l.style = style;
  return l;
}

/** Keep document order for survivors, append ids the canvas added at the end. */
function orderBy<T>(previous: T[], merged: Map<string, T>, key: (x: T) => string): T[] {
  const out: T[] = [];
  const used = new Set<string>();
  for (const item of previous) {
    const k = key(item);
    const next = merged.get(k);
    if (next !== undefined && !used.has(k)) {
      out.push(next);
      used.add(k);
    }
  }
  for (const [k, v] of merged) if (!used.has(k)) out.push(v);
  return out;
}

/**
 * Merge a canvas state into a parsed document (F-01). Pure: returns a new Doc,
 * `doc` is never mutated. State ids with no document counterpart are appended.
 */
function orderLinks(previous: Link[], merged: Map<string, Link>): Link[] {
  const out: Link[] = [];
  const used = new Set<string>();
  previous.forEach((item, index) => {
    const key = canvasLinkId(item, index);
    const next = merged.get(key);
    if (next !== undefined && !used.has(key)) {
      out.push(next);
      used.add(key);
    }
  });
  for (const [key, link] of merged) if (!used.has(key)) out.push(link);
  return out;
}

function withLinkRename(doc: Doc, state: CanvasStateLike): Doc {
  const operation = state.linkRename;
  if (operation === undefined || operation.from === operation.to ||
    !state.links.some((link) => link.id === operation.to) ||
    doc.links.some((link) => link.id === operation.to)) return doc;
  const source = doc.links.find((link) => link.id === operation.from);
  if (source === undefined) return doc;
  const next: Doc = {
    ...doc,
    links: doc.links.map((link) => link === source ? { ...link } : link),
    flows: structuredClone(doc.flows),
  };
  return renameLinkId(next, operation.from, operation.to) ? next : doc;
}

export function applyCanvasState(doc: Doc, state: CanvasStateLike): Doc {
  const base = withLinkRename(doc, state);
  const prevObjects = new Map(base.objects.map((o) => [o.id, o]));
  const objectsById = new Map<string, Obj>();
  for (const c of state.objects) {
    if (objectsById.has(c.id)) continue; // duplicate canvas ids: first wins
    objectsById.set(c.id, mergeObject(prevObjects.get(c.id), c));
  }

  const prevLinks = new Map(base.links.map((link, index) => [canvasLinkId(link, index), link]));
  const linksById = new Map<string, Link>();
  for (const c of state.links) {
    // a link may target an imported object (`alias.id`): not in this document,
    // but perfectly valid (F-20) — only drop truly dangling endpoints
    const known = (id: string): boolean => objectsById.has(id) || isImportRef(id);
    if (!known(c.from) || !known(c.to)) continue;
    const existing = prevLinks.get(c.id);
    const merged = mergeLink(existing, c);
    if (linksById.has(c.id)) continue; // duplicate canvas links: first wins
    linksById.set(c.id, merged);
  }

  const retained = new Set(state.links.map((link) => link.id));
  const removed = new Set(base.links.flatMap((link) =>
    link.id !== undefined && !retained.has(link.id) ? [link.id] : [],
  ));
  const next: Doc = {
    ...base,
    flows: removed.size > 0 && base.flows === doc.flows ? structuredClone(base.flows) : base.flows,
    objects: orderBy(base.objects, objectsById, (o) => o.id),
    links: orderLinks(base.links, linksById),
  };
  removeLinkReferences(next, removed);
  return next;
}

// SPDX-License-Identifier: GPL-3.0-only
// Dependencies view model (M6-WP4, FR-V-table "dependencies view"): adjacency
// for the selected element + deps-focus fade sets. Pure; no DOM.
import type { Doc } from '../../engine/model/types';
import { fadeSets, type EffectiveLayout } from '../layoutDoc';

export interface DepEntry {
  /** Canvas link id (l.id ?? `from-to`, mirroring the workspace projection). */
  linkId: string;
  peerId: string;
  label?: string;
  type: string;
}

export interface Adjacency {
  incoming: DepEntry[];
  outgoing: DepEntry[];
}

/** Link ids use the canvas rule `l.id ?? from-to` (single edge per pair here). */
export function canvasLinkId(from: string, to: string, id?: string): string {
  return id ?? `${from}-${to}`;
}

/** Incoming (to === id) and outgoing (from === id) links with peer ids. */
export function adjacency(doc: Doc, id: string): Adjacency {
  const incoming: DepEntry[] = [];
  const outgoing: DepEntry[] = [];
  for (const l of doc.links) {
    if (l.from === id) {
      outgoing.push({ linkId: canvasLinkId(l.from, l.to, l.id), peerId: l.to, label: l.label, type: l.type ?? 'uses' });
    }
    if (l.to === id) {
      incoming.push({ linkId: canvasLinkId(l.from, l.to, l.id), peerId: l.from, label: l.label, type: l.type ?? 'uses' });
    }
  }
  return { incoming, outgoing };
}

/**
 * Containment family of an object: everything it holds (the whole subtree, so a
 * nested boundary keeps its own members readable) plus the boundary it sits in.
 * Membership is a relation like a connector, so the deps focus treats it as one
 * (FILE-FORMAT §3.4) — otherwise selecting a boundary would wash its own
 * contents out, exactly when the author is arranging them.
 */
export function containmentFamily(doc: Doc, id: string): Set<string> {
  const held = new Map<string, string[]>();
  for (const o of doc.objects) if (o.contains !== undefined) held.set(o.id, o.contains);
  const family = new Set<string>();
  const pending = [...(held.get(id) ?? [])];
  while (pending.length > 0) {
    const next = pending.pop() as string;
    if (next === id || family.has(next)) continue;
    family.add(next);
    pending.push(...(held.get(next) ?? []));
  }
  const parent = doc.objects.find((o) => (o.contains ?? []).includes(id));
  if (parent !== undefined) family.add(parent.id);
  return family;
}

/**
 * Deps-focus fade (FR-V "dependencies view"): with an active selection the
 * non-adjacent world fades (active object + neighbors + their links stay
 * crisp); without one the view's own fade state applies unchanged.
 */
export function depsFade(
  doc: Doc,
  ev: EffectiveLayout,
  activeId: string | null,
): { objects: Set<string>; links: Set<string> } {
  if (activeId === null || !doc.objects.some((o) => o.id === activeId)) {
    return fadeSets(doc, ev);
  }
  const { incoming, outgoing } = adjacency(doc, activeId);
  const neighbours = [
    ...incoming.map((e) => e.peerId),
    ...outgoing.map((e) => e.peerId),
    ...containmentFamily(doc, activeId),
  ];
  const peers = new Set([activeId, ...neighbours]);
  const keepLinks = new Set([...incoming, ...outgoing].map((e) => e.linkId));
  const objects = new Set<string>();
  for (const o of doc.objects) if (!peers.has(o.id)) objects.add(o.id);
  const links = new Set<string>();
  for (const l of doc.links) {
    const lid = canvasLinkId(l.from, l.to, l.id);
    if (!keepLinks.has(lid)) links.add(lid);
  }
  return { objects, links };
}

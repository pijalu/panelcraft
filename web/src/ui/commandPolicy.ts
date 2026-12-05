// SPDX-License-Identifier: GPL-3.0-only
// Shared selection policy for reset commands (bugs.md, ADR 0007). One pure
// model consumed by both the canvas context menu and the application menu, so
// an action is enabled identically wherever it is offered.
import type { Doc } from '../engine/model/types';

export interface CommandSelection {
  objects: string[];
  links: string[];
}

export type RouteResetTarget =
  | { kind: 'off' }
  | { kind: 'all' }
  | { kind: 'one'; linkId: string };

/**
 * Route reset needs a single unambiguous connection, or no selection at all
 * (meaning "every link"). Objects, mixed selections and multiple connections
 * disable it rather than guessing which route the user meant.
 */
export function routeResetTarget(selection: CommandSelection): RouteResetTarget {
  if (selection.objects.length > 0) return { kind: 'off' };
  if (selection.links.length === 0) return { kind: 'all' };
  if (selection.links.length === 1) return { kind: 'one', linkId: selection.links[0]! };
  return { kind: 'off' };
}

/** "Reset diagram layout" is always available when a file is open. */
export function canResetDiagramLayout(activePath: string | null): boolean {
  return activePath !== null;
}

/**
 * The element "New sub-diagram" would give a child, or null when the command has
 * nothing to act on. Exactly one element, and one that does not own a drawing
 * yet: a second command would replace the drawing the author already made.
 */
export function subdiagramOwner(doc: Doc | null, selection: CommandSelection): string | null {
  if (doc === null || selection.links.length > 0) return null;
  if (selection.objects.length !== 1) return null;
  const id = selection.objects[0]!;
  const obj = doc.objects.find((o) => o.id === id);
  if (obj === undefined || obj.drilldown !== undefined) return null;
  return id;
}

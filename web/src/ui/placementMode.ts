// SPDX-License-Identifier: GPL-3.0-only
// How a new shape gets its geometry (drawing preference). Two modes:
//
// - `drop`  — one press places the shape at the kind's default size; the author
//             resizes it afterwards. This is what every kind did before.
// - `draw`  — choosing a shape arms the draw tool, and the next drag on the canvas
//             gives the shape its place *and* its size in one gesture, top-left
//             corner to bottom-right corner. The tool fires once and disarms.
//
// The preference is an editor setting (`WorkspaceSettings.canvasPlacement`), never
// part of a document: two people can open the same file and prefer different
// tools. Pure — no storage, no DOM.
import { s, type StringKey } from './strings';

export type PlacementMode = 'drop' | 'draw';

export const PLACEMENT_MODES: readonly PlacementMode[] = ['drop', 'draw'];

const LABELS: Record<PlacementMode, StringKey> = {
  drop: 'Place shapes: drop at a click',
  draw: 'Place shapes: draw the rectangle',
};

/** Menu label for a mode. */
export const placementLabel = (mode: PlacementMode): string => s(LABELS[mode]);

/** A stored/loaded value as a mode; anything unrecognised falls back to `drop`. */
export function normalisePlacement(value: unknown): PlacementMode {
  return value === 'draw' ? 'draw' : 'drop';
}


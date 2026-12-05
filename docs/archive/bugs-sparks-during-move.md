<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: moving an element drew sparks across its connectors

Source: `bugs.md`, item "Moving an element draws sparks across its connectors".
Fixed by `858fe3e` *Stop drawing sparks along a connector that is being moved*.

## Observed

Dragging an element repainted the selection emphasis, so sparks travelled along
the connectors while the element was being moved.

## Root cause

A drag rewrites the geometry of everything it carries on every pointer move, and
it does that by rendering directly — the shell only hears about the finished move.
The selection emphasis kept looping meanwhile, so its sparks travelled along
connectors that were being redrawn under them.

## Expected

A drag or a move gesture draws no sparks; emphasis returns when the gesture ends,
with the connectors at their new geometry.

## Fix

The controller names the gesture it is performing in the snapshot it emits: once
when a press first becomes a move, and once when the pointer goes up (or the
gesture is cancelled). The emphasis wiring stands down while a drag is named and
resumes with the same selection afterwards, on the new geometry. Emphasis is not
disabled — only deferred while the geometry is in flux.

## Tests

- `web/src/ui/selectionEmphasis.test.ts` — *stands down for multi-selection, link
  selection, the home view and playback*: with `moving: true` the emphasis layer
  count drops to 0, and with `moving: false` it is 1 again on the same selection.
- `web/src/ui/CanvasController.test.ts` — *reports a drag while it happens and
  clears it when the pointer is up*, and *says nothing for a press that never
  became a drag* (both fail without the gesture flag in the snapshot).
- `e2e/selection-emphasis.spec.ts` — *a drag carries no sparks until the gesture
  ends*: drags the selected object, finds no spark mid-gesture, and requires the
  session back after release.

## Evidence

```
npx vitest run web/src/ui/selectionEmphasis.test.ts
  ✓ web/src/ui/selectionEmphasis.test.ts (19 tests)
  Test Files  1 passed (1)
       Tests  19 passed (19)

npx vitest run web/src/ui/CanvasController.test.ts -t "sparks off while dragging"
  ✓ web/src/ui/CanvasController.test.ts (75 tests | 73 skipped)
  Test Files  1 passed (1)
       Tests  2 passed | 73 skipped (75)

npx playwright test selection-emphasis -g "drag carries no sparks"
  ✓ e2e/selection-emphasis.spec.ts:313:1 › a drag carries no sparks until the gesture ends (1.4s)
  1 passed (1.8s)
```

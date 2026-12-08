<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: fullscreen left the drawing off-centre, and the presentation could not be navigated

Source: `bugs.md`, item "Presentation: fullscreen does not recentre, and the
drawing cannot be navigated". Branch `fix/presentation-step-list`.

Two defects with one owner: the presentation never reacted to the size of the
view it was given, and it owned every pointer event on the canvas.

## What was actually broken

**Fullscreen did not recentre.** `refit()` re-applied *the current beat's* camera.
A beat whose intent is `hold` — a message that should not move the view — was a
no-op, and after the story ended the frame stack was empty, so `refit()` returned
before touching anything. Entering fullscreen grows the canvas; the transform does
not change with it, so the diagram sat where the smaller view had left it, in the
corner of a wider one. The dock also only refitted on `window.resize` and on its
own box changing height, not when fullscreen flipped.

**The presentation could not be navigated.** `.present-advance` is a fixed,
transparent button over the whole canvas. It was the only thing receiving pointer
and wheel input, so dragging or scrolling a presented diagram did nothing — a
presenter could not pan to a crowded corner or zoom into a label.

## Fix: the presentation follows its viewport, and the reader can move the drawing

`web/src/engine/anim/camera.ts`

- The controller remembers the view size its last applied framing was computed for
  (`applyView`, used by every commit path).
- A `hold` intent is no longer an unconditional no-op: `keepFramed` shifts the
  applied transform by half the size change, so a drawing the beat refuses to move
  still stays where the reader left it on screen.
- `fitAll()` frames the whole scene from the world group's own box. This is what a
  presentation shows when there is no step to frame — the closing card.

`web/src/ui/flows/flowController.ts`

- `CameraCam` gains `fitAll`; `refit()` uses it when no beat is open instead of
  returning early.

`web/src/ui/PresentDock.tsx`

- The advance surface became `AdvanceSurface`: a clean click still advances (the
  F-16 contract), a press that moves more than a few pixels pans, and the wheel
  zooms about the pointer. The click that ends a pan is swallowed, so a drag never
  also takes a step.
- The dock refits when `fullscreen.active` flips (and only then — mounting is not a
  viewport change, or entering the presentation would frame twice).

`web/src/ui/useFlowStage.ts` / `web/src/ui/flows/useFlowPlayer.ts`

- The player exposes optional `panBy` / `zoomAt`, implemented against the canvas
  controller through `applyCamera`: the camera moved, the document did not, so the
  code-sync bridge must not see a scene change. Navigation is absent where there
  is no canvas (unit traps), which is why the ports are optional.

## Tests

- `web/src/engine/anim/camera.test.ts` — `camera recentring across a viewport
  change`: a hold shifts by half the size delta; an unchanged viewport is still a
  no-op; nothing framed yet keeps the caller's view; `fitAll` centres the scene's
  own box in the new view; no rendered scene is a no-op.
- `web/src/ui/flows/useFlowPlayer.test.tsx` — `refit with no step open`: the
  closing card frames the whole drawing, a step that is open still frames its beat.
- `web/src/ui/PresentDock.test.tsx` — a drag pans and the click that ends it does
  not advance; a press that barely moves still advances; the wheel zooms about the
  pointer in both directions.
- `e2e/bugs-presentation-fullscreen.spec.ts` — "the drawing can be dragged and
  zoomed while presenting" (the transform moves with the pointer, a pan does not
  change the zoom, a clean click still advances) and "a resized view re-frames the
  drawing in its middle" (the closing card re-fits for the new canvas size; fails
  without the `fitAll` fallback, which is how the defect was confirmed).

## Validation run

```bash
npx vitest run web/src/engine/anim/camera.test.ts web/src/ui/flows/useFlowPlayer.test.tsx \
  web/src/ui/PresentDock.test.tsx
npx playwright test e2e/bugs-presentation-fullscreen.spec.ts
npx playwright test e2e/bugs-presentation-steps.spec.ts e2e/bug09-transport.spec.ts \
  e2e/presentation-dock-layout.spec.ts e2e/p2-present.spec.ts
npm run check && npx vitest run
```

## Note for the next reader

Pausing a flow stops the beat's animation, not the camera glide the beat asked
for: the framing still lands a moment later. E2E specs that measure the viewport
right after a pause must let that glide finish first.

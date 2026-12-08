<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: the step list and back/forward died on the closing card

Source: `bugs.md`, item "Presentation: the step list and back/forward are dead
once playback ends". Branch `fix/presentation-step-list`.

## What was actually broken

`FlowRunner.finishFrame` empties the frame stack when a story ends — that is what
makes Play start the story over. But `stepTo` (the progress dots) and `next` (the
Forward button and the canvas click) both began with `if (this.stack.length === 0)
return;`. So exactly on the closing card, where a presenter most wants to walk
back to a step and answer a question about it, the whole step list went inert:
the dots, Previous and Next all did nothing, and the dock still said `4 / 4` with
the fourth dot current.

## Fix: re-open the story the player was started on

`web/src/ui/flows/flowController.ts`

- `reopenRoot()` rebuilds the root frame from the story origin (`{file, flowKey}`)
  that `start` recorded, with fresh branch choices — a reopened story is a new
  walk, not a resumption of a finished session. It returns false when there is no
  origin, so an exited player still re-opens nothing and stays inert.
- `parkAt(index1)` holds one 1-based beat: it cancels the advance, runs the beat
  and publishes `paused`. `stepTo` uses it after `reopenRoot`, and `next` on the
  closing card re-opens the story parked on its last step.

## Tests

- `web/src/ui/flows/useFlowPlayer.test.tsx` — `walking a story that already ended`
  (four cases): a dot after the end re-opens the flow at that step, paused; `next`
  after the end re-opens on the last step; back from the closing card lands on the
  step before it; an exited player re-opens nothing. All four fail against the
  early return.
- `e2e/bugs-presentation-steps.spec.ts` — "the step list and back/forward still
  work on the closing card": present a four-step story to the end, click dot 2 and
  see `2 / 4` with that step's narration, then Next/Back move one step.

## Validation run

```bash
npx vitest run web/src/ui/flows/useFlowPlayer.test.tsx
npx playwright test e2e/bugs-presentation-steps.spec.ts -g "closing card"
```

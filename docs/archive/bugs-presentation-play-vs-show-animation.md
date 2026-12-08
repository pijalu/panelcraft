<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: one transport control did two different jobs

Source: `bugs.md`, item "Presentation: one transport control for two different
jobs". Branch `fix/presentation-step-list`.

## What was actually broken

The dock had a single Play/Pause. Two questions share that button but have
different answers:

- *take the story on* — the next beat, in order, by itself;
- *what happens on this step?* — replay the sparks of the step already chosen.

`stepTo` parked the chosen step with `animator.settle()`, which jumps the beat to
its settled state. That dumped the animation exactly when a presenter had picked a
step to talk about it, so the only way left to show a step's own animation was to
let the story run past it — and then the presenter is on the next step, which is
the step they were not talking about.

## Fix: Play runs the story, Show animation shows one step

`web/src/ui/flows/flowController.ts`

- `parkAt(index1)` runs the beat and cancels its advance, then publishes `paused`
  without settling. The step's own animation *is* the step's presentation, so it
  runs; the story does not move on.
- `showAnimation()` is the dock's new control: it cancels the advance timer and
  replays the current beat through `runBeat(false)` — no navigation re-entry, so a
  `goto` beat is not taken again — then cancels again and publishes `paused`. An
  unsolved chooser (`alt`) stays parked, because its branch has not been picked
  yet. After `exit` the runner remembers no story origin, so it stays inert.

`web/src/ui/flows/useFlowPlayer.ts` exposes it as `showAnimation()`.
`web/src/ui/PresentDock.tsx` adds **Show animation** (`present-animate`,
`AnimateIcon`) beside Play/Pause, with its string in `web/src/ui/strings.ts`.

## Tests

- `web/src/ui/flows/useFlowPlayer.test.tsx` — `show animation (one step, no
  advance)`: replays and arms no advance timer; stops a running story in place;
  does not re-enter a `goto`; inert for an unsolved chooser and after `exit`;
  re-opens a finished story. `stepTo`'s case now asserts the beat plays and arms
  nothing (it asserted a settle before).
- `web/src/ui/PresentDock.test.tsx` — **Show animation** calls `showAnimation`
  and not `replay`/`pause`: two jobs, two controls.
- `e2e/bugs-presentation-steps.spec.ts` — "show animation replays the step without
  moving on": park on step 2, the connector's token is painted, Show animation
  keeps `2 / 4` and `paused`; Play from the same step moves on by itself.

## Validation run

```bash
npx vitest run web/src/ui/flows/useFlowPlayer.test.tsx web/src/ui/PresentDock.test.tsx
npx playwright test e2e/bugs-presentation-steps.spec.ts -g "show animation"
npm run check
```

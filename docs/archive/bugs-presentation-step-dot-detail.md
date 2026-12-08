<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: the step dots never said which step they were

Source: `bugs.md`, item "Step dots have no hover detail". Branch
`fix/presentation-step-list`.

## What was actually broken

The dock drew one dot per step and labelled it `Step {n}`. During a flow the
narration line says what is happening, so a number is enough — but the dots are
also the way *back*, and the closing card narrates the flow title rather than a
step. A presenter looking at `4 / 4` and a row of dots had nothing to aim at:
the only way to find out what a dot was is to click it and read the result.

The runner never published anything per-step either — the state carried only the
current beat's narration, so the dock had no titles to show even if it wanted to.

## Fix: publish the step lines, and let the dot carry its own

`web/src/ui/flows/flowController.ts`

- `FlowPlayerState.stepTitles: string[]` — one line per step of the frame on
  screen, in order. `stepTitlesOf(plan)` builds it.
- It is published with every beat (`runBeat`) and on the closing card
  (`endStory`), so the labels survive the end of the story and change when a
  `goto` frame takes the stage. Entering the closing card moved into
  `endStory()` so `finishFrame` stays inside the complexity limit.

`web/src/ui/PresentDock.tsx` + `web/src/ui/app.css`

- Each dot's label is `Step {n}: {title}` when the runner knows the step's line —
  as `aria-label`, as `title`, and as a `.present-dot-tip` tooltip drawn above
  the dot on hover and on keyboard focus. A step with no line falls back to
  `Step {n}` (an `intro` with no title is a legitimate step).
- The tooltip span is `aria-hidden`: the button's accessible name already carries
  the same text, and a tooltip read twice is noise, not detail.
- `.present-dot` gained `position: relative` to anchor the tip; the tip is hidden
  with `visibility`, so it is neither clickable nor focusable while shut, and it
  fades in with `opacity` (already covered by the reduced-motion rule).

## Tests

- `web/src/ui/PresentDock.test.tsx` — a dot's `aria-label`, `title` and tooltip
  text all carry the step's line, and the tooltip is `aria-hidden`; a blank line
  falls back to the bare number.
- `web/src/ui/flows/useFlowPlayer.test.tsx` — `step titles for the step list`:
  one line per step; labels kept on the closing card (where the dots still work);
  labels replaced when a `goto` frame is entered and when it returns.
- `e2e/bugs-presentation-steps.spec.ts` — "a step dot names its step on hover and
  to assistive technology": dot 2 is `Step 2: browses`, and hovering it shows the
  tooltip with the same text.

## Validation run

```bash
npx vitest run web/src/ui/PresentDock.test.tsx web/src/ui/flows/useFlowPlayer.test.tsx
npx playwright test e2e/bugs-presentation-steps.spec.ts -g "names its step"
npm run check
```

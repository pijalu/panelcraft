# Bug and feature tracking

## Guideline
1. Create a detailed fix plan for each bug - the plan must contain test approach and validation steps - execute the plan and validate the fix when all elements are in place.
2. Any issues found must be fixed and the fix plan must be updated accordingly.
3. Issues found during testing must be fixed and the fix plan must be updated accordingly.
4. Each bug should be moved to docs/archive when tested and closed as the associated plan.
5. Use interactive shell/filmstrip to validate the output of the tool - you must verify the actual terminal output.
6. Check code quality with each tool run separately (do not chain them with `;` or `&&`):
- `go vet ./...`
- `staticcheck ./...`
- `gocyclo -over 15 cmd internal web` (CI fails >15; target is ≤10. Scoped paths
  are required: `node_modules` ships Go code that would fail a bare `.` scan)
- `go test -count=1 -race -cover ./...`
- Fix any issues.
 ! For cognitive and cyclomatic complexity, Pre-existing warnings are acceptable only if they are unrelated to the change and explicitly noted !

 At the end of the session - the bug list should be empty, change committed and this file should only contain the guidelines for bug reporting.
 If new items are added, restart the process.

 Use goals to execute the fix plan - focus on micro tasks goals with new contextto lower context usage - use todos for micro tasks that should share context

 Commit at the end of each fix with a clear and descriptive commit message

## Report format
Describe the bug or feature request under `# To fix` below. Keep one section
per item with a short title, the observed behavior, and the expected behavior.
Copy this template for each new item:

### Short title of the item

Observed:

- What actually happens, with the exact command, screen or file that shows it.

Expected:

- What should happen instead, stated so a test could check it.

Fix plan and test approach:

1. Reproduce it and record the failing command or capture.
2. Add the failing test or regression that proves the defect.
3. Make the smallest change that fixes it, on both language sides when the file
   format is involved.
4. State the validation: the commands to run and the captures to review.

# To fix

### Presentation: the step list and back/forward are dead once playback ends

Observed:

- Present a flow to its closing card, then click a progress dot, **Previous** or
  **Next** in the dock: nothing happens. `FlowRunner.finishFrame` empties the
  frame stack when the story ends, and `stepTo`/`next` return early on an empty
  stack (`web/src/ui/flows/flowController.ts`), so the same controls that worked
  during the flow are inert on the closing card.
- Capture: the dock at `4 / 4` with the fourth dot current and no step shown.

Expected:

- After playback the step list still opens a per-step view, and back/forward still
  move one step: choosing a dot after the end shows that step, paused.

Fix plan and test approach:

1. Unit-test the end state: `stepTo` after a natural end re-opens the flow at that
   step and parks it; `next` after the end re-opens at the last step.
2. `FlowRunner` remembers the story origin already; add a private `reopenRoot()`
   that rebuilds the root frame from it when the stack is empty, and a private
   `parkAt(index1)` that runs a beat and cancels its advance. `stepTo` and `next`
   use them. `reopenRoot` returns false after `exit`, so an exited runner stays
   inert.
3. e2e: present a four-step flow to the end, click dot 2, expect `2 / 4` and the
   step's narration; then `Previous`/`Next` move one step.
4. Validate: `npx vitest run web/src/ui/flows/useFlowPlayer.test.tsx`,
   `npx playwright test e2e/bugs-presentation-steps.spec.ts`.

### Default flow invents a step for a boundary container

Observed:

- The reported document (three connectors plus `container o15 "Test" { contains
  o1 o2 }`) presents as four steps: the three messages and a final **Test**
  step. The derived Default flow turns every object that is not a connector
  endpoint into a `process` step (`diagramSteps` in
  `web/src/ui/flows/flowDoc.ts`), and a boundary is such an object.

Expected:

- A boundary that only groups members is structure, not a participant: the
  derived flow has one step per connector and no step for the container.

Fix plan and test approach:

1. Unit-test `diagramSteps`/`derivedFlow` with the reported document: three
   steps, no `process` step for the container.
2. Skip an object whose `contains` is non-empty and whose kind is a boundary
   (`group`, `container`, `component`) when deriving steps. A container that is
   itself a connector endpoint stays in the flow, because a connector names it.
3. e2e: seed the reported document, present the Default flow, expect three dots
   and no `Test` narration.
4. Validate: `npx vitest run web/src/ui/flows/derivedFlow.test.ts`,
   `npx playwright test e2e/bugs-presentation-steps.spec.ts`.

### Presentation: fullscreen does not recentre, and the drawing cannot be navigated

Observed:

- Entering or leaving fullscreen while presenting leaves the viewport as it was:
  the wider canvas shows the drawing off-centre. `refit()` only re-applies the
  current beat's camera, and after the flow ended the stack is empty so it does
  nothing at all.
- While presenting, `.present-advance` is a fixed, transparent button over the
  whole canvas, so the diagram cannot be panned or zoomed: pointer and wheel
  input never reach the canvas.

Expected:

- A viewport size change (fullscreen or not) re-frames the current step, or the
  whole diagram when no step is open, and a beat that holds the view keeps the
  drawing centred.
- The presentation is navigable: dragging pans the drawing, the wheel zooms it,
  and a clean click still advances the story.

Fix plan and test approach:

1. e2e reproduction: present, end the flow, toggle fullscreen, measure the
   drawing's centre before and after; drag on the canvas and require the world
   transform to move.
2. Runner: `refit()` falls back to a whole-diagram fit (new optional `fitDiagram`
   port) when no frame is open, and to a centre-preserving shift (new
   `recenter(dx, dy)` camera port) when the beat's intent holds the view. The
   runner tracks the view size it last framed for (`viewSize` port).
3. Dock: refit when `fullscreen.active` flips, not only on `window.resize`.
4. Advance surface: keep the click-to-advance contract, and add drag-to-pan and
   wheel-to-zoom through a small navigation port (`panBy`, `zoomBy`) wired to the
   canvas controller. A press that moves more than a few pixels is a pan, not an
   advance.
5. Validate: `npx vitest run web/src/ui/flows/useFlowPlayer.test.tsx`,
   `npx playwright test e2e/bugs-presentation-steps.spec.ts
   e2e/bugs-presentation-fullscreen.spec.ts e2e/p2-present.spec.ts`.

### Presentation: one transport control for two different jobs

Observed:

- The dock has a single Play/Pause. Choosing a step in the step list parks it
  with `animator.settle()` (`stepTo` in `flowRunner`), so the step's own sparks
  are never shown: a presenter cannot show one step's animation without letting
  the story run on.

Expected:

- Play plays the story. A separate **Show animation** control replays the
  selected step's animation (sparks) without moving to the next step. Choosing a
  step in the step list starts that step's animation, parked.

Fix plan and test approach:

1. Unit-test the new contract: `stepTo` plays the beat's animation and arms no
   advance timer; `showAnimation` replays the current beat without advancing and
   leaves the story parked.
2. `FlowRunner.showAnimation()`: cancel the advance, `runBeat(false)` (no
   navigation re-entry), cancel again, publish `paused`. `stepTo` stops calling
   `settle()`.
3. Dock: add `present-animate` (**Show animation**) next to Play/Pause.
4. Validate: `npx vitest run web/src/ui/flows/useFlowPlayer.test.tsx`,
   `npx playwright test e2e/bugs-presentation-steps.spec.ts`.

### Step dots have no hover detail

Observed:

- A progress dot's only label is `Step {n}` (`PresentDock`), so hovering the step
  list never says which step a dot is.

Expected:

- Hovering or focusing a dot shows the step's own line, e.g.
  `The Guy → The Container`, and its accessible name carries the same text.

Fix plan and test approach:

1. Unit-test the dock: each dot's `title`/`aria-label` carries the beat title,
   and a tooltip element renders the same text.
2. Runner publishes `stepTitles` (the current frame's beat titles) with every
   beat, including after a `goto` frame change.
3. Dock renders the tooltip inside each dot and keeps `aria-label` as
   `Step {n}: {title}`; CSS draws it above the dot on hover/focus.
4. Validate: `npx vitest run web/src/ui/PresentDock.test.tsx`,
   `npx playwright test e2e/bugs-presentation-steps.spec.ts`.

### Files view: the row actions are hover-only and unnamed

Observed:

- A file row's actions (`Duplicate`, `Rename`, `Delete`) live in `.tree-actions`,
  which is `display: none` until `:hover`/`:focus-within`, and the application
  **File & data** menu has no file commands. A reader who does not hover a row
  finds no action menu at all.

Expected:

- Every row carries a visible hamburger at its right edge that opens the same
  action menu (Open/Duplicate/Rename/Delete).

Fix plan and test approach:

1. Unit-test the tree: the hamburger exists for a file and a folder row, opens
   the shared row menu anchored to itself, and leaves drag/selection alone.
2. `TreeRow` gains `tree-more-<path>` (**File actions**, `MoreIcon`) with
   `data-no-drag`, wired to the existing `useRowMenu` request.
3. e2e: on the Diagrams home's Files view, click the hamburger without hovering
   the row and rename through it.
4. Validate: `npx vitest run web/src/ui/fileRowMenu.test.tsx`,
   `npx playwright test e2e/bugs-presentation-steps.spec.ts`.

Closed items live in [docs/archive/](docs/archive/) — one write-up per item, with
the fix plan, the root cause, and the commands that were run.

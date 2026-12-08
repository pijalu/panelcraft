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

_Nothing open._ Closed items live in [docs/archive/](docs/archive/) — one
write-up per item, with the fix plan, the root cause, and the commands that were
run.

### A geometry test waits for the object, not for the drag

Observed:

- CI run `48115769843`, `e2e smoke`: `e2e/p1-geometry.spec.ts:55` ("F-14: dragging
  commits positions; a reload reproduces them exactly") fails with
  `"c": "translate(476 20)"` expected and `"c": "translate(420 40)"` received —
  c is back where the layout put it after the reload.

Expected:

- The test waits for the write it is about to read. Every drag persists the whole
  layout, so the store holds a `position c (420, 40)` line long before c itself
  moves; a poll for `position c (` passes on that line, the reload starts while c's
  own write is still debounced, and the drag is lost. The wait must require c's
  line to change.

Fix plan and test approach:

1. Reproduce the blind spot: after dragging a and b only, read the stored file —
   it already contained `position a (80, 64)` and `position b (200, 80)` and
   `position c (420, 40)`. That is exactly the coordinate the reload came back to.
2. Fix the wait: capture c's stored line before its own drag and require the
   stored line to differ before the reload.
3. Validate: the spec repeated concurrently, then the full e2e suite and CI.

### Scrolling to the step inspector can hold a replaced element

Observed:

- CI run `48115769843`, `e2e smoke`: `e2e/step-properties.spec.ts` ("selected
  message step properties (light)") fails with
  `locator.scrollIntoViewIfNeeded: Element is not attached to the DOM` inside
  `showInspector(`, while the step's own field assertions just before it passed.
  The spec is green locally, including repeated runs.

Expected:

- An action that needs the inspector in view re-resolves it instead of scrolling an
  element handle that a re-render replaced. The assertions about the inspector's
  contents stay as they are.

Fix plan and test approach:

1. Read the failure: the throwing call is the scroll, not an assertion, and the
   page snapshot shows the step selected with its inspector rendered — a
   re-render between resolving the locator and scrolling it.
2. Wrap the scroll in a retry that re-resolves the locator, so a replaced node is
   scrolled rather than reported.
3. Validate: the spec repeated concurrently, then the full e2e suite and CI.
   Marked unverified locally: the detachment itself does not reproduce here.

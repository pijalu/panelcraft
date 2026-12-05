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

### A sub-diagram cannot be presented, and a flow cannot live inside one

The format and the authoring command for owned sub-diagrams have landed — a
selected element offers **New sub-diagram**, the child travels inside its owner's
block, and the breadcrumb walks the ownership chain. Two capabilities from the
original report are still missing, and they are what is left of it.

Observed:

- Presenting does not enter a sub-diagram, so a reader presenting an architecture
  never sees the deeper drawing an element owns.
- A flow can only be authored on the diagram the reader is standing in, so a
  sub-diagram's own story cannot be written where that story lives, and an owner's
  steps cannot use it.

Expected:

- Presentation drills into an element's sub-diagram and back, following the same
  ownership chain the breadcrumb already follows, with the transport reachable
  throughout.
- A flow authored inside a sub-diagram can be presented, and an owner's steps can
  use it (creation order by default when several exist).

Fix plan and test approach:

1. Reproduce both gaps from the document the `subdiagram-authoring` journey
   already builds: present it and look for a way in; open the child and look for
   flow editing.
2. Regression tests: a presentation enters a child and returns to the owner with
   the step counter intact; a flow authored in a child lists in that drawing's
   flows and presents; a step that names a child's flow resolves.
3. Make the smallest change — the drill-down route and the flow scope, not a
   second ownership model.
4. Validate: the unit tests, the full Playwright suite, a capture of each state in
   both themes, and the hosted smoke after deploy.

Background: [the embedded format](docs/archive/bugs-subdiagram-embedded-format.md)
and [the authoring command](docs/archive/bugs-subdiagram-authoring.md).

### Presentation has no fullscreen mode

Observed:

- A presentation runs inside the normal window chrome; there is no way to give
  the drawing the whole screen.

Expected:

- Presentation offers a fullscreen mode that uses the browser's own fullscreen
  request, leaves it cleanly on exit (and on Escape), and keeps the transport
  controls reachable while fullscreen. A refused request leaves the presentation
  usable and says so.

Fix plan and test approach:

1. Reproduce: enter presentation and look for the control. The play bar's button
   enters presentation without editor chrome; it never asks the browser for the
   screen, and nothing in the code calls `requestFullscreen`.
2. Regression test at the component level for the request, the exit path and the
   refused case; the E2E covers the control existing and the presentation
   surviving a refusal, because headless fullscreen is not reliable.
3. Fix in the presentation surface, with the capability treated as optional.
4. Validate: unit tests, E2E, and a capture of the presentation with the control.

Closed items live in [docs/archive/](docs/archive/).

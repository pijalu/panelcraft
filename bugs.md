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

### Cartoon style should have hand-drawn borders

Observed:

- The `cartoon` drawing style uses regular borders instead of lines that mimic
  pencil or sketch strokes.

Expected:

- Objects using the `cartoon` style have visibly hand-drawn, sketch-like border
  lines on the canvas and in SVG/PNG exports and presentation.
- The treatment remains deterministic and local to the cartoon style; other
  drawing styles, object geometry, connector routing and hit testing stay
  unchanged.

Visual references:

- [Hand-drawn border example by SaijoGeorge](https://gist.github.com/SaijoGeorge/4eeff58910c1c0b123d5a69749728b9f)
- [Sketch border example by CodeMyUI](https://gist.github.com/CodeMyUI/ad83c95b19d9ba3f8298cad1e7206d45)
  These are visual references only, not runtime dependencies.

Fix plan and test approach:

1. Capture the current cartoon style and identify the shared border-rendering
   path used by canvas, exports and presentation.
2. Add a failing rendering regression for deterministic sketch-like cartoon
   borders, with non-cartoon and geometry controls.
3. Implement the smallest self-contained SVG stroke treatment; fetch no runtime
   assets and add no external dependency.
4. Validate canvas, decoded SVG/PNG downloads and presentation in light and dark
   themes, review the captures and terminal output, then run all web and separate
   Go quality gates.

Closed items live in [docs/archive/](docs/archive/).

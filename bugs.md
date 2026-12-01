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

### A cyber drawing style, following the cybercore-css look

Observed:

- Only two drawing styles exist (`technical`, `hand-drawn`), both of which only vary
  path geometry. Every diagram is drawn with the same plain strokes; there is no
  neon/terminal treatment.
- A drawing style can currently express roughness/bowing/passes only, so a style that
  changes paint (glow, accent stroke, angular corners) cannot be expressed at all.

Expected:

- A third built-in style, `cyber`, selectable in **General → Rendering** like the
  others, whose look follows the cybercore-css reference: neon accents, glow, angular
  (chamfered) corners and a terminal/scanline flavour.
- The treatment is deterministic, offline and local to the style: no external asset,
  no webfont, no runtime network call, no CDN. Other styles, document geometry, route
  geometry and hit testing stay unchanged.
- Canvas, presentation, SVG export and PNG export all show the same treatment, in
  light and dark themes.
- A style package's own JSON schema stays backwards compatible: documents and uploaded
  packages that parse today must keep parsing and rendering as they do today.

Visual reference:

- https://github.com/sebyx07/cybercore-css/ — inspiration only, not a runtime
  dependency; read for the look (neon accent, glow, angular cuts, mono terminal feel),
  do not link it in product docs.

Fix plan and test approach:

1. Capture the current rendering of a representative document (person, system,
   container, datastore, queue, external system, note, labelled connectors, plus a
   flow) at 100% in light and dark, and record which layers the renderer owns
   (`scenegraph` objects/links/labels, defs, marker defs) so the new treatment has one
   place to hook into.
2. Extend the drawing-style port with an optional paint section (glow, accent stroke,
   corner treatment, dash) that built-in styles may carry, keeping every existing
   geometry-only package valid and unchanged. Add the failing tests first: the `cyber`
   entry resolves and lists, its projection emits the documented attributes, and a
   geometry-only package still projects exactly as before.
3. Implement the smallest self-contained SVG treatment: chamfered corners for
   rectangles, an accent glow filter declared in `defs` (no external filter asset), and
   the per-element attributes/CSS classes the theme styles. Fetch nothing, embed
   nothing, add no dependency.
4. Validate: unit tests (determinism, package compatibility, styling hooks), full web
   and Go gates run separately, `bash scripts/check-docs.sh`, and Playwright captures of
   canvas, presentation, decoded SVG/PNG downloads in light and dark. Review the
   captures against docs/STYLE-GUIDE.md; file and fix what the review finds.

Closed items live in [docs/archive/](docs/archive/).

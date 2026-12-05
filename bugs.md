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

### Renaming an element in the code moves the drawing around it

Observed:

- Rename an element in the code view and the canvas redraws with the container
  somewhere else: its position and its size change as a side effect of a text
  edit. Reported with the workspace below, where `container o15 "Test"` holds
  `o2` and `o1`, carries `size 488 288` and `z -1`, and every object has an
  explicit `position` (several negative). Renaming the container itself resizes
  it.

Expected:

- A rename changes the name and nothing else. Every `position` and every
  container `size` that the file states survives the redraw unchanged, so a
  layout the author placed by hand is not rearranged by an edit to a label.

Fix plan and test approach:

1. Reproduce with the reported document: capture the scene geometry before and
   after a rename, through the editor's own commands.
2. Regression test in `engine/model`: renaming an object leaves every other
   object's position and every container's size untouched; add the container
   document to the corpus if it exposes an autosize path.
3. Smallest fix where the redraw recomputes geometry it was not asked to
   recompute, not by pinning the canvas.
4. Validate: the new test, the full vitest suite, and a capture of the same
   drawing before and after the rename.

Status — the redraw was measured, and what it discarded was not the canvas geometry.

- The reported document was driven through a real browser (dev server, real
  CodeMirror typing, four probes: a fast rename, a rename typed one keystroke at a
  time across the idle-parse threshold, a drag followed by a rename, and a reload).
  In every probe the canvas objects kept their own box —
  `o15 translate(-48 80) 488x288` before and after, members unchanged — and all ten
  `position` lines survived in the file. The same holds at unit level
  (`parsePDL` → `docToState` → `loadState`). So the editor's own reload path does not
  re-fit or re-place anything, and the reported gesture is not reproducible on this
  revision.
- What does discard a hand-placed layout is every *other* renderer: the layout
  resolver read "no `layout saved` line" as `auto`, so the diagram cards, the Files
  preview and `panelcraft render` ran dagre over the placed drawing. The same file
  drew the container at `(0, 0)` with its members scattered while the editor drew it
  at `(-48, 80)`. Every file the app writes is in that shape — drags persist as
  `position` lines and the app never writes the directive — so this was the standing
  behaviour of the product, not an edge case.
- Fixed by one rule shared by all renderers (`web/src/ui/layoutDoc.ts`): a stated
  `position` is a saved layout, `layout auto <dir>` still asks for a computed one,
  and only a document with no positions falls back to implicit auto `LR`. Normative
  wording in `docs/FILE-FORMAT.md` §7.1.
- Tests: resolver (`stated positions are a saved layout`, `an explicit auto
  directive still wins`, `hide and pin lines alone do not make a saved layout`), a
  rendered preview of a placed file without a directive, and a regression on the
  reported file asserting a rename changes the name and nothing about the drawing.
- Open: if the reporter still sees the *editor* canvas move on a code edit, the
  missing piece is the file and a capture of that moment — none of the four probes
  reproduces it, and every state I could construct kept the geometry.

### A container's icon and name are drawn apart from each other

Observed:

- A container draws its icon at the top centre and its name in the middle, so the
  two read as unrelated marks, and the name sits on top of the content the
  container holds.

Expected:

- The icon and the name are one heading, drawn together on the container's own
  edge (its header), away from the members inside it. With no icon the name keeps
  that place, so a container looks the same whether or not it carries a glyph.

Fix plan and test approach:

1. Capture a container with an icon and one without, light and dark.
2. Regression test in the SVG engine: the icon box and the label box overlap or
   sit adjacent, and neither intersects a member's box.
3. Fix in the renderer's container heading layout, not per call site.
4. Validate: the tests plus vision review of both captures against the style
   guide.

Status: fixed. A container now heads itself: the icon and the name are painted as
one caption on its top edge (the label layer, above the members it holds), with the
name starting after the icon on the same line. Only `container` changed — `group`
keeps its corner caption and `component` keeps its centred label, which is what a
box that holds nothing should look like.

Doing that surfaced a second defect: the wrap, the auto-fit and the content box each
computed the name's width, and only the content box knew the name starts beside the
icon. So a name could be wrapped 22 px wider than the room it had and run past the
container's own border (reproduced with `container c "Checkout Payments Gateway"
{ icon cloud; size 200 60 }`), and `Fit` on a container with an icon produced exactly
that box. All three now read one function, `headerIconAdvance(h)`.

Tests: `shapes.test.ts` (label starts at the icon's advance, right edge unchanged),
`measure.test.ts` (a fitted container is wider by exactly that advance and the name
still fits), new `CanvasController.labels.test.ts` (a 200 px container wraps into the
162 px beside its icon instead of the 176 px cap; the same name with no icon or in a
stacked-icon kind keeps the full width), and `bug14-label-centering.spec.ts` gained
the real-geometry case (icon right of the name, rows aligned, name clear of the member
below). Two existing e2e subjects had to move: `ux04-shape-content` no longer measures
`web` in the stacked-icon loop (that loop is about centred stacks, and a container is
not one any more) and `p1-size` now measures the container's heading instead of text
inside the shape. Captures: `container-heading-{light,dark}.png`, reviewed against the
style guide (heading aligned on one row, clear of the interior member, contrast holds
in both themes).

### A container name can be wrapped wider than the room it has

This was found and fixed inside the container-heading item above; it is listed
separately because it is a distinct defect with its own reproduction.

Observed:

- `container web "Customer Web Applications" { icon cloud; size 168 60 }` wraps its
  name against 144 px (the box minus the content padding) while the name only has
  130 px of room beside the icon, so any line between 130 and 144 px wide is drawn
  outside the padding and, above 138 px, outside the border.

Expected:

- One number for the icon's advance, read by the wrap, the auto-fit and the content
  box, so a name is never wrapped wider than the room it will be painted into.

Status: fixed with the heading itself — see the status block above.

### A sub-diagram belongs to an element, not to a link

Observed:

- There is no way to attach a sub-diagram to an element: showing a deeper picture
  means a link to another diagram file, which loses the owner relationship and
  cannot be drilled into during a presentation.

Expected:

- A selected element offers "New sub-diagram" (context menu and properties). It
  creates a blank drawing owned by that element, in the same file. The element
  carries a `+` affordance that opens it, the breadcrumb follows the ownership
  chain so a reader can walk back to the owner diagram, and presentation can
  drill into a sub-diagram and back. Flows may be authored in a sub-diagram and
  used by the owner's steps (creation order by default). This becomes the only
  sub-diagram route; the link-to-another-diagram mechanism is removed rather
  than kept as a second way to say the same thing.

Fix plan and test approach:

1. Write the format change first: FILE-FORMAT.md grammar for an owned
   sub-diagram, parser, printer, IR, then corpus regeneration and Go parity in
   the same change.
2. Regression tests: parse/print round trip, an element with a sub-diagram
   drills in and the breadcrumb walks back, presentation enters and leaves, a
   step resolves a flow from a sub-diagram.
3. Then the UI: the command, its entry points, the `+` affordance and the
   breadcrumb.
4. Validate: parity fixtures both sides, the full suites, hosted smoke, and
   captures of the drill-down.

Status — the format half has landed on `feat/subdiagram-embedded-only`.

- A sub-diagram is now **embedded and nothing else**, and **any element** may own
  one. `drilldown embedded "<path>" { pcd 1.0 … }` is the only spelling; a bare
  `drilldown "<path>"` is `E122` with the syntax to write instead. Retired with the
  failures they described: `P212` (target file missing), `P214` (C4 level
  transition), `P215` (kind cannot decompose), `P216` (linked cycle) and `P222`
  (unreadable child). Kept, now reading one document tree: `P211`, `P213`,
  `P217`–`P220`. Rationale and the alternatives: `docs/adr/0010-sub-diagram-is-embedded.md`.
- Both engines moved together: TypeScript (`format/parser`, `printer`,
  `model/hierarchy`, `types`) and Go (`internal/pdl`, `internal/ir`), IR version 17,
  corpus seeds rewritten, TS⇄Go parity fixture and corpus goldens regenerated.
  Validation no longer reads another file (`checkHierarchy(doc, file, out)`), so the
  workspace-wide claim audit and the export planner (`keep linked` / `embed all`)
  are gone with the second form: exporting `.pcd` writes the document on screen.
- The Properties panel shows the one relation that exists — **Open … diagram** and
  **Remove sub-diagram** — instead of a path picker and a convert warning.
- Evidence: `npm run check`, `npx vitest run` (2338 tests), `npm run test:perf`,
  `go vet`, `staticcheck`, `gocyclo -over 15 cmd internal web`,
  `go test -count=1 -race -cover ./...`, `bash scripts/check-docs.sh`,
  `bash scripts/check-jargon.sh main`, full `npm run e2e` (399 passed; the one
  failure is the separately recorded `ux03-files` keyboard flake, which passes
  alone), and the rewritten `item16-c4-drilldown` + `embedded-decomposition`
  browser journeys.
- Remaining for this item: presentation drill-down and back, and a flow authored
  in a sub-diagram usable by the owner's steps.

Status — the authoring half has landed, on top of that.

- **New sub-diagram** exists in both entry points: the canvas context menu (one
  selected element that owns nothing yet) and the **Decomposition** section of
  Properties. It writes a blank child inside the same file — one `pushDocCommand`,
  so one undo takes the whole child back — and then opens it, which is what the
  breadcrumb walk-back already supported.
- The child's logical path is derived from the element id (`api.pcd`) and steps
  aside when the tree already claims it, including when it would collide with the
  path of the file that holds it (`shop` in `shop.pcd` becomes `shop-2.pcd`): a
  breadcrumb step is identified by its path, so that name is spoken for.
- A selected element that owns a sub-diagram draws a small `+` in its bottom-right
  corner (26 px press target around a 16 px glyph), `role="button"` with the label
  **Open sub-diagram of …**; pressing it opens the child and starts no drag.
- Undo and redo of this command write the *owner's* document, not the buffer the
  reader is standing in: the gesture leaves them inside the child, so a write
  through the current ref would have put the parent document into the child slot.
  Reproduced, fixed, and covered by the browser journey. If a child does vanish
  under a reader (undo, or the `drilldown` line deleted), the shell walks back to
  the file that holds the owner with a notice instead of showing a blank canvas
  behind a breadcrumb pointing nowhere.
- Evidence: `npm run check`, `npx vitest run` (2347 tests), `npm run test:perf`,
  `go test -count=1 -race -cover ./...`, `bash scripts/check-docs.sh`,
  `bash scripts/check-jargon.sh main`, the full `npm run e2e` (403 passed), and the
  `subdiagram-authoring` browser journey (context menu → create → open → one undo;
  Properties → create → `+` reopens; a system whose id names the file), which
  captures the empty child, the Decomposition empty state and the `+` in both
  themes. The guide/menu parity spec was updated with the entry the menu gained.
- Still open in this item: presentation drill-down and back, and a flow authored in
  a sub-diagram usable by the owner's steps.

### The Files view does not offer row actions on hover

Observed:

- In the Files view of the home (the one with previews), hovering a row does not
  bring up rename, copy and delete.

Expected:

- Hovering a row reveals rename, copy and delete, and the same actions are
  reachable from the keyboard (focus plus the row's own menu), so the actions are
  never only a pointer gesture.

Fix plan and test approach:

1. Reproduce in the Files view at desktop and narrow widths; record which rows
   show actions and which do not.
2. Regression test: hover reveals the three actions, Tab reaches them, and no
   action changes the row's height (no layout shift).
3. Fix where the row renders its actions, for every row the view shows.
4. Validate: the tests, a capture on hover, and the hosted smoke case for a long
   name.

### The play control on a file does nothing

Observed:

- Pressing play on a diagram file does not present anything.

Expected:

- Play asks which flow to present (the list of that drawing's flows), then
  presents the chosen one. A drawing with a single flow may skip the list, but
  must still present.

Fix plan and test approach:

1. Reproduce from the Files view and from a card; record both entry points.
2. Regression test: play opens the flow chooser listing every flow in the
   drawing, choosing one starts that flow, and the chooser is keyboard operable.
3. Fix the command wiring behind the control.
4. Validate: the tests plus a capture of the chooser and of the presented flow.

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

1. Reproduce: enter presentation, look for the control.
2. Regression test at the component level for the request, the exit path and the
   refused case; the E2E covers the control existing and the presentation
   surviving a refusal, because headless fullscreen is not reliable.
3. Fix in the presentation surface, with the capability treated as optional.
4. Validate: unit tests, E2E, and a capture of the presentation with the control.

### Moving an element draws sparks across its connectors

Observed:

- Dragging an element repaints the selection emphasis, so sparks travel along the
  connectors while the element is being moved.

Expected:

- A drag or a move gesture draws no sparks: emphasis returns when the gesture
  ends, with the connectors at their new geometry.

Fix plan and test approach:

1. Reproduce: select an object, drag it, observe the sparks during the gesture.
2. Regression test: during the drag the emphasis layer carries no spark
   animation, and after the drag it does.
3. Fix in the emphasis lifecycle around the gesture, not by disabling emphasis.
4. Validate: the test plus a filmstrip of the drag.

Closed items live in [docs/archive/](docs/archive/).

### The Files view occasionally does not open from the keyboard

Observed once, in a full `npm run e2e` run (400 tests, six workers), not
reproducible afterwards:

- `UX-03: keyboard reaches the Files view and comes back with the buffer intact`
  failed at its first Files assertion: after `diagrams-view-files.focus()` and
  `Enter`, `file-tree` never became visible inside the five-second expect window.
- The same test passed alone, passed twelve times in a row under six parallel
  workers (`--repeat-each=12 --workers=6`), and passed in the next full run.
  The failure's trace was overwritten by those passing runs before it was read, so
  there is no evidence yet about which element received the Enter.

The mechanism is not known. The switch is a real `<button type="button">` with an
`onClick`, so Enter activates it natively; the Files view renders
`<nav data-testid="file-tree">` unconditionally, so a visible switch and a correct
key event cannot leave the tree hidden for five seconds. The one asynchronous
writer of focus near that moment is the home's arrival focus, which re-checks
`document.activeElement` one frame later and re-focuses only when focus fell to
`<body>`. Either that guard is bypassed under load, or focus moves for a reason not
yet identified.

Next step, so a recurrence is readable instead of a timeout on the tree: the test
now asserts `diagrams-view-files` is focused before pressing Enter, which names the
real culprit if focus was taken. If it fails there, leave the trace in
`test-results/`, read the recorded focus path, and fix the focus writer; if it fails
at the tree with the switch focused, instrument the click handler.

Not closed: one observation, no reproduction, so no fix is claimed.

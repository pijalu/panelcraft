# Fix plan — drawing usability round 4

Status: **done.** Items 1–5 are done and their visual review is recorded at the end of this
plan (capture names, what was checked, and the four defects the review found and fixed); item
6 is a recorded todo with no schedule. Item 1 landed as a Files *view* of the Diagrams home and
the removal of the `sidebar` panel from the editor shell, so the worktree typechecks and the
unit and browser suites are green.

Six issues were reported against the drawing in one round, from a real attempt to build a
C4 model with containers:

| # | Reported | Status | Where it landed |
|---|---|---|---|
| 1 | "The files panel is still shown on the drawing — it should be replaced with the view" | done | Files view of the Diagrams home; `sidebar` panel removed |
| 2 | "the start/file panel should show a 'new' with all template to avoid 'new + select'" | done | `docs/CHANGELOG.md`, template chooser |
| 3 | "CRITICAL: Container are not a unit/don't group elements" | done | boundary kinds, both engines |
| 4 | "Drawing setting: … current: drop; Add: Draw" | done | placement preference |
| 5 | "Selection on element that cover each other: 1st click … 2nd click" | done | click cycle |
| 6 | "Add a todo spec: it should be possible to 'open' sub-drawing" | done | `docs/SPEC.md` §12.2 |

## 1. The Files panel belongs to the home, not to the drawing

**Decision (user).** Drop the Files panel from the drawing; the canvas gets that space and
switching diagrams happens on the home. No file actions on the cards — the file view keeps
every action.

**Fix.** The file tree with its storage controls becomes a view of the Diagrams home
(*Drawings* / *Files*), reusing the existing pane so create, rename, duplicate, delete,
drag-to-move and storage switching keep one implementation. The editor shell loses the
`sidebar` panel: no dock, no rail, no menu entry, no column.

**Test approach.** Component tests for the view switch and for the pane being reachable;
browser tests replace the old `close-sidebar` helper use and assert the canvas takes the
space the panel held, that the tree's actions still work from the home, and that the panel
is absent from the View menu. A layout written by an older build still loads.

**Validation.** `npm run check`, `npm test`, `npm run build`, `npx playwright test`, plus the
doc, jargon and repo-clean gates.

## 2. New asks how to start

Done. *New diagram* opens the template chooser and writes the chosen text into the new file.

## 3. A container, component or group owns what it encloses

Done. Boundary kinds are `group`, `container` and `component`; a container keeps its box,
name and icon and also holds members, so one drawing can deep-dive. `contains` on a kind
that cannot hold members is reported as `P227` in both engines. The list is authored only by
the boundary, so membership keeps one projection read by validation, layout, properties and
the canvas.

Consequences that had to be built with it: a boundary moves as one unit and snapping applies
once to the gesture; resizing adopts what it now encloses and releases what fell outside;
Properties shows **Membership** (Contained by, direct members).

## 4. Choosing a shape can draw it instead of dropping it

Done. *Application menu → View → Place shapes* switches between **drop at a click** (the
previous behaviour) and **draw the rectangle** (place and size in one gesture, one shape,
then disarmed). The preference is editor state — remembered, never written into a `.pcd`.

## 5. Repeated clicks reach what is underneath

Done. A press takes the front-most element; further presses at the same spot walk down the
stack and wrap. A drag, a command, an undo or a press elsewhere starts again at the top.

## 6. Sub-drawings (todo spec only)

Recorded in `docs/SPEC.md` with no schedule: open a sub-drawing from the context menu and
Properties, a breadcrumb in the title area, a `+` on an element that holds something,
presentation steps that move between levels, and the rule that a level is a view of the
same objects rather than a copy.


---

# Implementation — what landed for item 1

The tree was mid-migration when this plan was written: `FilesPane` existed, `DiagramsLayer`
and `DiagramsHome` took the Files view, and `App.tsx` did not pass it yet. The five steps
below are the order the work was done in, and each names the tests that prove it.

## Step 1 — the home's Files view

Work: `DiagramsHome.tsx` gained the `files` prop and the view switch
(`diagrams-views`, `diagrams-view-cards`, `diagrams-view-files`, `diagrams-files`), with the
grid and the action row lifted out so each view owns its own markup. `strings.ts` gained
`Drawings` and `Workspace views` (`Files` and `Workspace files` already existed).
`diagrams.css` gained the switch rules, and `app.css` gained `.files-page` and
`.file-storage-explanation` plus the `--pc-on-accent` token, so the primary action's label
keeps its contrast in the dark theme.

Tests added — `web/src/ui/diagrams/DiagramsHome.test.tsx`:

* `shows file management in the Files view, not on a card` — mount with a marker as `files`;
  the marker is absent in the Drawings view, one press on `diagrams-view-files` reveals it,
  and no card carries an action (`card-action-*` is empty).
* `keeps each view honest about which one is showing` — switching back leaves
  `diagrams-view-cards` `aria-pressed="true"` and the grid back.
* `keeps the arrival focus on the search field after a visit to the Files view` — the switch
  must not steal the arrival contract.

Validation run: `npm run check` clean; `npx vitest run web/src/ui/diagrams/` green.

## Step 2 — pass the pane from the shell

Work: `App.tsx` renders the pane into the layer:

```
<DiagramsLayer … files={<FilesPane manager={ws.manager} version={ws.version}
  embedded={embedded} activeRef={source.ref} onOpenPath={library.open}
  onOpenRef={setDocRef} onShowEditor={library.showEditor} storage={storage} />}>
```

The one-line form is what keeps `render` inside the 120-line function budget. Choosing a row
is choosing a drawing, so `onOpenPath` is `library.open` — it reveals the editor; choosing an
*embedded* child only exists inside the drawing, so that path also calls `library.showEditor`
(the handle's third navigation decision next to `open` and `back`).

Tests added — `web/src/ui/App.test.tsx`, `describe('where the workspace files live')`:

* `renders the tree on the home, never beside the drawing` — the drawing has no `files-pane`,
  no `rail-sidebar`, no `expand-sidebar`; the pane is on the home with class `files-page` and
  carries the storage label.
* `leaves the freed width to the canvas` — `--pc-sidebar-w` is empty and `--pc-code-w` is set.

Validation run: `npm run check`; `npx vitest run web/src/ui/App.test.tsx`; `npm run build`;
`npx playwright test e2e/diagrams-home.spec.ts` (15 tests, arrival focus and round trip
unchanged).

## Step 3 — remove the `sidebar` panel from the shell

Work: `uiLayout.ts` dropped `sidebar` from `PanelId`, `PANELS`, `WIDTH_LIMITS`,
`HEIGHT_LIMITS`, `DEFAULT_WIDTHS`, `DEFAULT_HEIGHTS`, `DEFAULT_DOCKS`, the default panels and
`order`, and `layoutStyle` no longer emits `--pc-sidebar-w`; `normaliseLayout` ignores a
stored panel it no longer knows. `App.tsx` lost `SidebarSlot`, the `sidebar` entry in
`bodyPanels` and the `panelInfo` argument only it used. `useUiLayout.ts` lost the Cmd/Ctrl+B
toggle (the panel it toggled does not exist; no replacement binding was invented),
`WorkspacePanels.tsx` lost its label case, and `app.css` lost the panel-host rules.

Tests added — `web/src/ui/uiLayout.test.ts`:

* `covers exactly the panels the shell has` — every table (`panels`, `docks`, `order`,
  `widths`, `heights`, `WIDTH_LIMITS`, and the default width/height maps) names the same
  panels, so a table that misses one cannot silently drop it.
* `no longer knows a Files panel` — `PANELS` does not contain `sidebar`.
* `ignores a sidebar entry written by an older build` — a v2 blob that still names the panel
  with a dock, an order, a width, a height and a floating box loads, keeps the other choices
  and leaves no trace of the removed one.

Validation run: `npm run check`; `grep -rn "'sidebar'" web/src --include=*.ts --include=*.tsx`
returns only the flow editor's `class="sidebar"` markup; `npx vitest run` green.

## Step 4 — carry the actions the panel had

Work: no new surface. The Files view is the same `FilesPane` and the same `FileTree`, so
create, rename, duplicate, delete, drag-to-move, the row context menu and the storage
controls came with it. The suite that covers them already mounts the app shell, so the file
actions are asserted through the Files view rather than against a panel width that no longer
exists: `web/src/ui/App.test.tsx` (create, rename, duplicate, delete, folder create, drag),
`web/src/ui/fileRowMenu.test.tsx` (the row menu), `web/src/ui/storageUi.test.tsx` (which
actions each backend offers).

## Step 5 — browser coverage

Work: `e2e/lib/panels.ts` lost `close-sidebar` and the `'sidebar'` panel id, and gained
`openFilesView`, `leaveFilesView`, `returnToEditor` and `expectNoFilesPanel`; `WorkspacePanel`
is `'flows' | 'palette' | 'code' | 'props'`. `e2e/lib/startup.ts` `openDiagramFromHome`
answers the template chooser for an empty workspace. Rewritten: `ux03-files`,
`bugs-files-panel`; patched: `p1-shell`, `ux02-workspace`, `ux08-panels`, `ux08-shell`,
`cx01-endpoints`, `cx02-overlap`, `storage-browser`, `storage-server`, `storage-git`,
`ux05-app-theme`, `diagrams-home`, `present-hash-anchor`, `bugs-tab-close-inside`,
`ux04-shape-content`, `bug08-long-filenames`, `s4-workspace`, `s5-views`, `s7-smoke`,
`p1-geometry`, `p3-imports`, `embedded-decomposition`, `item16-c4-drilldown`, and the hosted
specs `item8-files` / `item15-16-format`.

Browser tests — the two patterns every spec now follows, exercised by the specs above:

* Files work happens in the Files view: create a folder, rename a file, duplicate it, delete
  it, then open a drawing and assert `files-pane` has count 0 and no menu offers Files
  (`bugs-files-panel`, `ux03-files`).
* The drawing keeps no file surface: the canvas starts at the body's left edge and
  `--pc-sidebar-w` is not set on the shell (`p1-geometry`, `ux08-shell`).
* An older stored layout still opens the editor, with four panels in the View menu
  (`ux08-panels`, `p1-shell`).

Validation run: `npm run build && npx playwright test` — **386 passed**, and
`git status --porcelain` carries only the change itself (no run artefacts).

## Step 6 — docs

Work landed: `docs/USER-GUIDE.md` §1 (the home has two views; Files is where the tree and its
storage controls live; the drawing has no file panel; the backend is named as text) and the
storage sections that used to say "in the Files panel"; `docs/CHANGELOG.md` (one entry);
`docs/SPEC.md` — the file-tree requirement now says the tree is a home view with the full
page width, and the direct-directory requirement says the active backend is named in the
Files view; this plan's status line and table.

Validation run: `bash scripts/check-docs.sh`, `bash scripts/check-jargon.sh HEAD`,
`bash scripts/check-repo-clean.sh --worktree`, `git diff --check`.

## Gates run once at the end of the plan

`npm run check` · `npm test` (coverage thresholds) · `npm run test:perf` ·
`npm run corpus:check` · `npm run build` · `npx playwright test` · `go build ./...` ·
`go vet ./...` · `go test ./...` · `staticcheck ./...` · `gocyclo -over 15 cmd internal web` ·
the three doc/repo scripts above. Every "done" statement in this plan cites the command that
proved it.

## Step 7 — visual and UX validation of the finished state

The gates above prove behaviour; this step proves the result looks like what was asked for.
It is the last thing done, against the built bundle, and its output is reviewed rather than
trusted.

* `npm run build`, then `npx playwright test`, so every scenario writes its captures to
  `test-results/screenshots/` (gitignored).
* Curated captures for the changed surfaces — `UPDATE_GOLDENS=1 npm run e2e` — of: the
  Diagrams home in the Drawings view (light and dark), the same home in the Files view, the
  editor with no Files panel (light and dark, wide and narrow), the View menu with four
  panels, the template chooser behind *New*, and the file tree with a row menu open.
* Review each capture against `docs/STYLE-GUIDE.md` for alignment, contrast, spacing, empty
  states, truncation of long names and animation end states — and against this round's
  intent: the drawing shows no file panel, the space it held is the canvas, file actions are
  reachable only from Files, and nothing the panel used to offer is missing.
* Any defect found here is fixed and re-shot; the review outcome is recorded in this plan
  with the capture names, so "it looks right" is a checked claim rather than an opinion.
* `git status --porcelain` must be empty after the run (screenshot policy).

### Review outcome

Run: `npm run build`, then `UPDATE_GOLDENS=1 npx playwright test` over the four specs that own
this round's surfaces (`diagrams-home`, `bugs-files-panel`, `bug08-long-filenames`,
`bugs-new-diagram-flow`), then the full `npx playwright test` — **393 passed**. Curated
captures committed in `e2e/goldens/`:

| Surface | Captures |
|---|---|
| Home, Drawings view, two drawings | `diagrams-home-cards-light`, `diagrams-home-cards-dark` |
| Home, Files view (storage identity + tree) | `bugs-files-view-storage-light`, `bugs-files-view-storage-dark` |
| Drawing without a Files column, wide | `bugs4-editor-no-files-light`, `bugs4-editor-no-files-dark` |
| Drawing in a narrow window (rails, whole stage) | `bugs4-editor-narrow-light`, `bugs4-editor-narrow-dark` |
| View menu: four panels, no Files | `bugs4-view-menu-panels` |
| *New diagram* → template chooser | `bugs4-template-chooser-light`, `bugs4-template-chooser-dark` |
| Tree row menu + long names | `item8-row-context-menu`, `item8-long-name-narrow`, `item8-long-name-narrow-dark` |
| Blank-name refusal, storage actions, rail edges | `bugs-files-blank-name-refused`, `bugs-files-rail-edge-{light,dark}` |

Checked against `docs/STYLE-GUIDE.md`: alignment (every Files-view element starts on the same
4 px column as the home's heading), contrast (muted storage text on both schemes; axe scans
the Files view as a page and finds no violation), spacing (8/16 px rhythm between the storage
block, the tree tools and the rows), empty states (the home still explains an empty
workspace; the Files view always has the welcome file), selection states (the view switch
reports `aria-pressed`), theme parity (light and dark differ only in tokens), self-containment
(no external asset in any capture).

Defects found here and fixed in this change:

1. **The Files view carried the drawings' controls** — search, *New diagram*, *Open* and
   *Import* stayed on screen above the tree, so a search field was offering to filter
   something that was not shown. The row now belongs to the Drawings view only; the switch
   itself stays in both, so the way back is one press. Guarded by
   `web/src/ui/diagrams/DiagramsHome.test.tsx` → *keeps the drawing-only controls out of the
   Files view*.
2. **The storage action stretched the whole page** — as a panel, a full-width button was
   right; as a page it read like a form field. The row wraps and each action keeps its own
   width (`app.css` `.storage-actions`).
3. **File rows ran the full page width** — the row's actions sat a screen away from the name
   they act on. The list keeps a 720 px measure (`.files-page > .file-tree`), re-shot in
   `item8-row-context-menu`.
4. **The template chooser sized each card to its own hint** — four ragged widths in one
   list. They now share the dialog's width (`.new-diagram-list .empty-card`), re-shot in
   `bugs4-template-chooser-{light,dark}`.

Defect found here and filed, **not** fixed in this change: restoring a *wide* panel layout in
a window at or below 719 px keeps the side panels open, and the narrow-width rule turns every
dock that holds a panel into a 420 px overlay — so the drawing is covered instead of the two
halves being one drawer over a full-width canvas. It predates this round (the Files column
made it worse, not better), it needs a decision about which side panel wins at narrow widths,
and it has its own layout tests (`web/src/ui/workspaceLayout.test.ts`). Evidence: at 680 px
after a wide session, `canvas` measures 608 px wide while the palette overlay covers 420 px of
it. Recorded rather than silently redesigned.

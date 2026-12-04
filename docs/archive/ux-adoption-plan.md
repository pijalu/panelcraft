# Diagram browser and canvas adoption — implementation plan

**Status:** complete and archived — all twelve goals shipped (2026-12-04). Kept as the
record of how the work was divided; the shipped behavior is described in the normative
docs instead.
**Requirements:** [Diagram browser and canvas adoption UX](ux-adoption-requirements.md)
**Evidence log:** [Diagram browser and canvas adoption](../milestones/UX-ADOPTION.md) — decisions,
per-goal command output, screenshot review, handoffs
**Purpose:** divide the approved UX into independently completable goals without weakening
format parity, local-only behavior, accessibility, undo, or existing playback semantics.

This plan is operational, not completion evidence. Test filenames described below are
planned unless they already exist. A goal is complete only when its cited commands have
run successfully and its evidence has been recorded.

## 1. Delivery rules

1. **One goal, one concern.** Format changes, pure domain operations, rendering, and shell
   composition stay separate. Do not add unrelated cleanup to a goal.
2. **Contracts before consumers.** Resource and nesting grammar land before their UI;
   read-only preview rendering lands before the Diagrams home; scoped animation ownership
   lands before selection emphasis.
3. **Test-first for behavior.** Add a focused failing test, observe its expected failure,
   then make the smallest implementation change. Refactors are behavior-preserving and run
   the existing suite before and after the refactor.
4. **Atomic format changes.** Every grammar/IR change includes TypeScript parser, printer,
   model, validation, Go equivalents, format documentation, and regenerated corpus/parity
   fixtures. Never hand-edit generated `.ir.json` files.
5. **Ports at side effects.** DOM, clipboard, storage, image decoding, clocks, animation,
   and file access sit behind narrow interfaces. Pure operations do not import Preact,
   CodeMirror, browser storage, or Go HTTP code.
6. **Composition at the shell.** `App` wires ports and commands; it does not accumulate
   geometry, image decoding, animation timing, or preview-layout algorithms.
7. **No hidden second source of truth.** `.pcd` remains authoritative. Group-owned
   `contains` remains the only persisted membership relation. Preview caches, folded code,
   selection animation, and prospective-parent highlights are ephemeral views.
8. **No new runtime dependency or origin.** Browser and Go standard capabilities are the
   default. Any proposed dependency requires an ADR and license review before use.
9. **Green goals only.** Do not merge or hand off a goal with skipped tests, disabled
   assertions, reduced coverage, unexplained retries, or a stale E2E bundle.
10. **Evidence before checkboxes.** Record command, result, and relevant artifact paths in
    the active TODO/milestone log. “Should pass” is not completion.

## 2. Goal graph and ownership

| Goal | Status | Deliverable | Depends on | Safe parallel work |
|---|---|---|---|---|
| 0 | done | Ratified format contracts and acceptance matrix | UX approval | None; this freezes later contracts |
| 1 | done | Text/raster resource format and trailing printer section | 0 | Goals 2, 4, 9 |
| 2 | done | Nested-group format, validation, layout, and conversion | 0 | Goals 1, 4, 9 |
| 3 | done | Pure containment reconciliation and stacking operations | 2 | Goals 5, 6, 8, 9 |
| 4 | done | Read-only document preview renderer | 0 | Goals 1, 2, 9 |
| 5 | done | Diagrams home, Back action, preserved editor session | 4 | Goals 3, 6, 8, 9 |
| 6 | done | Resource resolution, raster drawing, broken-resource state | 1 | Goals 3, 5, 8, 9 |
| 7 | done | SVG/PNG/JPEG ingest, picker import, selected-object paste | 6 | Goals 3, 5, 8, 10 |
| 8 | done | Resource folding and parser-driven structure copy | 1 | Goals 3, 5, 6, 9 |
| 9 | done | Behavior-preserving animation-channel isolation | 0 | Goals 1, 2, 4 |
| 10 | done | Selection-driven simultaneous connection emphasis | 5, 9 | Goals 7, 8; serialize shared shell edits |
| 11 | done | Container gestures, membership editor, ordering commands | 3, 5 | Goal 8; serialize shared shell edits |
| 12 | done | Integrated acceptance, performance, release docs, archival | 1–11 | None |

Execution waves:

- **Wave 0:** Goal 0.
- **Wave 1:** Goals 1, 2, 4, and 9 may run independently.
- **Wave 2:** Goals 3, 5, 6, and 8 after their dependencies.
- **Wave 3:** Goals 7 and 10; Goal 10 must serialize `App`/shell changes with Goal 5.
- **Wave 4:** Goal 11 after the pure drawing and shell contracts are stable.
- **Wave 5:** Goal 12 integrates and releases the complete workstream.

Parallel goals must use separate worktrees/branches and explicit interface handovers. Only
one goal at a time may own shared files such as `App.tsx`, `CanvasController.ts`,
`PropertiesPanel.tsx`, `CanvasMenu.tsx`, or global CSS. Rebase and rerun the consumer gate
when a producer contract changes.

## 3. Shared design contracts

These are boundaries to ratify in Goal 0 and implement in the owning goal. Names describe
responsibilities, not permission to create a large framework.

### 3.1 Resource model

Keep document-scoped `icon` declarations rather than adding a second generic resource
system. Use a discriminated payload in the IR:

- **SVG text payload:** media type `image/svg+xml`, sanitized source retained as text;
- **Base64 payload:** canonical bytes for `image/png`, `image/jpeg`, and legacy Base64 SVG.

The preferred grammar for new SVG imports is one or more quoted `text` lines inside the
icon block, reusing the existing line-oriented source-text approach. This preserves
newlines without weakening the existing string escape grammar:

```
pcd 1.0

system shop "Shop" {
  icon brand
}

icon brand {
  label "Company mark"
  media "image/svg+xml"
  text "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\">"
  text "<path d=\"M0 0h10v10z\"/>"
  text "</svg>"
}
```

Goal 0 must ratify this exact spelling, escaping, empty-SVG handling, comment attachment,
and IR JSON shape before Goal 1 starts. The parser accepts legacy `data` SVG Base64. New
SVG imports print `text`; raster imports print `data`. Canonical printers put all icon
blocks after layout, retaining each declaration's label, payload, and comments.

Resource-side ports:

- `ImageIngest`: SVG/PNG/JPEG input bytes or text in; normalized declaration payload or a
  typed error out. No document or DOM writes.
- `RasterDecoder`: trusted browser image decoding behind an interface, including dimensions
  and actual decoded media validation. Tests use fakes and malformed-byte fixtures.
- `ResourceResolver`: document plus icon handle to built-in asset, drawable project asset,
  or typed broken-resource result. It performs no network access.
- Existing document commit port: one `addIcon` plus object assignment, followed by one
  `pushDocCommand`/`commitDoc`, creates exactly one canvas undo entry.

### 3.2 Container model

Create one pure parent projection and use it in validation, layout, Properties, and canvas
operations. Replace the duplicated last-writer-wins `parentOf` construction in automatic
layout and CLI rendering.

Invariants:

- only group objects own membership;
- every member exists and appears in at most one direct parent;
- self-membership, duplicate membership entries, and cycles are invalid;
- nesting depth is bounded and produces a readable diagnostic beyond the limit;
- geometry uses full enclosure, including edges that merely touch;
- the smallest-area fully enclosing eligible group is the direct parent;
- equal-area candidates resolve by stable document order;
- reconciliation is idempotent and independent of drag direction.

Reconciliation operates on affected objects at creation/drag/resize commit. It must not
rewrite unrelated manual membership merely because another object moved. Manual membership
changes persist until a later geometry gesture involving that object or its container
recalculates it, as stated in the UX contract.

Automatic stacking puts a newly created boundary below its direct contents and a new outer
boundary below its child boundary. It does not continually overwrite later explicit
front/back choices. The pure ordering API returns a complete immutable next object list;
the controller owns undo and rendering.

### 3.3 Preview model

Use a narrow `DocumentPreviewRenderer` port with an input containing path, source text,
workspace read port, width, height, theme, and cancellation signal. Its result is either a
self-contained SVG plus nonfatal diagnostics or a typed invalid-document result.

Extract common parser/layout/scene serialization from the CLI path. Do not call
`cliRender()` from cards: no global theme mutation, editing controller, CLI root elements,
animation, storage write, or shared SVG-id collision is acceptable in previews.

### 3.4 Selection-emphasis model

Use a pure incident-link projection that preserves document order and emits existing
`BeatLink`-compatible values: canvas link id, original `from`/`to`, `flipped: false`, link
`sparks`, link `speed`, and `bidir`. Parallel links retain their distinct canvas ids.

Animation has explicit owners:

- playback owns its layer, handles, emphasis classes, pause/resume, and cleanup;
- selection emphasis owns a separate layer and handle set;
- camera motion remains independent;
- entering flow playback stops selection emphasis so a connector never receives two
  competing travel sessions;
- hiding the Diagrams editor, changing file, clearing/changing selection, or unmounting
  stops the selection owner.

The selection session repeats without creating timers or DOM nodes on every frame. Speed
and spark count come from each link, not a shared playback step override.

## 4. Goal-ready work packages

### Goal 0 — Ratify contracts and acceptance fixtures

**Status:** done — decisions and evidence in the [milestone log](../milestones/UX-ADOPTION.md).

**Windows ratified:** [ADR-0006 amendment](../adr/0006-document-scoped-icons.md), `FILE-FORMAT.md`
§3.1 (resources), §3.4 (containers), errata E-28–E-31, and the interaction contract in
[UX contract §2.6](ux-adoption-requirements.md).

**Objective:** turn the agreed UX into exact format, geometry, animation, accessibility,
and compatibility contracts before production code changes.

**Scope**

- Amend the document-icon ADR for SVG text, PNG/JPEG Base64, trailing declarations,
  backwards compatibility, payload limits, and broken-resource rendering.
- Ratify the resource grammar above or replace it explicitly in both UX and format docs.
- Define raster byte/dimension limits and nonfatal malformed-resource behavior.
- Define nested-group diagnostics, maximum depth, Mermaid behavior, and parent projection.
- Define stacking at safe-integer extremes, multi-selection ordering, and automatic z-order
  versus later explicit ordering.
- Define keyboard equivalents and focus behavior for diagram navigation, paste, container
  drawing, Properties, and context menus.
- Convert the acceptance matrix in section 5 into named unit/E2E cases and identify the
  existing tests whose expected behavior intentionally changes.
- Create the milestone/work-package log; link this plan and the UX contract.

**Non-goals:** production implementation, generated corpus changes, new dependencies.

**Completion criterion:** no later goal needs to infer a user-visible rule; all contract
examples parse under the intended grammar once Goal 1/2 is implemented; documentation
checks pass; scope approval is recorded.

**Checks**

```bash
bash scripts/check-docs.sh
bash scripts/check-jargon.sh main
git diff --check
```

If `main` is not the correct local base, supply the actual base ref to the jargon check.

---

### Goal 1 — Resource document format and canonical trailing section

**Objective:** persist SVG text and PNG/JPEG Base64 in a versioned IR, preserve old SVG
files, and print every resource at the end of the document with TypeScript/Go parity.

**Primary ownership**

- `web/src/engine/model/types.ts`, icon validation/operations;
- `web/src/engine/format/{lexer,parser,printer,parity.test}.ts` and icon helpers;
- `internal/ir`, `internal/pdl`;
- `docs/FILE-FORMAT.md`, amended ADR, shared corpus fixtures.

**Test-first slices**

1. New SVG text and raster Base64 examples fail to parse before implementation.
2. Legacy Base64 SVG remains equivalent after parse; canonical print follows the migration
   rule chosen in Goal 0.
3. `parse → print → parse` preserves payload and diagnostics; `print(parse(print(doc)))`
   is byte-idempotent.
4. Icons print after layout in both implementations. Comments remain attached to their own
   declarations after reordering.
5. PNG/JPEG media, canonical Base64, byte signatures, payload limits, duplicate handles,
   and built-in collisions have shared positive/negative fixtures.
6. Malformed/undecodable referenced resources retain the rest of the document and produce
   a resource diagnostic; Goal 6 supplies the visible placeholder.
7. Go JSON IR and canonical PDL match TypeScript byte-for-byte.

**Non-goals:** picker changes, clipboard handling, visible raster rendering, CodeMirror
folding, nested groups.

**Completion criterion:** all resource corpus cases pass in both languages; old corpus
files still parse; resources are canonically last; core coverage thresholds remain green;
no UI behavior is claimed.

**Machine gate**

```bash
npm run check
npm test
npm run corpus:check
go test ./...
go vet ./...
staticcheck ./...
gocyclo -over 15 cmd internal web
bash scripts/check-docs.sh
```

Regenerate fixtures with `node scripts/corpus-accept.mjs`, review the diff, then run the
non-mutating corpus check. Do not use the acceptance generator as the check itself.

---

### Goal 2 — Nested groups across format, validation, layout, and conversion

**Objective:** replace the flat-group restriction with deterministic acyclic nesting while
preserving saved geometry and all existing flat-group files.

**Primary ownership**

- TypeScript/Go object validation and diagnostics;
- one shared TypeScript parent projection in `engine/model`;
- `ui/diagramCommands.ts`, `cliRender.ts`, `engine/layout`;
- Mermaid import/export and its declared-drop catalogue;
- format/user docs and corpus fixtures.

**Test-first slices**

1. A group containing a group changes from the current `P105` rejection to the intended
   valid/invalid cases; retain unknown-id and add duplicate-parent, self, cycle, and depth
   tests.
2. Parent projection returns the same result regardless of declaration order and never
   silently resolves an ambiguous multi-parent document through map overwrite order.
3. Dagre lays out at least three levels without clipping members or ranking through a
   compound-parent endpoint.
4. Saved positions/sizes remain authoritative; automatic layout does not write geometry.
5. Nested Mermaid subgraphs round-trip without the current flattening behavior, or emit the
   exact Goal 0 diagnostic if a case is intentionally unsupported.
6. Rename/delete/copy/paste fixtures retain valid membership ids and no dangling references.

**Non-goals:** pointer-driven automatic membership, new boundary styling, Properties editor.

**Completion criterion:** nested files validate and render through auto-layout and CLI;
invalid graphs produce diagnostics rather than recursion/crash; Mermaid behavior and docs
match tests; corpus parity is green.

**Machine gate:** Goal 1's format/Go gate plus the focused model, layout, Mermaid, and CLI
render tests. Record the exact focused command and result in the handoff.

---

### Goal 3 — Pure containment reconciliation and stacking commands

**Objective:** implement geometry-to-membership and front/back behavior once, with no DOM or
Preact dependency, so canvas and Properties invoke the same operations.

**Proposed modules**

- `engine/model/containment.ts`: parent maps, enclosure, affected-membership reconciliation,
  cycle-safe candidate filtering;
- `engine/model/stackingOps.ts`: stable visual order and immutable front/forward/backward/
  back operations.

Use existing geometry types where possible; do not duplicate `Rect` or stacking sort logic.

**Test-first slices**

1. Full enclosure, touching edges, partial overlap, zero-size/invalid geometry, and objects
   already assigned elsewhere.
2. Smallest enclosing parent, nested descendants, equal-area stable tie, acyclic candidates,
   bounded depth, and idempotent repeated reconciliation.
3. New outer/inner boundary ordering; existing explicit z-order survives unrelated moves.
4. Bring forward/backward crosses exactly one visual neighbor; front/back reaches the correct
   extreme; equal-z and Auto document order remain stable.
5. Multi-selection moves as a block with internal relative order preserved; empty/no-op
   selections emit no change.
6. Safe-integer limits use the documented normalization policy without `Infinity`, wrap,
   duplicate ids, or loss of unaffected relative order.
7. Delete, duplicate, and cross-file clipboard interactions leave no stale membership.

**Non-goals:** pointer modes, undo stack changes, menus, CSS.

**Completion criterion:** pure operation tests and mutation/property cases pass; operations
are deterministic and side-effect-free; core coverage remains at least 80%; controller and
UI can consume a single typed result containing objects and changed ids.

**Machine gate**

```bash
npx vitest run web/src/engine/model/containment.test.ts web/src/engine/model/stackingOps.test.ts
npm run check
npm test
```

Run existing copy/delete and stacking suites as well when their shared code is touched.

---

### Goal 4 — Read-only preview renderer

**Status:** done — implementation and evidence in the [milestone log](../milestones/UX-ADOPTION.md#goal-4--read-only-document-preview-renderer).

**Objective:** extract an isolated, cancellable preview pipeline reusable by Diagrams cards
and CLI rendering, without changing the editor's appearance.

**Test-first slices**

1. Existing CLI SVG output remains equivalent for representative saved and auto-layout
   documents before extracting shared code.
2. Two previews with different themes/resources do not leak global state or SVG ids.
3. Valid source returns a self-contained SVG; invalid source returns a typed invalid result
   without throwing into the card grid.
4. Imported/read-only dependencies use a narrow workspace read port and never write or open
   files as a navigation side effect.
5. Cancellation/stale completion cannot replace a newer render; disposal removes observers,
   roots, and object URLs.
6. No external URL is emitted for icons, fonts, styles, markers, or images.

**Non-goals:** card layout, search, startup navigation, editor-state preservation.

**Completion criterion:** preview API passes isolation/cancellation tests; existing CLI and
canvas rendering tests remain green; no global theme mutation or editing chrome appears in
previews; asset-origin scan passes.

**Machine gate**

```bash
npm run check
npm test
npm run build
bash scripts/check-selfcontained.sh
go test ./...
```

Add a focused CLI render smoke when shared render serialization changes.

---

### Goal 5 — Diagrams home and preserved editor session

**Objective:** make Diagrams the initial view with searchable previews and direct file
actions, while Back/reopen preserves the live editing session.

**Primary ownership**

- New presentational `DiagramsHome` and preview-card components;
- a catalog/preview hook depending on workspace and preview ports;
- `App`/header view navigation;
- shared Playwright startup helpers and hosted smoke navigation.

**Test-first slices**

1. Fresh/restored workspace opens Diagrams and lazily renders visible cards. Off-screen cards
   do not render until approached; a bounded cache is keyed by content, imports, theme, and
   size.
2. Search, New, Import, Open, invalid-file placeholder, empty workspace, and empty search
   results work without network calls.
3. Back to diagrams returns focus to the originating card; Open returns focus appropriately
   to the editor.
4. Selection, viewport, tabs, code caret, CodeMirror history, and canvas undo survive a
   Back/Open round trip. Prefer preserving the mounted session or its complete controller/
   editor state; do not rely on a partial snapshot that silently drops undo.
5. Hidden editors do not emit resize/camera changes or continue selection animation. Return
   restores the prior viewport rather than fitting a zero-sized hidden canvas.
6. Update existing E2E startup helpers to open a diagram explicitly. Do not add a production
   test-only bypass or delete assertions that still describe valid editor behavior.
7. Keyboard, screen-reader names, light/dark themes, narrow viewport, reduced motion, and
   offline reload are covered.

**Non-goals:** recent/pinned sections, collaboration controls, Files-panel removal, resource
format changes.

**Completion criterion:** initial home/back/actions and complete session preservation pass
in Chromium; existing editor scenarios work through the new navigation; curated shell
screenshots are refreshed intentionally and reviewed.

**Machine gate**

```bash
npm run check
npm test
npm run build
npx playwright test e2e/diagrams-home.spec.ts e2e/ux08-shell.spec.ts e2e/storage-browser.spec.ts
bash scripts/check-selfcontained.sh
bash scripts/check-docs.sh
```

Run the complete E2E suite before handoff because startup navigation is shared by most
existing scenarios.

---

### Goal 6 — Resource resolution, raster drawing, and broken-resource state

**Objective:** resolve SVG/PNG/JPEG project icons into local drawable assets and show an
honest broken-image placeholder for missing or unusable references everywhere.

**Test-first slices**

1. Resolver differentiates valid built-ins, valid SVG text, legacy Base64 SVG, PNG, JPEG,
   unknown handles, malformed data, and unsafe SVG.
2. Canvas, minimap, SVG export, PNG export, picker thumbnails, and CLI render use the same
   resolved asset identity and media type.
3. SVG text is sanitized again at render; image embedding remains a local `data:` URI even
   though storage is textual.
4. Raster dimensions/aspect ratio fit the existing icon content box without layout jumps;
   PNG alpha is preserved; JPEG is accepted.
5. Broken resources show a consistent placeholder and accessible reason while preserving the
   object label, geometry, reference, and remaining document.
6. External hrefs, scripts, event handlers, `foreignObject`, remote references, invalid magic
   bytes, and decode failures never fetch or execute.

**Non-goals:** clipboard commands, resource manager workflow, code folding.

**Completion criterion:** all resource types and broken states render identically in browser
and CLI paths within the rendering model; no missing resource blanks the whole file; offline
and security tests pass; light/dark screenshots include normal and broken images.

**Machine gate**

```bash
npm run check
npm test
npm run build
npx playwright test e2e/item15-project-icons.spec.ts e2e/resource-rendering.spec.ts
go test ./...
bash scripts/check-selfcontained.sh
```

---

### Goal 7 — Image ingest, picker import, and selected-object paste

**Objective:** make paste/import create and assign a resource in one undoable action without
interfering with text or diagram-object clipboard behavior.

**Test-first slices**

1. Existing SVG ingest returns sanitized text; malformed SVG returns the same actionable
   class of error in picker and canvas paths.
2. Raster adapters verify PNG/JPEG signatures, canonical Base64, byte/dimension limits,
   decoded dimensions, transparency support, and decoder errors. No filename/MIME-only trust.
3. Unique handle generation avoids built-ins and document handles after repeated paste.
4. Add-resource-plus-assign produces one document diff, one code sync, and one canvas undo;
   undo removes both assignment and declaration when no other references exist.
5. Single-selected-object image paste works only in the intended canvas/picker context.
   CodeMirror paste and existing copied-object paste retain their behavior.
6. File input and picker paste support the same formats and errors; manager replace handles
   every supported media type and refreshes rendered assets.
7. Clipboard permission denial, empty clipboard, oversized image, unsupported GIF/WebP, and
   decoder failure leave the document unchanged.

**Non-goals:** remote URLs, generic file attachments, silent conversion of unsupported image
formats.

**Completion criterion:** real Chromium clipboard/file interactions pass; one undo restores
the exact prior document; security/limit errors are visible and nondestructive; light/dark
manager and assigned-object screenshots are reviewed.

**Machine gate**

```bash
npm run check
npm test
npm run build
npx playwright test e2e/item15-project-icons.spec.ts e2e/icon-paste.spec.ts
bash scripts/check-selfcontained.sh
```

---

### Goal 8 — Resource code folding and structure-only copy

**Objective:** keep resources readable as distinct trailing declarations while hiding payload
noise by default and providing a parser-safe LLM-oriented copy action.

**Test-first slices**

1. Parser/lexer spans identify complete resource blocks; CodeMirror folding maps those spans
   through edits and undo without changing `EditorState.doc`.
2. SVG text and Base64 payloads start folded with a concise media/size summary; unfolding
   reveals exact source; ordinary selection/copy and Format preserve real bytes.
3. **Copy structure without resources** parses the current clean document, calls the shared
   printer with `icons: []`, and copies that result. Object icon references remain.
4. Missing/invalid resources retain their references in structure copy; the action never uses
   regular expressions to remove blocks.
5. Dirty/unparseable code disables the action with an explanation; clipboard denial reports
   failure rather than claiming success.
6. Resource folding does not break diagnostics positions, canvas/code reveal, caret history,
   search, or persisted editor state from Goal 5.

**Non-goals:** changing stored payloads, silently making normal Copy omit resources, adding a
second DSL serializer.

**Completion criterion:** exact normal-copy and structure-copy outputs pass unit and browser
tests; folding survives editing/navigation; keyboard and accessibility behavior pass.

**Machine gate**

```bash
npm run check
npm test
npm run build
npx playwright test e2e/resource-code-view.spec.ts e2e/doc01-context-menu.spec.ts
bash scripts/check-docs.sh
```

---

### Goal 9 — Isolate animation channels without changing playback

**Objective:** make animation layers and player controls owner-scoped so selection emphasis
cannot clear, pause, settle, or duplicate playback/camera work.

**Status:** done — implementation and evidence in the [milestone log](../milestones/UX-ADOPTION.md#goal-9--animation-channels-isolated-without-changing-playback).

**Mode:** behavior-preserving refactor; no selection feature in this goal.

**Current hazards to remove**

- `FlowAnimator.ensureLayer()` and `stop()` use one global `.pc-anim-layer` per SVG;
- `waapiPlayer` has global live-animation sets for pause/resume/finish/cancel;
- a second animator would otherwise clear the first animator's DOM layer.

**Refactor slices**

1. Capture existing playback tests and golden screenshots before changes.
2. Introduce owner/channel identity for animation layers and scoped `AnimPlayer` instances.
   Preserve the public FlowRunner/Beat contract where possible.
3. Scope pause/resume/settle to owned handles; camera and other channels remain untouched.
4. Prove repeated start/stop leaves no orphan layer, animation, listener, or global class.
5. Re-run all playback, reduced-motion, illustration, camera, and presentation tests; compare
   the same screenshots rather than accepting new visuals as part of the refactor.

**Non-goals:** selection observers, infinite single-direction emphasis, UX changes.

**Completion criterion:** existing animation behavior is equivalent; a test with two scoped
owners proves stop/pause/settle isolation; no new selection feature is reported.

**Machine gate**

```bash
npx vitest run web/src/engine/anim web/src/ui/flows
npm run check
npm test
npm run build
npx playwright test e2e/flow01-canvas-flows.spec.ts e2e/s3-flows.spec.ts e2e/flow02-sparks.spec.ts
```

---

### Goal 10 — Selection-driven simultaneous connection emphasis

**Objective:** selecting one object immediately and repeatedly animates every incident
connector with its own speed, sparks, direction, and bidirectional settings.

**Status:** done — implementation and evidence in the [milestone log](../milestones/UX-ADOPTION.md#goal-10--selection-driven-simultaneous-connection-emphasis).

**Test-first slices**

1. Pure projection selects only incoming/outgoing links, preserves parallel-link ids, uses
   original direction, and excludes unrelated links.
2. A selected object starts one selection session without Play. All links begin together;
   differing speeds/counts produce their respective timelines rather than a shared override.
3. Single-direction sessions repeat; bidirectional links retain ping-pong behavior. Selection
   change cancels old handles before new ones start.
4. Clear/multi selection, empty incidence, file change, document reload, home navigation,
   playback start, presentation, and unmount clean up according to the channel contract.
5. Selection emphasis emits no canvas state, code change, history entry, flow selection,
   badge, narration, global fade, or camera transform.
6. Reduced motion applies static emphasis only, including when the media preference changes
   while selected.
7. Real-browser evidence samples simultaneous animations and direction on at least one
   incoming, one outgoing, one bidirectional, and two parallel connectors.

**Non-goals:** flow-list filtering, automatic camera movement, new per-link animation fields.

**Completion criterion:** deterministic unit tests plus real Chromium timing/geometry
assertions pass; cleanup survives repeated selection and navigation; existing playback tests
remain green; motion/static screenshots are reviewed in both themes.

**Machine gate**

```bash
npx vitest run web/src/engine/anim web/src/ui/flows web/src/ui/selectionEmphasis.test.ts
npm run check
npm test
npm run build
npx playwright test e2e/selection-emphasis.spec.ts e2e/flow01-canvas-flows.spec.ts
```

---

### Goal 11 — Container drawing, membership Properties, and ordering commands

**Objective:** deliver the full-enclosure drawing interaction, nested visual hierarchy,
manual membership editing, and four ordering commands through shared pure operations.

**Status:** done — implementation and evidence in the [milestone log](../milestones/UX-ADOPTION.md#goal-11--container-drawing-membership-and-ordering).

**Test-first slices**

1. Armed group tool: drag creates the drawn rectangle and includes fully enclosed roots;
   click retains default placement; Escape/cancel leaves no document change.
2. Creating/moving/resizing an object or group shows only ephemeral prospective-parent
   feedback, then commits geometry, affected membership, and automatic stacking once.
3. Partial overlap, moving out/in, smallest parent, nested groups, equal-area ties, and
   invalid cycle candidates match Goal 3 exactly.
4. A new boundary is subdued, rounded, behind its contents, and titled at the upper left.
   Nested-parent context is secondary; child objects and all connectors remain legible.
5. Properties exposes Contained by (None/valid group/change/remove) and direct members for a
   selected group. Invalid descendants/cycles are unavailable with an accessible reason.
6. Properties Arrange and context-menu Arrange expose Bring to front, Bring forward, Send
   backward, and Send to back. The top-level menu does not gain four entries.
7. Every gesture/Properties/menu action is one undo step; redo restores identical geometry,
   membership, order, selection, and code.
8. Rename/delete/duplicate/paste and auto-layout keep nested references valid. Existing
   alignment/distribution and connector hit-testing remain intact.
9. Replace the intentional “no stacking commands” test/documentation with positive command
   and behavior assertions; never merely delete the old guard.

**Non-goals:** rotation, arbitrary parent cycles, hidden membership exclusions, removing
numeric Advanced stacking order.

**Completion criterion:** real pointer and keyboard scenarios pass for nested create/move/
resize/remove/undo; both menu surfaces execute the same commands; all current context-menu
and canvas suites pass; light/dark/narrow screenshots receive vision review.

**Machine gate**

```bash
npx vitest run web/src/engine/model web/src/ui/CanvasController.test.ts web/src/ui/PropertiesPanel.test.tsx
npm run check
npm test
npm run build
npx playwright test e2e/container-membership.spec.ts e2e/doc01-context-menu.spec.ts e2e/p0-regressions.spec.ts
bash scripts/check-docs.sh
```

Run the full canvas/E2E suite before handoff because pointer modes and selection are shared.

---

### Goal 12 — Integrated acceptance, performance, documentation, and archival

**Objective:** prove the combined UX rather than only its isolated parts, then close or
explicitly carry every requirement with evidence.

**Status:** done — the six scenarios and the full gate are recorded in the
[milestone log](../milestones/UX-ADOPTION.md#goal-12--integrated-acceptance-performance-documentation-and-archival).

**Integrated scenarios**

1. Start at Diagrams, import a workspace, search previews, open a drawing, return, and reopen
   with intact editor history.
2. Paste SVG, transparent PNG, and JPEG onto selected objects; resources appear last and
   folded; normal copy is exact; structure copy omits only resource declarations.
3. Manually remove a resource declaration in code; the object remains usable with a broken
   image and diagnostic; undo restores the image.
4. Draw nested containers over fully enclosed objects, move objects between parents, edit or
   remove Contained by, and exercise all ordering commands with undo/redo.
5. Select an object with incoming/outgoing/parallel/bidirectional links; verify simultaneous
   emphasis, per-link settings, cleanup, reduced motion, and playback noninterference.
6. Repeat critical flows offline, after reload, with browser storage and the explicit local
   server/direct-directory modes where supported.

**Full quality gate**

```bash
npm run check
npm test
npm run test:perf
npm run corpus:check
npm run build
npx playwright test
go test ./...
go vet ./...
staticcheck ./...
gocyclo -over 15 cmd internal web
bash scripts/check-docs.sh
bash scripts/check-selfcontained.sh
bash scripts/check-repo-clean.sh --worktree
git diff --check
```

Also required:

- coverage remains at least 80% in touched core packages and configured UI thresholds pass;
- no new complexity exception without an ADR/rationale accepted by project policy;
- all external requests remain blocked in static/direct-directory tests;
- performance budgets are measured uninstrumented, including preview-grid workload and
  selection emphasis on a dense diagram;
- light/dark screenshots, narrow viewport, reduced motion, keyboard/focus, and axe scans are
  reviewed and recorded;
- curated goldens change only through `UPDATE_GOLDENS=1` after intentional review;
- release/deployment changes additionally run hosted smoke and deployment evidence commands
  from `agents.md` against the actual published SHA.

**Documentation and closeout**

- Update `SPEC.md`, `FILE-FORMAT.md`, affected ADRs, `ARCHITECTURE.md` and `.pcd`
  architecture sources, `USER-GUIDE.md`, `CHANGELOG.md`, and the milestone log as applicable.
- Update the active TODO with actual command outputs and screenshot references.
- Any unfinished requirement remains unchecked and visible; a scope cut requires an explicit
  backlog decision, not silent deferral.
- When all work is done, remove the completed workstream from the open backlog, move this
  plan and the completed UX implementation TODO to `docs/archive/`, update every link, and
  retain durable behavior in the normative/user docs rather than only in the archive.

**Completion criterion:** every agreed UX requirement has passing integrated evidence, the
full gate is green, docs describe shipped behavior, no active TODO masquerades as complete,
and the worktree is clean after generated artifacts.

## 5. Cross-goal acceptance matrix

The matrix states *what* must be proven. The **named** unit and browser cases, the
existing tests that intentionally change, and the recorded command output live in the
[milestone log](../milestones/UX-ADOPTION.md) — one list, not two copies that drift apart.

| Requirement | Pure/unit evidence | Browser evidence | Non-regression evidence |
|---|---|---|---|
| Initial preview browser and Back | catalog filtering/cache and navigation state | initial home, New/Import/Open/Search, Back/Open | existing storage, tabs, offline, hosted startup |
| Editor-state preservation | session ownership lifecycle | viewport, selection, caret, tabs, both undo stacks | dock/collapse and reload suites |
| Simultaneous incident-link emphasis | projection, timeline, ownership, cancellation | real animation timing/direction/counts | all playback/camera/presentation suites |
| Reduced motion | no travel, static emphasis | live media preference and static capture | existing reduced-motion scenarios |
| SVG text and PNG/JPEG persistence | TS/Go parser/printer/IR/corpus parity | paste/import then reload/export | legacy Base64 SVG corpus |
| Resources at file end | canonical printer and comment attachment | Format/save/reopen and structure view | print idempotence and corpus check |
| Broken resources | resolver and diagnostic categories | canvas/picker/SVG/PNG/CLI placeholder | object label/layout and reference remain |
| Safe local images | allowlist, signatures, byte/dimension limits | blocked external requests and decode errors | asset scan and network-blocked E2E |
| One-action resource assignment | document operation and one undo command | real clipboard/file paste and undo/redo | CodeMirror/object clipboard behavior |
| Full-enclosure nesting | geometry, parent, cycle, tie, idempotence tests | draw/create/move/resize/nest | existing selection/drag/layout suites |
| Manual membership | group-owned operations and valid candidates | Properties change/remove/member editing | no child backlink or stale ids |
| Front/back commands | stable order and integer boundaries | Properties and context Arrange plus undo | existing align/distribute/hit-test tests |
| LLM-readable source | parser/printer transformation | folded payloads, exact normal/structure copy | diagnostics, search, caret, code sync |

## 6. Handoff and status template

Every goal ends with a short handoff; another context can then resume without relying on
conversation history:

```text
Goal and scope:
Completed behavior:
Files/contracts changed:
Tests actually run (commands + results):
Screenshot/vision evidence:
Decisions and ADR/spec references:
Remaining unchecked work:
Known risks or blocked cases:
Next goal and dependency status:
Worktree/branch state:
```

Status vocabulary:

- **pending:** dependencies not started;
- **in progress:** implementation underway;
- **blocked:** concrete external input or impossible requirement, with exact unblock needed;
- **done:** completion criterion met and checks/evidence recorded;
- **archived:** all work complete, docs updated, plan moved and links repaired.

Never mark a goal done because its code exists, a focused test bypasses the original failure,
or a downstream goal is expected to fix a failing gate. Never report an unrun command as a
pass.

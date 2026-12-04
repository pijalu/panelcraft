<!-- SPDX-License-Identifier: GPL-3.0-only -->

# UX-ADOPTION — Diagram browser and canvas adoption

**Status:** complete — Goals 0–12 shipped and archived (2026-12-04).
**Logged:** 2026-11-20
**Requirements:** [Diagram browser and canvas adoption UX](../archive/ux-adoption-requirements.md)
**Plan:** [Goal-ready implementation plan](../archive/ux-adoption-plan.md)

## Purpose

One log for the whole workstream. The plan owns the task breakdown; this file owns
the evidence. A goal is complete only when its row links to a section below that
lists the commands actually run, their real output, and the screenshots reviewed.
"Should pass" is not evidence, and a green build of the previous goal proves
nothing about the next one.

Commit the goal before marking it complete. If a goal cannot be finished, record
the concrete blocker and the exact unblocking input here and leave its row
`blocked` — an unfinished requirement stays visible instead of disappearing.

## Goal status

| Goal | Status | Deliverable | Evidence |
|---|---|---|---|
| 0 | done | Ratified contracts and acceptance fixtures | [§ Goal 0](#goal-0--ratify-contracts-and-acceptance-fixtures) |
| 1 | done | Text/raster resource format, trailing printer section | [§ Goal 1](#goal-1--resource-format-and-canonical-trailing-section) |
| 2 | done | Nested-group format, validation, layout, conversion | [§ Goal 2](#goal-2--nested-groups) |
| 3 | done | Pure containment and stacking operations | [§ Goal 3](#goal-3--pure-containment-and-stacking-operations) |
| 4 | done | Read-only document preview renderer | [§ Goal 4](#goal-4--read-only-document-preview-renderer) |
| 5 | done | Diagrams home, Back action, preserved editor session | [§ Goal 5](#goal-5--diagrams-home-and-preserved-editor-session) |
| 6 | done | Resource resolution, raster drawing, broken-resource state | [§ Goal 6](#goal-6--resource-resolution-raster-drawing-broken-resource-state) |
| 7 | done | Image ingest, picker import, selected-object paste | [§ Goal 7](#goal-7--image-ingest-picker-import-selected-object-paste) |
| 8 | done | Resource folding, parser-driven structure copy | [§ Goal 8](#goal-8--resource-folding-and-structure-only-copy) |
| 9 | done | Behavior-preserving animation-channel isolation | [§ Goal 9](#goal-9--animation-channels-isolated-without-changing-playback) |
| 10 | done | Selection-driven simultaneous connection emphasis | [§ Goal 10](#goal-10--selection-driven-simultaneous-connection-emphasis) |
| 11 | done | Container gestures, membership editor, ordering commands | [§ Goal 11](#goal-11--container-drawing-membership-and-ordering) |
| 12 | done | Integrated acceptance, performance, docs, archival | [§ Goal 12](#goal-12--integrated-acceptance-performance-documentation-and-archival) |

## Goal 0 — Ratify contracts and acceptance fixtures

**Objective:** decide every user-visible rule before production code changes.
**Completed:** 2026-11-20.

### Decisions ratified

| Subject | Decision | Where it is normative |
|---|---|---|
| SVG storage | Sanitized SVG **source text**, one quoted `text` line per source line; lines join with `\n` | [FILE-FORMAT §3.1](../FILE-FORMAT.md), errata E-28 |
| Raster storage | PNG (alpha preserved) and JPEG as canonical Base64 of the **original bytes**, explicit `media`; no re-encode | FILE-FORMAT §3.1 |
| Payload exclusivity | SVG = ≥1 `text` line, raster = exactly 1 `data` line; both or neither is `E121`; any other media type is `E115` | FILE-FORMAT §3.1, E-28 |
| Legacy files | `data` SVG keeps parsing, is normalised to `text` on load, so printing migrates the file and every later round-trip is byte-stable | FILE-FORMAT §3.1, E-28 |
| Resource section position | All `icon` declarations print **last**, after the layout section, in document order; the parser still accepts them anywhere | FILE-FORMAT §2, §11, E-29 |
| Resource limits | 64 KiB SVG source and 512 KiB raster per declaration, 4 MiB decoded per document, 64 declarations, 2048 × 2048 px per raster | FILE-FORMAT §3.1 (`P208`) |
| Broken resources | Object, label, geometry and reference survive; one placeholder with an accessible reason in canvas, exports and CLI; no network fetch, no built-in substitution, no blank document | FILE-FORMAT §3.1 |
| Raster media check | Declared type must match the bytes' signature (`P221`); filename and MIME hints are never trusted | FILE-FORMAT §3.1, §10 |
| Containers | One parent projection; full enclosure including touching edges; smallest-area parent; equal-area ties by document order; affected objects only; idempotent | FILE-FORMAT §3.4, E-30 |
| Nesting diagnostics | `P105` unknown member, `P223` self/duplicate member, `P224` multi-parent, `P225` depth over 8, `P226` cycle; ambiguous documents are errors, never silent wins | FILE-FORMAT §3.4, §10 |
| Mermaid nesting | Nested subgraphs convert in **both** directions; the previous "nested groups are a declared drop" entry is removed when Goal 2 regenerates the matrix | FILE-FORMAT §8, §9 |
| Ordering commands | Four commands on visual order, contiguous block moves, auto objects receive real `z`, renumber before leaving the safe-integer range, automatic stacking only at creation | FILE-FORMAT §3, E-31 |
| Keyboard and focus | Home Tab/arrow/`Enter` contract, focus return to the originating card, no new global shortcuts, keyboard-only group placement, membership and Arrange reachable as form/menu controls | [UX contract §2.6](../archive/ux-adoption-requirements.md) |
| Image paste context | Canvas focus plus exactly one selected object only; every other surface keeps today's behavior; rejections are non-destructive | UX contract §2.6 |
| Structure-only copy | Parses the clean document and prints without `icon` declarations; never strips text | UX contract §2.6 |

ADR-0006 carries the amendment and keeps the superseded wording as history.

### Existing tests and documentation that change on purpose

These currently assert the pre-workstream behavior. Replacing them with positive
assertions of the new behavior is part of the named goal — deleting coverage
without a replacement assertion is not acceptable.

| Location | Today's assertion | Changes in |
|---|---|---|
| `web/src/engine/model/validate.test.ts` "group inside group (nested) → P105" | nested group is invalid | Goal 2 |
| `web/src/engine/model/validate.ts`, `internal/pdl/validation.go` nested-group branch | emits `P105 … (v1: flat groups)` | Goal 2 |
| `web/src/engine/format/mermaidExport.ts` + `.test.ts` nested-group drop | declares nested groups as dropped | Goal 2 |
| `web/src/engine/format/printer.test.ts`-family icon-position assertions | icons print after imports, before objects | Goal 1 |
| `web/src/engine/format/parser.test.ts` icon payload cases | `data` is the only accepted payload | Goal 1 |
| `web/src/engine/render/iconAssets*` unresolved-icon behavior | unusable icons draw nothing | Goal 6 |
| `e2e/doc01-context-menu.spec.ts` "no stacking command is advertised" | stacking commands absent from menu and guide | Goal 11 |
| `docs/USER-GUIDE.md` stacking/menu/containers/paste paragraphs | no commands, no nesting, no resource workflow | Goals 5, 7, 8, 10, 11 |
| `docs/MERMAID-MATRIX.md` (generated) | nested-group drop listed | Goal 2 |
| `e2e/lib/*` startup helpers (~99 specs assume the editor is the first screen) | `page.goto('/')` lands in the editor | Goal 5 |

### Acceptance cases

Named cases the matrix in the plan resolves to. Files marked *(new)* do not exist
yet; a case is evidence only after the command that runs it is recorded below.

| Requirement | Unit / pure case | Browser case |
|---|---|---|
| Initial preview home and Back | `web/src/ui/diagramsHome.test.tsx` *(new)* — search filter, bounded cache key, lazy activation | `e2e/diagrams-home.spec.ts` *(new)* — initial home, New/Import/Open/Search, Back |
| Editor-state preservation | `web/src/ui/editorSession.test.ts` *(new)* — session ownership survives hide/show | `e2e/diagrams-home.spec.ts` *(new)* — viewport, selection, tabs, caret, both undo stacks |
| Incident-link emphasis | `web/src/ui/selectionEmphasis.test.ts` *(new)* — projection, per-link speed/sparks/flip/bidir, cancellation | `e2e/selection-emphasis.spec.ts` *(new)* — simultaneous start, direction, counts, parallel links |
| Reduced motion | same unit file — static emphasis, no travel | `e2e/selection-emphasis.spec.ts` *(new)* — live media change while selected |
| SVG text and raster persistence | `web/src/engine/format/iconResources.test.ts` *(new)* + `internal/pdl/icon_resources_test.go` *(new)* | `e2e/item15-project-icons.spec.ts`, `e2e/icon-paste.spec.ts` |
| Resources last in the file | printer/corpus idempotence cases; comment attachment after reorder | `e2e/resource-code-view.spec.ts` *(new)* — Format, save, reopen |
| Broken resources | `web/src/engine/render/resourceResolver.test.ts` — resolver categories, placeholder, decode failure | `e2e/resource-rendering.spec.ts` *(new)* — placeholder in canvas, picker, SVG/PNG export, CLI render |
| Safe local images | allowlist + signature + limit fixtures, shared TS⇄Go | network-blocked specs, `scripts/check-selfcontained.sh` |
| One-action resource assignment | `web/src/workspace/iconIngest.test.ts` + one-diff/one-undo case | `e2e/icon-paste.spec.ts` — real clipboard and file input |
| Full-enclosure nesting | `web/src/engine/model/containment.test.ts` *(new)* — enclosure, ties, cycles, idempotence | `e2e/container-membership.spec.ts` *(new)* — draw/create/move/resize/nest |
| Manual membership | `web/src/engine/model/containment.test.ts` *(new)* — group-owned edits, candidate validity | `e2e/container-membership.spec.ts` *(new)* — Properties change/remove |
| Front/back commands | `web/src/engine/model/stackingOps.test.ts` *(new)* — neighbour crossing, extremes, multi-select block | `e2e/doc01-context-menu.spec.ts` (rewritten positively) |
| LLM-readable source | `web/src/engine/format/structureCopy.test.ts` *(new)* — exact copy vs structure copy | `e2e/resource-code-view.spec.ts` *(new)* — folded payloads, both copy paths |

### Evidence

```text
$ bash scripts/check-docs.sh
check-docs: OK — 9 docs, all links resolve, .pcd blocks valid

$ bash scripts/check-jargon.sh main
OK — no opaque identifier-only references added since main

$ git diff --check
(no output — no whitespace errors)
```

Reviewed by reading the rendered sections: FILE-FORMAT §2/§3.1/§3.4/§8/§9/§10/§11/§13/§15,
ADR-0006 amendment, the UX contract §2.6, and this log's tables. No production code,
corpus fixture, or dependency was touched in Goal 0.

### Handoff

```text
Goal and scope: 0 — ratify contracts and acceptance fixtures
Completed behavior: none (documentation only, by design)
Files/contracts changed: FILE-FORMAT.md (§2, §3, §3.1, §3.4, §8, §9, §10, §11, §13, §15),
  adr/0006-document-scoped-icons.md (amendment), archive/ux-adoption-requirements.md (§2.6, Phase 0),
  this log
Tests actually run: check-docs, check-jargon, git diff --check (output above)
Screenshot/vision evidence: not applicable — no UI change
Decisions and ADR/spec references: ADR-0006 amendment; FILE-FORMAT E-28…E-31
Remaining unchecked work: USER-GUIDE wording per shipping goal; every Goal 1–12 item
Known risks or blocked cases: none blocked; Goal 1 must keep legacy `data` SVG parseable
  while normalising it to `text`, which makes old corpus IR goldens a reviewed diff
Next goal and dependency status: Goal 1 may start; Goals 2, 4 and 9 unblocked as well
Worktree/branch state: branch feat/ux-adoption, docs committed per goal
```

## Goal 1 — Resource format and canonical trailing section

**Objective:** persist SVG as source text and PNG/JPEG as Base64, keep old files
parseable, print resources last, TypeScript and Go byte-identical.
**Completed:** 2026-11-20.

### Implemented

- `web/src/engine/model/types.ts` — `IconDecl` is now `{ svg: string }` or
  `{ data: string }`, never both; `IR_VERSION` is 16.
- `web/src/engine/format/iconSvg.ts` — media allowlist (SVG + PNG + JPEG), split
  limits (`ICON_MAX_BYTES` 64 KiB SVG source, `ICON_MAX_RASTER_BYTES` 512 KiB,
  `ICON_TOTAL_MAX_BYTES` 4 MiB, `ICON_MAX_COUNT` 64, `ICON_MAX_RASTER_SIDE` 2048),
  `splitSvgLines`/`joinSvgLines`, `iconSource`, PNG/JPEG signature helpers.
- `web/src/engine/format/parser.ts` — `text` lines, `E121` payload-form rule,
  `E115` media allowlist, legacy Base64 SVG normalised to source text at load
  (non-UTF-8 payloads stay Base64 so nothing is corrupted).
- `web/src/engine/format/printer.ts` — payload lines printed as `text`/`data`, and
  the whole resource section moved after the layout section.
- `web/src/engine/model/validate.ts` — per-declaration size limit by media type,
  `P221` signature mismatch, `P209` unchanged for SVG safety/UTF-8.
- `web/src/engine/model/serialize.ts` — `svg` key before `data`, only the stored
  payload is emitted.
- Ingest/picker/renderer paths adapted to text payloads; rasters resolve in Goal 6.
- Go: `internal/ir` (`IconDecl.SVG/Data`, `IconPayloadBytes`, `IconSource`,
  media/signature/size helpers, `IRVersion = 16`), `internal/pdl` parser, printer and
  validation mirror the TypeScript rules; `ErrIconPayloadForm = E121`.
- Corpus: `icons-project` kept as the legacy-Base64 compatibility fixture (its
  `canonical.pcd` now shows the migrated `text` form); new cases
  `icons-svg-text` (source text, declaration written before the objects),
  `icons-raster` (PNG + JPEG), `err-icon-payload` (E121), `err-icon-media` (E115),
  `sem-icon-signature` (P221). All regenerated with the acceptance generator, then
  verified by the non-mutating check.

### Evidence

```text
$ npx vitest run web/src/engine/format/iconResources.test.ts   # before implementation
18 tests: 15 failed, 3 passed — first failure "unknown icon line 'text'" (E100)

$ npx vitest run web/src/engine/format/iconResources.test.ts   # after implementation
Tests  18 passed (18)

$ npm run check
tsc --noEmit (both configs) + eslint: no errors

$ npm test
Test Files  177 passed (177)
Tests  1965 passed (1965)      # coverage thresholds satisfied

$ npm run corpus:check
Tests  40 passed (40)

$ go build ./... && go vet ./... && staticcheck ./... && gocyclo -over 15 cmd internal web
go vet: clean   staticcheck: clean   gocyclo: no output (no function above 15)

$ go test ./...
ok cmd/panelcraft  ok internal/corpus  ok internal/ir  ok internal/pdl
ok internal/server  ok internal/storage

$ npm run build && npx playwright test e2e/item15-project-icons.spec.ts
4 passed (2.6s)      # a legacy Base64 fixture still renders in a real browser

$ bash scripts/check-docs.sh
check-docs: OK — 9 docs, all links resolve, .pcd blocks valid

$ go run ./cmd/panelcraft validate docs/architecture
2 files checked, 0 errors, 4 warnings, 0 infos
```

### Handoff

```text
Goal and scope: 1 — resource format and canonical trailing section
Completed behavior: SVG stored as source text, PNG/JPEG as canonical Base64,
  legacy Base64 SVG migrated on print, resources printed last, E121/E115/P221,
  new limits, TS⇄Go parity
testdata/corpus icons-project canonical.pcd now emits `text` lines — a reviewed
  migration diff, not a hand edit
Tests actually run: listed above (all green)
Screenshot/vision evidence: none needed — no visual change; the raster rendering
  and broken-resource placeholder are Goal 6
Known risks: rasters are stored but not drawn yet (iconAssets skips them until
  Goal 6); the code view shows payloads unfolded until Goal 8
Next goal and dependency status: Goals 2, 4 and 9 are unblocked
Worktree/branch state: feat/ux-adoption, committed per goal
```

## Goal 2 — Nested groups

**Objective:** replace the flat-group restriction with deterministic acyclic nesting,
one parent projection, real layout and honest mermaid conversion.
**Completed:** 2026-11-20.

### Implemented

- `web/src/engine/model/parents.ts` (new, pure): `parentMap`, `childrenMap`,
  `ancestorsOf`, `inCycle`, `depthOf`, `membershipIssues`, `MAX_GROUP_DEPTH = 8`.
  First-claim projection keeps a broken document renderable, while the issue list
  reports it instead of resolving it silently.
- `web/src/engine/model/validate.ts`: nested groups are valid; `P105` now means only
  "`contains` names an unknown id", and `P223`–`P226` come from the projection.
- `web/src/ui/diagramCommands.ts` and `web/src/cliRender.ts` use `parentMap`
  instead of each building its own last-writer-wins map.
- `web/src/engine/format/mermaid.ts`: an inner `subgraph` becomes a member of the
  enclosing group (no more "nested subgraphs are not supported").
- `web/src/engine/format/mermaidExport.ts`: recursive `subgraph` emission with a
  `visiting` guard so a cyclic document terminates instead of recursing forever;
  the `nested groups (group inside group)` drop is removed from the generated
  catalogue.
- Go: `internal/pdl/parents.go` mirrors the projection (`ParentMap`, `AncestorsOf`,
  `InCycle`, `membershipIssues`, `MaxGroupDepth`), and `checkObjects` reports the
  same codes.
- Corpus: new `nested-groups` (valid three-level seed), `sem-group-cycle` (P226 +
  P223 for the self-containing group), `sem-group-multiparent` (P224).
  `sem-contains`, `c4-deployment` and their export goldens changed because the old
  `P105` rejection and the nested flattening are gone — reviewed diffs.
- `docs/MERMAID-MATRIX.md` regenerated from the code (its test asserts the
  catalogue, so the drop cannot be dropped without regenerating).

### Bugs the tests caught

- Cycle detection was dead code: `ancestorsOf` stops *before* revisiting, so
  `includes(group.id)` could never be true. Added `inCycle` in both languages.
- The exporter would have recursed forever on a cyclic document; the `visiting`
  guard now makes it terminate and still emit a readable flowchart.

### Evidence

```text
$ npx vitest run web/src/engine/model/nestedGroups.test.ts
Tests  17 passed (17)        # first run: 2 failed (order-independence, P226)

$ npx vitest run web/src/engine/format/mermaid.test.ts web/src/engine/format/mermaidExport.test.ts
Tests  87 passed (87)        # after updating the two intentionally-changed cases

$ npm run check
clean (tsc both configs + eslint)

$ npm test
Test Files  178 passed (178)
Tests  1991 passed (1991)

$ npm run corpus:check
43 passed

$ go build ./... && go vet ./... && staticcheck ./... && gocyclo -over 15 cmd internal web
clean; gocyclo printed nothing

$ go test ./internal/corpus/ ./internal/pdl/ -count=1
ok — canonical bytes and diagnostics match the TS goldens for the new cases

$ bash scripts/check-docs.sh
check-docs: OK — 9 docs, all links resolve, .pcd blocks valid
```

### Handoff

```text
Goal and scope: 2 — nested groups across format, validation, layout, conversion
Completed behavior: nesting valid, one parent projection in both engines,
  P223/P224/P225/P226, three-level dagre layout, nested mermaid round trip
Tests actually run: listed above
Screenshot/vision evidence: none yet — boundary styling is Goal 11
Known risks: geometry-driven membership (dragging into a boundary) is Goal 3/11, so
  today nesting comes from `contains` only
Next goal and dependency status: Goal 3 unblocked (needs this projection), Goals 4
  and 9 also unblocked
Worktree/branch state: feat/ux-adoption, committed per goal
```

## Goal 3 — Pure containment and stacking operations

**Objective:** implement geometry-to-membership and front/back behaviour once, with no
DOM or Preact dependency, so the canvas and the properties panel invoke the same
operations.
**Completed:** 2026-12-04.

### Implemented

- `web/src/engine/model/containment.ts` (new, pure): `encloses` (full enclosure,
  touching edges included), `isUsableRect`, `rectArea`, `candidateParents`,
  `chooseParent` and `reconcileContainment`, plus the clipboard clean-ups
  `pruneMembership` and `remapMembership`. Candidates are groups only, must fully
  enclose the object, may not close a membership cycle and must leave room for the
  object's own subtree inside the eight-level nesting limit. The smallest-area
  candidate wins and equal areas fall back to document order, so the result never
  depends on drag direction. Only touched objects are reconsidered: an object with
  unusable geometry is left alone, unrelated manual membership is untouched, and a
  repeated reconciliation returns no change.
- `web/src/engine/model/stackingOps.ts` (new, pure): the stable `(z, document index)`
  projection moved here from `engine/render/stacking.ts` (which now re-exports it, so
  paint order, hit-testing, the mini-map and the CLI still share one sort), plus
  `bringToFront`, `bringForward`, `sendBackward`, `sendToBack`, `normalizeStacking`
  and `stackBoundaryBelowContents`. A multi-selection moves as one block with its
  internal order preserved, only the moved block receives an explicit `z`, and a
  command that would change nothing writes nothing.
- Both modules return one typed result — `objects` plus `changedIds` — and are
  immutable: unchanged objects keep their identity, so a caller can commit a single
  undo entry. No Preact, DOM or storage imports.

### Bugs the tests caught

- Raising a block near `Number.MAX_SAFE_INTEGER` bypassed the overflow check:
  `base + span - 1` rounded back into range at 2^53, so a `z` of
  `9007199254740992` was written. The range test now subtracts first
  (`base > MAX_Z - span + 1`).
- Ordering a block that already sat at the requested extreme still wrote a `z`
  value, producing a redundant document change; `applyOrder` now compares the
  requested order with the current one and returns an unchanged result.
- Reconciliation kept a stale membership edge when no candidate enclosed the object
  (`targets.has` instead of "was this object considered"), so dragging an object out
  of a boundary left it a member. The considered-id set fixes it and is covered by a
  dedicated case.

### Evidence

```text
$ npx vitest run web/src/engine/model
Test Files  11 passed (11)
Tests  161 passed (161)

$ npm run check
clean (tsc both configs + eslint)

$ npm test
Test Files  180 passed (180)
Tests  2034 passed (2034)
coverage: containment.ts 97.65% lines / 90.36% branches,
          stackingOps.ts 93.02% lines / 83.87% branches
```

The focused suites are `containment.test.ts` (22 cases: enclosure incl. touching
edges, partial overlap, zero-size and non-finite geometry, smallest-area parent,
document-order tie, cycle-safe candidates, depth limit incl. the member's subtree,
idempotence, drag-direction independence, unrelated membership survival,
multi-selection, side-effect freedom, delete/paste clean-ups and a seeded property
loop) and `stackingOps.test.ts` (21 cases: the four commands, block moves,
explicit-`z` preservation, safe-integer normalisation and automatic boundary
stacking).

### Handoff

```text
Goal and scope: 3 — pure containment reconciliation and stacking operations
Completed behavior: geometry-to-membership and the four ordering commands as
  immutable, DOM-free operations returning { objects, changedIds }
Tests actually run: commands above
Screenshot/vision evidence: none — no UI surface changed yet (Goal 11 wires it)
Known risks: stacking normalisation renumbers the run above a squeezed block, so a
  command near the numeric limit can rewrite explicit z values of neighbours
  (relative order preserved); membership reconciliation re-derives the parent from
  geometry, so a manual membership is only safe until that object is moved again
Next goal and dependency status: Goal 4 unblocked; Goals 5, 6 and 11 consume these
  operations
Worktree/branch state: feat/ux-adoption, committed per goal
```

## Goal 4 — Read-only document preview renderer

**Objective:** extract one isolated, cancellable preview pipeline reusable by Diagrams
cards and CLI rendering, without changing the editor's appearance.
**Completed:** 2026-12-04.

### Implemented

- `web/src/engine/preview/documentPreview.ts` (new): the `DocumentPreviewRenderer` port.
  Input is path, source, read-only workspace port, width/height, theme, cancellation
  signal (plus two CLI-only knobs: a style package and `requireDrawingStyle`). The
  result is a `svg` result with nonfatal diagnostics, a typed `invalid-document`
  result, or `cancelled` with a reason. `renderDocumentSvg` is the synchronous core
  the CLI needs; `createDocumentPreviewRenderer` adds supersede/cancel/dispose.
- Parse → drawing style → host + controller → saved-or-auto layout → fades → fitted
  camera → standalone SVG now lives here. `cliRender.ts` keeps only its own contract
  (explicit theme, style-package flag, `data-cli-render` marker) and delegates.
- **No global theme mutation.** The palette is read from the preview's own host
  element, so `document.documentElement.dataset.theme` is never written. `app.css`
  now names a subtree twin (`[data-theme='light']`, `[data-theme='dark']`) in the same
  selector list as the root tokens, and `appTokens.test.ts` fails if the twins drift
  from the root theme.
- **No shared SVG ids.** `SceneRenderer`/`CanvasController` accept an `idPrefix`;
  every preview render gets its own (`pv<n>-`), so a card and the editor (or two
  cards) cannot resolve each other's markers or grid patterns. The editor leaves the
  prefix empty, so its DOM ids are unchanged.
- **Read-only dependencies.** Imports resolve through `PreviewWorkspace { read }` —
  a port with no write, create, or navigation method — and resolution errors become
  warnings (`I-MISSING`, `I-CYCLE`, `I-ESCAPE`, `I-UNREADABLE`) instead of blanking
  the picture.
- **Cleanup.** The controller is destroyed and, for offscreen (card) renders, the host
  leaves the document in a `finally`. The CLI's inline host is the screenshot surface,
  so it stays until the next render replaces it (that was the old CLI root's job).
  No object URLs are created at any point.
- `exportSvg`/`svgExportStyle` gained an optional palette element instead of always
  reading `document.documentElement`; the editor keeps the old default.

### Evidence

```text
$ npm run check
clean (tsc both configs + eslint)

$ npx vitest run web/src/engine/preview web/src/engine/render
Test Files  28 passed (28)
Tests       369 passed (369)

$ npm test
Test Files  181 passed (181)
Tests      2051 passed (2051)
coverage: engine/preview 94.18% lines / 72.63% branches / 96.29% functions

$ npm run build && bash scripts/check-selfcontained.sh
built in ~150 ms; check-selfcontained: OK — no external-origin resource loads

$ go test ./... -count=1
ok cmd/panelcraft 2.550s (incl. headless Chrome SVG/PNG/Mermaid renders)
ok internal/{corpus,ir,pdl,server,storage}
```

`documentPreview.test.ts` covers: self-contained SVG, typed invalid results for
unparsable source and non-positive frames, style fallback as a warning versus
`requireDrawingStyle`, import resolution through the read port, missing imports,
no external URL for icons/fonts/markers, two concurrent previews (newest wins, the
older reports `superseded`), id-disjoint repeats, pre-abort and mid-flight abort,
dispose-before/after render, listener balance with no object URLs, theme
idempotence, independent renderers, and preview/CLI output parity.

Slice 1 of the plan ("existing CLI SVG output remains equivalent") was checked
directly, not just by the old assertions: rendering the same saved-layout and
auto-layout documents through the pre-extraction `cliRender.ts` (taken from `HEAD`)
and through `renderDocumentSvg` produced byte-identical SVG for light and dark after
normalising only the intentional `pv<n>-` id prefix and the `data-cli-render` /
`data-static-render` markers. The probe was a throwaway test, deleted afterwards.

### Bugs the tests caught

- The first cut removed the offscreen host in a `finally` for every placement, which
  broke `panelcraft render --out x.png`: the headless screenshot captured a blank
  page (the Go render test reported 230 400 near-white pixels). The fix is the
  explicit `placement: 'inline'` capture surface, which also removes the CLI's
  dependence on the page's own theme.
- The first `appTokens.test.ts` helper could not read a selector list, so the scoped
  theme blocks silently resolved to the wrong rule; the helper now matches
  `selector, …{` and a dedicated test compares the twins declaration by declaration.

### Handoff

```text
Goal and scope: 4 — read-only document preview renderer
Completed behavior: DocumentPreviewRenderer port (path, source, read-only workspace
  port, width/height, theme, signal → SVG + diagnostics | invalid | cancelled);
  CLI path delegates to it; per-render SVG id prefix; subtree-scoped themes
Tests actually run: commands above
Screenshot/vision evidence: none — no editor or card surface exists yet (Goal 5
  mounts cards); CLI output proven equivalent to the pre-extraction renderer
Known risks: a preview still composes the canvas controller, so a controller change
  affects exports; the CLI host stays in the page until the next render (single
  capture surface by design); `placement: 'inline'` is the only path that relies on
  a page screenshot
Next goal and dependency status: Goal 5 consumes this port for lazy cards; Goals 6
  and 11 reuse it for broken-resource and container rendering
Worktree/branch state: feat/ux-adoption, committed per goal
```

## Goal 5 — Diagrams home and preserved editor session

**Objective:** make Diagrams the initial view with searchable previews and direct file
actions, while Back and reopening preserve the live editing session.
**Completed:** 2026-12-04.

### Implemented

- `web/src/ui/diagrams/catalog.ts` (new): the drawings a workspace can show as cards,
  with the two facts a card needs — display name and a **content key**. The key hashes the
  file's own text together with every file it transitively imports, so editing an imported
  file changes the pictures that depend on it and nothing else. A file that does not parse
  keeps a card and carries its reason; a byte-empty file is read as a blank document,
  exactly as the editor reads it (otherwise every new drawing would be announced broken).
- `web/src/ui/diagrams/previewStore.ts` (new): a bounded, keyed preview cache. The key is
  path + content key + theme + frame size; the store renders **one card at a time, in
  request order**, because the preview port keeps only the newest render alive — right for
  a card that re-renders on resize, wrong for twenty visible cards that would cancel each
  other forever. Retention is LRU with a bound, and a disposed store stops the queue.
- `web/src/ui/diagrams/useInView.ts` (new): one lazy trigger. A card asks for its picture
  when it comes within 160 px of the viewport; without `IntersectionObserver` the answer is
  "visible", never "render nothing forever".
- `PreviewCard.tsx` / `DiagramsHome.tsx` (new): the grid, the toolbar (search, New, Open,
  Import), and the states. Nothing is inlined into the page as markup — a card's picture is
  an `<img>` with a `data:` URI, so a preview cannot run a script, resolve an external
  reference or inherit the application's CSS. Cards are ordinary buttons in visual order,
  arrow keys / `Home` / `End` move between them, and each announces
  "*name*, *path*, *state*" with state = loading, ready or invalid.
- `useDiagramLibrary.ts` / `DiagramsLayer.tsx` (new): the view itself. The editor is *not*
  unmounted when the home appears — it stays mounted behind it, hidden (`visibility`) and
  `inert`, keeping its layout box. Selection, viewport, tabs, code caret, CodeMirror's undo
  history and the canvas undo stack therefore survive by construction; a snapshot/restore
  would look right for the first three and silently lose the last two.
- `viewRoute.ts` (new): the startup rule, in one pure function. A presentation link
  (`#present=…`) boots into the editor because the link means "show me this flow";
  everything else starts on the home.
- `AppHeader` gained **Back to diagrams** (rendered only while a drawing is open) and
  `appMenuEntries` the matching workspace entry; no new global shortcut was introduced.
- `app.css` / `diagrams.css`: the two surfaces, the grid, and the rule that a hidden
  editor pauses its animations and accepts no input.
- `e2e/lib/startup.ts` (new) + 96 specs converted: `gotoHome`, `openDiagramFromHome`,
  `openEditor`, `ensureEditor`, `reloadEditor`. Existing assertions were left describing the
  same editor behavior; only the navigation step each scenario now performs is explicit.
  The hosted smoke helper opens the restored drawing from the home too. No test-only
  bypass exists in the application.
- `e2e/diagrams-home.spec.ts` (new): the home and the round trip.

### Evidence

```text
$ npm run check
clean (tsc both configs + eslint, no new complexity/rationale exceptions)

$ npm test
Test Files  185 passed (185)
Tests      2091 passed (2091)

$ npm run build
built in ~170 ms

$ npx playwright test
339 passed (2.1m)   # full suite, including the 15 new diagrams-home scenarios

$ bash scripts/check-selfcontained.sh
check-selfcontained: OK — no external-origin resource loads in web/dist

$ bash scripts/check-docs.sh
check-docs: OK — 9 docs, all links resolve, .pcd blocks valid
```

`web/src/ui/diagrams` unit tests (40) cover: catalogue ordering, name/folder search in any
word order, the empty-result and empty-workspace messages, invalid files keeping their card
with the reason, byte-empty files reading as blank instead of broken, content keys that
change with an imported dependency (and survive missing/cyclic imports), the cache key
separating content/theme/size, one-render-at-a-time queueing, duplicate requests, LRU
retention including "re-read means recent", invalid and throwing renders becoming card
states, `data:`-only URLs, disposal, and the startup rule.

Browser scenarios cover: the home as the first screen with a ready card, arrival focus in
the search field, search filtering plus the empty-search message, **New**/**Open**/**Import**
(including a ZIP archive whose drawing does not parse), the invalid-card placeholder,
the empty workspace, Back returning focus to the card that opened the drawing, arrow /
`Home` / `End` / `Enter` movement, a drawn object surviving a reload, narrow viewport with
reduced motion, the dark theme, an offline reload, and the round trip asserting selection,
viewport, tab strip, code caret, CodeMirror undo **and** canvas undo.

### Bugs the tests caught

- Every byte-empty drawing rendered as `invalid`: the preview port parses source, and a
  file with no header has nothing to parse. The editor already reads that as a blank
  document, so the catalogue now normalises an empty file to the format's header line.
- `←`/`‹` in the Back button failed the shell's "no Unicode glyph buttons" rule; the button
  uses the shared `ChevronLeftIcon`.
- Opening a card focused the canvas from the click handler, which the browser's own focus
  handling of the pressed card immediately undid. The focus moved to an effect on the view
  change, so it lands once the editor is visible again.
- Internally, `storage-server`, `storage-git`, the PWA restart scenario and the
  presentation-anchor reload all start from a fresh boot: each now walks the home step
  explicitly instead of relying on the editor being the first screen.

### Vision review

Captures in `test-results/screenshots/` (`diagrams-home-fresh-light`, `-fresh-dark`,
`-invalid-light`, `-empty-light`, `-narrow-reduced-motion`). The first pass showed a blank
frame for an empty drawing that read as "still loading"; it now says **Empty drawing**.
Card titles, paths, control heights and focus rings follow the existing shell tokens; no
new colour was introduced.

`e2e/goldens/p6-minimap-{light,dark}.png` and `p6-routing-{light,dark}.png` were refreshed
intentionally: they capture the whole shell, whose top bar now carries **Back to diagrams**.

### Handoff

```text
Goal and scope: 5 — Diagrams home and preserved editor session
Completed behavior: home is the entry point (cards, search, New/Open/Import, empty and
  invalid states, lazy+cached previews keyed by content/imports/theme/size); Back in the
  header and the menu; the editor stays mounted and inert behind the home, so selection,
  viewport, tabs, code caret, CodeMirror history and canvas undo survive the round trip;
  presentation links still boot into the editor
Tests actually run: commands above
Screenshot/vision evidence: 5 home captures reviewed (light, dark, invalid, empty, narrow
  + reduced motion); 4 shell goldens re-shot intentionally
Known risks: the home is a layer over a mounted editor, so the editor keeps running while
  hidden (its animations are paused and it is inert, but it is not unloaded); the preview
  cache bound is per home visit, and previews still compose the canvas controller
Next goal and dependency status: Goal 6 consumes the port and the card surface for broken
  resources; Goals 8 and 10 depend on the shell state this goal introduced
Worktree/branch state: feat/ux-adoption, committed per goal
```

## Goal 6 — Resource resolution, raster drawing, broken-resource state

**Objective:** resolve a document's SVG/PNG/JPEG icons into local drawable assets and show
one honest broken-image placeholder wherever a reference cannot be drawn.
**Completed:** 2026-12-04.

### Implemented

- `web/src/engine/render/resourceResolver.ts` (new) answers one question once — *what should
  this `icon name` draw?* — with three outcomes: a shipped glyph (`builtin`), local bytes
  ready to embed (`project`), or a typed failure (`broken`). Every surface asks it, so a
  handle cannot mean one picture on the canvas and another in the file a colleague opens.
  - SVG source text is re-checked against the format allowlist **at render**, because a file
    written by another tool never passed through our editor; the `data:` URI is re-encoded
    from that checked source, so the embedded bytes are provably the ones that passed.
  - The legacy Base64 `data` SVG takes the same path, and rasters are verified rather than
    trusted: canonical Base64, declared media type against the bytes' signature, the 512 KiB
    and 2048 px limits, then the PNG IHDR / JPEG frame header for the pixel size. Only the
    header is read, which is the cheap guard that keeps a huge or truncated image off the
    canvas.
  - Reasons are stable strings (`unknown-handle`, `unsafe-svg`, `signature-mismatch`, …) with
    the offending content named after the category (`unsafe-svg (script)`), so a reader
    learns *what* to remove instead of only that something is wrong.
  - Every outcome carries an `identity`. The renderer's structural diff keys on it, so a
    replaced payload repaints and an unchanged one does not.
- `web/src/engine/render/shapes.ts`: one icon band for every kind — an embedded raster or SVG
  is fitted into the box a built-in glyph uses (`preserveAspectRatio="xMidYMid meet"`), so a
  1×1 PNG and a 512×128 JPEG occupy the same square and switching format never moves the
  label. A broken reference draws a dashed empty square with a `?` in the same band; a
  repaired icon therefore lands in the space the placeholder held.
- `web/src/engine/render/scenegraph.ts`: the object's accessible name carries the reason
  (`system Shop, icon logo cannot be drawn: …`), and an image the browser accepts from the
  header but cannot decode is swapped for that same placeholder rather than left as the
  browser's own broken-image glyph.
- `web/src/ui/CanvasController.ts`, `useDocumentPipeline.ts` and
  `engine/preview/documentPreview.ts` publish and resolve through the resolver; SVG export,
  PNG export and `panelcraft render` inherit it because all three serialize the rendered
  canvas (the CLI runs the same bundle in headless Chrome).
- `web/src/ui/IconPicker.tsx`: the thumbnail is the canvas's own resolution, and a payload
  whose pixels do not decode is withdrawn from the offer with its reason — the picker may not
  advertise an icon the canvas would refuse.
- `web/src/engine/render/iconAssets.ts` and its test are deleted: one resolution, not two.

The minimap is deliberately not part of this: it is a schematic overview of boxes and routes
and draws no icons, so there is no icon claim it could contradict. The surfaces that do paint
an icon are the canvas, the Diagrams home previews (which render through the canvas), both
exports, the picker thumbnails and the CLI render.

### Evidence

```text
$ npm run check
> tsc --noEmit && tsc -p tsconfig.sw.json --noEmit && eslint .
(no output — clean)

$ npm test
Test Files  185 passed (185)
     Tests  2109 passed (2109)

$ npm run build
✓ built in 145ms

$ npx playwright test e2e/item15-project-icons.spec.ts e2e/resource-rendering.spec.ts
9 passed (3.6s)

$ npx playwright test
344 passed (2.1m)

$ go test ./...
ok  github.com/pijalu/panelcraft/cmd/panelcraft  3.223s
ok  github.com/pijalu/panelcraft/internal/corpus
ok  github.com/pijalu/panelcraft/internal/ir
ok  github.com/pijalu/panelcraft/internal/pdl
ok  github.com/pijalu/panelcraft/internal/server
ok  github.com/pijalu/panelcraft/internal/storage

$ go vet ./... && staticcheck ./...
(no output — clean)

$ gocyclo -over 15 cmd internal web
(no output — OK)

$ bash scripts/check-selfcontained.sh
check-selfcontained: OK — no external-origin resource loads in web/dist

$ bash scripts/check-docs.sh
check-docs: OK — 9 docs, all links resolve, .pcd blocks valid

$ bash scripts/check-jargon.sh main
OK — no opaque identifier-only references added since main

$ bash scripts/check-repo-clean.sh --worktree
repo-hygiene gate: OK (no generated content tracked, worktree clean)
```

`web/src/engine/render/resourceResolver.test.ts` (22 cases) covers: a built-in glyph; SVG
source text; a legacy Base64 SVG re-encoded from the checked source; a PNG with alpha and its
pixel size; a real JPEG and its frame size; an unknown handle; malformed, unsafe and
remote-referencing SVG with the offending content named; non-canonical Base64, non-UTF-8 and
empty payloads; bytes that contradict the declared media type; an undecodable frame header;
the 2048 px side limit; the PNG header read independently of the file; first-declaration-wins
and identity comparison of a resource table; that a replaced payload changes identity; the
icon band being identical for drawable, broken and built-in icons; that a document with
broken resources stays fully drawable; and that resources resolve from a parsed file.

`web/src/engine/render/scenegraph.test.ts` (3 new cases) covers the browser-refused image:
the placeholder replaces the image with the same title and accessible reason, the failure
survives re-renders of the same bytes, repaired bytes (new identity) draw again, and an
unrelated object is untouched.

`cmd/panelcraft/render_test.go` `TestRenderChromeProjectResources` renders one of every
resource plus a broken handle through headless Chrome and asserts the output SVG carries the
SVG, PNG and JPEG `data:` URIs, the shared band, the placeholder, the reason text, every
object's label, and no `href` outside `data:`/`#`.

### Bugs the tests caught

- A JPEG that passes the resolver's header check but has no scan data drew **Chrome's**
  broken-image glyph on the canvas (found in the light-theme capture). The renderer now
  records an image `error` for that identity and repaints with the shared placeholder, so a
  half-downloaded file reads like every other unusable resource.
- The picker made the same promise twice: the "Damaged PNG" row showed an empty thumbnail
  while the canvas refused the icon. The thumbnail now withdraws itself with the reason.
- Collapsing every unsafe payload into one category lost the actionable part. The pre-existing
  picker case ("marks a stored payload it cannot draw") asserts the reason contains `script`
  and failed until the category carried its detail again.

### Vision review

Captures in `test-results/screenshots/`: `goal06-resources-light`, `goal06-resources-dark`,
`goal06-resource-picker`. Reviewed against the style checklist: the four drawable formats sit
centred in one icon band with identical card heights (no layout jump between formats, and
none between a drawable and a broken icon); placeholders are dashed in `--pc-muted` and legible
in both themes; labels and connections survive a missing icon; the picker's two unusable rows
carry the same marker and state why.

Two defects were found here and fixed: the browser's own broken-image glyph standing in for
the reason (canvas) and an empty thumbnail (picker). One capture-only change: the fixture SVG
had a default-black path, invisible on the dark card — the bytes are the author's, so the
fixture now carries an explicit fill and the capture reviews the rendering rather than the
fixture.

### Handoff

```text
Goal and scope: 6 — Resource resolution, raster drawing, broken-resource state
Completed behavior: one local resolver feeds canvas, previews, picker thumbnails, SVG/PNG
  export and CLI render; SVG text (re-sanitized at render), legacy Base64 SVG, PNG with alpha
  and JPEG draw in one icon band; unknown, unsafe, malformed, oversized, signature-mismatched
  and browser-undecodable resources draw one placeholder with an accessible reason while the
  label, geometry, connection and the rest of the document stay intact; no fetch, no script,
  no remote reference and no execute path for any payload
Files/contracts changed: engine/render/resourceResolver.ts (new), shapes/scenegraph/measure,
  ui/CanvasController + useDocumentPipeline + IconPicker, engine/preview/documentPreview,
  e2e/resource-rendering.spec.ts (new), e2e/fixtures/photo-32x16.jpg (new),
  cmd/panelcraft/render_test.go; removed engine/render/iconAssets*
Tests actually run: commands and output above
Screenshot/vision evidence: 3 captures reviewed (light, dark, picker); two defects fixed
Decisions and ADR/spec references: FILE-FORMAT §3.1 (text/raster payloads, limits, P208/P221)
  and the Goal 0 decision that broken resources keep object, label, geometry and reference
Remaining unchecked work: none in this goal; ingest/paste belongs to the next goal
Known risks: the resolver reads raster headers rather than decoding pixels, so a payload with
  a valid header and damaged data is caught one step later (image `error` → placeholder), which
  is why the undecodable path exists in the scene renderer; the failure set lives per renderer
  instance and is keyed by payload identity, so it never outlives the bytes it describes
Next goal and dependency status: ingest, picker import and selected-object paste build on
  `resolveDeclaration`/`ingestIconInput` and the picker's broken state
Worktree/branch state: feat/ux-adoption, committed per goal
```

## Goal 7 — Image ingest, picker import, selected-object paste

**Objective:** make paste/import create *and* assign a resource in one undoable action,
without touching how text and diagram objects are pasted.
**Completed:** 2026-12-04.

### Implemented

- `web/src/workspace/imageIngest.ts` (new) is the `ImageIngest` port: bytes or text in, a
  validated payload or one sentence out. Two rules carry it.
  - **The bytes decide the format.** A file called `logo.png` carrying GIF bytes is a GIF and
    is refused as one; the OS MIME type and the file name are never consulted. PNG and JPEG
    are recognised by signature, GIF and WebP by name (they are refused rather than converted
    silently), and markup is recognised by its first non-blank byte.
  - **Anything decoded goes through the `RasterDecoder` port.** The browser implementation
    (`web/src/ui/rasterDecoder.ts`) decodes with `createImageBitmap`, falls back to an `<img>`
    over a short-lived object URL, and always revokes it; tests use a fake. So "the decoder
    rejected these bytes" and "the image is 3000 px wide" are cases we can pin without a
    browser, and the editor never stores an image the canvas would fail to draw.
  - Limits are those of the format: 64 KiB of SVG source, 512 KiB and 2048 px a side for
    rasters, checked before the decoder is asked (a megabyte blob is refused, not decoded).
  - `declarationOf` turns a payload into the stored shape its media type uses — SVG source
    text or canonical Base64 bytes — so no surface can build a declaration the printer would
    have to guess at.
- `web/src/engine/model/iconOps.ts`: `iconHandleBase` (a file name or label → a usable handle)
  and `uniqueIconHandle` (the base, then `base2`, `base3`…), which avoids the built-in
  namespace *and* every existing declaration, so a second paste of the same image cannot
  shadow the first. `addIconAndAssign` adds the declaration and points objects at it in one
  pure transition, clearing a stale `style { icon … }` override so the pasted image is what is
  drawn.
- `web/src/ui/CanvasController.ts`: `pushIconAssignment` is the one history entry behind a
  paste. A document write alone never reaches the canvas — the canvas *is* the projection —
  so the command assigns the icon in canvas state and writes the whole document, and undo
  restores the captured objects and the exact prior file.
- `web/src/ui/codeview/sync.ts`: `docWritten` lets the code view adopt a document the shell
  wrote, instead of debouncing it. Without it the buffer stayed a version behind the file and
  the next canvas emission merged against that stale buffer, dropping the new declaration.
- `web/src/ui/imagePaste.ts` (new) holds the two decisions as pure functions: `pasteTargetOf`
  (canvas context means no editor, no field, no open dialog, exactly one object, focus on the
  canvas or nowhere in particular) and `pasteMaterial` (image bytes first, then SVG or `data:`
  text, everything else untouched). `readClipboardImage` is the explicit read, where denial is
  an answer rather than an exception.
- `web/src/ui/useImagePaste.ts` (new) performs the action: gate → ingest → one commit. A
  refusal writes nothing, so the message is the whole outcome.
- `web/src/ui/ImagePasteAlert.tsx` (new) shows that message inside the canvas column as a
  status with a dismiss control — the diagram, the selection and the caret stay usable.
- `web/src/ui/IconPicker.tsx`: the manager's add form and every "replace" now take bytes and
  accept SVG, PNG and JPEG (`accept` lists all three); pasting an image into the form's field
  takes the bytes rather than a placeholder string; a `paste image` action reads the clipboard
  explicitly and reports denial; a replaced handle keeps its id, label, position and comments
  while its media type follows the new bytes.
- `web/src/ui/useProjectIcons.ts` / `useDocumentPipeline.ts` / `App.tsx` wire the paste to the
  canvas selection and place the notice in the canvas column.

### Evidence

```text
$ npm run check
> tsc --noEmit && tsc -p tsconfig.sw.json --noEmit && eslint .
(no output — clean)

$ npm test
Test Files  187 passed (187)
     Tests  2139 passed (2139)

$ npx vitest run web/src/workspace web/src/ui/imagePaste.test.ts web/src/engine/model/iconOps.test.ts
Test Files  26 passed (26)
     Tests  298 passed (298)

$ npm run build
✓ built in ~145ms

$ npx playwright test e2e/item15-project-icons.spec.ts e2e/icon-paste.spec.ts
19 passed (5.7s)

$ npx playwright test
358 passed (2.1m)

$ bash scripts/check-selfcontained.sh
check-selfcontained: OK — no external-origin resource loads in web/dist

$ bash scripts/check-docs.sh
check-docs: OK — 9 docs, all links resolve, .pcd blocks valid

$ bash scripts/check-jargon.sh main
OK — no opaque identifier-only references added since main

$ go test ./...
ok  github.com/pijalu/panelcraft/cmd/panelcraft  3.230s
ok  github.com/pijalu/panelcraft/internal/corpus
ok  github.com/pijalu/panelcraft/internal/ir
ok  github.com/pijalu/panelcraft/internal/pdl
ok  github.com/pijalu/panelcraft/internal/server
ok  github.com/pijalu/panelcraft/internal/storage
```

`web/src/workspace/imageIngest.test.ts` (16 cases) covers: signature sniffing for PNG, JPEG,
GIF, WebP and markup (with a BOM and leading whitespace); SVG text and SVG bytes ingesting
identically; a raster keeping canonical Base64 of exactly the bytes that were decoded, with
their size; JPEG routed to the JPEG decoder; GIF and WebP refused by name without the decoder
being called; a file whose name and type claim PNG while the bytes are GIF refused; the byte
limit refused *before* decoding; the 2048 px limit; a decoder refusal and a throwing decoder
producing the same sentence; empty and junk payloads; a `data:` URI stored as its bytes; a
`data:` URI that lies about its type; and the legacy bare-Base64 SVG meaning preserved.

`web/src/ui/imagePaste.test.ts` (10 cases) covers the gate (single selection, no links, no
dialog, never a text surface or the code editor, focus on the canvas or nowhere) and the
material (first image entry, GIF offered so it can be refused, files fallback, SVG and `data:`
text, ordinary text ignored) plus the explicit read (bytes, SVG text, denial, empty clipboard,
missing API).

`web/src/engine/model/iconOps.test.ts` (3 new cases) covers handle slugging, uniqueness across
repeated adds and against built-ins, and the atomic add-and-assign: the stale override is
cleared, the rest of the style survives, the input document is never mutated, and an unknown
object or taken handle throws before anything changes.

`e2e/icon-paste.spec.ts` (15 cases) is the browser half, with the real Chromium clipboard
(`navigator.clipboard.write` after granting the permission, then a real `ControlOrMeta+V`) and
real file inputs:

- a clipboard PNG becomes one declaration plus one assignment, the canvas draws it from
  embedded bytes, and **one** undo restores the code to the byte-for-byte prior document;
- pasting again yields `icon` then `icon2`, each referenced from its own object block;
- a decodable image wider than 2048 px is refused with that limit named, the file unchanged,
  and the notice dismisses without side effects;
- a copied object still pastes as an object and produces no icon;
- a text paste into the code editor still inserts text and raises no notice;
- importing a PNG stores the file's own bytes and, after a reload, still draws them; pasting
  an image into the manager's field adds the same declaration; replacing an SVG declaration
  with a PNG keeps the handle and switches the stored shape;
- a GIF named `.png`, a WebP, a damaged PNG and an oversized PNG are each refused with their
  own sentence and leave the document untouched;
- permission denial and an empty clipboard are reported, in words, with nothing written;
- the manager and an assigned object are captured in the dark theme.

### Findings worth recording

- **A document write is not a canvas change.** The first implementation committed the new
  document and saw the code view update while the canvas kept drawing nothing: the projection
  only takes object state, so `icon name` has to be assigned in canvas state as well. That is
  why the action is one canvas command (`pushIconAssignment`) rather than two writes — and it
  is also what keeps it to one undo entry.
- **A debounced render made the code view a version behind the file.** After the commit, the
  canvas emission merged against the *buffer*, which the debounce had not yet updated, so the
  icon block disappeared from the code view. `docWritten` adopts a shell-written document
  immediately; while the user is typing it still defers, because replacing the buffer under
  the caret is exactly what the buffer-stays-verbatim rule forbids.
- **Chromium refuses to put undecodable image bytes on the clipboard at all**, so the
  "decoder failure" case cannot be reached through a real paste; it is covered through a real
  file input with a truncated PNG. The clipboard path carries the pixel-limit case instead.

### Vision review

Captures in `test-results/screenshots/`: `icon-paste-assigned-light`, `icon-paste-refused-light`,
`icon-paste-manager-light`, `icon-paste-manager-error-light`, `icon-paste-manager-dark`,
`icon-paste-assigned-dark`. Reviewed against the style checklist: the pasted raster sits centred
in the same icon band as a built-in glyph and the card keeps its shape; the Icon field shows the
handle and its swatch; the code view shows the declaration the file actually holds; the refusal
notice is readable in both themes and does not cover the mini-map.

Four defects were found and fixed here: the notice was centred on the viewport and covered the
mini-map (now anchored inside the canvas column); the manager repeated the handle under a label
that was already the same string, and showed a file name with its extension as a label; the three
"supply an image" controls read as three steps because they were stacked (now one row); and the
manager's error line put ordinary foreground text on the saturated warning colour — 2.7:1,
well under the 4.5:1 the style guide requires. It now uses the paired wash/text warning tokens,
which exist precisely so the surface and the text on it are checked together (8.1:1 light,
12.0:1 dark).

### Handoff

```text
Goal and scope: 7 — Image ingest, picker import and selected-object paste
Completed behavior: SVG/PNG/JPEG ingest through one port (bytes decide the format, real decode,
  byte and pixel limits, canonical Base64); unique handles avoiding built-ins and existing
  declarations; paste or import adds the declaration and assigns it as one document change,
  one code sync and one canvas undo; refusals (GIF, WebP, oversized, undecodable, denial, empty
  clipboard) leave the document unchanged with a visible sentence; text paste in the code
  editor and copied-object paste keep their behaviour
Files/contracts changed: workspace/imageIngest.ts (new), ui/rasterDecoder.ts (new),
  ui/imagePaste.ts (new), ui/useImagePaste.ts (new), ui/ImagePasteAlert.tsx (new),
  engine/model/iconOps.ts, ui/CanvasController.ts (pushIconAssignment), ui/codeview/sync.ts
  (docWritten), ui/useCodeSync.ts, ui/useProjectIcons.ts, ui/useDocumentPipeline.ts, ui/App.tsx,
  ui/IconPicker.tsx, ui/app.css, ui/strings.ts, e2e/icon-paste.spec.ts (new)
Tests actually run: commands and output above
Screenshot/vision evidence: 6 captures reviewed (light and dark, assigned and refused); three
  defects fixed
Decisions and ADR/spec references: FILE-FORMAT §3.1 (SVG `text`, raster `data`, limits) and the
  Goal 0 decision that no filename or MIME type is trusted over the bytes
Remaining unchecked work: none in this goal
Known risks: the paste gate treats "focus on nothing in particular" as the canvas, because a
  canvas click does not move focus; a paste aimed at a panel that holds no text field and no
  dialog is therefore read as a canvas paste. The notice is transient by design, so a reader
  who misses it gets no record — the history feed carries the applied change instead
Next goal and dependency status: resource folding and structure-only copy (Goal 8) build on the
  same declarations and the code view's spans
Worktree/branch state: feat/ux-adoption
```

## Goal 8 — Resource folding and structure-only copy

**Objective:** hide resource payload noise in the code view without changing the document, and
offer a parser-safe copy of the diagram for a reader or a language model.
**Completed:** 2026-12-04.

### Implemented

- `web/src/engine/format/resourceSpans.ts` (new, pure): one lexer pass names each complete
  `icon` declaration — its lines, the character range of its body, its media type, whether the
  payload is SVG source or Base64, the decoded payload size and the line count. A brace scan
  cannot do this: an SVG payload is a single string token, so only the lexer knows which braces
  belong to the grammar. A truncated block is reported as incomplete and is not foldable.
- `web/src/ui/codeview/resourceFold.ts` (new): a fold service over those spans, a summary
  placeholder (`image/svg+xml · 312 B · 3 lines`, `image/png · 69 B`) instead of CodeMirror's
  bare ellipsis, the fold keymap, default folding whenever a buffer arrives, and a record of the
  declarations the reader unfolded by hand so they are never re-folded behind their back. A
  declaration holding the caret is never hidden.
- Search and canvas reveals give the fold back: a match or a caret inside a hidden payload
  opens that declaration, and the openings a query caused belong to the query — narrowing it
  past a declaration restores the summary, while a declaration the reader opened by hand stays
  open. Without this a search reported "no matches" for text that sat in the document.
- `web/src/engine/format/structureCopy.ts` (new): `printStructure(doc)` prints the same document
  through the canonical printer with its `icons` list emptied, so object `icon <handle>`
  references survive and there is no second serializer and no pattern-based stripping.
  `structureCopy(text)` refuses with the first diagnostic when the text has no document, and
  never refuses on warnings — a missing resource is exactly what the copy must keep visible.
- `web/src/ui/useStructureCopy.ts` + the `Copy structure` button in the code pane header: the
  action is offered only for code that parsed and was applied, explains itself when it is not
  (error line, or "still being applied"), reports the copied size, and reports a refused
  clipboard as a failure rather than a success.
- `web/src/ui/codeview/CodeEditor.tsx`: the buffer-sync diff moved into a module-level helper so
  folding could follow the sync state instead of only machine writes — typing never produces a
  machine write (the buffer already holds the text), which is why default folding has to run when
  the state settles.
- `e2e/lib/resources.ts` (new): one way to reveal folded payloads in a scenario, plus a
  resource-aware `seedCode` verification — five older icon-paste assertions read payload text out
  of the rendered lines and would otherwise have been measuring a summary.

### Evidence actually run

```bash
$ npm run check                                  # tsc + eslint: clean
$ npx vitest run web/src/ui/codeview web/src/engine/format
 Test Files  40 passed (40)
      Tests  468 passed (468)
$ npm run build                                  # ok
$ npx playwright test e2e/resource-code-view.spec.ts e2e/doc01-context-menu.spec.ts
  17 passed (6.0s)
$ npm test
 Test Files  192 passed (192)
      Tests  2199 passed (2199)                  # coverage thresholds met
$ npx playwright test                            # full suite
  373 passed (2.2m)
$ go build ./... && go test ./... && go vet ./...  # ok
$ bash scripts/check-selfcontained.sh            # OK — no external-origin loads
$ bash scripts/check-docs.sh                     # OK — 9 docs, links resolve, .pcd valid
$ bash scripts/check-jargon.sh main              # OK
```

The browser tests read the real Chromium clipboard back through `navigator.clipboard.readText`
after granting permission, and compare the structure copy against the *printer's own* result
rather than a hand-written string, so a change to the canonical form cannot pass silently.

### Screenshot/vision evidence

Captures in `test-results/screenshots/`: `resource-code-view-light`, `resource-code-view-dark`.
Reviewed against the style checklist: both themes show `icon brand { image/svg+xml · 91 B }` and
`icon shot { image/png · 69 B }` on one line each, the header and closing brace readable, the
gutter showing the collapsed range, and the new button aligned with `Format`.

Two defects were found here and fixed. The summary repeated "· 1 line" for every raster, which
pushed the line past the pane width and clipped it mid-word; a one-line payload now reports only
media type and size (a raster is always one line, so the count said nothing). And the summary
inherited CodeMirror's `.cm-foldPlaceholder` colours (#888 on #eee, 2.5:1) because one class is
not more specific than one class — axe flagged it in both themes, and the two-class rule now
measures 6.05:1 light and 7.45:1 dark on the panel surface.

### Handoff

```text
Goal and scope: 8 — Resource code folding and structure-only copy
Completed behavior: resource spans derived from the lexer; payloads fold by default behind a
  media/size summary; unfolding reveals the exact source; normal copy, Format, search,
  diagnostics and the printer keep the real bytes; copy-structure prints the document with its
  icons list emptied (references kept, no regex, no second serializer); the action disables with
  a reason on unparseable or unapplied code and reports clipboard denial
Files/contracts changed: engine/format/resourceSpans.ts (new), engine/format/structureCopy.ts
  (new), ui/codeview/resourceFold.ts (new), ui/useStructureCopy.ts (new), ui/CodePane.tsx,
  ui/codeview/CodeEditor.tsx, ui/app.css, ui/strings.ts, e2e/lib/resources.ts (new),
  e2e/lib/seed.ts, e2e/resource-code-view.spec.ts (new), e2e/icon-paste.spec.ts, docs/FILE-FORMAT
  §3.1, docs/USER-GUIDE, CHANGELOG
Tests actually run: commands and output above
Screenshot/vision evidence: 2 captures reviewed (light and dark); two defects fixed
Decisions and ADR/spec references: FILE-FORMAT §3.1 (fold summary is words about the payload,
  folding is a decoration over unchanged text); agents.md on no second serializer
Remaining unchecked work: none in this goal
Known risks: the hand-unfolded record is keyed by icon handle per editor, so opening a different
  file that declares the same handle keeps that declaration open; on a narrow pane a long
  multi-line summary is still clipped by the editor's own horizontal scroll rather than wrapped
Next goal and dependency status: Goal 9 (animation channels) is independent; Goal 12's docs pass
  should mention the fold summary shape in the acceptance screenshots
Worktree/branch state: feat/ux-adoption
```

## Goal 9 — Animation channels isolated without changing playback

**Objective:** give animation layers and transport controls an owner, so one animator can no
longer clear, pause, settle, duplicate or delete another's work — while playback looks exactly
as it did.
**Completed:** 2026-12-04.

### Implemented

- `web/src/engine/anim/ports.ts`: the player no longer keeps a registry of what it started. An
  `AnimHandle` is now the ownership record and carries the transport controls itself (`pause`,
  `resume`, `finish` beside `cancel`), so a control can only reach the animation whose handle it
  was given — the previous `pauseAll`/`resumeAll`/`finishAll`/`cancelAll` swept one global set
  that also held the camera glide. `waapiPlayer` is a factory: one instance per channel.
- Each control keeps the meaning it had: `pause` freezes only a running animation (a settled one
  would otherwise become resumable and replay from the top), `resume` continues only a paused
  one, and `finish` jumps a finite animation to its end but freezes an endless one — a ping-pong
  spark has no end frame — and leaves an already finished animation alone.
- `web/src/engine/anim/engine.ts`: every `FlowAnimator` owns a channel identity (`pc-anim-N`).
  Its layer is now `g.pc-anim-layer[data-pc-anim-channel="…"]` inside `.pc-world`; `ensureLayer`
  finds its own layer (still by query, so a scene wipe self-heals), `clearVisuals` empties its own
  layer, and `stop()` removes its own layer instead of "the" layer in the SVG. `pause`, `resume`
  and `settle` iterate the handles the current beat created.
- `web/src/ui/useFlowStage.ts`: the camera glide and the beat get separate player instances at the
  wiring site, so the two channels are distinct by construction rather than by convention.
- `web/src/engine/anim/channels.test.ts` (new): two animators on one SVG keep one layer each, a
  replay in one channel leaves the other's badge untouched, `stop`/`pause`/`resume`/`settle` reach
  only their own handles, the camera glide is never paused, settled or cancelled, five
  play/pause/resume/settle/stop cycles cancel every handle exactly once and leave no layer and no
  `pc-dim`/`pc-dim-history`/`pc-emph` class behind, and a wiped world gets a fresh layer that
  still belongs to the channel.
- `web/src/engine/anim/ports.test.ts` (new): handle-level isolation in the WAAPI player itself —
  owning animation only, endless freeze, already-settled left alone, inert handle without WAAPI.
- `web/src/engine/anim/engine.test.ts`: the three transport tests now assert on the handles the
  beat created (how many were paused/resumed/settled) instead of on a global player method.

### Evidence actually run

```bash
$ npx vitest run web/src/engine/anim web/src/ui/flows
 Test Files  21 passed (21)
      Tests  286 passed (286)      # 272 before this goal; +14 new isolation tests
$ npm run check                  # tsc (both configs) + eslint: clean
$ npm test
 Test Files  194 passed (194)
      Tests  2213 passed (2213)    # coverage thresholds enforced
$ npm run build                  # ok
$ npx playwright test
  374 passed (2.2m)              # full suite, including every playback spec
$ npx playwright test e2e/flow01-canvas-flows.spec.ts e2e/s3-flows.spec.ts e2e/flow02-sparks.spec.ts
  5 passed (8.2s)
$ npx playwright test <17 animation/presentation/camera specs>
  57 passed (30.3s)              # bug09-transport, bug15 filmstrip, spark route, presentation
                                 # chrome and caret, default camera start, framing, p2-illustrations,
                                 # p2-present, ux08 flow presentation/authoring, …
$ go build ./... && go test ./... # every package ok
$ bash scripts/check-docs.sh      # OK — 9 docs, links resolve, .pcd blocks valid
$ bash scripts/check-selfcontained.sh  # OK — no external-origin resource loads
$ bash scripts/check-jargon.sh main    # OK — no opaque identifier-only references
```

### Screenshot/vision evidence (before vs after, the same captures)

Captures were taken on the unmodified tree first, then on the refactor, and compared pixel by
pixel (`pixelmatch`, threshold 0.1) against a same-code noise floor measured by running the same
specs twice on each side — these captures are taken while animations are in flight, so a
run-to-run delta is expected and must not be read as a visual change.

| Set | Captures | Identical | Worst before/after delta | Worst same-code noise |
|---|---|---|---|---|
| The three gated flow specs | 22 | 6 | 607px (0.047%) | 1051px (0.081%) |
| 17 animation/presentation/camera specs | 136 | 39 | 23461px | 23461px |
| …per capture, delta inside that capture's own noise envelope | 136 | 125 | — | — |

The eleven captures that exceeded their own noise envelope all sit on a camera glide that was in
flight when the picture was taken, for example `p2-present-dark` (delta 4054px, noise 51px). The
cause is the side effect this goal removes, seen from the outside: pausing or stepping used to
freeze the camera glide mid-flight through the global player, so a capture could catch a
half-finished framing. Screening both sides after giving the glide time to land shows **17px and
21px** differences on `p2-present-light`/`p2-present-dark` — the font antialias noise floor — so
the end state is unchanged and only that transient is gone. The two crops were reviewed side by
side: same objects, same badge, same dock; the earlier picture is simply zoomed in, because the
framing had stopped part-way.

### A pre-existing flake, measured rather than assumed

`e2e/bug15-spark-beat-timeline.spec.ts` failed once while the refactor was being verified. It was
not accepted as "probably flaky": the failing run's capture list localised it to the settled
assertions of the `multiple` scenario, and repeating the run six times on the *unmodified* tree
reproduced it twice, with the error `multiple token inside canvas` (`x + width` 888 against a
canvas edge at 836). The capture races the camera glide, exactly the race the spec's own comment
documents, and it is untouched by this goal: 2 failures in 6 runs before, 1 in 8 after. It is
recorded here for the next goal instead of being papered over — the honest fix is to wait for the
world transform to settle rather than for a fixed timeout, and that means changing a camera
assertion, which this goal must not do.

### Handoff

```text
Goal and scope: 9 — Isolate animation channels without changing playback
Completed behavior: each FlowAnimator owns its animation layer (channel id on the layer) so a
  second animator's stop/clear cannot delete the first one's tokens, rings or badges; the player
  keeps no registry, so pause/resume/settle/cancel reach only the handles the beat created and the
  camera glide is never frozen or settled by a transport control; the camera and the beat get
  separate player instances in the app wiring
Files/contracts changed: engine/anim/ports.ts (AnimHandle gains pause/resume/finish; AnimPlayer
  drops the *All methods; waapiPlayer is a factory), engine/anim/engine.ts (channel id, per-channel
  layer, owned handles), ui/useFlowStage.ts (one player per channel), engine/anim/engine.test.ts,
  engine/anim/channels.test.ts (new), engine/anim/ports.test.ts (new), docs/ARCHITECTURE.md ports
  rule, docs/milestones/UX-ADOPTION.md, docs/CHANGELOG.md
Tests actually run: commands and output above
Screenshot/vision evidence: 22 gated + 136 animation captures compared before/after against a
  same-code noise floor; the 11 that exceeded it were camera glides frozen by the removed side
  effect, proven identical (17/21px) once the glide lands; two crops reviewed side by side
Decisions and ADR/spec references: plan §4 Goal 9 (refactor slices 1–5); agents.md on no
  unverified claims and no weakened tests
Remaining unchecked work: none in this goal; no selection feature was implemented or reported
Known risks: dim/emphasis classes are tracked per owner but not reference counted, so two owners
  dimming the same object would still fight over that class — only one playback owner exists today
  and Goal 10 has to decide it with its selection channel; the bug15 filmstrip flake above
Next goal and dependency status: Goal 10 (selection-driven connection emphasis) can now build on
  a channel and a player of its own without touching playback or camera work
Worktree/branch state: feat/ux-adoption
```

## Goal 10 — Selection-driven simultaneous connection emphasis

**Objective:** selecting one object immediately — and repeatedly — animates every connector
that touches it, each on its own timeline, without starting a flow.
**Completed:** 2026-12-04.

### Implemented

- `web/src/ui/selectionEmphasis.ts` *(new)*, part one — the pure projection.
  `incidentLinks(doc, objectId)` walks `doc.links` in document order and returns
  `BeatLink`-compatible descriptors for the connectors whose `from` or `to` is the selected
  object: canvas link id, the document's own `from`/`to`, `flipped: false`, and that link's own
  `style.sparks`, `style.speed` and `bidir`. Anonymous connectors keep the canvas id rule
  (`#<index>`), so two connectors between the same pair of objects stay two distinct links
  instead of collapsing onto one. `emphasisObjectId(selection)` decides the one selection shape
  that qualifies: exactly one object and no selected connector — a multi-selection or a selected
  link means the reader is editing, not reading the wiring.
- `web/src/ui/selectionEmphasis.ts`, part two — the owner. `SelectionEmphasis` holds one
  `FlowAnimator` of its own, so it owns a separate channel, layer and handle set; it starts on
  `show(links, reducedMotion)`, keeps an unchanged selection running instead of restarting it
  (a string key over the links and the motion preference), cancels every previous handle before
  a changed selection starts, and stops with nothing left behind. `useSelectionEmphasis` wires
  that to the shell: a single-object selection starts it immediately, and clearing or widening
  the selection, switching file, starting playback, presenting, the Diagrams home, a live
  reduced-motion change or unmounting stops it.
- `web/src/engine/anim/engine.ts`: `emphasize(links, ctx, { reducedMotion })` runs one repeating
  loop per incident connector. All loops start together; each is repainted from that link's own
  `beatTimeline` (its spark count, speed and ping-pong) and rescheduled for when its own timeline
  has rested, on an injected `Clock`, so a repeat costs one timer per loop rather than work on
  every frame. Containers are per link (`g.pc-emph-link[data-link]`), so parallel connectors and
  different speeds never coordinate through shared state. Reduced motion paints one still token
  at each connector's arrival end. Nothing here touches the beat's session, the dim/emphasis
  classes, badges, narration or the camera: those stay with playback.
- `web/src/ui/App.tsx`: the shell passes the policy (selection, document, playback and
  presentation state, the Diagrams home) to one small hook; `canvasRectOf` is exported from
  `useFlowStage.ts` so emphasis resolves object rects exactly the way playback does.

### Tests added

- `web/src/engine/anim/emphasis.test.ts` *(new, 8 cases)*: all connectors start at t=0 and a
  denser link really paints more travel; each link's own speed decides its travel time (asserted
  against `beatTimeline`, and proven non-vacuous by temporarily forcing `speed: 1`, which fails
  the case); a bidirectional connector produces alternating passes; a one-way connector repeats
  on its own timeline; a new selection cancels exactly the previous handles and containers;
  stopping leaves no layer, token or timer and is safe twice; reduced motion paints a still
  token at the arrival end with no animation; a connector that is not in the scene is not
  scheduled.
- `web/src/ui/selectionEmphasis.test.ts` *(new, 19 cases)*: projection order, direction without
  flips, per-link sparks/speed/bidir carried through, parallel ids kept apart, self-connectors,
  unrelated connectors excluded; selection eligibility; the owner's idempotent `show`, cancel
  before restart, and repeated show/stop cycles with no accumulation; the wiring starting and
  stopping for every named path (multi-selection, link selection, home view, playback, document
  change, unmount) and restarting for a different object; and one animator's beat sparks
  surviving two emphasis sessions.
- `e2e/selection-emphasis.spec.ts` *(new, light and dark)*: a document with a parallel pair, a
  bidirectional connector, a faster one-way connector and one connector that does not touch the
  selection. Asserts the exact incident set in document order, that all four have a running spark
  in one sample, that L1 paints four sparks while the defaults paint one, that the `speed 2`
  connector's WAAPI duration is shorter than the default's, and the travel direction from the
  connectors' own keyframes against the objects' world boxes (incoming arrives at the selection,
  outgoing leaves it, bidirectional returns). Then cleanup: clear selection, five repeated
  selections with one layer each, multi-selection, playback start/exit, the Diagrams home, a
  reload — plus reduced motion switched live while selected (still tokens, zero animations) and
  back. Also asserts nothing else moves: no dim class, no badge, no playbar, and an unchanged
  world transform.

### Evidence actually run

```bash
$ npx vitest run web/src/engine/anim web/src/ui/flows web/src/ui/selectionEmphasis.test.ts
 Test Files  23 passed (23)
      Tests  313 passed (313)

$ npm run check                  # tsc (both configs) + eslint: clean
$ npm test
 Test Files  196 passed (196)
      Tests  2240 passed (2240)   # 2213 before this goal; +27 new tests, coverage enforced
$ npm run build                  # ok
$ npx playwright test e2e/selection-emphasis.spec.ts
  2 passed (5.9s)                # light + dark
$ npx playwright test            # whole suite
  376 passed (2.2m)

# the goal's recorded verify command, run as one chain after committing:
$ npx vitest run web/src/engine/anim web/src/ui/flows web/src/ui/selectionEmphasis.test.ts \
    && npm run check && npm test && npm run build \
    && npx playwright test e2e/selection-emphasis.spec.ts e2e/flow01-canvas-flows.spec.ts
 Test Files  23 passed (23) / Tests  313 passed (313)
 Test Files  196 passed (196) / Tests  2240 passed (2240)
   4 passed (8.2s)               # selection emphasis + FLOW-01, light and dark
 exit 0
$ bash scripts/check-docs.sh && bash scripts/check-selfcontained.sh \
    && bash scripts/check-jargon.sh main && bash scripts/check-repo-clean.sh
  all OK                          # docs links + .pcd fences, no external origins, no bare
                                 # identifiers, no generated content tracked, worktree clean
```

Coverage of the new module: `web/src/ui/selectionEmphasis.ts` 100% statements, 92.85% branches,
100% functions and lines (the uncovered branches are the production port defaults).

### Screenshot/vision review

Captures: `test-results/screenshots/selection-emphasis-{light,dark}.png` and
`selection-emphasis-reduced-{light,dark}.png` (artifacts; the curated set in `e2e/goldens/` did not
move, because this goal adds no shell chrome).

| Surface | Finding |
|---|---|
| Selection chrome | Unchanged: the selected object keeps its outline and eight handles in both themes |
| Travel | Tokens and trails are the existing `.pc-token` / `.pc-trail` styles; nothing dims, no badge appears, no layout shift |
| Direction | Incoming travel arrives at the selected object, outgoing leaves it — visible on the two parallel connectors as opposing motion |
| Reduced motion | Four still arrival marks, no animation; two coincide at the selected object because the bidirectional connector settles back at its origin, which is playback's settled state for the same link |
| Contrast | Tokens read against both themes (accent core with the existing halo); no new text or colour pair was introduced |

### The bug15 flake, again

`e2e/bug15-spark-beat-timeline.spec.ts` failed once during the first full-suite run of this goal
(`WAAPI filmstrip (light)`) and passed when run alone twice and in the full suite on a second run
(376 passed). That is the pre-existing camera-glide race Goal 9 recorded, not a consequence of
this change: selection emphasis is stopped for the whole of playback, and its layer is removed
when it stops, so `.pc-anim-layer` queries cannot see two layers at once. It is left as recorded
rather than marked fixed.

### Handoff

```text
Goal and scope: 10 — selection-driven simultaneous connection emphasis
Completed behavior: selecting exactly one object starts one emphasis session immediately (no
  Play): every incoming and outgoing connector animates at the same time, each on its own
  timeline — its own spark count, speed and ping-pong — and repeats until stopped; the session
  cancels before a changed selection starts and stops on clear/multi/link selection, file change,
  playback, presentation, the Diagrams home, a live reduced-motion change and unmount, leaving no
  layer, handle or timer behind
Files/contracts changed: web/src/ui/selectionEmphasis.ts (new: projection + owner + wiring),
  web/src/engine/anim/engine.ts (emphasize/stopEmphasis, per-link containers and session
  threading, injected Clock), web/src/ui/App.tsx (policy hook), web/src/ui/useFlowStage.ts
  (canvasRectOf exported), web/src/engine/anim/emphasis.test.ts (new),
  web/src/ui/selectionEmphasis.test.ts (new), e2e/selection-emphasis.spec.ts (new),
  docs/archive/ux-adoption-plan.md, docs/milestones/UX-ADOPTION.md, docs/CHANGELOG.md,
  docs/ARCHITECTURE.md, docs/USER-GUIDE.md
Tests actually run: commands and output above
Screenshot/vision evidence: light/dark travel captures and light/dark reduced captures reviewed;
  no shell chrome moved, so e2e/goldens/ is unchanged
Decisions and ADR/spec references: plan §3.4 (selection-emphasis model) and §4 Goal 10 slices
  1–7; agents.md on no unverified claims and no weakened tests; the class-ownership risk Goal 9
  flagged is resolved by not touching dim/emphasis classes at all
Remaining unchecked work: none in this goal
Known risks: the emphasis loop length follows each link's own beat timeline (dwell = the motion
  config's step delay), so a reader who selected an object while a very slow `speed` is set sees
  a long gap between passes — measured behaviour, not a defect, but tune only with a UX decision;
  the bug15 camera-glide flake is unchanged and still recorded above
Next goal and dependency status: Goal 11 (container gestures, membership editor, ordering
  commands) is independent of this animation work; the shell edit it shares with this goal is
  App.tsx's hook block
Worktree/branch state: feat/ux-adoption
```

## Goal 11 — Container drawing, membership and ordering

**Objective:** draw a container with the pointer and see it claim what it encloses; edit the same
membership in Properties; move and resize objects so membership follows the geometry; and run the
four ordering commands from both menu surfaces, each as one undo step.
**Completed:** 2026-12-04.

### Implemented

- `web/src/ui/CanvasController.ts` — the gesture owner. The `group` stencil now **arms** a tool
  (`armBoundaryTool`): the canvas takes a crosshair cursor and a description, and it takes focus,
  because a press that leaves focus in the code editor would swallow `Escape`. A press then starts
  a `draw` mode instead of a pick: dragging paints the rectangle and releasing calls
  `addGroupAt(rect)`, which stores the drawn rectangle as an explicit `size` so the boundary does
  not shrink back to its label on the next load; a press that never becomes a drag keeps the
  default placement (`addObject('group', at)`), so a click is still a click. `Escape`
  (`cancelGesture`) disarms and leaves the document untouched. The quick-add key and palette
  drag-and-drop keep immediate placement, which is what `e2e/p0-regressions.spec.ts` ("a group
  survives a reload with its size") and `e2e/bugs-palette-add.spec.ts` pin.
- `web/src/ui/CanvasController.ts` — membership on commit. `reconcileMembership(objects, touched,
  createdBoundary?)` is the single call every commit path uses, and it delegates every rule to the
  pure Goal 3 operations: `reconcileContainment` decides parentage (full enclosure including
  touching edges, smallest area, document-order ties, cycle and eight-level refusal) and
  `stackBoundaryBelowContents` places a newly drawn boundary directly below the members it just
  claimed. `addObject` reconciles at creation; `commitDrag` snapshots the objects before the
  gesture, reconciles, and pushes **one** history command carrying both positions and `contains`;
  `commitResize` reconciles the resized id and applies the whole result as one step; `addGroupAt`
  extends the touched set with every root the new boundary fully encloses and commits geometry,
  membership and stacking together; `deleteSelection` prunes membership so a deleted member leaves
  no stale `contains`; `pasteClipboard` remaps membership through the new-id map so a pasted
  boundary claims only what travelled with it.
- `web/src/ui/canvasModel.ts` *(new)* — the adapters between the canvas's object list and the pure
  operations: `objectsAsDoc`, `geometryOf`, `applyField` (write back only `contains` or only `z`,
  keeping untouched objects identical), `pruneCanvasMembership`, `parentOfObject`,
  `membersOfObject`. Kept separate so the controller stays about gestures and the mapping stays
  testable on its own.
- `web/src/ui/CanvasController.ts` — prospective-parent feedback. `paintProspectiveParents` marks
  the would-be parent with `pc-prospective-parent` during a drag and `commitMode` clears it, so the
  drawing shows where an object *would* land while the document still says where it *is*. The
  panel/undo assertions in `containerCommands.test.ts` pin that the mid-gesture document is
  unchanged.
- `web/src/ui/CanvasController.ts` + `web/src/ui/CanvasMenu.tsx` — ordering. `orderSelected` is the
  one entry point; `ORDER_OPS` maps the four commands to the pure `bringToFront` / `bringForward` /
  `sendBackward` / `sendToBack`, and `canOrder` disables a command that would change nothing (so no
  empty history entry). The context menu keeps its documented budget: the four commands live
  *inside* the existing Arrange submenu next to alignment and distribution, and the top level did
  not grow.
- `web/src/ui/PropertiesPanel.tsx` + `web/src/ui/ShellSlots.tsx` — the membership editor. A new
  `container` section (after hierarchy, before advanced) holds **Contained by** — `None` plus every
  candidate container, with a choice that would group an object inside itself or nest past eight
  levels present but disabled and carrying its reason as text and title — the selected container's
  **direct members** with a per-row remove, and the four ordering buttons. `ShellSlots` builds the
  props from the controller, so the panel is a view over the same commands rather than a second
  implementation.
- `web/src/engine/model/containment.ts` — `parentBlock(doc, id, groupId)` returns why a parent is
  refused (`'self' | 'cycle' | 'depth'`); the panel and the pure `candidateParents` use it, so the
  disabled option and the engine's refusal cannot drift apart.
- `web/src/engine/model/merge.ts` + `web/src/workspace/workspace.ts` — `contains` carried through the
  canvas and the document projection. The distinction that matters: `contains === undefined` means
  "this projection never knew about membership", so a partial canvas projection merged into an
  authored document does not wipe membership; an empty list means "known to have no members" and
  drops the attribute on save.
- `web/src/ui/app.css`, `web/src/ui/strings.ts` — the group boundary reads as a boundary (muted
  dashed stroke), the prospective parent and the enclosed set are accent-tinted, the armed canvas
  shows a crosshair, and every new control has a spelled-out label (no tag, no unlabelled icon).
- `docs/USER-GUIDE.md` — a *Containers and ordering* section and the context-menu paragraph, which
  now names the four ordering commands where they actually are.

### Tests added

- `web/src/ui/containerCommands.test.ts` *(new, 21 cases)* — the canvas paths, driven through real
  pointer events on a real SVG: a created object joins the boundary that encloses it and a partial
  overlap does not; the smallest enclosing boundary wins and an equal-area tie falls back to
  document order; a drag out of the boundary removes membership and a single undo restores geometry
  and membership together; a resize into the boundary adds it (driven through the north-west
  selection handle, i.e. the same `commitResize` path a person uses); membership set and removed
  from the panel, including the no-op that must not record history; a cycle is refused through
  `containmentCandidates`; each of the four ordering commands moves the visual order
  (`stackObjects`), `canOrder` is false at both extremes, and each command is one undo step; a
  drawn boundary claims the enclosed roots and is stacked below them in one step; a click keeps
  default placement and disarms; `Escape` disarms with no document change; a drag disarms and
  records the explicit size; delete prunes membership; paste claims only copied members; rename
  keeps membership.
- `web/src/ui/PropertiesPanel.test.tsx` — 5 cases for the new section: the option list with the
  disabled choice and its reason text/title, the change and remove callbacks, the member list, the
  four order buttons with their disabled states, and the member list staying out of a non-container
  selection.
- `e2e/container-membership.spec.ts` *(new, light and dark + one narrow viewport)* — real pointer and
  keyboard input only: `Escape` on the armed tool leaves three objects and no `group` in the text;
  drawing a rectangle produces the boundary, `contains a b` and `z -1` in the saved document, and a
  single undo removes geometry, membership and order together (redo restores them); Properties
  clears and restores **Contained by** and removes a direct member, each with one undo; dragging a
  member out and back re-derives membership; the context menu's Arrange group runs *Bring to front*
  and the document records `z 1` while the object layer paints it last; the same from the Properties
  button, with *Bring forward* disabled at the top; the quick-add key places a boundary with no
  pointer and does not arm the tool; an axe scan with `wcag2a`/`wcag2aa`/`wcag21aa` reports no
  violation; and at 480 px the container controls are reachable in the Properties drawer and fit it.
- `e2e/doc01-context-menu.spec.ts` — the old "no stacking command is advertised" guard is now a
  positive assertion: the Arrange group is exactly the documented alignment items plus the four
  ordering commands, the top level did not grow, and the user guide documents every label and
  **Contained by**. The guard was replaced, not deleted.
- `e2e/known-value-properties.spec.ts` — its section-order contract gains `container` between
  `hierarchy` and `advanced`, and now also asserts the membership and ordering controls are present
  for a plain object selection.

### Evidence actually run

```bash
$ npx vitest run web/src/engine/model web/src/ui/CanvasController.test.ts web/src/ui/PropertiesPanel.test.tsx
 Test Files  13 passed (13)
      Tests  251 passed (251)

$ npx vitest run web/src/ui/containerCommands.test.ts
 Test Files  1 passed (1)
      Tests  21 passed (21)

$ npm run check                  # tsc (both configs) + eslint: clean, exit 0
$ npm test
 Test Files  197 passed (197)
      Tests  2266 passed (2266)  # 2248 before this goal; coverage thresholds green
$ npm run build                  # ok
$ npx playwright test e2e/container-membership.spec.ts e2e/doc01-context-menu.spec.ts e2e/p0-regressions.spec.ts
  9 passed (8.1s)                # the goal's own scenarios + the two guards it touches
$ npx playwright test            # whole suite
  377 passed, 2 failed (2.3m)    # both failures were known-value-properties' section order,
                                 # which this goal extends on purpose (see Tests added)
$ npx playwright test e2e/known-value-properties.spec.ts
  4 passed (2.9s)
$ npx playwright test            # whole suite, after that one test update
  379 passed (2.3m)
$ bash scripts/check-docs.sh
 check-docs: OK — 9 docs, all links resolve, .pcd blocks valid
$ bash scripts/check-jargon.sh main
 OK — no opaque identifier-only references added since main

# the goal's recorded verify command, run as one chain after committing:
$ npx vitest run web/src/engine/model web/src/ui/CanvasController.test.ts web/src/ui/PropertiesPanel.test.tsx \
    && npm run check && npm test && npm run build \
    && npx playwright test e2e/container-membership.spec.ts e2e/doc01-context-menu.spec.ts e2e/p0-regressions.spec.ts \
    && bash scripts/check-docs.sh
 Test Files  13 passed (13) / Tests  251 passed (251)
    (tsc + eslint: clean)
 Test Files  197 passed (197) / Tests  2266 passed (2266)
    (build ok)
   9 passed (8.1s)               # container membership + DOC-01 + P0 regressions
 check-docs: OK — 9 docs, all links resolve, .pcd blocks valid
 exit 0
$ bash scripts/check-selfcontained.sh && bash scripts/check-repo-clean.sh
  both OK                        # no external origins in the bundle, no generated content
                                 # tracked, worktree clean
```

### Screenshot/vision review

Captures: `container-membership-{light,dark}.png`,
`container-membership-properties-{light,dark}.png`, `container-membership-narrow.png` and
`container-membership-narrow-canvas.png` (artifacts under `test-results/screenshots/`). No shell
chrome moved, so the curated set in `e2e/goldens/` is unchanged.

| Surface | Finding |
|---|---|
| Drawn boundary | Dashed muted outline with the name at its top-left, eight handles when selected, contents painted above it — the boundary is visibly behind what it holds in both themes |
| Membership editor | `CONTAINER` section: **Contained by** as a full-width select, **Direct members** as name + *Remove* rows, **Arrange** as four stacked buttons; the two impossible commands are visibly disabled at the bottom of the stack |
| Code view | The saved document agrees with the panel at every step (`contains …`, `size 480 160`, `z -1`), which is why the captures are taken with the code view open |
| Narrow drawer | At 480 px the same controls fit the Properties drawer; the capture is taken after scrolling the section into view and the spec asserts the button's bottom-right corner stays inside 480×900, so a clipped control fails the run rather than the review |
| Contrast | The section labels carry the same muted token as their neighbours; `pc-prospective-parent` reuses the accent, so nothing new was introduced to check |

Two pre-existing observations, recorded rather than fixed here: the Properties body scrolls under a
non-opaque header, so a scrolled panel can show a clipped row beneath the title; and every notice,
including "Undone: remove from container", uses the single notice style, which reads as an error.
Neither is caused by this goal.

### Decisions and trade-offs

- **A palette click on the group stencil arms, it does not place.** Clicking still cannot lose the
  ability to add a container, so the armed tool's click branch falls through to the default
  placement; only the drag is new. Palette drag-and-drop and the quick-add key were deliberately
  left alone, because two regression specs pin them and "press a key, get a shape" must not acquire
  a hidden mode.
- **Reconciliation is scoped to what the gesture touched.** Growing a boundary around an object will
  not adopt it until that object is itself moved or resized. The alternative — re-evaluating the
  document on every commit — would silently rewrite membership the author never touched, and would
  make one drag rewrite unrelated parts of the file.
- **Membership order is append-on-add.** Removing and re-adding a member moves it to the end of
  `contains`, which is why a capture taken after those steps reads `contains b a`. The list has no
  semantic order, the panel and the document show the same order, and the alternative (re-sorting on
  every edit) would churn lines the author did not change.
- **One entry point per command across both surfaces.** The context menu and the Properties buttons
  call the same `orderSelected` / `setContainedBy`, so the two surfaces cannot disagree; the specs
  exercise both.
- **The section is called *Arrange* in both places** even though the Properties group holds only the
  four ordering commands: the shared name is what makes the same four commands findable in both
  surfaces, and each button still names exactly what it does.

### Handoff

```text
Goal and scope: 11 — container drawing, membership editor, ordering commands
Completed behavior: the group stencil arms a boundary tool (drag draws the rectangle and claims
  every fully enclosed root, click keeps the default placement, Escape cancels with no document
  change); creating, moving or resizing an object or group shows the prospective parent during the
  gesture and commits geometry, the affected membership and the automatic stacking below contents as
  one undo step; Properties → Container sets and clears the retaining boundary (refused choices
  listed with their reason) and removes direct members; Bring to front / Bring forward / Send
  backward / Send to back run from the context menu's Arrange group and from Properties, act on the
  visual order as one contiguous block, and are one undo step each
Files/contracts changed: web/src/ui/CanvasController.ts (armed tool, draw mode, membership on commit,
  ordering), web/src/ui/canvasModel.ts (new), web/src/ui/CanvasMenu.tsx, web/src/ui/PropertiesPanel.tsx,
  web/src/ui/ShellSlots.tsx, web/src/ui/canvasCommands.ts (paste remap), web/src/ui/App.tsx
  (palette click arms the group tool), web/src/ui/app.css, web/src/ui/strings.ts,
  web/src/engine/model/containment.ts (parentBlock), web/src/engine/model/merge.ts (contains carried,
  absent means unknown), web/src/workspace/workspace.ts, web/src/ui/containerCommands.test.ts (new),
  web/src/ui/PropertiesPanel.test.tsx, e2e/container-membership.spec.ts (new),
  e2e/doc01-context-menu.spec.ts, e2e/known-value-properties.spec.ts, docs/USER-GUIDE.md,
  docs/FILE-FORMAT.md §3.4 status, docs/CHANGELOG.md, docs/milestones/UX-ADOPTION.md
Tests actually run: commands and output above — 2266 unit tests, the goal's 9 browser scenarios,
  and the whole 379-scenario browser suite green
Screenshot/vision evidence: light/dark canvas + Properties captures and both narrow captures
  reviewed; no shell chrome moved, so e2e/goldens/ is unchanged
Decisions and ADR/spec references: FILE-FORMAT §3 and §3.4 (membership, ordering, automatic
  stacking), plan §4 Goal 11 slices, UX contract §2.6 (keyboard-only placement and Arrange reachable
  as form controls), agents.md on no unverified claims, no weakened tests and no new dependencies
Remaining unchecked work: none in this goal
Known risks: resizing a boundary does not re-evaluate members it already holds (documented above);
  the group quick-add key is 8, its palette position, which is easy to mistake for 7 — the spec now
  says so; Playwright cannot click a container's interior through a locator because the outline has
  no painted fill, so the browser spec clicks world points the way a person does (adding
  pointer-events to the outline would make the DOM, not the canvas hit test, decide what a click
  selects)
Next goal and dependency status: Goal 12 (integrated acceptance, performance budgets, docs,
  archival) is unblocked; it should re-read the two pre-existing panel findings above before the
  docs pass
Worktree/branch state: feat/ux-adoption
```

## Goal 12 — Integrated acceptance, performance, documentation and archival

**Objective:** prove the combined experience rather than only its isolated parts, then close
every requirement with evidence.
**Completed:** 2026-12-04.

### Integrated scenarios

One spec walks the six scenarios the plan names, in the order a person meets them. Isolated
specs cannot catch what happens when two of them meet — a fold a second paste resets, an undo
step a trip through the home loses, a session playback steals.

`e2e/goal12-acceptance.spec.ts` — 7 scenarios (one per plan scenario; the storage scenario
runs twice, once for browser storage and once against the explicit local-server workspace):

1. **Journey.** Import a workspace archive → every card reaches a `data:image/svg+xml` preview
   → search narrows the grid → open → delete an object → Back → reopen: the saved document
   still holds the deletion *and* `Ctrl+Z` brings the object back, which a
   restore-from-snapshot return would fail.
2. **Resources by paste.** SVG (clipboard text), a transparent PNG (real clipboard write) and
   a JPEG (paste event, because Chromium's async clipboard can only *write* `image/png`) onto
   one selected object: three declarations, three folds whose summaries name media type and
   size, no payload text on screen, declarations after the layout section, normal copy equal
   to the canonical print of what it parses into, the PNG's alpha and the JPEG's `ffd8ff`
   header intact, and structure copy equal to `printStructure` with the icon references kept
   and no payloads.
3. **Resource removed by hand.** Caret at the `icon` header, select to end, delete: the object
   keeps its label, geometry and connectors, draws the dashed placeholder with a `?`, and both
   its `<title>` and accessible name say why; one undo restores the picture and the fold.
4. **Containers.** A drawn boundary claims the fully enclosed roots (`contains a b`, `z -1`),
   with undo/redo around it; an object dragged out leaves and its undo returns; **Contained by**
   cleared and restored from Properties; a direct member removed from the boundary; then all
   four ordering commands from the context menu's Arrange group, each one undo step and one
   redo, plus the same command from the Properties buttons.
5. **Emphasis.** One selection on an object with incoming, outgoing, parallel and
   bidirectional connectors: four emphasis containers (the unrelated connector excluded), four
   sparks on the connector that asks for four, the faster link's duration shorter, all travelling
   in one instant with no Play, static tokens under reduced motion (switched live), playback
   taking the connectors and handing them back, and a cleared selection leaving no layer.
6. **Storage.** Browser storage: the shell is installed, the network is cut, a reload boots the
   home from the cache, an edit survives a second offline reload. Local server: the same flow
   against `serve -local DIR`, with the edit asserted as bytes in `untitled.pcd` on disk and read
   back after a reload.

```
$ npx playwright test e2e/goal12-acceptance.spec.ts
  7 passed (9.0s)
```

### Performance budgets (uninstrumented)

The two workloads the plan names had no budget. Both live in
`web/src/engine/perf/ux.test.ts`, which `npm run test:perf` runs **without coverage
instrumentation** — measuring the instrumenter would tell us nothing about the app.
jsdom has no layout or paint, so these are DOM-cost upper bounds; the browser frame baseline
stays in `e2e/perf-baseline.spec.ts`.

```
$ npm run test:perf
 perf Goal12 preview-grid: 24 cards in 124.2 ms (5.2 ms/card, slowest 26.3 ms)
 perf Goal12 selection-emphasis: 60/300 connectors 26.1 ms (projection 0.1 / start 25.7 / cleanup 0.3)
 Test Files  3 passed (3) / Tests  10 passed (10)
```

Repeated runs vary by a few milliseconds (later runs measured 121.7 / 26.2 and 128.5 / 26.8);
the budgets are the assertion, not these numbers.

- **Preview grid** — 24 cards, each a full parse → layout → serialized SVG, budget 1200 ms for
  the grid (a per-card stall is what a reader feels while scrolling).
- **Dense selection emphasis** — a 300-object drawing with a hub carrying 60 incident
  connectors, budget 250 ms for the projection, one animation turn per connector and the
  cleanup; the test also asserts one emphasis container per connector while running and none
  after `stop()`.

### Full quality gate

```
$ npm run check
 tsc --noEmit && tsc -p tsconfig.sw.json --noEmit && eslint .   (clean, exit 0)
$ npm test
 Test Files  197 passed (197) / Tests  2266 passed (2266)        (coverage thresholds green)
$ npm run test:perf
 Test Files  3 passed (3) / Tests  10 passed (10)                (perf numbers above)
$ npm run corpus:check
 Test Files  1 passed (1) / Tests  43 passed (43)                (TS⇄Go parity)
$ npm run build
 build ok
$ npx playwright test
 386 passed (2.3m)                                               (379 before + these 7)
                                                       run 4× after the flake fixes: green each time
$ go test ./...
 ok cmd/panelcraft, internal/corpus, internal/ir, internal/pdl,
 ok internal/server, internal/storage                          (no failures)
$ go vet ./... && staticcheck ./...
 exit 0 / exit 0
$ gocyclo -over 15 cmd internal web && echo OK
 OK                                                             (no function over 15)
$ bash scripts/check-docs.sh
 check-docs: OK — 9 docs, all links resolve, .pcd blocks valid
$ bash scripts/check-selfcontained.sh
 check-selfcontained: OK — no external-origin resource loads in web/dist
$ bash scripts/check-repo-clean.sh --worktree
 repo-hygiene gate: OK (no generated content tracked, worktree clean)
$ git diff --check
 (no output, exit 0)
```

Coverage stayed at or above 80% on the core packages touched by this workstream; no complexity
exception was added, so no ADR or `// rationale:` marker was needed. Static and
direct-directory sessions still make no workspace API calls — the network-blocked and
`--worktree` cleanliness gates above are the enforcement, and the resources scenario adds a
document that draws entirely from its own bytes.

### Flakes the gate surfaced, and their causes

Running the full gate repeatedly instead of once exposed two intermittent browser failures
in existing specs. Both were reproduced, their causes were pinned, and both were fixed in
the tests that owned the wrong assumption — no retry, no skip, no relaxed assertion.

**`e2e/bug15-spark-beat-timeline.spec.ts` — "token inside canvas", ~1 failure in 3 full
runs, `Received: 888 / Expected: < 836`.** The number that varied was not the token: it was
the canvas (three docked panels make it 836 wide, so the token at the right-hand object is
at ~870 when the diagram is *not* fitted). The spec fits the diagram with `Home` on the
mini-map and then assumed it happened. It does not always: `openFlowSteps` docks Flow Steps
and Properties with a layout transition, `toBeVisible` answers while the canvas width is
still animating, and a fit computed in that window frames a canvas that is about to get
narrower — so the last object stays past the new right edge and the filmstrip blamed the
token 300 lines later. The fix waits for the canvas box to stop changing, presses `Home`,
and then *proves* the fit by asserting every object sits inside the canvas. Before: 1
failure in 2–3 runs of the two-spec pairing. After: 6 consecutive runs of that pairing green
(108 tests), and 4 consecutive full end-to-end runs green (386 passed each).

**The first hypothesis for that failure was wrong.** The step before the assertion cancels
the camera glide, and a glide cancelled before its commit timer fires *does* revert the
world to the previous framing, so the fixed `cameraMs + 80` sleep was replaced with a wait
for `.pc-world` to carry no animation. The failure then reproduced with identical numbers,
which is what ruled the framing out and pointed at the canvas box. The event-based wait
stays — a wall-clock sleep for a timer that can fire late is the wrong instrument — but it
is hardening, not the fix, and this log says so rather than crediting it.

**`e2e/goal12-acceptance.spec.ts` scenario 3** failed once, in the goal's first full run,
and did not reproduce afterwards: 70 isolated runs under a concurrent `npm test`, 225 runs
alongside the five clipboard/icon/emphasis/context-menu specs, and every later full run were
green. What the spec did have was a seed whose protection was deliberately off (`verify:
false`, because the seed helper compares the buffer and this buffer's payload is folded) and
a wait that could be satisfied *before* the keystrokes it was waiting for (`data-sync-state`
is `clean` in the moment before `Backspace` is processed). Both are fixed: the scenario now
proves the seeded document arrived by its parse (two objects, the ids the text names, nothing
left over from the document it replaced) before it edits anything, and it waits for the
document to lose the resource before it asserts the sync state. That does not explain the
single historical failure — nothing does, which is why this is written as an open risk below
rather than claimed as repaired — but a recurrence now fails at the exact precondition with a
message that names it.

### Screenshot and vision review

Captures land in `test-results/screenshots/` (artifacts): `goal12-scenario1-journey`,
`goal12-scenario2-resources`, `goal12-scenario3-broken-resource`, `goal12-scenario4-containers`,
`goal12-scenario5-emphasis`, `goal12-scenario6-offline`. No shell chrome moved in this goal, so
the curated set in `e2e/goldens/` is unchanged — nothing was refreshed with `UPDATE_GOLDENS=1`.

Reviewed against the style guide:

| Surface | Finding |
|---|---|
| Home grid after an import | Cards settle at their final size before the picture arrives, so the grid does not jump; every picture is inline and local |
| Folded resources | The summary line reads as a control (media type and size, then the fold affordance); three folds in a row still leave the object statements readable above |
| Broken resource | The placeholder is visibly a *placeholder* — dashed box, `?`, no invented icon — and the label keeps its weight, so the object still reads as the object |
| Container + Arrange | The boundary stays behind its contents in both themes; the Properties Arrange stack and the context Arrange group show the same four command names in the same order |
| Emphasis | Travel only: no dim, no badge, no camera move; with reduced motion the same selection shows a still token, which is legible against both canvases |
| Narrow and dark | The scenario 1/4 captures were taken at the default width; the narrow and dark surfaces for these controls were reviewed in Goals 5 and 11 and did not change here |

Two pre-existing findings carried forward from Goal 11 remain recorded and unfixed (the
Properties body scrolling under a non-opaque header, and every notice using the single
error-style presentation). Neither is caused by this workstream and both stay in the backlog
below rather than being silently dropped.

### Documentation and closeout

- `SPEC.md` §12.2 no longer lists the workstream as proposed work; it is shipped behavior and
  the normative rules live in FILE-FORMAT, STYLE-GUIDE and USER-GUIDE.
- `FILE-FORMAT.md` already carries the resource and containment/ordering sections from Goals
  1–3; no format change landed in this goal, so the corpus was not regenerated.
- `ARCHITECTURE.md` gained "One parent projection and one resource resolution", and
  `docs/architecture/modules.pcd` now shows `ui/diagrams`, `ui/selectionEmphasis` and
  `engine/preview` with their dependency arrows — validated by
  `panelcraft validate docs/architecture` (0 errors).
- `USER-GUIDE.md` already described the diagram browser, Containers and ordering, Icons and
  images, Copy structure and Search. Auditing it against the six scenarios found one surface it
  never described — what a broken icon looks like, which it now does under Icons and images.
- `CHANGELOG.md` was audited entry by entry against the shipped capabilities rather than
  assumed complete. Three user-facing capabilities had no entry at all (broken-resource
  rendering, image paste and import, resource folding with structure-only copy); they were
  written now, each linking the normative section it depends on. No entry was invented for this
  goal, because it changes no behavior.
- The completed plan and requirements/TODO moved to `docs/archive/`, with every link in SPEC,
  IMPLEMENTATION-PLAN and this log updated; the archived plan keeps the task breakdown and
  this log keeps the evidence. Both files were then rewritten to read as finished records
  rather than pending work: their status lines say archived, both goal tables say done, the
  phase and acceptance checkboxes are checked against this log, the requirements' "current
  state" survey is labelled as the state before the work, and the old resume point became a
  "where to look now". Every relative link inside `docs/archive/` was resolved against the new
  locations (`../milestones/…`, `../adr/…`, `ux-adoption-plan.md`), which the move had broken.

### Decisions and trade-offs

- **One spec for six scenarios rather than six new isolated ones.** The value is in the chain;
  each step already had a spec, and re-proving the details in a seventh place would have been
  duplication that drifts. The assertions therefore target the *joint* outcome (session
  history, folded-then-copied resources, ordering after membership edits) and point at the
  per-feature specs for the details.
- **A JPEG is pasted through a real `paste` event, not a real clipboard write.** Chromium's
  async clipboard refuses `image/jpeg` on write, so a browser test cannot put one there. The
  event carries a genuine `DataTransfer` with the fixture's bytes, so the app's handler, byte
  sniffing, fold, undo entry and rendering are the real ones — only the transport is simulated,
  and the spec says so at the call site.
- **Budgets are upper bounds in jsdom, not frame times.** The browser measures frames
  (`e2e/perf-baseline.spec.ts`); these two budgets catch a whole class of regression (a grid
  that renders per card on scroll, an emphasis that rebuilds the world per connector) without
  asserting a machine-specific number in CI.
- **The architecture seeds are not regenerated into `testdata/corpus/`.** Those copies are
  frozen M1 parity seeds; the live diagrams are validated directly. The README now says so,
  instead of implying the corpus mirrors today's files.

### Handoff

```text
Goal and scope: 12 — integrated acceptance, performance budgets, documentation, archival
Completed behavior: six integrated scenarios proven end to end (journey with intact editor
  history, three pasted resource kinds folded and trailing with exact copy and structure copy,
  hand-removed resource leaving a usable object with a reason and undo restoring it, nested
  containers with membership edits and all four ordering commands under undo/redo, one selection
  emphasising incoming/outgoing/parallel/bidirectional connectors with reduced motion and
  playback kept separate, and the same flow offline after reload in browser storage and against
  the local-server workspace); two new uninstrumented perf budgets (preview grid, dense selection
  emphasis); docs updated and the workstream archived
Files/contracts changed: e2e/goal12-acceptance.spec.ts (new), web/src/engine/perf/ux.test.ts
  (new), docs/milestones/UX-ADOPTION.md, docs/ARCHITECTURE.md, docs/architecture/modules.pcd,
  docs/architecture/README.md, docs/SPEC.md, docs/IMPLEMENTATION-PLAN.md, docs/CHANGELOG.md,
  docs/archive/ux-adoption-plan.md (moved), docs/archive/ux-adoption-requirements.md (moved)
Tests actually run: commands and output above — 2266 unit tests, 10 perf tests, 43 parity
  tests, 386 browser scenarios, Go test/vet/staticcheck/gocyclo clean, doc/self-contained/repo
  gates OK, git diff --check clean
Screenshot/vision evidence: six goal12 captures reviewed; no shell chrome moved, so e2e/goldens/
  unchanged
Decisions and ADR/spec references: plan §4 Goal 12, agents.md on recorded evidence and no
  weakened tests; no new dependency, so no new ADR
Remaining unchecked work: none in this goal; the two carried-forward panel findings and the
  membership limit on resizing a boundary are open backlog items, listed in the
  specification's open-work section (§12.2)
Known risks: the integrated spec depends on real clipboard permissions and a service worker
  install, so it is slower than a unit test and must keep running serially with the other
  service-worker specs; the JPEG paste transport is simulated (documented above); one
  scenario-3 failure in the goal's first full run was never explained (the preconditions it
  relied on are now proven, and a recurrence fails where it happened — see "Flakes the gate
  surfaced" above)
Next goal and dependency status: none — the workstream is closed; the specification's
  open-work section (§12.2) lists only genuinely open items, and the archive keeps the plan,
  the requirements and this evidence
Worktree/branch state: feat/ux-adoption
```

## Handoff template for Goals 1–12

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

<!-- SPDX-License-Identifier: GPL-3.0-only -->

# UX-ADOPTION — Diagram browser and canvas adoption

**Status:** in progress — Goal 0 complete, Goals 1–12 pending.
**Logged:** 2026-11-20
**Requirements:** [Diagram browser and canvas adoption UX](../UX-ADOPTION-UPDATE.md)
**Plan:** [Goal-ready implementation plan](../UX-ADOPTION-IMPLEMENTATION-PLAN.md)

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
| 5 | pending | Diagrams home, Back action, preserved editor session | — |
| 6 | pending | Resource resolution, raster drawing, broken-resource state | — |
| 7 | pending | Image ingest, picker import, selected-object paste | — |
| 8 | pending | Resource folding, parser-driven structure copy | — |
| 9 | pending | Behavior-preserving animation-channel isolation | — |
| 10 | pending | Selection-driven simultaneous connection emphasis | — |
| 11 | pending | Container gestures, membership editor, ordering commands | — |
| 12 | pending | Integrated acceptance, performance, docs, archival | — |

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
| Keyboard and focus | Home Tab/arrow/`Enter` contract, focus return to the originating card, no new global shortcuts, keyboard-only group placement, membership and Arrange reachable as form/menu controls | [UX contract §2.6](../UX-ADOPTION-UPDATE.md) |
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
| Broken resources | `web/src/engine/render/iconAssets.test.ts` — resolver categories | `e2e/resource-rendering.spec.ts` *(new)* — placeholder in canvas, picker, SVG/PNG export |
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
  adr/0006-document-scoped-icons.md (amendment), UX-ADOPTION-UPDATE.md (§2.6, Phase 0),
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

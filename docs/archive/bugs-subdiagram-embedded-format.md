<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: a sub-diagram travels inside the element that owns it (format half)

Source: `bugs.md`, item "A sub-diagram belongs to an element, not to a link" —
the format half. Landed on `feat/subdiagram-embedded-only`; the engine change is
`cf5f578` *Make a sub-diagram travel inside the element that owns it*, and the
merges are #16 (`1c4a801`) and #17 (`e67330a`).

The authoring command is written up in
[bugs-subdiagram-authoring.md](bugs-subdiagram-authoring.md). Two capabilities of
the original item are still open and remain a todo in `bugs.md`: presenting into
a sub-diagram, and authoring a flow inside one.

## Observed

There was no way to attach a sub-diagram to an element. Showing a deeper picture
meant a link to another diagram file, which lost the owner relationship and could
not be drilled into during a presentation.

## What the format accepts now

`drilldown embedded "<path>" { pcd 1.0 … }` is the **only** spelling, and **any
element** may own one. A bare `drilldown "<path>"` is `E122` with the syntax to
write instead. The child document travels inside its owner's block, so the file is
the whole story: no second path to keep in sync, no workspace file to lose.

Retired with the failures they described: `P212` (target file missing), `P214`
(the C4 level transition), `P215` (kind cannot decompose), `P216` (linked cycle),
`P222` (unreadable child). Kept, now reading one document tree: `P211`, `P213`,
`P217`–`P220`. Rationale and the alternatives considered:
[ADR 0010](../adr/0010-sub-diagram-is-embedded.md).

## Both engines moved together

TypeScript (`format/parser`, `printer`, `model/hierarchy`, `types`) and Go
(`internal/pdl`, `internal/ir`), IR version 17, corpus seeds rewritten, TS⇄Go
parity fixture and corpus goldens regenerated. Validation no longer reads another
file (`checkHierarchy(doc, file, out)`), so the workspace-wide claim audit and the
export planner (`keep linked` / `embed all`) are gone with the second form:
exporting `.pcd` writes the document on screen.

The Properties panel shows the one relation that exists — **Open … diagram** and
**Remove sub-diagram** — instead of a path picker and a convert warning.

## Tests and evidence

Recorded when the change landed: `npm run check`, `npx vitest run` (2338 tests),
`npm run test:perf`, `go vet`, `staticcheck`,
`gocyclo -over 15 cmd internal web`, `go test -count=1 -race -cover ./...`,
`bash scripts/check-docs.sh`, `bash scripts/check-jargon.sh main`, a full
`npm run e2e` (399 passed), and the rewritten `item16-c4-drilldown` and
`embedded-decomposition` browser journeys.

Not re-run in full for this write-up; what was observed directly instead:

- PR #16 CI green (`203` unit files, `3` perf files, `403` e2e passed) and merged.
- The `pages` deploy of `1c4a801` exposed one stale fixture still using the
  retired bare spelling; fixed and gated in PR #17, whose `pages` run reached
  **verdict PASS, assets 5/5 byte-identical, 13 hosted tests passed**.

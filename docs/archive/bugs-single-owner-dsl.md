<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed item: Flow steps duplicate connector definitions

Implementation commit: `88df703` (`Simplify PDL around single-owner semantics`).
This closure is committed separately, as requested by the bug workflow.

## Observed behavior and reproduction

A top-level connector already owned its endpoints, arrow type, label and style, but an
arrow-form flow message repeated the relation and could disagree with it. Anonymous
message references also fell back to endpoint pairs, making parallel connectors
ambiguous. The surrounding grammar had five more competing owners: top-level direction
metadata alongside automatic layout, top-level style overrides alongside inline styles,
a dashed boolean alongside line texture, a link-block label alongside the header label,
and separate single-line and multiline flow-note fields.

The coordinated browser run initially found **9 failures in 302 scenarios**. Five were
stale fixtures that still used link-block labels. Two showed a real texture bug: choosing
Solid left `line dashed` in PDL because a stale flattened dashed flag took precedence.
Two showed a real identity bug: materialising Default and immediately adding a shape
emptied the custom flow and printed the connector anonymously again.

Focused regressions reproduced both production defects before their fixes:

- `npx vitest run web/src/workspace/workspace.test.ts
  web/src/ui/flows/flowSession.test.ts --coverage.enabled=false --reporter=dot` —
  **2 failed, 50 passed**. The stale dashed flag printed `dashed` instead of `solid`,
  and flow materialisation published no explicit `#0` → `L1` identity operation.
- `npm run e2e -- --reporter=line` also exposed an override-loss race in the new
  stable-id scenario. A selection emission after silent id adoption was misclassified
  as a drawing edit and later restored an older flow. The fix registers the adopted
  canvas projection as the expected flow-operation echo; it does not weaken the sync
  machine's genuine canvas-edit contract or infer identity from endpoints.

## Implemented contract

ADR `docs/adr/0009-single-owner-dsl.md` records the coordinated breaking-change decision.
IR schema 14 and both language implementations now enforce these rules without legacy
aliases:

1. **Messages are references.** Grammar is `RefId [":" QuotedLabel] ["flip"]` plus the
   existing independent step metadata. The IR stores `linkRef`, optional `label` and
   optional `flip`, never message-owned endpoints. Missing overrides inherit the current
   connector label; flipped playback and exports reverse the resolved endpoints.
2. **Connector ids are durable data.** Materialising a custom flow allocates unused
   positive `L<n>` ids without renumbering existing ids. Temporary `#<index>` references
   exist only in the unpersisted Default projection. Explicit transient operations carry
   materialised ids into the live canvas before a subsequent drawing edit. Structured
   rename updates every nested reference and delete prunes them in the same undoable
   operation. Authored PDL has no endpoint-pair or positional identity fallback.
3. **Automatic layout owns direction.** `layout auto <LR|TB|RL|BT>` is the sole source;
   top-level `direction` and `Doc.direction` are gone. Mermaid export uses `flowchart LR`
   when no explicit automatic direction exists.
4. **Styles are inline.** Object and link blocks own their style properties; top-level
   `style <target>` statements and `Doc.styles` are rejected/removed.
5. **Line texture has one value.** `line dashed|solid|dotted` replaces bare `dashed` and
   the persisted boolean. The connector inspector exposes only the texture picker; the
   redundant Dashed checkbox is gone. Canonical `line` wins over a stale renderer-only
   flattened dashed flag.
6. **Link labels live in the header.** `: "label"` is the sole location; a block `label`
   is rejected.
7. **Flow notes have one value.** `Flow.description` stores the complete note, with block
   lines joined by `\n`; `descriptionLines` is gone. Markdown export still parses and
   serialises through the safe Markdown path, so raw HTML stays escaped and unsafe URLs
   are not emitted.

TypeScript and Go parsers, printers, IR codecs, semantic validation, flow planning,
inspectors, workspace merge/history, Mermaid converters, examples and the shared corpus
were changed together. Corpus and exporter fixtures were regenerated through their
sanctioned update commands, not hand-edited.

## Green evidence

The final implementation commit contains these actual results:

- `node scripts/corpus-accept.mjs` — **3 files, 113 tests passed**; TypeScript/Go parity
  fixtures regenerated successfully.
- `npm run check` — TypeScript, service-worker TypeScript and ESLint exited 0.
- `npm test -- --reporter=dot` — **173 files, 1,876 tests passed**. V8 reported 87.06%
  statements, 79.03% branches, 84.49% functions and 89.91% lines; configured core-package
  thresholds passed. Performance files remain excluded from instrumentation.
- `npm run test:perf -- --reporter=dot` — **2 files, 8 tests passed**, uninstrumented.
- `npm run build` — production bundle completed before browser verification.
- `npm run e2e -- --reporter=line` — **302 Chromium tests passed**, including stable id
  allocation beside an existing `L1`, source-edited overrides, undo/redo, immediate
  drawing after materialisation, reload persistence, connector texture changes,
  presentation, accessibility and offline scenarios.
- `go test -count=1 ./...` — all Go packages passed.
- `go test -count=1 -race -cover ./...` — all Go packages passed with the race detector.
  Reported coverage: `internal/ir` 84.0%, `internal/pdl` 75.7%, `internal/server` 84.7%,
  `internal/storage` 81.8%, and `cmd/panelcraft` 70.4%.
- `go vet ./...` — exited 0 with no findings.
- `staticcheck ./...` — exited 0 with no findings.
- `gocyclo -over 15 cmd internal web` — exited 0; no function exceeded the CI limit.
- `bash scripts/check-docs.sh` — nine required docs, all links resolve, every PDL fence
  parses.
- `bash scripts/check-selfcontained.sh` — no external-origin resource loads in `web/dist`.
- `bash scripts/check-jargon.sh c6008be` — no opaque identifier-only references added.
- `git diff --check` — no whitespace errors.

## Screenshot and interaction review

Reviewed the actual light/dark captures under `test-results/screenshots/` against the
style-guide checklist and the Occam's Razor and Cognitive Load lenses:

- `single-owner-dsl-light.png` and `single-owner-dsl-dark.png` show one Connector picker,
  the source-edited override, matching reference-only PDL, visible selection and readable
  properties in both themes.
- `cx04-pickers-default-light.png` and `cx04-pickers-default-dark.png` show one Line
  texture group with Solid selected and no competing Dashed checkbox.
- `cx04-style-gallery-light.png` and `cx04-style-gallery-dark.png` show the selected
  Dashed texture, canonical `line dashed` source, consistent control outlines and theme
  parity.

Panel alignment, 4 px spacing, typography, selection/focus treatment, contrast and owned
inline assets remain consistent with the existing shell. The browser scenarios also
exercise keyboard undo/redo, reduced motion, narrow layouts and reload. No remaining
visual defect was found. The separate drawing-style item in `bugs.md` is unchanged and
is not part of this closure.

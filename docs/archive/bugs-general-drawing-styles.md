<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: General properties expose extensible drawing styles

Source: `bugs.md`, “General properties expose extensible drawing styles”.

## Report and reproduction

With no object, connector or flow step selected, Properties showed only “Select an
object or link to edit its properties.” There was no General section or Rendering
menu. The application had one precise technical treatment, no alternative Cartoon
treatment, and no user-facing registry for additional drawing styles. Existing color
themes and object/link overrides did not provide a diagram-wide rendering choice.

The browser regression was run against the unfixed build:

```
npx playwright test e2e/bugs-general-properties.spec.ts --reporter=line
```

Both light and dark cases failed while waiting for `section-general` (**2 failed**).
Opening Properties did not write a `drawingStyle` declaration. The original captures
were `test-results/general-properties/before/general-panel-{light,dark}.png`.

## Required behavior and fix plan

The accepted plan required all of the following, rather than only a visible select:

1. Add an optional top-level `drawingStyle <id>` declaration and corresponding
   document field without changing files that omit it. Technical remains the precise
   default; opening Properties must not insert `drawingStyle technical`.
2. Add built-in Technical and deterministic Cartoon definitions behind one renderer
   port. Cartoon must treat shapes, connectors, markers and label backgrounds while
   preserving model geometry, text layout, selection and hit testing.
3. Define a bounded, versioned, declarative JSON package format and a persistent
   browser-local application registry. Uploads must be transactional, data-only and
   separate from diagram source and workspace ZIP files.
4. Put General → Rendering in the empty-selection Properties panel, with native
   keyboard-accessible selection, previews and upload feedback. Object, link and flow
   inspectors retain precedence; deselection restores General. Style edits use the
   normal undoable document writer.
5. Preserve an unavailable custom id in source and label the browser's Technical
   fallback. Resolve the same style for canvas, presentation, SVG and PNG. CLI custom
   rendering requires an explicitly supplied matching package and otherwise fails
   actionably.
6. Land both TypeScript and Go format changes, serializers, documentation and
   regenerated corpus fixtures atomically. Add parser, renderer, adversarial upload,
   browser journey and real Chrome CLI regressions.
7. Run static, unit, coverage, performance, Go, documentation, self-containment and
   browser gates separately; review Technical and Cartoon captures in light and dark
   themes before closing the item.

No new dependency or runtime asset was introduced, so no dependency decision record
was required.

## Implementation

### Format and registry

IR schema 15 adds optional `Doc.drawingStyle` / `Doc.DrawingStyle`. Both parsers accept
one ordinary identifier, retain the first duplicate with the existing duplicate-key
warning, and both printers emit the declaration after `theme`. An absent declaration
remains absent. Mermaid export records the drawing style as a dropped feature rather
than silently claiming to preserve it.

`docs/DRAWING-STYLES.md` is the normative package and resolution contract. JSON schema
version 1 contains an id, name, optional description and complete shape, connector,
marker and label primitive records. Validation rejects unknown or executable fields,
non-plain objects, invalid ranges, unsafe markup or URLs, duplicate ids, excessive
text and oversized packages. A package is limited to 64 KiB and the browser registry
to 32 custom styles. The origin-local registry persists under
`panelcraft.drawing-styles.v1`; workspace archives do not include it.

### Rendering and UI

Technical returns the original vector specification. Other styles project vector
primitives to deterministic paths using identity-derived seeds, never global random
state. Relative and absolute path commands retain source-coordinate state, connector
endpoints and arc parameters. A second outline pass is unfilled and transparent to
pointer events; the original route remains available as route geometry.

The scene renderer rebuilds glyphs, marker definitions, routes and label backgrounds
when the resolved style changes. The live canvas, presentation and standalone exports
therefore use the same treatment without changing scene or interaction geometry.

General properties provide Automatic (Technical), both built-ins, installed custom
styles and a disabled unavailable-id choice. The local SVG preview and explanatory
text reflect the resolved treatment. Choosing a style clones the active document and
commits through the existing document history. Upload success is committed to local
storage before registry state changes; failure leaves the registry and document
untouched. The file input clears after each selection so the same path can be retried.

### CLI

`panelcraft render … --style-package style.json` loads the same JSON schema. The
package id must match the document's custom drawing-style id. Built-ins need no
package. A missing, mismatched or invalid custom package stops rendering with an
actionable error instead of silently producing Technical output.

## Validation evidence

All commands below were run after the final implementation unless explicitly marked
as the original reproduction.

- `node scripts/corpus-accept.mjs` — passed; corpus generation ran **35 tests** and
  Mermaid export generation ran **81 tests**. The custom drawing-style corpus and IR
  schema 15 fixtures were regenerated. Generation phases are sequential, so a new
  seed has canonical source before export enumeration.
- `npm run check` — TypeScript, service-worker TypeScript and ESLint passed, including
  complexity and function-length gates. An intermediate formatting-only cleanup
  exceeded the App function-length limit and was reverted before this passing run.
- `npm test` — **176 files, 1,907 tests passed**, with coverage enabled and thresholds
  green. This includes format parity, deterministic path generation, relative/curved/
  arc endpoint preservation, package validation and Technical/Cartoon scene switching.
- `npm run test:perf` — **8 tests passed**, including the 2,000-object rendering
  budget. Drawing styles do not regress the default Technical performance path.
- `go test ./cmd/panelcraft -run TestRenderChromeDrawingStylePackage -count=1` —
  passed. Real Chrome rendering verified built-in Cartoon, a matching custom package
  and the missing-package failure.
- `go vet ./...` — passed with no diagnostics.
- `staticcheck ./...` — passed with no diagnostics.
- `gocyclo -over 15 cmd internal web` — passed with no diagnostics.
- `go test -count=1 -race -cover ./...` — all packages passed with the race detector
  and coverage enabled.
- `npm run build` — production bundle completed successfully before browser testing.
- `npm run e2e` — **313 tests passed**. The drawing-style journeys cover undo,
  canvas/presentation/SVG/PNG parity, dark mode, inspector handoff, upload and reload,
  invalid-upload rollback and missing-style source preservation.
- `bash scripts/check-docs.sh` — **OK — 9 docs**, links resolve and PDL fences parse.
- `bash scripts/check-selfcontained.sh` — **OK**, no external-origin resource loads in
  the production bundle.
- `bash scripts/check-jargon.sh HEAD` — passed; added references explain their meaning.
- `git diff --check` — passed.

### Screenshot and interaction review

Reviewed after the final build and full browser run:

- `test-results/screenshots/general-properties-reproduction-light.png`
- `test-results/screenshots/general-properties-reproduction-dark.png`
- `test-results/screenshots/drawing-style-cartoon-light.png`
- `test-results/screenshots/drawing-style-cartoon-dark.png`

The General section, native Rendering control, preview, description and upload action
are visible in both themes. Cartoon has a settled deterministic outline treatment;
labels, connector endpoints and inspector ownership remain intact. Panel alignment,
4 px spacing, readable text, token-based theme parity, empty-state copy and the lack
of external assets pass `docs/STYLE-GUIDE.md`. Reduced motion is used by the browser
journeys and drawing styles introduce no animation. Native controls supply keyboard
operation and focus behavior; warnings and upload results have alert/status roles.
The Laws of UX review found no remaining concrete defect.

## Residual behavior

Custom definitions are intentionally application/origin-local, not workspace files.
Sharing a diagram that uses a custom style also means sharing its JSON package. A
browser without that package retains the id and shows the labelled Technical
fallback; the CLI requires `--style-package`. These are explicit portability and
privacy boundaries, not silent substitutions.

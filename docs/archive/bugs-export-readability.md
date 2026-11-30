<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: SVG and PNG exports were wrong and unreadable

**Completed:** 2026-11-30

**Source:** `bugs.md`, “SVG and PNG exports are wrong and unreadable”.

**Regressions:** `web/src/workspace/io.test.ts`, `web/src/cliRender.test.ts`,
`cmd/panelcraft/render_test.go`, and `e2e/bugs-export-readability.spec.ts`.

## Reported behavior and reproduction

The report did not name a particular exporter, so every SVG/PNG drawing export
entry point was exercised before implementation:

- the application menu's current-diagram SVG and PNG downloads;
- the flow closing card's SVG download; and
- `panelcraft render` with SVG and PNG outputs in light and dark themes.

The representative source contains a project icon, a built-in database glyph,
three connector labels, a curved connector, arrow markers and a presentation
flow. It is retained with the run artifacts as
`test-results/export-bug/before/source.pcd`.

`node test-results/export-bug/reproduce.mjs` drove the real browser download
controls, saved the downloaded bytes, reopened each SVG as a separate document,
and captured the source canvas and rendered export. The terminal report and
files under `test-results/export-bug/before/` showed:

- Browser SVG had percentage dimensions, no view box and no embedded style.
  Outside the app, shapes, labels, arrows and label backgrounds computed to
  black; routes had no stroke, the canvas was transparent, and text fell back to
  Times. Browser PNG used that same source, producing black shape interiors and
  a transparent background instead of the reviewed canvas.
- The closing-card SVG failed identically through its separate UI entry point.
- CLI SVG/PNG retained geometry, but dark connector-label text was light on a
  white/near-white label rectangle. Standalone CLI SVG also used Times while
  the CLI PNG used the application's local system font stack.

The CLI before/after binaries and terminal output were retained beside the
artifacts. For example, the before binary was run as:

```sh
test-results/export-bug/panelcraft-before render \
  test-results/export-bug/before/source.pcd \
  --out test-results/export-bug/before/cli-review-dark.png \
  --width 1200 --theme dark
```

The equivalent SVG, light-theme and fixed-binary commands produced the other
comparison files described below.

## Regression-first record (RED)

- `npx vitest run web/src/workspace/io.test.ts web/src/cliRender.test.ts
  --reporter=verbose` against the unfixed serializer → **2 failed, 24 passed**.
  The browser export retained `width="100%"` instead of an intrinsic viewport,
  and the CLI export omitted `--pc-panel-bg`.
- `npm run e2e -- e2e/bugs-export-readability.spec.ts --reporter=line` against
  the unfixed built app → **3 failed**. The decoded light shape pixel was
  `[0,0,0,255]` instead of `[245,246,248,255]`; dark was also black instead of
  `[30,33,38,255]`. The closing-card export had no source canvas styles.
- `go test ./cmd/panelcraft -run TestRenderChromeSVGAndPNG -count=1 -v` against
  the unfixed embedded renderer → both SVG and PNG subtests **failed**. SVG
  lacked the dark label-background token and local font; the decoded dark PNG
  contained **1,073 near-white pixels** from unreadable connector-label boxes.

The initial PNG oracle looked only for pure white. Direct decoding showed that
Chromium encoded the observed light rectangle as RGB 236, so the assertion was
corrected to the actual near-white failure before implementation; it was not
weakened to make a run pass.

## Fix

`exportSvg` now clones the live canvas into a genuinely standalone document:

- numeric intrinsic width and height plus a matching view box preserve the
  reviewed viewport without depending on the app's percentage layout;
- bundled canvas drawing rules are embedded locally, while editor-only grid
  rules and geometry remain excluded;
- the computed light/dark drawing palette, including connector-label backgrounds
  and spark colors, is frozen on the SVG root;
- the existing local system font stack is explicit, so standalone SVG and PNG
  use the same typography as the canvas; and
- sanitization still runs after serialization. The live SVG is never mutated.

Browser PNG already rasterized `exportSvg`, so it receives the same correction.
The CLI now uses the shared palette/font helper for its live screenshot and the
shared standalone serializer for SVG instead of maintaining a second incomplete
implementation. No runtime dependency, remote asset, document grammar, route
geometry or Go production code changed.

## Verification (GREEN)

- Focused TypeScript regressions → **26 passed**.
- Focused real browser exports → **3 passed**; SVG content, decoded PNG pixels,
  geometry, icons, markers, fonts and theme colors were inspected by the tests.
- Focused CLI SVG/decoded-PNG integration → **2 subtests passed**.
- Fresh `npm run build` → exit 0 before the browser runs.
- Full `npm test -- --reporter=dot` → **173 files, 1,879 tests passed**.
  Coverage thresholds passed; aggregate coverage was 87.05% statements, 79.02%
  branches, 84.53% functions and 89.90% lines. The repeated Node local-storage
  experimental warnings were non-fatal.
- Full `npm run e2e -- --reporter=line` → **307 passed** in 2.0 minutes.
- `npm run test:perf -- --reporter=dot` → **8 passed**.
- `npm run check` → both TypeScript configurations and ESLint passed.
- `go vet ./...`, `staticcheck ./...`, and
  `gocyclo -over 15 cmd internal web` were run separately and exited 0 with no
  findings. The new PNG assertions were extracted into a test helper after the
  first complexity run identified the enlarged integration test; the focused
  decoded-image regression still passed before rerunning the gate.
- `go test -count=1 -race -cover ./...` → all packages passed. Coverage included
  70.4% for the CLI package, 84.0% for the Go IR package, 75.7% for the PDL
  package, 84.7% for the server package and 81.8% for storage.
- `bash scripts/check-docs.sh` → **OK**, 9 documentation files, links and PDL
  fences valid. `bash scripts/check-selfcontained.sh` → **OK**, no
  external-origin resource loads.

## Artifact and vision review

Actual exported bytes, not only screenshots of the app, were opened and reviewed.
The retained comparison set is under `test-results/export-bug/`:

- `before/browser-{light,dark}.{svg,png}` and `before/browser-flow.svg`;
- `after/browser-{light,dark}.{svg,png}`;
- source-canvas and standalone-SVG captures
  `after/browser-{light,dark}-{canvas,svg-render}.png`;
- `after/browser-flow.svg` with `browser-flow-{canvas,svg-render}.png`; and
- matched CLI before/after SVG, PNG and standalone-SVG captures for both themes,
  including `before/cli-review-dark*` and `after/cli-dark*`.

The browser SVG was reviewed at its natural 1002×815 viewport and the decoded
browser PNG at its exported 2004×1630 size. CLI SVG and decoded PNG were reviewed
at 1200×675. The review used the Laws of UX workflow and the alignment, contrast,
spacing, settled-state, theme-parity and self-containment checks in
`docs/STYLE-GUIDE.md`.

Outcome: **pass**. Source and exported geometry agree, including the curved route
and arrowheads. Labels use the source system font and have readable backing boxes
in both themes. Project and built-in icons survive, light/dark palettes match the
source, PNG backgrounds are opaque, and no editor grid or minimap leaks into the
files. CLI SVG and PNG now agree visually. No open export-specific visual defect
was found in the reviewed artifacts.

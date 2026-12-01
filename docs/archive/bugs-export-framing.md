<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: PNG and SVG exports frame the complete drawing

Source: `bugs.md`, “PNG and SVG exports clip the drawing and follow the camera”.

## Report and reproduction

Downloaded PNG and SVG files used the editor camera and its viewport. Panning or
zooming could therefore put objects, routes and labels outside the downloaded image.
The required behavior was a complete, centered drawing with clear output boundaries,
independent of camera state.

The unfixed application was driven through its real menu exports with
`node test-results/reproduce-export-framing.mjs`. The canvas camera was
`translate(-812.8769011489479 -604.1734506339758) scale(1.6245047927124707)` in a
1002 × 815 viewport. All three objects were outside that camera; the downloaded PNG
was blank. Evidence is in `test-results/export-framing/before/` and its
`evidence.json`.

Two regressions then failed before implementation:

- `npx vitest run web/src/workspace/io.test.ts` — the new framing test received the
  old `viewBox="0 0 640 400"` and different camera transforms in the two exports.
- `npx playwright test e2e/bugs-export-framing.spec.ts` — both light and dark cases
  failed because moving the camera changed the downloaded SVG (**2 failed**).

## Fix plan and test approach

1. Reproduce camera-dependent clipping and retain actual SVG, PNG and geometry
   evidence.
2. Add unit and browser regressions covering multiple cameras, complete drawing
   bounds, centering, SVG geometry and decoded PNG edge pixels in both themes.
3. Make the smallest shared serializer change: measure diagram content, remove the
   camera from the exported clone and fit that content with symmetric padding.
4. Preserve export dimensions, theme colors, standalone styles and the live editor
   camera. Update any existing test that assumed exported pixels used camera
   coordinates, without weakening its color or readability checks.
5. Review real output files and the interactive shell/filmstrip evidence, then run the
   complete web, browser, documentation and separate Go quality gates.

## Implementation

`web/src/workspace/io.ts` measures the object, connector and label layers in diagram
coordinates. The grid and interaction overlay are not content and are excluded. The
layer boxes are measured before cloning because Chromium reports zero boxes for
detached SVG elements.

For non-empty content, the exported root receives the union of those boxes plus 32
units of padding on every side. `preserveAspectRatio="xMidYMid meet"` centers the
complete content inside the existing intrinsic output dimensions without an
interactive zoom clamp. The exported world transform is removed, while the source
canvas and its camera remain untouched. SVG sanitizer and standalone style behavior
are unchanged.

PNG export passes the live SVG into the same serializer, which makes its own clone
after measurement. SVG and PNG therefore share framing and dimensions rather than
maintaining separate camera logic.

The new unit regression proves byte-identical SVG at two cameras and verifies the
combined layer bounds, padding, centered aspect ratio and non-mutating behavior. The
browser journeys require byte-identical SVG and PNG before and after camera movement,
verify all painted layers against the standalone SVG viewport, check centering, and
scan decoded PNG pixels to ensure content is neither blank nor clipped at an edge.

The pre-existing export-readability journey initially failed because it sampled the
PNG at old canvas-camera coordinates. It now locates the shape in the exported SVG and
maps those coordinates into the PNG. Its original source-canvas color comparison,
standalone style checks and opaque-background assertion remain intact.

## Validation evidence

All commands below ran after the final implementation unless identified above as the
original failing reproduction.

- `npx vitest run web/src/workspace/io.test.ts` — **22 tests passed**.
- `npx playwright test e2e/bugs-export-framing.spec.ts` — **2 tests passed** in light
  and dark themes.
- `npx playwright test e2e/bugs-export-readability.spec.ts e2e/bugs-export-framing.spec.ts`
  — **5 tests passed**, including standalone flow SVG export.
- `npm run check` — TypeScript, service-worker TypeScript and ESLint passed.
- `npm test` — **176 files, 1,908 tests passed**; coverage enabled and thresholds green.
- `npm run test:perf` — **8 tests passed**, including the 2,000-object rendering budget.
- `npm run build` — production bundle completed successfully before the full browser run.
- `npm run e2e` — **315 tests passed** against the fresh production build.
- `go vet ./...` — passed with no diagnostics.
- `staticcheck ./...` — passed with no diagnostics.
- `gocyclo -over 15 cmd internal web` — passed with no diagnostics.
- `go test -count=1 -race -cover ./...` — all packages passed with the race detector
  and coverage enabled.
- `bash scripts/check-docs.sh` — **OK**, documentation links resolve and PDL fences parse.
- `bash scripts/check-selfcontained.sh` — **OK**, no external-origin resource loads.
- `git diff --check` — passed.

## Screenshot and interaction review

Reviewed actual downloads and standalone renders:

- `test-results/export-framing/after/camera.png` — the originally blank reproduction
  now contains all three objects, both routes and both labels with clear margins.
- `test-results/export-framing/e2e/export-framing-{light,dark}.png`
- `test-results/export-framing/e2e/export-framing-{light,dark}-svg.png`
- `test-results/export-bug/after/browser-{light,dark}.png`

The tall and wide fixtures are centered within their intrinsic export viewports.
Objects, arrowheads, route labels and curved routes remain fully visible; light and
dark colors retain readable contrast. The terminal reproduction and two-camera
browser filmstrip were inspected, not inferred from test names. The style-guide and
Laws of UX review found no concrete remaining defect. Browser screenshots can include
unused space beside an intrinsically sized SVG; centering was assessed against the
SVG viewport itself, as also asserted by the geometry regressions.

<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: containing entities no longer distort connector routes

Source: `bugs.md`, “Connector takes a long detour and crosses entities”.
The preceding export-framing item is separately closed in
[bugs-export-framing.md](bugs-export-framing.md).

## Report and reproduction

The supplied document is:

```pcd
pcd 1.0

person o1 "Person 1"
system_ext o2 "" {
  icon server
  size 400 256
}
system o3 "System 1"
system o5 "System 2"

o1 -> o3 as l4
o3 -> o5 as l6

position o1 (96, 64)
position o2 (32, 184)
position o3 (76, 235.5)
```

The report included `/Users/muaddib/Library/Caches/goa/images/goa-image-3053258384.png`.
The route from System 1 ran below System 2 and then travelled upward through the
target to its top port. It was a long reversal, not a readable connection between
the two visible boundaries.

The text and capture encode two distinct geometries, so both were retained:

- The exact text has no `position o5`; the document-to-canvas projection assigns
  its fourth grid slot at `(610,40)`. Before the fix, the browser committed
  `(236,265.5) → (444,265.5) → (444,70) → (610,70)`, displacing the middle
  channel to the containing system's right edge. The actual browser reproduction
  is `test-results/connector-routing/before-dark.png`.
- The supplied 2× capture measures System 2 at `(173,336)`. That geometry routed
  `(156,295.5) → (156,452) → (253,452) → (253,336)`: length 369.5, an upward
  approach through the target, matching the supplied screenshot.

The large external-system rectangle `o2` contains System 1 in the exact document
and contains both systems in the captured geometry. No route can completely avoid
an obstacle that contains an endpoint. The achievable contract is therefore the
shortest minimum-conflict route: only the unavoidable `o2` overlap may remain;
source, target, person and avoidable connector conflicts must stay clear.
Diagnostics still use the original input and continue to report that unavoidable
`o2` crossing.

## Fix plan and RED evidence

1. Reproduce the exact document in the production editor, record its object
   positions, route paths, warnings and dark capture, then reconstruct the
   captured System 2 position from the known 2× world transform.
2. Add geometry regressions for both forms. Assert exact visible-boundary ports,
   arrow direction, Manhattan length, no avoidable entity crossing, the unchanged
   neighboring connector, and an intervening-obstacle control.
3. Exclude only endpoint-containing obstacles from automatic path optimization.
   Do not change authored waypoints, explicit perimeter anchors, source text or
   residual-crossing diagnosis.
4. Verify canvas, standalone SVG, decoded PNG, presentation and interactive
   launcher/transport/exit behavior in light and dark themes, then run all web and
   separate Go gates.

The new focused tests failed before implementation:

```text
npx vitest run web/src/engine/render/routeAvoidance.test.ts --coverage.enabled=false
2 failed | 9 passed
captured geometry: expected length 137.5, received 369.5
exact document: expected middle x=423, received x=444
```

The first full browser run then found a regression in the pre-existing completely
blocked-field fallback: 317 tests passed, but both `cx02-overlap` cases received a
six-point connector detour instead of the documented direct minimum-conflict path.
The existing unit fallback was strengthened from checking only its endpoints to
checking its complete direct polyline; that failed as well. A containing-only
automatic field now retains the direct fallback rather than inventing a connector
detour that still crosses the same field. The focused fallback and new routing
regressions then passed 12/12, and the two affected browser suites passed 6/6.

## Implementation and resulting geometry

`web/src/engine/render/router.ts` adds an inclusive rectangle-containment check.
Automatic routing removes obstacles that fully contain either endpoint from the
routing copy, because those obstacles cannot be cleared and must not move an
otherwise direct channel or select a longer route. All non-containing obstacles
and normal connector avoidance remain in force. Explicit anchors keep their exact
endpoints and outward approach contracts.

When no non-containing obstacle remains, automatic routing keeps the direct
minimum-conflict fallback instead of rerunning connector avoidance inside an
unavoidable containing-only field. This preserves the existing blocked-field
behavior found by the full suite. The original, unfiltered input remains the input
to `crossingEntities`, so this optimization does not hide residual warnings.

Resulting routes:

- Captured geometry: `(156,295.5) → (156,315.75) → (253,315.75) → (253,336)`.
  Its length is **137.5**, exactly `|253−156| + |336−295.5|`, the Manhattan lower
  bound between the ports. It starts at System 1's bottom center, ends at System
  2's top center, and its final tangent is `(0,1)`. Only `o2` remains in
  `crossingEntities`; neither endpoint nor the person is crossed.
- Exact document: `(236,265.5) → (423,265.5) → (423,70) → (610,70)`. Its length
  is **569.5**, exactly `|610−236| + |70−265.5|`. It enters System 2's left port
  horizontally with final tangent `(1,0)` and leaves System 1's right port
  horizontally.
- Neighbor `l4` remains `(156,136) → (156,235.5)` in every canvas, export and
  presentation assertion.
- A separate control proves that adding the containing system does not suppress
  avoidance of a second, intervening blocker.

No format, parser, IR, persistence or Go routing code changed.

## Validation evidence

All commands in this section ran after the final production change unless a RED
result is explicitly identified above.

- `npx vitest run web/src/engine/render/routeAvoidance.test.ts --coverage.enabled=false`
  — **12 tests passed**, including the strengthened blocked-field fallback.
- `npx vitest run web/src/engine/render web/src/ui/CanvasController.routeGeometry.test.ts --coverage.enabled=false`
  — **28 files, 341 tests passed** during the focused routing pass.
- `npx playwright test e2e/cx02-overlap.spec.ts e2e/bugs-connector-routing.spec.ts`
  — **6 tests passed** after the blocked-field correction.
- `npm run check` — TypeScript, service-worker TypeScript and ESLint passed.
- `npm test` — **176 files, 1,911 tests passed**; coverage thresholds passed.
  `router.ts` reached 95.81% statements, 93.09% branches and 100% functions.
- `npm run test:perf` — **8 tests passed**, including the 2,000-object budget.
- `npm run build` — production bundle completed successfully before the full
  browser run.
- `npm run e2e` — **319 tests passed** against that fresh production build.
- `go vet ./...` — passed with no diagnostics.
- `staticcheck ./...` — passed with no diagnostics.
- `gocyclo -over 15 cmd internal web` — passed with no diagnostics.
- `go test -count=1 -race -cover ./...` — all packages passed with race detection
  and coverage enabled.
- `go build ./...` — passed.
- `bash scripts/check-docs.sh` — **OK**, documentation links resolve and the
  archived PDL reproduction parses.
- `bash scripts/check-selfcontained.sh` — **OK**, no external-origin resource
  loads in the production bundle.
- `bash scripts/check-jargon.sh HEAD` — no opaque identifier-only references.
- `git diff --check` — passed.

## Screenshot and interaction review

The real captures and downloads under `test-results/connector-routing/` were
opened and reviewed, not inferred from passing test names:

- `exact-{light,dark}-{shell,canvas}.png` — the exact document's direct middle
  channel, both arrowheads, neighboring route and mini-map.
- `capture-{light,dark}-{shell,canvas,svg,launcher,presentation-1,presentation-final}.png`
  — editor shell, launcher, first and settled presentation steps, plus standalone
  SVG renders of the captured geometry.
- `capture-{light,dark}.png` — decoded PNG downloads, reviewed in both themes.

The short orthogonal route is continuous, its arrowhead meets the target's top
boundary, and no line travels through System 1, System 2 or the person. Light and
dark geometry is identical; connector strokes and labels remain legible, exports
are centered without clipping, and settled presentation frames preserve the same
path. Inactive presentation objects are intentionally faded. Launcher, advance to
`3 / 3`, exit, and the actual terminal `CONNECTOR_GEOMETRY` output were exercised.

The style-guide checklist and the Law of Prägnanz / Law of Uniform Connectedness
review found no new defect. The simplified route is easier to follow without
changing the diagram's semantics, shell spacing, focus behavior or theme tokens.

## Reopened follow-up: face the clear gap between overlapping systems

A second supplied position reproduced a remaining loop with the same document and
`position o5 (208, 352)`:

```pcd
pcd 1.0

person o1 "Person 1"
system_ext o2 "" {
icon server
size 400 256
}
system o3 "System 1"
system o5 "System 2"

o1 -> o3 as l4
o3 -> o5 as l6

position o1 (96, 64)
position o2 (32, 184)
position o3 (76, 235.5)
position o5 (208, 352)
```

The centers are farther apart horizontally than vertically, so the original
dominant-center heuristic selected System 1's right port and System 2's left port.
However, the systems overlap horizontally and have a clear vertical gap. The
result was a 300.5-unit, six-point path:

```text
(236,265.5) → (248,265.5) → (248,211.5) →
(196,211.5) → (196,382) → (208,382)
```

Its downward leg crossed System 1. Both the new unit regression and the real
browser test failed before this follow-up fix:

```text
npx vitest run web/src/engine/render/routeAvoidance.test.ts --coverage.enabled=false -t "reopened position"
1 failed: expected the four-point bottom-to-top route; received the six-point path above

npx playwright test e2e/bugs-connector-routing.spec.ts -g "reopened geometry"
2 failed (light and dark): canvas path was the same six-point path
```

`pickSides` still uses dominant center displacement when the endpoints are
separated on that axis. It now switches to the other facing pair only when the
rectangles overlap on the dominant axis and are separated on the other axis. The
original exact-document and captured geometries therefore retain their routes,
while this reopened geometry uses the actual vertical gap. Explicit anchors and
authored waypoints are unchanged.

The resulting route is:

```text
(156,295.5) → (156,323.75) → (288,323.75) → (288,352)
```

Its length is **188.5**, exactly `|288−156| + |352−295.5|`. It leaves System 1's
bottom port, enters System 2's top port with tangent `(0,1)`, crosses neither
endpoint nor the person, and leaves only the unavoidable containing-system
overlap in `crossingEntities`. Neighbor `l4` remains unchanged.

Follow-up validation:

- The focused routing file passed **13 tests**; all render tests plus controller
  route geometry passed **28 files, 343 tests**.
- `npm run check` — TypeScript, service-worker TypeScript and ESLint passed after
  extracting the interval-overlap helper to keep side-selection complexity within
  the repository limit.
- `npx playwright test e2e/bugs-connector-routing.spec.ts e2e/cx02-overlap.spec.ts`
  — **8 tests passed** against a fresh production build.
- `npm test` — **176 files, 1,912 tests passed**; coverage thresholds passed.
  `router.ts` reached 95.67% statements, 92.06% branches and 100% functions.
- `npm run test:perf` — **8 tests passed**.
- `npm run build` — production bundle completed successfully.
- `npm run e2e` — **321 tests passed** against the fresh production build.
- `go vet ./...`, `staticcheck ./...` and
  `gocyclo -over 15 cmd internal web` — passed separately with no diagnostics.
- `go test -count=1 -race -cover ./...` and `go build ./...` — passed separately.
- `bash scripts/check-docs.sh`, `bash scripts/check-selfcontained.sh`,
  `bash scripts/check-jargon.sh HEAD` and `git diff --check` — passed.

The actual `reopened-{light,dark}-{shell,canvas,svg,launcher,presentation-1,presentation-final}.png`
captures and decoded `reopened-{light,dark}.png` downloads were reviewed under
`test-results/connector-routing/`. Canvas, SVG, PNG and settled presentation all
show the same continuous three-segment route with a downward arrow touching the
target boundary. Light/dark geometry and shell spacing match, connector contrast
remains legible, and presentation advance to `3 / 3` and exit return the same
route. The style-guide, Law of Prägnanz and Law of Uniform Connectedness review
found no new visual defect.

No format, parser, IR, persistence or Go routing code changed in this follow-up.

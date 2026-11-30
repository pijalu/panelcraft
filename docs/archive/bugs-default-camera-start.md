<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: Default-flow opening camera twitched during the first second

**Completed:** 2026-11-30

**Source:** `bugs.md`, “Default-flow opening camera twitches during the first
second”.

**Regressions:** `web/src/engine/anim/camera.test.ts` and
`e2e/bugs-default-camera-start.spec.ts`.

## Reported behavior and reproduction

Playing the derived Default flow for the supplied positioned diagram produced a
brief blink or twitch during the opening second:

```pcd
pcd 1.0

person o1 "Person 1"
container o2 "Container 1"
person o4 "Person 2"

o1 -> o2 as l3
o2 -> o4 as l5 {
  style {
    route curved
  }
}

position o1 (88, 56)
position o2 (304, 184)
position o4 (568, 56)
```

A Chromium probe wrapped the world's `animate` method and sampled its computed
transform and the first object's painted bounds on every animation frame. The
unfixed opening created **three** camera glides within approximately 10 ms:

1. an editor-sized target, `translate(156px, 220px) scale(1.25)`;
2. a full-window target, `translate(375px, 218px) scale(1.25)`;
3. the same full-window target again.

Every new glide started from `translate(0px, 0px) scale(1)`, and the first two
were canceled. The initial focus came from the opening beat; the presentation
shell's next-frame refit and the transport dock's initial measurement then
requested the additional framing. The committed canvas viewport does not change
until a glide ends, so restarting from it discarded the currently painted frame.
The identical dock/layout echo also restarted the active easing unnecessarily.

## Regression-first record (RED)

- `npx vitest run web/src/engine/anim/camera.test.ts --reporter=verbose` against
  the unfixed controller → **2 failed, 18 passed**. The interrupted-glide test
  expected its second animation to begin at the painted
  `translate(45px, 30px) scale(1.1)` but received
  `translate(0px, 0px) scale(1)`. The duplicate-target test expected one
  animation and received two.
- `npm run e2e -- e2e/bugs-default-camera-start.spec.ts --reporter=line` against
  the unfixed built app → **1 failed**. The supplied-document probe expected the
  opening editor target plus one full-window refit, but recorded three starts,
  including the repeated full-window target.

## Fix

- `CameraController` now has an optional painted-transform reader. A focus request
  that interrupts an active glide starts the replacement from that painted
  transform rather than the stale committed viewport. Exit restoration uses the
  same continuity rule.
- The controller remembers the active destination and ignores an identical
  non-zero-duration request until that glide completes. A real resize that
  changes the destination still refits; zero-duration and reduced-motion requests
  still apply immediately.
- `useFlowStage` reads the world's computed CSS matrix through the new port. This
  includes in-flight browser animation while leaving the authoritative canvas
  snapshot and code synchronization untouched.

No presentation timing, transport operation, route geometry, document grammar or
stored state changed.

## Verification (GREEN)

- Focused controller run:
  `npx vitest run web/src/engine/anim/camera.test.ts --reporter=verbose`
  → **20 passed**.
- Fresh `npm run build` → exit 0; the final related browser run used the rebuilt
  `web/dist` bundle.
- Related browser coverage over the new regression, transport, Default flow,
  drawing-to-playback and reduced-motion journeys → **33 passed**.
- Full unit/coverage run: `npm test -- --reporter=dot` →
  **173 files, 1,878 tests passed**. Coverage thresholds passed; aggregate
  coverage was 87.03% statements, 78.99% branches, 84.46% functions and 89.88%
  lines. The repeated Node local-storage experimental warnings were non-fatal.
- Full browser run: `npm run e2e -- --reporter=line` → **304 passed** in 1.8
  minutes. The opening probe recorded exactly two distinct targets, no duplicate
  destination, and a starting keyframe equal to the painted transform for every
  animation.
- Performance: `npm run test:perf -- --reporter=dot` → **8 passed**.
- `npm run check` → both TypeScript configurations and ESLint passed. An initial
  complexity failure was resolved by extracting the painted-frame and duplicate
  predicates; no lint exception was added.
- `go vet ./...`, `staticcheck ./...`, and
  `gocyclo -over 15 cmd internal web` were run separately and exited 0 with no
  findings.
- `go test -count=1 -race -cover ./...` → all packages passed. Coverage included
  84.0% for the Go IR package, 75.7% for the PDL package, 84.7% for the server
  package and 81.8% for storage.
- `bash scripts/check-docs.sh` → **OK**, 9 documentation files, links and PDL
  fences valid. `bash scripts/check-selfcontained.sh` → **OK**, no external-origin
  resource loads.

## Filmstrip and vision review

The passing filmstrip scenario captured the original document at launch, early
motion, camera landing and settled playback in both themes:

- `default-camera-opening-light-{launch,early,landed,settled}.png`
- `default-camera-opening-dark-{launch,early,landed,settled}.png`

The actual PNGs under `test-results/screenshots/` were opened and reviewed with
the Laws of UX workflow against `docs/STYLE-GUIDE.md`. Launch shows the authored
position, early shows the intentional intermediate glide, and landed/settled show
stable matching geometry with no ghosting or backward jump. Controls, progress,
connector geometry and emphasis remain legible; light/dark geometry matches;
settled frames have no residual camera artifact. Reduced-motion behavior is
covered by the related browser suite and has no camera animation.

Outcome: **pass**, no open opening-camera discontinuity found in the measured or
reviewed Chromium journey. The separate SVG/PNG export report remains active in
`bugs.md` and is not closed by this fix.

# Bug: spark trails follow their spark

## Symptom

The blue route-drawing effect ran ahead of each animated spark. Multiple sparks
shared an effect, and bidirectional travel illustrated only one leg. This made the
route look as though it was being drawn before the message rather than leaving a
tail behind the message.

## Cause and fix

`sequencedLink` drew a single full-length dash from the start to the end of the
route. That sweep was independent of the spark timelines. The engine now creates
one short dashed trail per spark and per directional leg, using that leg's exact
travel delay and duration. Forward trails end at the spark; reverse trails start
at it. Trail glyphs are inserted before spark glyphs so sparks paint above them.
Each trail and spark carries matching link, spark, and pass identifiers for
inspection.

The original full-route fade remains only for the no-token `trail-fade`
illustration. Arrival tokens, border pulses, beat timing, seek/pause behavior, and
reduced-motion static tokens are unchanged.

## Regression evidence

The new unit assertions failed before the fix: the forward trail ended at distance
400 instead of 72, three staggered sparks produced no per-spark trails, and two
bidirectional sparks produced no per-leg trails.

After the fix:

- `npx vitest run web/src/engine/anim/sparks.test.ts web/src/engine/anim/engine.test.ts web/src/engine/anim/beatSequence.test.ts web/src/engine/anim/illustrations.test.ts`
  — 38 tests passed.
- `npx vitest run web/src/engine/anim/beatSequence.test.ts` — 8 tests passed after
  updating its old bidirectional expectation to the required per-leg behavior.
- `npm test` — 169 test files and 1,851 tests passed; coverage thresholds passed.
  Animation engine line coverage was 98.5%.
- `npm run check` — TypeScript and ESLint passed.
- `npm run build` followed by
  `npx playwright test e2e/bug15-spark-beat-timeline.spec.ts`
  — 2 Chromium scenarios passed.
- `npx playwright test e2e/bugs-spark-route.spec.ts e2e/flow02-sparks.spec.ts e2e/bug09-transport.spec.ts`
  — 14 related route, spark, and transport scenarios passed.
- `go vet ./...`, `staticcheck ./...`, and
  `gocyclo -over 15 cmd internal web` passed.
- `go test -count=1 -race -cover ./...` passed.

The real-browser geometry checks sampled both themes and every spark/leg:

- Forward: spark distance 73, trail 46.72–73.
- Reverse: spark distance 50, trail 50–68.
- Bidirectional forward: spark distance 210, trail ending at 210.
- Bidirectional reverse: spark distance 210, trail starting at 210.

Screenshots under `test-results/screenshots/bug15-spark-beat-timeline/` were
reviewed in light and dark themes: forward, reverse, multiple staggered sparks,
both bidirectional legs, arrival, settled state, and reduced motion. Trails stay
behind their spark, the two bidirectional legs remain distinct, and settled frames
retain their arrival token without moving trails or ghosting. No curated golden
was changed.

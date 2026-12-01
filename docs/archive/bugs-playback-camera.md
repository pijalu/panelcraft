# Playback start no longer moves the editor diagram

Closed item, moved out of `bugs.md`. Reported as: "On animation start, the drawing
will move/create a blink with the diagram moving — this should not occur", and
clarified as "the diagram will move for a couple of milliseconds on the side, create a
short unaligned frame".

## Observed

Pressing **Play** on a flow in the editor glided the canvas camera to the beat's
framing. Measured on a three-shape flow at 1280×800: the world transform went from
`scale 1, translate 0 0` to `scale 0.811, translate 15.6 345.9` over about 300 ms, so
the whole diagram shrank and slid before the first token moved.
`test-results/screenshots/anim-start-0.png` (before Play) and `anim-start-1.png`
(40 ms later) show the same diagram in two different framings.

Two separate causes sat behind the report:

1. **The editor borrowed presentation framing.** `FlowRunner.runBeat` handed every
   beat's resolved camera intent to the camera port. `buildPlan` resolves a default
   intent for each beat kind (overview for intro/conclusion, auto-fit of the
   participants for message/process/parallel, hold for alt/info/goto), and nothing
   distinguished that default from a framing the file actually asked for
   (`presentation { camera … }`). The editor therefore reframed the diagram on every
   beat.
2. **The glide and its commit ran on two clocks.** The camera animates the CSS
   `transform` of the world group while the authoritative viewport stays in the group's
   SVG `transform` attribute. The animation was created without `fill`, so it dropped
   its last frame when the animation clock reached the duration, while the commit ran
   on a separate `setTimeout` of the same length. The two are not synchronised: any
   frame between them paints the previous framing, which is the "short unaligned
   frame". The ordering is now pinned by tests; it was **not reproduced** in the local
   browser sampler (0 reversals before and after), so it is documented here as a
   hazard removed rather than a symptom confirmed.

## Expected

Playback in the editor animates the diagram and leaves the viewport exactly where the
reader put it. Presenting keeps the cinematic framing, because there the story, not the
editing, owns the view. A framing the file asked for is a document decision and always
runs.

## Fix

- `web/src/engine/flows/plan.ts` — `Beat.cameraAuthored` marks the intents that came
  from a step's `presentation { camera … }` block. Default framing stays unmarked, so
  the plan can still report its locked default table unchanged.
- `web/src/ui/flows/flowController.ts` — the runner carries a `cinematic` flag set by
  `start(file, flowKey, { cinematic })`, and `frameIntent(beat)` returns the beat's
  intent only when `cinematic` is set or the framing was authored, otherwise
  `{ mode: 'hold' }` (a no-op for the camera port). `refit()` uses the same rule.
  `enterCinematic()` flips the flag and refits, for the fullscreen Present button on a
  flow that started in the editor.
- `web/src/ui/useStagePresentation.ts` — the launcher and the URL-anchor entry points
  start the flow with `cinematic: true`; the play bar's Present button calls
  `enterCinematic()` and refits after the presentation shell resizes the canvas.
- `web/src/engine/anim/camera.ts` — both glide paths (`focus`, `restoreSaved`) request
  `fill: 'forwards'`, and a new `commitGlide()` applies the target before releasing the
  held frame, in one task. A late timer can no longer expose the old framing.

## Tests

- `web/src/engine/flows/plan.test.ts` — an authored framing sets `cameraAuthored`, a
  default framing does not (whole-plan assertion).
- `web/src/ui/flows/useFlowPlayer.test.tsx` — the editor start hands the intro beat
  `{ mode: 'hold' }` and still applies an authored `camera focus`; a cinematic start
  hands it `{ mode: 'overview' }`. Restart re-applies the framing in presentation.
- `web/src/engine/anim/camera.test.ts` — a glide requests `fill: 'forwards'`; the
  commit lands before the held frame is dropped (`events === ['apply', 'cancel']`); the
  exit-restore glide behaves the same. All three failed before the change.
- `e2e/bug09-transport.spec.ts` — "playback inside the editor leaves the viewport
  alone": the painted transform is identical at 150 ms and 600 ms after Play, and
  Present then reframes it. Capture: `item9-editor-playback-light.png`.
- `e2e/s3-flows.spec.ts` — the six-step journey now asserts the viewport is unchanged
  by editor playback instead of asserting it moved; presentation containment stays
  covered by the framing test above.
- `e2e/bug15-spark-beat-timeline.spec.ts` — the filmstrip fits the diagram through the
  mini-map (`Home`) before playing, because playback no longer guarantees framing.

## Validation

Run separately, all green:

- `npm run check` — tsc (app + service worker) and eslint, no findings.
- `npm test` — 1935 tests, 176 files, coverage thresholds met.
- `npm run build` then `npx playwright test` — 324 tests passed.
- `go vet ./...`, `staticcheck ./...` — silent.
- `gocyclo -over 15 cmd internal web` — OK.
- `go test -count=1 -race -cover ./...` — all packages ok.
- `bash scripts/check-docs.sh`, `bash scripts/check-selfcontained.sh`,
  `bash scripts/check-jargon.sh HEAD` — OK.

## Behaviour note

Because the editor no longer frames steps, a participant that sits outside the current
viewport is animated off-screen while playing. That is the intended trade: the reader
frames the diagram, playback respects it, and presenting is where the camera takes over.

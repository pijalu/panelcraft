# Hand-drawn (formerly Cartoon) borders are visible sketch strokes

Closed item, moved out of `bugs.md`. Reported as "Cartoon style should have
hand-drawn borders".

## Observed

- Selecting `cartoon` in **General → Rendering** produced outlines that read as
  ordinary borders: the seeded wobble existed but its amplitude was a fraction of a
  document unit, so at 100% zoom a 160 × 60 system looked like a plain rounded
  rectangle.
- Rounded rectangles lost their corners entirely: the projector turned each corner
  quarter-arc into a single straight segment, so `rx 8` corners rendered as bevels.
- The two passes of the treatment painted almost on top of each other, which reads as
  one slightly darker stroke rather than as a sketch.

## Expected

- Cartoon/hand-drawn outlines are visibly sketch-like: wobbly along the whole length
  of a long border, round at rounded corners.
- Deterministic and local to the style: other drawing styles, object geometry,
  connector routing and hit testing unchanged.

## What changed

`web/src/engine/render/drawingStyle.ts` (one port, no built-in-style conditional in
the renderer):

- Straight runs are subdivided into pieces of at most 22 document units, each bowed
  along its normal, so a long border wobbles along its whole length. Interior joints
  are jittered by `roughness`; the endpoints the scene placed (corners, arrow tips)
  stay exactly where the scene put them, which is what keeps routes attached.
- Rounded rectangles are sampled along their real corner arcs instead of one chord per
  corner, and the loop now closes on the first arc sample (the leftover corner point
  used to cut a diagonal across the shape).
- `roughness` and `bowing` are now read in the document units the package schema
  always documented, and the built-in values were retuned to that scale.
- The second pass is a re-trace with an appended seeded `translate(...)` drift, so the
  two strokes separate. Glyph placement transforms (icons, the cylinder body) are
  preserved, never overwritten.
- The style id is `hand-drawn` with the name "Hand drawn" (was `cartoon` / "Cartoon").
  A document that still declares `cartoon` keeps that id in source and renders with
  the labelled missing-style fallback, exactly like any other unknown id.

## Test approach and validation

Red first (`npx vitest run web/src/engine/render/drawingStyle.test.ts`): three new
regressions failed against the old projector —

- a 400 × 200 rectangle's top edge must wobble by more than 0.6 units with more than
  eight samples along it;
- a 120 × 60 `rx 8` rectangle's top-left corner samples must stay further than 5.9
  units from the arc centre (a bevel chord lands at 4.06 once jitter is applied);
- the two passes must be at least 0.8 units apart and the second must carry a
  `translate(...)`, composed after any existing glyph transform.

Existing regressions kept: Technical is byte-identical, projection is deterministic,
never consults `Math.random`, does not mutate the input spec, varies by object seed not
by pan/zoom, and preserves connector endpoints.

Manual review: temporary Playwright captures of the app in light and dark themes, of a
richer document (person, system, container, datastore, queue, external system, note,
labelled connectors) and of presentation mode. The wobble is legible at 100% zoom, the
outlooks stay round, icons keep their placement, and the second pass reads as a sketch
rather than a thicker border.

Gates: `npm run check`, `npm test` (coverage thresholds), full `npm run e2e` (321
passed), `go vet ./...`, `staticcheck ./...`, `gocyclo -over 15 cmd internal web`,
`go test -count=1 -race ./...`, `bash scripts/check-docs.sh`.

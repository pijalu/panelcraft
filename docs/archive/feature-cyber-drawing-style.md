# Cyber drawing style

Closed item, moved out of `bugs.md`. Requested as "add additional styles: cyber —
following cybercore-css".

## Observed

- Only two drawing styles existed (`technical`, `hand-drawn`) and both vary path
  geometry only, so every diagram was painted with the same plain strokes.
- The style package could express roughness/bowing/passes and nothing else, so a style
  that changes paint (neon stroke, glow, angular corners) could not be expressed at all.

## Expected

- A third built-in style, selectable in **General → Rendering**, following the
  cybercore-css look: neon accents, glow, angular corners.
- Deterministic, offline, local to the style; no external asset, webfont, CDN or
  runtime network call. Other styles, geometry, routes and hit testing unchanged.
- Canvas, presentation, SVG export and PNG export show the same treatment in light and
  dark themes.
- Documents and uploaded packages that parse today keep parsing and rendering as today.

## What changed

Two layers, both local to the existing drawing-style port:

- **Geometry** (`web/src/engine/render/drawingStyle.ts`): `DrawingStylePackage` gained
  an optional, built-in-only `corners: 'round' | 'chamfer'`. `CYBER_STYLE` uses
  `chamfer`, which turns each rounded corner of an object body or connector-label
  background into one straight 45° cut of the same size. Nothing grows outside the
  shape's bounds, so layout, selection boxes and hit testing still describe the
  rectangle they always did. Routes, glyph strokes and arrow markers keep their exact
  geometry: with `roughness 0`/`bowing 0` and no corner cut they are returned by
  identity.
- **Paint** (`web/src/ui/app.css`): rules keyed on the style id the renderer already
  publishes on the SVG root (`[data-drawing-style='cyber']`). Neon stroke, halved
  stroke weight increase, `drop-shadow` glow, neon label backgrounds and a per-relation
  neon tone for routes. Selection still paints the accent ring, because the selection
  rules keep winning at equal specificity and the cyber route rule excludes a selected
  link. Colours are style tokens (`--pc-cyber-stroke`, `--pc-cyber-glow`,
  `--pc-cyber-label-bg`, `--pc-cyber-info/accent/warn/muted`), listed in
  `EXPORT_VARS`, so an exported SVG carries its own palette and the embedded stylesheet
  rules keep working in a viewer with no app around.

Uploaded JSON packages stay geometry-only (schema 1 unchanged, `cyber` is now a
reserved id), so a document using a custom package renders exactly as before.

## Test approach and validation

Red first (`npx vitest run web/src/engine/render/drawingStyle.test.ts`):

- the registry lists `['technical', 'hand-drawn', 'cyber']`;
- a chamfered rectangle has corner samples closer than 5.7 units to the arc centre
  (a round corner stays at the radius) and still stays inside the rectangle's bounds;
- non-corner primitives (routes, circles) come back by identity, and the style is
  deterministic with a single pass;
- `parseDrawingStylePackage` rejects `cyber` as a reserved id.

`web/src/engine/render/drawingStylePackage.test.ts` also proves a geometry-only package
still parses and projects unchanged, so nothing that rendered before Cyber changed.

End-to-end regression (`e2e/drawing-styles.spec.ts`): selecting Cyber in dark mode
changes the body path, keeps a single pass, computes
`stroke: rgb(34, 211, 238)` plus a `drop-shadow` filter, survives SVG export
(`data-drawing-style="cyber"`, `--pc-cyber-stroke`, the glow rule, no `NaN`), survives
PNG export and stays applied in presentation mode.

Vision review of the captures (`test-results/cyber/`, light + dark + presentation, a
document with person, system, container, datastore, queue, external system, note and
four labelled connectors):

- chamfered corners, neon cyan outlines and the glow read as the requested look; the
  light theme keeps a teal stroke instead of a washed-out neon, which is the only
  honest way to stay legible on a light canvas.
- Per-relation hues survive (publishes orange, requests blue, reads teal) instead of
  collapsing into one colour, so the F-12 meaning of a route is not lost.
- Contrast measured: stroke on canvas 5.13:1 (light) and 10.3:1 (dark); label text on
  the cyber label background 16.05:1 (light) and 12.22:1 (dark).
- Defect found and fixed during review: relation hues and open-arrow markers initially
  kept the old palette, which left grey and navy fragments inside a neon drawing; both
  now have neon tokens and marker rules.

Gates, each run separately: `npm run check`, `npm test` (coverage thresholds), full
`npm run e2e` (322 passed), `go vet ./...`, `staticcheck ./...`,
`gocyclo -over 15 cmd internal web`, `go test -count=1 -race -cover ./...`,
`bash scripts/check-docs.sh`, `bash scripts/check-selfcontained.sh`.

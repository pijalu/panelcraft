# Hand drawn keeps icons readable

Closed item, moved out of `bugs.md`. The Hand drawn drawing style no longer sketches
icons and built-in glyph marks into an unreadable smudge. Reported as: "for
hand-drawn, don't use style on icons as it make them unreadable. If possible, you may
add a 'hand drawn' icons linked to the style (they must be clear)."

## Observed

A document declaring `drawingStyle hand-drawn` and an icon, for example

```
system shop "Shop" {
  icon server
}
```

drew the icon through the same treatment as the object body. Every specification an
object contributes — body rectangle, built-in glyph marks (a person's head and
shoulders, a datastore's lid, a note fold) and the icon paths — arrives in one list
(`shapeGlyphs`) and was projected with the `shape` primitive: roughness 3.2 document
units, bowing 2.4, and a second pass offset by roughly 2.4 units. At icon scale
(about 16 document units) that is a fifth of the symbol, so the strokes collided, the
counters closed, and the server icon read as a doubled blob. The capture
`test-results/screenshots/icons-before-old-treatment.png` (3× device scale, the same
document) shows it; a package with no `glyph` record still reproduces that look,
because such a package falls back to the `shape` treatment for symbols.

## Expected

Symbols stay legible while the diagram keeps its hand-drawn feel: the body, connectors
and label backgrounds wobble, the icon keeps its own shape with a slight bow, and no
re-trace doubles an icon stroke. Cyber is unaffected — its neon icon paint was
reviewed and wanted, and stays.

## Fix

Two levers, both inside the drawing-style port
(`web/src/engine/render/drawingStyle.ts`):

1. **Amplitude proportional to the run.** `amplitude(amount, run)` caps every seeded
   wobble at `AMPLITUDE_SHARE` (0.12) of the piece it perturbs, and it is applied at
   each jitter site: polygon vertices (shortest adjacent edge), straight runs, arc
   chords, curve chords and interior bends. A 400-unit border still draws at the
   package's full roughness; a four-unit icon stroke moves by at most 0.48 units. This
   protects uploads too: a package can no longer shred a symbol by asking for more
   variation than the symbol can carry.
2. **A `glyph` record for symbols.** `DrawingStylePackage.glyph` is optional and
   governs icons and built-in glyph marks; Hand drawn sets `primitive(0.6, 0.5, 1)` —
   one pass, low roughness. A package without the record keeps `shape`, which is the
   behaviour every existing package and document had. `parseDrawingStylePackage`
   accepts the optional entry with the same grammar and the same range checks, and
   still rejects unknown or executable keys.

The renderer picks the kind per specification (`SceneRenderer.specKind`): a spec whose
class contains `pc-glyph` is a symbol and takes the glyph treatment, everything else in
the object group keeps the shape treatment. Bodies are not exempted — the sketch look
stays.

Lever 3 from the investigation — exempting glyphs from the projection entirely — was
not needed: the captures show the quiet glyph treatment keeps the hand-drawn cue while
staying readable. It remains documented as the fallback if a future style needs it.

## Tests

- `web/src/engine/render/drawingStyle.test.ts`
  - `symbols stay readable under a sketch style`: the glyph projection is a single
    pass, keeps `pc-glyph-icon` and no `pc-style-pass`, and strays less than 0.35
    units from the source polyline; the same symbol under the body treatment strays
    further (the regression the fix targets); a package without a `glyph` record
    resolves to the `shape` record.
  - `wobble is proportional to the run it perturbs`: a package asking for roughness 4
    still keeps a six-unit stroke inside 1.4 units, while a 400-unit border keeps
    drawing at full amplitude.
- `web/src/engine/render/scenegraph.test.ts`
  - `keeps an object icon legible: quiet geometry, no re-trace`: under Hand drawn the
    icon path changes and carries no `.pc-style-pass`, while the body still has its
    second pass and a changed path.
- `web/src/engine/render/drawingStylePackage.test.ts`: the optional `glyph` entry is
  accepted and preserved, absent by default, and rejected when out of range or when it
  carries an executable key.
- `e2e/drawing-styles.spec.ts`
  - `Hand drawn keeps icons readable instead of sketching them into a smudge`: body
    re-trace present, icon re-trace absent, icon geometry changed but its local
    bounding box within one unit of the exact icon, SVG export carries the icon path
    and no `NaN`; light and dark captures
    (`drawing-style-hand-drawn-icons-light.png`, `-dark.png`).

## Validation

Run separately, all green:

- `npm run check` — tsc (app + service worker) and eslint, no findings.
- `npm test` — 1930 tests, 176 files, coverage thresholds met.
- `npm run build` then `npx playwright test` — 323 tests passed, including the new
  icon journey; curated goldens unchanged, so no `UPDATE_GOLDENS` run was needed
  (none of them shows a hand-drawn document with icons).
- `go vet ./...`, `staticcheck ./...` — silent.
- `gocyclo -over 15 cmd internal web` — OK.
- `go test -count=1 -race -cover ./...` — all packages ok.
- `bash scripts/check-docs.sh` — 9 docs, links resolve, `.pcd` fences valid.
- `bash scripts/check-selfcontained.sh` — no external-origin loads in `web/dist`.

## Vision review

Captures read at 3× device scale on the same document, light and dark:

- Before (body treatment on symbols): server icon a doubled, closed-up blob; the
  database cylinder unreadable.
- After (glyph treatment): server icon clearly two stacked bars with dots, database
  cylinder clearly a cylinder, both with a slight drawn bow; bodies, connector and
  label background still sketchy. Dark mode keeps the same separation and contrast.

No new defect was filed from the review. Residual risk, stated once: the second-pass
offset for a package that declares `passes: 2` is still an absolute fraction of
`roughness`, so a custom package can place a wide re-trace around a small symbol; the
built-in Hand drawn avoids it by using one pass for glyphs.

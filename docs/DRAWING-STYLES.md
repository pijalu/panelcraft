<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Drawing styles

Drawing style is a document-level rendering choice, separate from the light/dark
color theme and from object/link style overrides. The native declaration is:

```pcd
pcd 1.0
drawingStyle hand-drawn
system shop "Webshop"
```

`drawingStyle <id>` is optional, accepts one ordinary PDL identifier, and uses the
first-wins/`W100` duplicate rule of the other metadata directives. Canonical output
places it after `theme` and before imports. IR schema 15 stores it as
`"drawingStyle": "hand-drawn"` after `theme`. An absent declaration remains absent
through parsing, editing, printing and saving. Mermaid conversion declares drawing
style as a feature drop.

## Built-in resolution

- **Technical** (`technical`) is the precise historical renderer. It is also the
  drawing produced by an absent declaration, but absence is not an explicit
  Technical choice and is never printed merely because a panel opened.
- **Hand drawn** (`hand-drawn`) uses deterministic, hand-drawn outlines for shapes,
  built-in glyphs, connectors, arrow markers and connector-label backgrounds.
  Text, fills and semantic colors retain their existing meaning.

The hand-drawn treatment is three things, all local to the path geometry. Straight
runs are cut into short pieces (about 22 document units) that are each bowed a
little, so a long border wobbles along its whole length instead of drifting once in
the middle. Rounded corners are sampled along their real arc, so they stay round
instead of turning into a bevel. A second pass is the same outline drawn again,
shifted by a seeded fraction of a unit, because two identical strokes on top of each
other only look like one darker line. Endpoints, corners and arrow tips that the
scene placed stay where the scene put them, which is what keeps routes attached.

- **Cyber** (`cyber`) follows the cybercore-css look: chamfered corners and neon
  strokes with a glow, over the document's own fills and theme. It changes no
  geometry other than the corner cut — routes, glyph strokes and arrow markers keep
  their exact shape — and it keeps the per-relation route hues, only lifting them to
  neon tones. Its colours are style tokens (`--pc-cyber-*`), so canvas, presentation
  and the embedded export stylesheet paint the same neon in light and dark.

Variation is proportional to the run it perturbs, never absolute: a wobble may use at
most about an eighth of the piece it bends. A 400-unit border therefore draws at the
package's full roughness, while a four-unit icon stroke moves by well under half a
unit. Absolute document units would be right for the border and wrong for the icon,
where a couple of units is a fifth of the symbol and closes its counters.

Symbols — icons and built-in glyph marks such as a person's head or a datastore's lid
— have their own `glyph` record and are drawn from it: one pass, low roughness, no
re-trace. A hand-drawn diagram keeps its sketchy bodies and still shows an icon you
can name at 16 px. A style that defines no `glyph` record keeps using `shape` for
symbols, which is also how packages written before the record existed behave.

Resolution returns both the requested id and the definition actually used. An
unknown custom id remains in source, selects a labelled unavailable item in the
General properties panel, and produces a visible warning. Canvas, presentation,
SVG and PNG use Technical geometry as a labelled fallback; they never rewrite the
requested id to `technical`. The CLI instead rejects an unavailable custom id with
an actionable error, because a command-line render must explicitly supply its
custom package rather than silently produce a different drawing.

The renderer depends on a drawing-style port, not on a built-in-style conditional. It
passes each vector primitive and a stable seed derived from document object/link
identity and primitive index. Technical returns the original specification.
Other definitions return deterministic SVG path specifications. Scene object
positions, sizes, routes, label-layout rectangles, selection and hit-test models
remain the technical geometry. The original connector path is retained in
`data-route-geometry` when a styled path is painted. No random source, animation,
remote font or runtime asset is involved; pan, zoom, rerender and export reuse the
same generated paths.

Two layers make up a built-in style: the primitive records below (path geometry), an
optional `glyph` record for symbols, and, for a built-in only, an optional corner
treatment (`round` or `chamfer`). Paint such as Cyber's neon stroke and glow is CSS
keyed on the style id the renderer publishes on the SVG root; nothing is fetched and
no filter asset is embedded. Uploaded packages have no corner or paint field — schema
1 remains geometry-only, so a document that uses a custom package renders exactly as
it did before.

## JSON package schema, version 1

Uploaded and CLI-supplied custom styles use one UTF-8 JSON object. JSON is data,
never JavaScript. A complete example:

```json
{
  "schemaVersion": 1,
  "id": "pencil",
  "name": "Pencil",
  "description": "Light pencil outlines",
  "primitives": {
    "shape": { "roughness": 1.4, "bowing": 1.2, "passes": 2 },
    "connector": { "roughness": 1, "bowing": 0.8, "passes": 2 },
    "marker": { "roughness": 0.6, "bowing": 0.3, "passes": 1 },
    "label": { "roughness": 0.5, "bowing": 0.2, "passes": 1 }
  },
  "glyph": { "roughness": 0.4, "bowing": 0.3, "passes": 1 }
}
```

All four primitive records are required so a package's treatment is explicit and
previewable. `glyph` is optional and governs icons and built-in glyph marks: leave it
out and symbols keep the `shape` treatment. Each record contains only:

- `roughness`: finite number from 0 through 4 document units of seeded variation
  of the drawn vertices (a corner moves by at most this many document units, and
  never by more than about an eighth of the piece it sits in);
- `bowing`: finite number from 0 through 4 document units of curve variation on
  each drawn piece (the middle of a run bends by at most this many units); and
- `passes`: integer 1 or 2. A second pass is an unfilled, pointer-transparent
  outline shifted by three quarters of `roughness`, not another interactive
  primitive.

`schemaVersion` must be the number 1. `id` follows the PDL identifier rule and may
not reuse `technical`, `hand-drawn`, `cyber` or an installed custom id. `name` is 1–80 Unicode
characters; `description` is optional and limited to 240 characters. Unknown keys,
non-plain objects, arrays in object positions, non-finite numbers, dangerous
URL/markup strings, and executable fields are rejected rather than interpreted.
There are no package assets or URL fields in schema 1.

A package is at most 64 KiB as UTF-8. The application registry holds at most 32
custom packages. Upload parses and validates the entire candidate before one
storage write and one registry replacement. A malformed, duplicate, oversized or
unpersistable upload leaves the installed registry and active document unchanged.
Errors identify the rejected field.

The application registry is shared across that browser origin, not owned by one
workspace. It persists under the local-storage key
`panelcraft.drawing-styles.v1`. `.pcd` files contain only the id; ZIP/workspace
exports neither embed nor enumerate installed packages. Clearing site data can
remove the registry, in which case existing custom ids use the missing-style
behavior above.

For CLI rendering, `panelcraft render … --style-package style.json` reads the same
schema and applies it only when its id matches the document's `drawingStyle`.
Built-ins need no package. A package is not fetched, installed into the browser
registry, or written into the output document.

## Properties interaction

With no object, connector or flow-step inspector active, Properties shows a
**General** section. **Rendering** is a native select with an explicit
“Automatic (Technical)” empty-value choice, both built-ins, any unavailable
requested id, and installed custom packages. A local SVG preview demonstrates the
selected/fallback treatment. **Upload style…** accepts a local JSON file and
reports success or validation failure without changing the selected document
style. Choosing an available style commits the optional declaration through the
same undoable document writer as other property edits. Selection-specific
inspectors keep their existing behavior; deselecting restores General.

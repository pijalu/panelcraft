<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: a container's icon and name were drawn apart

Source: `bugs.md`, item "A container's icon and name are drawn apart from each
other". Fixed by `96877cf` *Draw a container's icon and name as one heading*.

## Observed

A container drew its icon at the top centre and its name in the middle of the
box, so the two read as unrelated marks, and the name sat on top of the members
the container exists to hold.

## Expected

The icon and the name are one heading on the container's own edge, away from its
members. With no icon the name keeps that place, so a container looks the same
whether or not it carries a glyph.

## Fix

A container now heads itself: icon first, name after it on the same line, both
painted as one caption in the label layer above the members. Only `container`
changed — `group` keeps its corner caption and `component` keeps its centred
label, which is what a box that holds nothing should look like. The heading
layout lives in the renderer, not at each call site.

## Tests

- `web/src/engine/render/shapes.test.ts` — the label starts at the icon's
  advance and the shape's right edge is unchanged.
- `web/src/engine/render/measure.test.ts` — *widens a container by its heading
  icon, which shares the name's line*.
- `e2e/bug14-label-centering.spec.ts` — *a container heads itself on the top
  edge, clear of the member it holds*, measured on real rendered geometry.
- Two existing subjects moved with the fix: `ux04-shape-content` no longer
  measures `web` inside the stacked-icon loop (a container is not a stacked
  caption any more) and `p1-size` measures the container's heading.

## Evidence

```
npx vitest run web/src/engine/render/shapes.test.ts \
  web/src/ui/CanvasController.labels.test.ts web/src/ui/diagrams/DiagramsHome.test.tsx
  ✓ web/src/engine/render/shapes.test.ts (24 tests)
  ✓ web/src/ui/CanvasController.labels.test.ts (3 tests)
  ✓ web/src/ui/diagrams/DiagramsHome.test.tsx (20 tests)
  Test Files  3 passed (3)
       Tests  47 passed (47)
```

Captures `container-heading-light.png` and `container-heading-dark.png` were
reviewed against `docs/STYLE-GUIDE.md`: heading aligned on one row, clear of the
interior member, contrast holding in both themes.

## Vision review

Reviewed as part of the fix: the heading sits on the container's top edge, the
member below it keeps its own air, and the light/dark pair reads the same apart
from the theme's surface colours.

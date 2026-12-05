<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: a container name could be wrapped wider than the room it had

Source: `bugs.md`, item "A container name can be wrapped wider than the room it
has". This is a distinct defect with its own reproduction; it was found and fixed
inside the container-heading work (`96877cf`), and it is recorded separately for
that reason. The heading itself is written up in
[bugs-container-heading.md](bugs-container-heading.md).

## Observed

`container web "Customer Web Applications" { icon cloud; size 168 60 }` wrapped
its name against 144 px — the box minus the content padding — while the name only
had 130 px of room beside the icon. Any line between 130 and 144 px wide was
drawn outside the padding and, above 138 px, outside the border. `Fit` on a
container that carried an icon produced exactly that box.

## Root cause

Three places computed the name's width — the wrap, the auto-fit and the content
box — and only the content box knew that the name starts beside the icon.

## Fix

All three read one function, `headerIconAdvance(h)`, so a name is never wrapped
wider than the room it will be painted into. A container with an icon is wider by
exactly that advance when fitted, and a name that has no icon — or belongs to a
stacked-icon kind — keeps the full width.

## Tests

- `web/src/ui/CanvasController.labels.test.ts` — *wraps a heading that would
  otherwise run past the boundary* (a 200 px container wraps into the 162 px
  beside its icon instead of the 176 px cap), *gives a container without an icon
  the whole content width*, *leaves a stacked icon out of the name's width — it
  costs height instead*.
- `web/src/engine/render/measure.test.ts` — *widens a container by its heading
  icon, which shares the name's line*, and the fitted box still holds the name.
- `e2e/bug14-label-centering.spec.ts` — the real-geometry case: icon right of the
  name, rows aligned, name clear of the member below.

## Evidence

```
npx vitest run web/src/engine/render/measure.test.ts
  ✓ web/src/engine/render/measure.test.ts (15 tests)
  Test Files  1 passed (1)
       Tests  15 passed (15)

npx vitest run web/src/ui/CanvasController.labels.test.ts
  ✓ web/src/ui/CanvasController.labels.test.ts (3 tests)
  Test Files  1 passed (1)
       Tests  3 passed (3)
```

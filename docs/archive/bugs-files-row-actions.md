<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: the Files view did not offer row actions on hover

Source: `bugs.md`, item "The Files view does not offer row actions on hover".
Closed by the home rebuild (`c2ccacb` *Move file management onto the home and hand
its column to the canvas*) together with the tree-row action work.

## Observed

Hovering a row in the home's Files view did not bring up rename, copy and delete.

## Expected

Hovering a row reveals rename, copy and delete, the same actions are reachable
from the keyboard, and revealing them does not change the row's height.

## What the view does now

File management has exactly one home: the Files view of the Diagrams home. Each
tree row carries its actions in `.tree-actions`, revealed on `:hover` **and** on
`:focus-within`, so the actions are never a pointer-only gesture:

- `tree-dup-<path>` (a file: *Duplicate*), `tree-ren-<path>` (*Rename*),
  `tree-del-<path>` (*Delete*, with a confirm press).
- The keyboard reaches them three ways: Tab into the row's `:focus-within`
  actions, `F2` to rename, and the platform context-menu chord —
  `ContextMenu` or `Shift+F10` — which opens the same menu at the row.
- No layout shift: `.tree-row` keeps `min-height: 26px` and centres its contents,
  while the action buttons are ~19 px tall, so revealing them cannot grow a row.
  The narrow-viewport test measures the row and the tree box rather than
  trusting that.

A card in the Drawings grid deliberately carries no actions — it answers "which
drawing?", the Files view answers "which file?". That split is why the actions
live on rows and not on previews.

## Tests

- `e2e/bug08-long-filenames.spec.ts` — *the name wraps and every action stays
  inside a narrow panel*: hovers the row at 760×720, then requires
  `tree-ren-`, `tree-dup-` and `tree-del-` for that row to be **visible**, the
  actions inside the row and inside the tree, no horizontal overflow, and a
  bounded row height. A second case opens the same actions *by pointer and by
  keyboard*.
- `e2e/diagrams-home.spec.ts` — *an empty workspace explains itself instead of
  showing an empty grid* deletes the last file through the hover reveal.
- `web/src/ui/fileRowMenu.test.tsx` — every action routes to the row it was
  opened from, dismiss restores focus to the row, and an action keeps focus on
  the same row instead of dropping it to the document body.

## Evidence

```
npx playwright test bug08-long-filenames diagrams-home
  ✓ long filenames and file actions (item 8) › the name wraps and every action stays inside a narrow panel (2.0s)
  ✓ long filenames and file actions (item 8) › the row context menu offers the same actions, by pointer and keyboard (1.4s)
  ✓ the long name survives wrapping for keyboard selection and scrolling (791ms)
  …
  20 passed (3.9s)
```

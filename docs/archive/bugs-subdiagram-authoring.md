<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: "New sub-diagram" on a selected element (authoring half)

Source: `bugs.md`, item "A sub-diagram belongs to an element, not to a link" — the
authoring half. Landed as `f072dda` *Add the New sub-diagram command and its +
affordance*, with the write-target fix in `f21d95f` *Keep the commit path honest
when there is no file to write*. Merged in #16 (`1c4a801`).

The format half is written up in
[bugs-subdiagram-embedded-format.md](bugs-subdiagram-embedded-format.md). Two
capabilities of the original item are still open, and remain a todo in `bugs.md`:
presenting into a sub-diagram, and authoring a flow inside one.

## What the command does

**New sub-diagram** exists in both entry points:

- the canvas context menu, for one selected element that owns nothing yet;
- the **Decomposition** section of Properties.

It writes a blank child inside the same file — one `pushDocCommand`, so a single
undo takes the whole child back — and then opens it, which the breadcrumb
walk-back already supported.

## The child's path

The child's logical path is derived from the element id (`api.pcd`) and steps
aside when the tree already claims it, including when it would collide with the
path of the file that holds it (`shop` in `shop.pcd` becomes `shop-2.pcd`): a
breadcrumb step is identified by its path, so that name is spoken for.

## The `+` affordance

A selected element that owns a sub-diagram draws a small `+` in its bottom-right
corner — a 26 px press target around a 16 px glyph, `role="button"` with the label
**Open sub-diagram of …**. Pressing it opens the child and starts no drag.

## Undo writes the owner's document

Undo and redo of this command write the *owner's* document, not the buffer the
reader is standing in: the gesture leaves the reader inside the child, so a write
through the current ref would have put the parent document into the child slot.
This was reproduced, fixed, and is covered by the browser journey. `f21d95f` also
closed the read path: a root write with no open file could fall through to
`saveText('')` and invent a path, and `writeDocument` parsed the root text before
the trivial root case.

If a child vanishes under a reader — undo, or the `drilldown` line deleted — the
shell walks back to the file that holds the owner with a notice instead of showing
a blank canvas behind a breadcrumb that points nowhere.

## Tests and evidence

Recorded when the change landed: `npm run check`, `npx vitest run` (2347 tests),
`npm run test:perf`, `go test -count=1 -race -cover ./...`,
`bash scripts/check-docs.sh`, `bash scripts/check-jargon.sh main`, the full
`npm run e2e` (403 passed), and the `subdiagram-authoring` browser journey
(context menu → create → open → one undo; Properties → create → `+` reopens; a
system whose id names the file). The guide/menu parity spec gained the menu entry.

Captures produced by that journey, kept as run artefacts in
`test-results/screenshots/`: `subdiagram-created-empty(.png|-dark)`,
`subdiagram-props-empty.png`, `subdiagram-badge(.png|-dark)`. The dark capture was
confirmed dark by reading a pixel (`#1e2126`) rather than by eye.

Not re-run in full for this write-up; observed directly instead: PR #16 CI green
(`403` e2e passed) and the `pages` verify of the follow-up merge `e67330a`
(13 hosted tests passed).

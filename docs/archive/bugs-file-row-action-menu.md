<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: a file row's actions were only there if you hovered it

Source: `bugs.md`, item "Files view: the row actions are hover-only and unnamed".
Branch `fix/presentation-step-list`.

## What was actually broken

Each row ended with `.tree-actions`, the inline Duplicate / Rename / Delete
buttons. That cluster was `display: none` until `.tree-row:hover` or
`:focus-within`, and the application **File & data** menu carries no file
commands. So the actions existed only for a reader who happened to move the
pointer over the row — a reader who did not know they were there had no way to
find them, and a pointer that never enters the tree shows nothing at all.

The row context menu (right-click, or the ContextMenu chord) already offered the
same actions, but a context menu is exactly as discoverable as the knowledge that
there is one.

## Fix: every row carries its own action menu

`web/src/ui/FileTree.tsx`

- `RowMenuButton` renders an always-visible **hamburger** at the row's right edge
  for every file and folder row: `tree-more-<path>`, `MoreIcon`, `data-no-drag`
  (so pressing it never starts a drag), `title`/`aria-label`
  `File actions for <path>` (a path, so a screen reader announces which row the
  control belongs to).
- It opens the *same* `useRowMenu` request the context menu opens, anchored to
  itself — one menu implementation, two ways in. Extracting it from `TreeRow` also
  kept that component inside the complexity gate.
- The inline buttons stay hover-only: they are the shortcut now, not the only way.

`web/src/ui/app.css` — `.tree-more`: `flex: none`, always displayed, with the same
hover/focus treatment as the inline buttons. Focus is visible, so the control is
reachable from the keyboard in row order.

`web/src/ui/strings.ts` — the `File actions for {path}` template, spelled out
rather than composed from a tag.

## Tests

- `web/src/ui/fileTreeRowMenu.test.tsx` — every row (file and folder) has a
  hamburger that is not `hidden` and carries the row's path in its accessible
  name; it opens the shared menu with the file's four entries and the folder's
  two; pressing it neither starts a drag nor opens the file.
- `e2e/bugs-file-row-hamburger.spec.ts` — with the pointer parked far from the
  tree: both hamburgers are visible while the hover-only inline buttons are not;
  the hamburger opens the menu and a file is renamed *through* it (the new row
  keeps its own hamburger); a folder row opens the same menu without a Duplicate
  entry and closes on Escape.

## Validation run

```bash
npx vitest run web/src/ui/fileTreeRowMenu.test.tsx
npx playwright test e2e/bugs-file-row-hamburger.spec.ts
npx playwright test e2e/bug08-long-filenames.spec.ts e2e/bugs-files-panel.spec.ts e2e/ux03-files.spec.ts
npm run check && npx vitest run
```

<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: renaming an element moved the drawing around it

Source: `bugs.md`, item "Renaming an element in the code moves the drawing
around it". Fixed by `b38c562` *Draw a hand-placed drawing where the file says*.

## Observed

Renaming an element in the code view redrew the drawing with its container
somewhere else — a position and a size change caused by a text edit. The report
carried a workspace where `container o15 "Test"` held `o2` and `o1`, stated
`size 488 288` and `z -1`, and every object carried an explicit `position`,
several of them negative.

## Reproduction

The reported document was driven through a real browser (dev server, real
CodeMirror typing) with four probes: a fast rename, a rename typed one keystroke
at a time across the idle-parse threshold, a drag followed by a rename, and a
reload. In every probe the editor canvas kept its own box —
`o15 translate(-48 80) 488x288` before and after, members unchanged — and all ten
`position` lines survived in the file. The same holds at unit level
(`parsePDL` → `docToState` → `loadState`).

So the *editor* never discarded the geometry. What did discard it was every
other renderer: the layout resolver read "no `layout saved` line" as `auto`, so
the diagram cards, the Files preview and `panelcraft render` ran dagre over the
placed drawing. The same file drew the container at `(0, 0)` with its members
scattered while the editor drew it at `(-48, 80)`. Every file the app writes is
in that shape — drags persist as `position` lines and the app never writes the
directive — so this was the standing behaviour of the product, not an edge case.

## Fix

One rule, shared by all renderers, in `web/src/ui/layoutDoc.ts`: a stated
`position` is a saved layout; `layout auto <dir>` still asks for a computed one;
only a document with no positions falls back to implicit auto `LR`. Normative
wording is in `docs/FILE-FORMAT.md` §7.1.

## Tests

- `web/src/ui/layoutDoc.test.ts` — *stated positions are a saved layout, not an
  auto one*, *an explicit auto directive still wins over stated positions*,
  *hide and pin lines alone do not make a saved layout*.
- `web/src/workspace/workspace.test.ts` — *a rename changes the name and nothing
  else about the drawing*, over the reporter's own layout.
- A rendered preview of a placed file that carries no layout directive.

## Evidence

```
npx vitest run web/src/ui/layoutDoc.test.ts web/src/workspace/workspace.test.ts
  ✓ web/src/ui/layoutDoc.test.ts (13 tests)
  ✓ web/src/workspace/workspace.test.ts (44 tests)
  Test Files  2 passed (2)
       Tests  57 passed (57)
```

## Residual

None claimed. If a reporter still sees the *editor* canvas move on a code edit,
the missing piece is the file and a capture of that moment: none of the four
probes reproduces it, and every state that could be constructed kept the
geometry.

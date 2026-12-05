<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: the Files view occasionally did not open from the keyboard

Source: `bugs.md`, item "The Files view occasionally does not open from the
keyboard". Root-caused and fixed by `a6c0dd8` *Stop the arrival focus from
swallowing the reader's own*.

## Observed once

In a full `npm run e2e` run (400 tests, six workers) the journey
*UX-03: keyboard reaches the Files view and comes back with the buffer intact*
failed at its first Files assertion: after `diagrams-view-files.focus()` and
`Enter`, `file-tree` never became visible inside the five-second expectation
window. The test passed alone, passed twelve times under six parallel workers,
and passed in the next full run; the trace was overwritten before it was read.

## Root cause

Not load, and not the switch: the home's *arrival focus*. Coming back to the home
focuses the card that was open, and re-asserted it one frame later because the
Back button that was pressed unmounts and leaves focus on `<body>`. That second
attempt ran unconditionally, so anything the reader focused inside that frame was
overruled — pressing the Files switch with the keyboard lost focus to a card, and
the next Enter opened a drawing instead of the Files view. The switch is a real
`<button type="button">` with an `onClick`, so the key event itself was never the
problem: focus had moved between the press and the answer.

## Fix

The restore now happens only when the reason for it is present — focus fell to
`<body>`. Focus the reader placed inside the arrival frame is left alone.

## Tests

- `web/src/ui/diagrams/DiagramsHome.test.tsx` — *leaves a focus taken during the
  arrival frame alone* (it fails without the fix, because the arrival restore used
  to overrule it), and *restores the arrival focus when the pressed button left
  focus on the body*, which keeps the restore working for the case it exists for.
  Also *focuses the card that was open when returning* and *keeps the arrival
  focus on the search field after a visit to the Files view*.
- `e2e/diagrams-home.spec.ts` — *Back returns focus to the card that opened the
  drawing*, *cards move with the arrow keys, Home, End and Enter*, and *canvas
  shortcuts never reach the hidden editor from the home*.

## Evidence

```
npx vitest run web/src/ui/diagrams/DiagramsHome.test.tsx
  ✓ web/src/ui/diagrams/DiagramsHome.test.tsx (20 tests)
  Test Files  1 passed (1)
       Tests  20 passed (20)

npx playwright test bug08-long-filenames diagrams-home
  ✓ Diagrams home keyboard and focus › Back returns focus to the card that opened the drawing (585ms)
  ✓ Diagrams home keyboard and focus › canvas shortcuts never reach the hidden editor from the home (1.1s)
  …
  20 passed (3.9s)
```

## Why this closes a report that had no reproduction

The original write-up is honest that the mechanism was unknown and lists its best
hypothesis: "the home's arrival focus … re-focuses only when focus fell to
`<body>`. Either that guard is bypassed under load, or focus moves for a reason
not yet identified." The fix found the first branch of that hypothesis to be
literally true of the code as written — the re-focus was *not* guarded — and a
unit test reproduces the stolen focus deterministically by focusing a button in
the arrival frame. A deterministic reproduction of the written hypothesis is
stronger evidence than another passing run, so the item is closed with the fix
rather than left open on "not reproduced".

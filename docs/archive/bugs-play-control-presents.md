<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: the play control presented nothing

Source: `bugs.md`, item "The play control on a file does nothing".

## Observed

Pressing play did not present anything.

## Expected

Play asks which flow to present — the list of that drawing's flows — and then
presents the chosen one. A drawing with a single flow may skip the list, but must
still present.

## What the control does now

The shell's play button (`present-open`) opens the presentation launcher
(`present-launcher`), which lists every flow of the drawing on screen with its
title, one-line purpose, step count and estimated length. Picking a row starts
that flow and hands the shell to presentation mode (`app-shell` carries
`data-presenting="true"`), with the transport in the present dock. Leaving with
`present-exit` or Escape returns to the editor, and presenting never writes to the
file — the document's text is byte-identical afterwards, which the second test
below asserts across two presentations and a reload.

The launcher is keyboard-operable: focus lands on the first flow, the rows are
buttons, and Escape closes the dialog. An empty drawing says so
(`launcher-empty`) instead of showing an empty list.

A drawing with no authored flow still presents: the catalog synthesises a
*Default flow* from the drawing's connections, so pressing play on a file that
never had a flow is a working gesture rather than a dead button.

## Boundary worth stating

The play button presents the drawing the editor is showing. The home's cards
carry no file actions by design — file management lives in the Files view — so
presenting a drawing you have not opened is "open it, then press play". That is a
surface decision, not the reported defect: the control that exists presents.

## Tests

- `web/src/ui/flows/PresentLauncher.test.tsx` — *lists each flow with title,
  purpose, step count and duration*, *uses the singular for a one-step flow*,
  *presents the chosen flow*, *explains an empty file instead of showing an empty
  list*, *focuses the first flow and closes on Escape*, *closes from the close
  button*.
- `e2e/bug10-default-flow.spec.ts` — *the launcher offers the derived flow and
  plays "buys" then "charges"* (chooser → present → step → Escape → the file is
  unchanged), *presenting twice and reloading never appends or duplicates a
  flow*, *the first edit turns the derived flow into one real, saved flow*, *a
  document without connections still gets an element-backed default flow*,
  *stable ids and label overrides survive source editing, undo and reload*.

## Evidence

```
npx vitest run web/src/ui/flows/PresentLauncher.test.tsx
  ✓ web/src/ui/flows/PresentLauncher.test.tsx (6 tests)
  Test Files  1 passed (1)
       Tests  6 passed (6)

npx playwright test bug10-default-flow
  ✓ the launcher offers the derived flow and plays "buys" then "charges" (2.4s)
  ✓ presenting twice and reloading never appends or duplicates a flow (1.6s)
  ✓ the first edit turns the derived flow into one real, saved flow (1.5s)
  ✓ a document without connections still gets an element-backed default flow (1.3s)
  ✓ stable ids and label overrides survive source editing, undo and reload (2.6s)
  5 passed (3.0s)
```

Known flake, recorded rather than hidden: an earlier run of the same spec had
*stable ids and label overrides survive source editing, undo and reload* fail
under parallel load; it passed alone and passed in the run above. It is a timing
flake in that journey, not a defect in the play control, and it is not marked as
fixed by this write-up.

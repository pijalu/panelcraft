<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: a sub-diagram could not be presented, and a flow could not live inside one

Source: `bugs.md`, item "A sub-diagram cannot be presented, and a flow cannot
live inside one" — what was left after the format
([bugs-subdiagram-embedded-format.md](bugs-subdiagram-embedded-format.md)) and the
authoring command
([bugs-subdiagram-authoring.md](bugs-subdiagram-authoring.md)) landed. Branch
`fix/presentation-fullscreen-and-drilldown`.

Two capabilities were missing, and only one of them turned out to be a
capability gap.

## What was actually broken

**Presenting did not enter a sub-diagram.** The presentation shell drew whatever
document the editor was standing in, and its only way to change that was a file
path. A child has no file of its own — it lives inside its owner's block — so a
reader presenting an architecture could never reach the deeper drawing an element
owns, even though the editor's breadcrumb already walked that ownership chain.

**A flow authored in a child did present, but not where it lived.** Flow editing
inside a child already worked (the flows pane edits the document on screen). What
did not work was *playing* it: `useFlowStage` was handed the **file** path
(`activePath`) and looked flows up with `manager.text(path)`. Standing in a child,
that read the **root** file's text, so the launcher never offered the child's
flows, `goto` into a child could not resolve, and a `goto` naming a child left the
reader in the root drawing while the child's beats played. The defect was one of
*address*, not of authoring.

## Fix: one address for a document

A child is addressed by its **logical path** (`api.pcd`), the same string a
`drilldown` line writes and a `goto` may name, and resolved inside the root
document — never a fabricated VFS path. One pair of ports serves the player, the
launcher and the editor's own transport:

- `web/src/ui/documentAddress.ts` — `flattenTree`, `childAt`, `addressText`,
  `ownerAt`, `rootDocOf`: resolve an address to the document that carries it and
  to the element that owns it, without assuming a file.
- `useDocumentAddresses` (in `App.tsx`) — `{ docPath, textOf, openAt }`.
  `docPath` is the reader's own document (`source.label`, else the file), so
  standing inside a child offers that child's flows; `textOf` parses the child out
  of the root text; `openAt` moves the reader to the addressed document.
- `useFlowStage` takes `textOf` / `openAt` as optional ports and falls back to the
  manager, so the editor and the presentation share one resolution.

`openAt` also learned that **asking for the root means stepping out of the child**,
not re-opening the file that is already the one being edited: the root file is in
the workspace, so the old `hasFile` shortcut sent `openFile(root)` and left the
breadcrumb — and the canvas — inside the child.

## Fix: the presentation drills the chain the breadcrumb walks

The presentation reuses the editor's trail rather than inventing a second
ownership model:

- `DrilldownHandle.openByPath(address)` — open the document an address names: walk
  back when the trail already holds it, reset for the root, otherwise resolve the
  node and its owner and push one entry. A missing address is a notice, not a
  broken screen.
- `web/src/ui/PresentHierarchy.tsx` — presentation chrome: the way down (the
  child each element owns) and the way up (a crumb that names the document the
  reader came from), in the top-left of the presentation, above the canvas' own
  click surface. Moving the drawing **pauses** a playing flow and keeps the step
  counter: a beat narrates the drawing it was written for, so advancing behind a
  drawing the beat does not describe would be a lie.

## Fix: a step that leaves a document comes back to it

Two defects in the playback executor surfaced once a `goto` could reach a child:

- **The transport's Next could not finish a frame.** `present-next` called
  `stepTo(index + 1)`, which clamps to the frame's last beat — so at the end of a
  child's flow the story was stuck repeating its last beat forever and the owner
  never resumed. The presentation's Next is now the story's next step
  (`player.next()`), the same thing the canvas' click surface does. Back stays a
  clamped step: a frame the story has left is gone, so stepping back never
  pretends to un-take a `goto`.
- **Returning left the reader in the document the `goto` visited.** `finishFrame`
  restored the parent's plan index but never the parent's document, so the owner's
  closing beat was narrated over the child's drawing. A frame now records whether
  entering it navigated (`opened`) and undoes that on the way out — including when
  the story ends, which returns to the document the story began in.

## Tests

- `web/src/ui/documentAddress.test.ts` (7) — address resolution: root, child,
  nested child, the owning element, and a path that names nothing.
- `web/src/ui/presentDrilldown.test.tsx` (9) — drills into an element's child and
  back with the counter intact, no duplicate crumb, a missing address becomes a
  notice, a move pauses a playing flow and leaves a paused one paused, and Next
  advances the *story* rather than clamping at the frame's last beat.
- `web/src/ui/flows/useFlowPlayer.test.tsx` — the `goto` frame test now also
  asserts the parent document comes back on screen (`['other.pcd', 'main.pcd']`).
- `e2e/bugs-subdiagram-presentation.spec.ts` (3) — the reader drills into
  `api.pcd` and back in a presentation, in both themes; a flow authored inside a
  child presents from where it lives; and an owner's `goto "api.pcd#child"` lands
  in the child's drawing, then hands the reader back to the owner.

The shared `web/src/test/inertDrill.ts` handle keeps every other `PresentLayer`
test honest about the two new required props.

## Validation actually run

```
npx vitest run web/src/ui/documentAddress.test.ts web/src/ui/presentDrilldown.test.tsx \
  web/src/ui/flows/useFlowPlayer.test.tsx
  ✓ web/src/ui/flows/useFlowPlayer.test.tsx (22 tests)
  ✓ web/src/ui/presentDrilldown.test.tsx (9 tests)
  ✓ web/src/ui/documentAddress.test.ts (7 tests)

npx playwright test e2e/bugs-subdiagram-presentation.spec.ts --reporter=list
  ✓ a presentation drills into a sub-diagram and back with the transport intact
  ✓ a flow authored inside a sub-diagram presents where it lives
  ✓ an owner’s step reaches the flow inside its sub-diagram
  3 passed

npm run check          # tsc + tsc -p tsconfig.sw.json + eslint: clean
npm test               # 207 files, 2383 tests passed, coverage thresholds met
go vet ./... && staticcheck ./... && gocyclo -over 15 cmd internal web   # clean
go test -count=1 -race -cover ./...                                      # ok
npx playwright test    # 409 passed (full suite, run alone)
```

Captures reviewed against `docs/STYLE-GUIDE.md`: `present-drill-owner.png`,
`present-drill-child.png`, `present-drill-child-dark.png`,
`present-child-flow.png`, `present-goto-child.png`. One defect found and fixed in
the same change: the hierarchy bar sat on an 8 px inset while the transport row
uses 16 px, so the two pieces of presentation chrome did not share a left edge
(`app.css`, `.present-hierarchy`).

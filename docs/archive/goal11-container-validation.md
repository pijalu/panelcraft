# Goal 11 — containers, membership and ordering, validated in a real browser

Validation record for the container work: draw a boundary over objects, create, move,
resize and nest members, change and remove `Contained by`, and run the four ordering
commands from both the canvas context menu and the Properties pane. Everything below was
driven in Chromium through real pointer and keyboard input against the built bundle
(`npm run build` → `npm run preview`), in the light theme, the dark theme and a 480 px
narrow viewport.

Reproduce with:

```bash
npm run build && npx playwright test e2e/container-membership.spec.ts
```

the captures land in `test-results/screenshots/` (gitignored run artifacts, refreshed by
any full `npx playwright test`). The spec asserts the document text, the paint order of the
object layer, the Properties panel state and the undo journal, so the record below is what
the browser actually did, not what the source appears to promise.

## Capture → requirement

| Capture | Requirement it answers | What the capture shows |
|---|---|---|
| `container-membership-properties-light.png` | subdued rounded boundary behind its contents, upper-left title, legible children (light) | Dashed muted boundary with an 8 px corner radius, no fill, painted under its members; "Group 1" pinned top-left; both members fully legible while the boundary is the selection |
| `container-membership-properties-dark.png` | the same three qualities in the dark theme | Same layering and title; member cards and their letters keep full contrast against the dark surface; boundary stays the quietest element |
| `container-membership-nested-light.png` | nesting: one parent per child, outer boundary behind inner | "Group 1" holds member B and the inner boundary; "Group 2" holds A; both captions readable, outer painted first, inner above it, members above both |
| `container-membership-nested-dark.png` | nesting in the dark theme | Same structure and stacking, no title lost to a member card |
| `container-membership-light.png` | quick-add path (keyboard `8`) plus a drawn boundary in the same document | Group 1 with its members, a second boundary at the default spot, both titled and rounded |
| `container-membership-dark.png` | the same in the dark theme | Identical structure; the focused-away boundary fades with its caption, never leaving a floating label |
| `container-membership-narrow-canvas.png` | drawing a boundary at 480 px | Boundary drawn by pointer drag in the narrow viewport, enclosing A only, selected on release |
| `container-membership-narrow.png` | membership and ordering controls usable in a 480 px drawer | `Contained by`, direct members with Remove, and all four Arrange buttons inside the drawer; ordering from the drawer moves the object in the paint order |
| `container-membership-narrow-menu.png` | the four ordering commands reachable from the canvas menu at 480 px | Context menu → Arrange open, all four commands visible and inside the viewport, the submenu clear of its parent's rows |
| `container-membership-title-crossing-light.png` | a boundary drawn flush on its container's title line keeps the name readable (light) | "Group 1" broken around the inner boundary's dashed top edge, which runs through the caption band; nothing is selected, so no handle sits on the name |
| `container-membership-title-crossing-dark.png` | the same crossing in the dark theme | Same break around the glyphs; the caption stays legible against the dark surface |

Behaviours asserted without a dedicated capture (they are state, not pixels): the armed
boundary tool cancels with Escape without touching the document; the drawn rectangle
claims exactly the objects it fully encloses; shrinking the boundary drops the member it no
longer holds and one undo restores geometry and membership together; `Contained by` unset
removes the member and one undo restores it; each of the four ordering commands changes the
paint order identically from both surfaces and is undone by one step; a cycle-forming parent
is offered as a disabled choice with its reason.

## Defects found by this validation

### 1. A selected boundary dimmed its own members to 25% — fixed

**Expected:** children stay legible while the boundary is selected.
**Observed:** selecting a boundary washed out every non-selected object, including the
members the boundary exists to hold; text and cards dropped to `opacity: 0.25`
(`container-membership-properties-light.png` before the fix). The cause was the
dependencies-view focus fade: it treats a connector as adjacency and nothing else, so a
boundary with no connectors faded its entire contents.
**Fix:** containment counts as adjacency (`web/src/ui/deps/depsDoc.ts`,
`containmentFamily`) — a boundary keeps its whole membership subtree crisp, and a member
keeps the boundary it sits in crisp. Unit-covered in `depsDoc.test.ts`; the regression is
asserted in the spec (`a`/`b` must not carry `pc-faded` while the boundary is selected,
`far` must).

### 2. A boundary's name was painted under its members — fixed

**Expected:** the upper-left title is readable.
**Observed:** with a member drawn hard against the boundary's top-left corner, the member
card covered the name completely — only a stray glyph showed
(`container-membership-nested-light.png` before the fix). The title lived inside the
boundary group, which is painted below its members by design.
**Fix:** the name is now a caption in the label layer, above objects and links
(`captionGlyphs` in `web/src/engine/render/shapes.ts`, `patchCaptions` in
`scenegraph.ts`). It fades and moves with its boundary, is `aria-hidden` (the object group
already carries the name, so nothing is announced twice) and takes no pointer events.
Unit-covered in `scenegraph.test.ts` and `shapes.test.ts`.

### 3. A narrow-width submenu opened on top of its own parent menu — fixed

**Expected:** Arrange opens beside the context menu without hiding the rows around it.
**Observed:** at 480 px neither side of the 220 px-wide parent menu had room for the 165 px
submenu; it flipped left, was clamped to the viewport margin, and landed over the parent's
lower rows (`container-membership-narrow-menu.png` before the fix). The reader lost sight
of the menu the submenu belongs to.
**Fix:** the submenu picks the side that covers least of its parent menu
(`placeSubmenu`, `web/src/ui/menuModel.ts`); at 480 px that is the right-hand side, clear
of the rows. Unit-covered in `menuModel.test.ts`.

### 4. A boundary drawn on its parent's title line cut through the name — fixed

**Expected:** the container's name stays readable whatever the author draws on top of it.
**Observed:** with an inner boundary drawn 20 px inside its container, the inner top edge ran
straight through "Group 1" (`container-membership-nested-light.png` before the fix): the
caption lives in the label layer above the objects, so nothing broke the dashed line where it
crossed the glyphs.
**Fix:** the caption carries a canvas-coloured halo (`stroke: var(--pc-canvas)` +
`paint-order: stroke` on `.pc-label-title` in `web/src/ui/app.css`), the same technique the
drag readouts already use. The author's geometry is untouched — a boundary is still allowed to
sit flush against its container's top edge. Asserted in `e2e/container-membership.spec.ts`:
the spec proves the inner edge falls inside the caption's band (so the case is real, not
avoided by the fixture) and that the halo is applied; the crossing is captured in
`container-membership-title-crossing-{light,dark}.png`.

### 5. Decomposition reported a missing relation as a fault, with a raw identifier — fixed

**Expected:** an element the author has not decomposed yet shows an empty state.
**Observed:** the section printed `"o1" has no drilldown line` in the warning colour for every
such element (`container-membership-narrow.png` before the fix) — an alarm about work not yet
done, quoting an id that appears nowhere else in the panel.
**Fix:** a missing relation is a `null` target now, so the section draws *No subordinate
diagram yet* and the picker beside it (`web/src/ui/useDrilldown.ts`, `targetOf`). The one path
that really refuses to open something — asking an element with no child diagram to open one —
names the element and points at the section that sets the relation
(`noSubdiagram` in `web/src/ui/drillTrail.ts`). Unit-covered in `drilldown.test.tsx` and
`drillTrail.test.ts`; the empty state is asserted in the light/dark and narrow e2e runs.

## One thing left as it is

- **While a child boundary is selected, its own edge highlight and resize handles paint over
the parent's name** (`container-membership-nested-dark.png`): the overlay layer is above the
label layer because the handles have to stay grabbable. The halo keeps the glyphs readable
underneath, and the occurrence is transient — it ends with the selection — so no rule was
added to keep overlays off captions.

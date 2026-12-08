<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bugs: two e2e waits that named the wrong thing

Source: `bugs.md`, items "A geometry test waits for the object, not for the drag"
and "Scrolling to the step inspector can hold a replaced element". Found while
validating the deployment-evidence fix, in CI run `48115769843`. Branch `main`.

## 1. The geometry wait passed on a line another drag had written

`e2e/p1-geometry.spec.ts` — "F-14: dragging commits positions; a reload
reproduces them exactly" failed with

```
- "c": "translate(476 20)"
+ "c": "translate(420 40)"
```

c was back where the layout had put it after the reload, i.e. c's own drag was
never stored.

The test already knew this trap: its comment explains that an earlier version
waited for `position a (`, which the *first* drag had written, so the reload
raced the last drag's debounced write. It then waited for `position c (` — the
same mistake one step further along. Persisting a drag writes the whole layout,
so after dragging a and b the store already holds c's line with the coordinate
the auto layout gave it. Measured with a temporary probe that dragged only a and
b and then read the stored file:

```
["position a (80, 64)","position b (200, 80)","position c (420, 40)"]
```

`420, 40` is exactly what the reload came back with: the poll was satisfied
before c moved, and the reload aborted the pending write.

**Fix** — the wait now names the coordinate c had before its own drag and
requires the stored line to change:

```ts
const settled = positionOf(await opfsWorkspaceText(page, 'untitled.pcd'), 'c');
await dragObject(page, 'c', 56, -16);
await expect
  .poll(() => opfsWorkspaceText(page, 'untitled.pcd').then((text) => positionOf(text, 'c')))
  .not.toBe(settled);
```

`positionOf` is a small helper next to `transforms`, so the wait reads the same
`position <id> (x, y)` line the reload will read.

## 2. The inspector scroll held an element a re-render had replaced

`e2e/step-properties.spec.ts` — "selected message step properties (light)"
failed with

```
Error: locator.scrollIntoViewIfNeeded: Element is not attached to the DOM
  - attempting scroll into view action
    - waiting for element to be stable
```

from `showInspector()`. The assertions immediately before it (the inspector's
fields and their bounds) had passed, and the page snapshot at failure shows the
step selected with its inspector rendered — so the inspector was there; the
element the scroll had resolved was replaced between resolving and scrolling.
The inspector renders from the flow's resolved step, and a document commit in
between rebuilds that subtree.

**Fix** — the scroll retries, re-resolving the locator:

```ts
await expect(async () => {
  await page.getByTestId('insp-shared-style').scrollIntoViewIfNeeded({ timeout: 1_000 });
}).toPass();
```

The assertions about the inspector's contents are untouched; only the action that
needs it in view re-resolves.

## Validation run

```bash
npx playwright test e2e/p1-geometry.spec.ts --repeat-each=3 --workers=3
npx playwright test e2e/step-properties.spec.ts --repeat-each=2 --workers=2
npx playwright test            # 418 passed
npm run check
```

CI run `48120244282` — all 20 steps green, including `e2e smoke`. Pages run
`48122957359` deployed `3ddfbb1` and its own evidence step passed
(`node v24.22.3 on linux/x64`, `Assets verified byte-identical: 5/5`).

## Honest note on item 2

The detachment never reproduced locally: the spec passes here repeatedly, and
only CI hit it. It is fixed from the CI error and the page snapshot — the failing
call is the scroll, and re-resolving a locator is the supported answer to a
replaced node — but unlike item 1 there is no local failing run behind it. If it
returns, the next step is the trace: count how often the inspector subtree is
rebuilt while a step is selected.

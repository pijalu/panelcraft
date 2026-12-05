// SPDX-License-Identifier: GPL-3.0-only
// Goal 11 — containers and ordering, driven through real pointer and keyboard
// input: the armed boundary tool draws its rectangle and claims the elements it
// fully encloses, moving and resizing re-derive membership on commit, Properties
// changes and removes "Contained by", both menu surfaces run the four ordering
// commands, and every action is one undo step (FILE-FORMAT §3, §3.4).
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { chooseAppMenu, choosePanelMenu, openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

const DOC = `pcd 1.0

system a "A"
system b "B"
system far "Far"

layout saved
position a (80, 80)
position b (320, 80)
position far (640, 380)
`;

/** A compact document that fits the canvas beside a 480 px wide viewport. */
const NARROW_DOC = `pcd 1.0

system a "A"
system b "B"

layout saved
position a (60, 60)
position b (260, 60)
`;

async function seed(page: Page): Promise<void> {
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'palette', 'props']);
  await expect(page.locator('.cm-content')).toContainText('pcd 1.0');
  await seedCode(page, DOC);
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);
}

const content = (page: Page) => page.locator('.cm-content');

/** Members of the boundary, read from the saved document (source of truth). */
async function boundaryMembers(page: Page): Promise<string[]> {
  const text = await content(page).innerText();
  const found = /contains ([^\n}]+)/.exec(text);
  if (found === null) return [];
  return (found[1] ?? '').trim().split(/\s+/).sort();
}

/** One history step through the header journal, the way a person would. */
async function history(page: Page, direction: 'undo' | 'redo'): Promise<void> {
  await chooseAppMenu(page, 'history-open');
  await page.getByTestId(`history-${direction}`).click();
  await page.getByTestId('history-close').click();
}

/** Screen point of a world coordinate, using the controller's own viewport. */
async function canvasPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId('canvas').boundingBox())!;
  const t = await page.getByTestId('canvas').evaluate((el) => {
    const g = el.querySelector('g');
    const m = g?.getAttribute('transform') ?? '';
    const found = /translate\(([-\d.]+),\s*([-\d.]+)\)\s*scale\(([\d.]+)\)/.exec(m);
    return found === null
      ? { x: 0, y: 0, k: 1 }
      : { x: Number(found[1]), y: Number(found[2]), k: Number(found[3]) };
  });
  return { x: box.x + t.x + x * t.k, y: box.y + t.y + y * t.k };
}

/** Draw a rectangle on the canvas with the armed boundary tool. */
async function dragRect(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  const start = await canvasPoint(page, from.x, from.y);
  const end = await canvasPoint(page, to.x, to.y);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}

/** Arm the boundary tool from the palette, then draw the rectangle. */
async function drawRect(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await page.getByTestId('palette-group').click();
  await dragRect(page, from, to);
}

/** Drag an object by its painted centre to a world coordinate. */
async function dragTo(page: Page, id: string, to: { x: number; y: number }): Promise<void> {
  const box = (await page.getByTestId('canvas').locator(`g.pc-obj[data-id="${id}"]`).boundingBox())!;
  const target = await canvasPoint(page, to.x, to.y);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await page.mouse.up();
}

/**
 * Click a world point. A container's interior carries no painted fill, so a
 * locator click resolves its hit target to the canvas root and Playwright
 * refuses it; a person selects the boundary by clicking its empty inside.
 */
async function clickWorld(page: Page, x: number, y: number): Promise<void> {
  const p = await canvasPoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Paint order of the object layer, bottom first — what the ordering commands move. */
async function paintOrder(page: Page): Promise<string[]> {
  return page
    .getByTestId('canvas')
    .locator('.pc-layer-objects g.pc-obj')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-id') ?? ''));
}

/** Members of the boundary the reader sees in the panel. */
async function members(page: Page): Promise<string[]> {
  const rows = page.getByTestId('prop-members').locator('.prop-row-name');
  return (await rows.allInnerTexts()).map((name) => name.trim());
}

/**
 * Direct members of one boundary, read out of the saved document. `boundaryMembers`
 * only answers for a document with a single boundary, so nesting needs the id.
 */
async function membersOf(page: Page, boundaryId: string): Promise<string[]> {
  const text = await content(page).innerText();
  const found = new RegExp(`${boundaryId} [^\\n]*\\{[^}]*contains ([^\\n}]+)`).exec(text);
  if (found === null) return [];
  return (found[1] ?? '').trim().split(/\s+/).sort();
}

/** Close-up of the canvas, for judging what the boundary actually paints. */
async function canvasShot(page: Page, name: string): Promise<void> {
  await capture(page, name, { clip: (await page.getByTestId('canvas').boundingBox())! });
}

/** Drag the resize handle nearest a world coordinate to another world coordinate. */
async function dragHandle(
  page: Page,
  at: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  const target = await canvasPoint(page, at.x, at.y);
  const centres = await page
    .getByTestId('canvas')
    .locator('.pc-resize-handle')
    .evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }),
    );
  const [nearest] = centres.sort(
    (a, b) => (a.x - target.x) ** 2 + (a.y - target.y) ** 2 - ((b.x - target.x) ** 2 + (b.y - target.y) ** 2),
  );
  if (nearest === undefined) throw new Error('no resize handle is painted for the selection');
  const end = await canvasPoint(page, to.x, to.y);
  await page.mouse.move(nearest.x, nearest.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
}

/** The four ordering commands and the paint order each one produces here. */
const ORDER_CASES = [
  { label: 'Bring to front', testid: 'prop-order-front', id: 'a', expect: ['o1', 'b', 'far', 'a'] },
  { label: 'Bring forward', testid: 'prop-order-forward', id: 'a', expect: ['o1', 'b', 'a', 'far'] },
  { label: 'Send backward', testid: 'prop-order-backward', id: 'a', expect: ['a', 'o1', 'b', 'far'] },
  { label: 'Send to back', testid: 'prop-order-back', id: 'b', expect: ['b', 'o1', 'a', 'far'] },
] as const;

/** Run one ordering command from the canvas context menu (Arrange submenu). */
async function orderFromMenu(page: Page, id: string, label: string): Promise<void> {
  const obj = page.getByTestId('canvas').locator(`g.pc-obj[data-id="${id}"]`);
  await obj.click();
  await obj.click({ button: 'right' });
  await page.getByTestId('ctx-arrange').click();
  await page.getByTestId('context-menu').getByRole('menuitem', { name: label, exact: true }).click();
}

for (const theme of ['light', 'dark'] as const) {
  test(`container drawing, membership and ordering (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await seed(page);
    const canvas = page.getByTestId('canvas');

    // ---- 1. the armed boundary tool draws its rectangle ---------------------
    // Escape first proves the armed tool cancels without a document change.
    await page.getByTestId('palette-group').click();
    await expect(canvas).toHaveClass(/pc-tool-armed/);
    await page.keyboard.press('Escape');
    await expect(canvas).not.toHaveClass(/pc-tool-armed/);
    // Every boundary kind arms the same tool, and the notice names the kind that
    // is armed — a container is drawn, not dropped at a default size.
    await page.getByTestId('palette-container').click();
    await expect(canvas).toHaveClass(/pc-tool-armed/);
    await expect(canvas).toHaveAttribute('data-tool-kind', 'container');
    await expect(canvas).toHaveAttribute('aria-description', /Container tool armed/);
    await page.keyboard.press('Escape');
    await expect(canvas).not.toHaveClass(/pc-tool-armed/);
    await page.getByTestId('palette-component').click();
    await expect(canvas).toHaveAttribute('data-tool-kind', 'component');
    await page.keyboard.press('Escape');
    await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
    await expect(content(page)).not.toContainText('group ');

    // The drawn rectangle encloses A and B (and not Far).
    await drawRect(page, { x: 40, y: 40 }, { x: 520, y: 200 });
    await expect(canvas.locator('g.pc-obj')).toHaveCount(4);
    await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveCount(1);
    // The write carries the drawn geometry, the membership and the automatic
    // stacking: the boundary sits below its contents.
    await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);
    await expect(content(page)).toContainText('group ');
    await expect(content(page)).toContainText('z -1');
    await expect(canvas).not.toHaveClass(/pc-tool-armed/);

    // One undo removes geometry, membership and order together.
    await history(page, 'undo');
    await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
    await expect(content(page)).not.toContainText('contains');
    await expect(content(page)).not.toContainText('z -1');
    await history(page, 'redo');
    await expect(content(page)).toContainText('contains a b');

    // ---- 2. Properties exposes the membership ------------------------------
    await canvas.locator('g.pc-obj[data-id="a"]').click();
    // Decomposition of an element that was never given a child diagram is an
    // empty state, not a warning: no identifier in alarm colour for something
    // the author has not done wrong.
    await expect(page.getByTestId('prop-drill-empty')).toHaveText('No subordinate diagram yet');
    await expect(page.getByTestId('prop-drill-problem')).toHaveCount(0);
    await expect(page.getByTestId('prop-contained-by')).toHaveValue(/o\d+/);
    const parent = await page.getByTestId('prop-contained-by').inputValue();
    await page.getByTestId('prop-contained-by').selectOption('');
    await expect.poll(() => boundaryMembers(page)).toEqual(['b']);
    await page.getByTestId('prop-contained-by').selectOption(parent);
    await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);

    // The boundary lists its direct members and can drop one.
    await clickWorld(page, 60, 180);
    await expect(canvas.locator(`g.pc-obj[data-id="${parent}"]`)).toHaveClass(/pc-selected/);
    // A selected boundary keeps its own contents crisp: the membership is a
    // relation like a connector, so the focus fade must not wash out the very
    // children the author is arranging.
    await expect(canvas.locator('g.pc-obj[data-id="a"]')).not.toHaveClass(/pc-faded/);
    await expect(canvas.locator('g.pc-obj[data-id="b"]')).not.toHaveClass(/pc-faded/);
    await expect(canvas.locator('g.pc-obj[data-id="far"]')).toHaveClass(/pc-faded/);
    expect((await members(page)).sort()).toEqual(['A', 'B']);
    await page.getByTestId('prop-member-remove-a').click();
    await expect.poll(() => boundaryMembers(page)).toEqual(['b']);
    await history(page, 'undo');
    await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);
    await canvasShot(page, `container-membership-properties-${theme}`);

    // ---- 3. moving out and back re-derives membership ----------------------
    await dragTo(page, 'a', { x: 400, y: 420 });
    await expect.poll(() => boundaryMembers(page)).toEqual(['b']);
    await history(page, 'undo');
    await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);

    // ---- 4. member resize re-derives membership ----------------------------
    // Shrinking the boundary past A's footprint drops it on commit; one undo
    // restores geometry and membership together.
    await clickWorld(page, 60, 180);
    await expect(canvas.locator(`g.pc-obj[data-id="${parent}"]`)).toHaveClass(/pc-selected/);
    await dragHandle(page, { x: 520, y: 120 }, { x: 160, y: 120 });
    await expect.poll(() => boundaryMembers(page)).toEqual([]);
    await history(page, 'undo');
    await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);
    await expect(content(page)).toContainText('size 480 160');

    // ---- 5. ordering commands from the canvas context menu -----------------
    await canvas.locator('g.pc-obj[data-id="a"]').click();
    await canvas.locator('g.pc-obj[data-id="a"]').click({ button: 'right' });
    const menu = page.getByTestId('context-menu');
    await expect(menu).toBeVisible();
    // The menu budget held: the four commands live in Arrange, not at the top.
    const topLevel = (await menu.getByRole('menuitem').allInnerTexts()).map((t) => t.trim());
    expect(topLevel).not.toContain('Bring to front');
    await page.getByTestId('ctx-arrange').click();
    for (const label of ['Bring to front', 'Bring forward', 'Send backward', 'Send to back']) {
      await expect(menu.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
    }
    await page.keyboard.press('Escape');
    for (const c of ORDER_CASES) {
      await orderFromMenu(page, c.id, c.label);
      await expect.poll(() => paintOrder(page)).toEqual([...c.expect]);
      await history(page, 'undo');
      await expect.poll(() => paintOrder(page)).toEqual(['o1', 'a', 'b', 'far']);
    }

    // ---- 6. the same four commands from the Properties panel ---------------
    for (const c of ORDER_CASES) {
      await canvas.locator(`g.pc-obj[data-id="${c.id}"]`).click();
      await expect(page.getByTestId(c.testid)).toBeEnabled();
      await page.getByTestId(c.testid).click();
      await expect.poll(() => paintOrder(page)).toEqual([...c.expect]);
      await history(page, 'undo');
      await expect.poll(() => paintOrder(page)).toEqual(['o1', 'a', 'b', 'far']);
    }
    // `Bring forward` on the topmost object has no neighbour to cross.
    await canvas.locator('g.pc-obj[data-id="b"]').click();
    await page.getByTestId('prop-order-front').click();
    await expect(page.getByTestId('prop-order-forward')).toBeDisabled();
    await expect(content(page)).toContainText('z 1');
    await history(page, 'undo');
    await expect(content(page)).not.toContainText('z 1');

    // ---- 7. keyboard-only path keeps working -------------------------------
    // Clicking empty canvas clears the selection; the quick-add key then places a
    // boundary at the default spot — no drawing, and no arming behind the user.
    await clickWorld(page, 100, 300);
    await expect(canvas.locator('g.pc-obj.pc-selected')).toHaveCount(0);
    const before = await canvas.locator('g.pc-obj').count();
    await page.keyboard.press('8'); // palette position 8 is the boundary
    await expect(canvas.locator('g.pc-obj')).toHaveCount(before + 1);
    await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveCount(2);
    await expect(canvas).not.toHaveClass(/pc-tool-armed/);

    await canvasShot(page, `container-membership-${theme}`);

    const violations = (await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze()).violations.flatMap((violation) =>
      violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`));
    expect(violations, violations.join('\n')).toEqual([]);
  });

  test(`a boundary nested inside another keeps one parent each (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await seed(page);
    const canvas = page.getByTestId('canvas');

    // Outer boundary over A and B, then an inner one over A alone.
    await drawRect(page, { x: 40, y: 40 }, { x: 520, y: 200 });
    await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);
    await drawRect(page, { x: 60, y: 60 }, { x: 260, y: 150 });
    await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveCount(2);
    // The inner boundary claims A; the outer keeps B and now holds the inner
    // boundary itself — one parent per child, nearest boundary wins.
    await expect.poll(() => membersOf(page, 'o1')).toEqual(['b', 'o2']);
    await expect.poll(() => membersOf(page, 'o2')).toEqual(['a']);
    // The nested boundary leaves the stack in order: outer first (subdued),
    // inner over it, members over both.
    await expect.poll(() => paintOrder(page)).toEqual(['o1', 'o2', 'a', 'b', 'far']);
    await canvasShot(page, `container-membership-nested-${theme}`);

    // A's `Contained by` resolves to the innermost boundary, and the inner
    // boundary itself is contained by the outer one.
    await canvas.locator('g.pc-obj[data-id="a"]').click();
    const innerId = await page.getByTestId('prop-contained-by').inputValue();
    expect(innerId).toBe('o2');
    // Selecting the nested boundary means clicking its own empty inside. Clear the
    // selection first: a member's resize handles sit near this point and would
    // take the press instead.
    await page.keyboard.press('Escape');
    await clickWorld(page, 70, 70);
    await expect(canvas.locator('g.pc-obj[data-id="o2"]')).toHaveClass(/pc-selected/);
    await expect(page.getByTestId('prop-contained-by')).toHaveValue('o1');
    // Pulling the inner boundary out of the outer one leaves both intact: the
    // outer keeps the member that is still inside it, the inner keeps its own.
    await page.getByTestId('prop-contained-by').selectOption('');
    await expect.poll(() => membersOf(page, 'o1')).toEqual(['b']);
    await expect.poll(() => membersOf(page, 'o2')).toEqual(['a']);
    await history(page, 'undo');
    await expect.poll(() => membersOf(page, 'o1')).toEqual(['b', 'o2']);

    // Each drawn boundary is one undo step, innermost first.
    await history(page, 'undo');
    await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveCount(1);
    await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);
    await history(page, 'undo');
    await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveCount(0);
  });

  test(`a boundary drawn on its container's title line keeps the name readable (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await seed(page);
    const canvas = page.getByTestId('canvas');

    await drawRect(page, { x: 40, y: 40 }, { x: 520, y: 200 });
    // The container's name hangs 16 px below its top edge, so an inner boundary
    // whose top edge lands on that line runs a dash straight through the name.
    // Legibility comes from the caption's own halo, never from moving the
    // author's geometry.
    await drawRect(page, { x: 60, y: 60 }, { x: 260, y: 150 });
    await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveCount(2);
    // The geometry really does cross: the assertion is not satisfied by a test
    // document that happens to keep the lines apart.
    const title = canvas.locator('.pc-caption text.pc-label-title').first();
    await expect(title).toHaveText('Group 1');
    const band = (await title.boundingBox())!;
    const innerTop = await canvas
      .locator('g.pc-obj[data-id="o2"] rect')
      .first()
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(innerTop).toBeGreaterThan(band.y + 1);
    expect(innerTop).toBeLessThan(band.y + band.height - 1);
    // …and the name carries a halo, so the dashes break around the glyphs
    // instead of cutting them.
    const halo = await title.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { paintOrder: cs.paintOrder, strokeWidth: cs.strokeWidth };
    });
    expect(halo.paintOrder).toBe('stroke');
    expect(Number.parseFloat(halo.strokeWidth)).toBeGreaterThan(0);
    await expect.poll(() => membersOf(page, 'o1')).toEqual(['b', 'o2']);
    // Capture with nothing selected: a selection handle would sit on the name and
    // hide the very thing this capture is evidence for.
    await page.keyboard.press('Escape');
    await expect(canvas.locator('g.pc-obj.pc-selected')).toHaveCount(0);
    await expect(canvas.locator('.pc-resize-handle')).toHaveCount(0);
    await canvasShot(page, `container-membership-title-crossing-${theme}`);
  });
}

test('a narrow viewport keeps the container controls usable', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 900 });
  await openEditor(page);
  // At this width every panel is a drawer over the canvas, so the document is
  // authored and then the drawer is dismissed before the canvas is used.
  await openWorkspacePanels(page, ['code']);
  await seedCode(page, NARROW_DOC);
  const canvas = page.getByTestId('canvas');
  await expect(canvas.locator('g.pc-obj')).toHaveCount(2);
  await choosePanelMenu(page, 'code', 'close-code');

  // Arm the boundary tool in the palette drawer, then close it so the drawing
  // drag reaches the canvas underneath.
  await chooseAppMenu(page, 'view-panel-palette');
  await page.getByTestId('palette-group').click();
  await choosePanelMenu(page, 'palette', 'close-palette');
  await expect(page.getByTestId('drawer-backdrop')).toHaveCount(0);
  await expect(canvas).toHaveClass(/pc-tool-armed/);

  // The rectangle encloses A only; B stays outside the boundary.
  await dragRect(page, { x: 50, y: 50 }, { x: 235, y: 135 });
  await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveCount(1);
  await expect(canvas.locator('g.pc-obj.pc-selected')).toHaveClass(/pc-kind-group/);
  await capture(page, 'container-membership-narrow-canvas');

  // The drawn boundary's own controls fit the narrow Properties drawer.
  await chooseAppMenu(page, 'view-panel-props');
  await expect(page.getByTestId('prop-contained-by')).toBeVisible();
  // An element with no child diagram reads as an empty state at this width too,
  // rather than as a warning quoting its identifier.
  await expect(page.getByTestId('prop-drill-empty')).toBeVisible();
  await expect(page.getByTestId('prop-drill-problem')).toHaveCount(0);
  expect(await members(page)).toEqual(['A']);
  const order = page.getByTestId('prop-order-front');
  await order.scrollIntoViewIfNeeded();
  const box = (await order.boundingBox())!;
  // The drawer must not clip a control out of reach, horizontally or vertically.
  expect(box.x + box.width).toBeLessThanOrEqual(480);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  await capture(page, 'container-membership-narrow');

  // Ordering works from the drawer as well: one command, one document change.
  await order.click();
  // The boundary was already painted first, so bringing it to front moves it
  // above its own member.
  await expect.poll(() => paintOrder(page)).toEqual(['a', 'b', 'o1']);
  await choosePanelMenu(page, 'props', 'close-props');

  // And from the canvas context menu at this width, without falling off-screen.
  // A boundary carries no painted fill, so it is picked by clicking its own empty
  // inside — a locator click would be intercepted by the member on top of it.
  const inside = await canvasPoint(page, 60, 128);
  await page.mouse.click(inside.x, inside.y);
  await expect(canvas.locator('g.pc-obj.pc-kind-group')).toHaveClass(/pc-selected/);
  await page.mouse.click(inside.x, inside.y, { button: 'right' });
  await page.getByTestId('ctx-arrange').click();
  const sendBack = page.getByTestId('context-menu').getByRole('menuitem', { name: 'Send to back', exact: true });
  const menuBox = (await sendBack.boundingBox())!;
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(480);
  // The open menu is the evidence that the commands are reachable at this width.
  await capture(page, 'container-membership-narrow-menu');
  await sendBack.click();
  await expect.poll(() => paintOrder(page)).toEqual(['o1', 'a', 'b']);
});

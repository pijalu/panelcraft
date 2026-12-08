// SPDX-License-Identifier: GPL-3.0-only
// Item: "Presentation has no fullscreen mode". The play bar's control used to
// present without ever asking the browser for the screen, so a presenter in front
// of an audience kept the browser chrome. The claims checked here are the ones a
// headless run can hold either way: the control exists, it asks, and the
// presentation survives the answer. A refusal is a legitimate answer — the
// platform or the permissions policy decides — so both branches are covered:
//
//   granted  → the screen is the presentation's, the transport stays reachable,
//              the control toggles back out, and Escape still leaves.
//   refused  → the dock says so, and every transport control still works.
//
// What must never happen is the old behaviour: a control that does nothing and
// says nothing.
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openFlowSteps, openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

const DOC = `pcd 1.0

person ada "Ada"
system shop "Shop"
system bank "Bank"

ada -> shop : "browses" as L2
shop -requests-> bank : "charge" as L1

flow "Checkout" as main {
  intro "Kick off"
  L2 : "pay"
  L1 : "charge card"
  conclusion "done"
}
`;

async function seedPresenting(page: Page): Promise<void> {
  await openEditor(page);
  await openWorkspacePanels(page);
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('pcd 1.0');
  await seedCode(page, DOC);
  await openFlowSteps(page);
  await expect(page.getByTestId('flow-row-main')).toBeVisible({ timeout: 5000 });
  // The play bar only exists while a flow runs, so start it the way a reader does.
  await page.getByTestId('flow-play-main').click();
  await page.getByTestId('pb-present').click();
  await expect(page.getByTestId('present-dock')).toBeVisible();
}

/** Whether the document currently holds the screen. */
const fullscreenHeld = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.fullscreenElement !== null);

/** Wait until the request produced an answer: the screen, or a reason why not. */
async function awaitAnswer(page: Page): Promise<boolean> {
  await expect
    .poll(async () => (await fullscreenHeld(page)) || (await page.getByTestId('present-notice').count()) > 0)
    .toBe(true);
  return fullscreenHeld(page);
}

const counterIndex = async (page: Page): Promise<number> => {
  const text = (await page.getByTestId('present-counter').textContent()) ?? '0 / 0';
  return Number(text.split('/')[0]?.trim());
};

test.describe('presentation fullscreen', () => {
  test('the transport offers the screen and asks the browser for it', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await seedPresenting(page);
    const control = page.getByTestId('present-fullscreen');
    await expect(control).toBeVisible();
    await expect(control).toHaveAttribute('aria-pressed', 'false');
    await expect(control).toHaveAttribute('aria-label', 'Fullscreen');
    await capture(page, 'presentation-fullscreen-control');

    await control.click();
    if (await awaitAnswer(page)) {
      await expect(control).toHaveAttribute('aria-pressed', 'true');
      await expect(control).toHaveAttribute('aria-label', 'Exit fullscreen');
      await capture(page, 'presentation-fullscreen-granted');
      // The transport travels with the screen: the same controls, still usable.
      await expect(page.getByTestId('present-dock')).toBeVisible();
      const before = await counterIndex(page);
      await page.getByTestId('present-next').click();
      await expect.poll(() => counterIndex(page)).toBe(before + 1);
      // The same control gives the screen back; the flow keeps running.
      await control.click();
      await expect.poll(() => fullscreenHeld(page)).toBe(false);
      await expect(control).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('present-dock')).toBeVisible();
    } else {
      const notice = page.getByTestId('present-notice');
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('the presentation still works');
      await capture(page, 'presentation-fullscreen-refused');
      // A refused request leaves the presentation usable.
      const before = await counterIndex(page);
      await page.getByTestId('present-next').click();
      await expect.poll(() => counterIndex(page)).toBe(before + 1);
      await page.getByTestId('present-restart').click();
      await expect.poll(() => counterIndex(page)).toBe(1);
    }
    expect(errors).toEqual([]);
  });

  test('leaving the presentation gives the screen back', async ({ page }) => {
    await seedPresenting(page);
    await page.getByTestId('present-fullscreen').click();
    await awaitAnswer(page);
    await page.getByTestId('present-exit').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'false');
    await expect.poll(() => fullscreenHeld(page)).toBe(false);
    await expect(page.locator('[data-testid="canvas"]')).toBeVisible();
  });

  test('Escape releases the screen and ends the presentation', async ({ page }) => {
    await seedPresenting(page);
    await page.getByTestId('present-fullscreen').click();
    const held = await awaitAnswer(page);
    // Escape is the presentation's own documented exit, and the browser's own way
    // out of fullscreen. One key must do both, and leave neither half behind.
    await page.keyboard.press('Escape');
    await expect.poll(() => fullscreenHeld(page)).toBe(false);
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'false');
    await expect(page.locator('[data-testid="canvas"]')).toBeVisible();
    await capture(page, held ? 'presentation-fullscreen-after-escape' : 'presentation-fullscreen-after-escape-unheld');
  });
});

/**
 * bugs.md item 3: entering fullscreen changed the canvas but not the framing, and
 * the presentation's advance surface swallowed every pointer event, so a
 * presentation could neither be re-centred nor navigated. These are the two
 * claims a headless run can hold: the drawing is back in the middle of the view
 * it is given, and a drag pans while the wheel zooms.
 */
const worldTransform = async (page: Page): Promise<{ x: number; y: number; k: number }> =>
  page.evaluate(() => {
    const el = document.querySelector('.pc-world');
    if (el === null) return { x: 0, y: 0, k: 1 };
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return { x: m.e, y: m.f, k: m.a };
  });

/**
 * Centre of the framed scene in canvas coordinates: the world group's own box,
 * through the transform it is painted with — what `fitAll` frames, not just the
 * union of the object boxes (connector geometry belongs to the drawing too).
 */
const drawnCentre = async (page: Page): Promise<{ x: number; y: number } | null> =>
  page.evaluate(() => {
    const svg = document.querySelector('[data-testid="canvas"]');
    const world = document.querySelector('.pc-world');
    if (!(svg instanceof SVGSVGElement) || !(world instanceof SVGGraphicsElement)) return null;
    const box = world.getBBox();
    const ctm = world.getScreenCTM();
    if (ctm === null) return null;
    const centre = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(ctm);
    const view = svg.getBoundingClientRect();
    return { x: centre.x - view.x, y: centre.y - view.y };
  });

const canvasSize = async (page: Page): Promise<{ w: number; h: number }> =>
  page.evaluate(() => {
    const svg = document.querySelector('[data-testid="canvas"]');
    return { w: svg?.clientWidth ?? 0, h: svg?.clientHeight ?? 0 };
  });

/** Wait until no camera glide is in flight, then read the committed transform. */
async function settledTransform(page: Page): Promise<{ x: number; y: number; k: number }> {
  let last = await worldTransform(page);
  await expect
    .poll(
      async () => {
        const now = await worldTransform(page);
        const same = now.x === last.x && now.y === last.y && now.k === last.k;
        last = now;
        return same;
      },
      { timeout: 5000, intervals: [150] },
    )
    .toBe(true);
  return last;
}

test.describe('presentation navigation (bugs.md item 3)', () => {
  test('the drawing can be dragged and zoomed while presenting', async ({ page }) => {
    await seedPresenting(page);
    // Stop the clock first: a running beat's camera glide would move the view
    // under the assertions.
    await page.getByTestId('present-toggle').click();
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'paused');
    // Pausing stops the beat, not its camera glide: the framing the step asked
    // for still lands afterwards. Let it land before measuring anything.
    await page.waitForTimeout(800);
    const surface = page.getByTestId('present-advance');
    const box = await surface.boundingBox();
    expect(box).not.toBeNull();
    const before = await settledTransform(page);
    const startedAt = await counterIndex(page);

    // Drag: the drawing follows the pointer.
    const startX = (box?.x ?? 0) + 200;
    const startY = (box?.y ?? 0) + 120;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 90, startY + 50, { steps: 6 });
    await page.mouse.up();
    const dragged = await worldTransform(page);
    expect(Math.round(dragged.x - before.x)).toBeGreaterThan(40);
    expect(Math.round(dragged.y - before.y)).toBeGreaterThan(20);
    expect(dragged.k).toBeCloseTo(before.k, 2); // a pan is not a zoom
    // The click that ends the drag is the drag's, not the story's.
    expect(await counterIndex(page)).toBe(startedAt);

    // Wheel: the view zooms where the pointer is.
    await page.mouse.move(startX, startY);
    await page.mouse.wheel(0, -240);
    await expect.poll(async () => (await worldTransform(page)).k).toBeGreaterThan(dragged.k);
    await capture(page, 'presentation-navigated');

    // A clean click still advances the story — the surface kept its old job.
    await surface.click({ position: { x: 40, y: 40 } });
    await expect.poll(() => counterIndex(page)).toBeGreaterThan(startedAt);
    await page.keyboard.press('Escape');
  });

  test('a resized view re-frames the drawing in its middle', async ({ page }) => {
    await seedPresenting(page);
    // End the story: on the closing card no step's framing is in charge, which is
    // the case that used to leave the drawing wherever it happened to sit.
    await page.getByTestId('present-toggle').click();
    for (let click = 0; click < 6; click++) {
      if ((await page.getByTestId('present-dock').getAttribute('data-status')) === 'ended') break;
      await page.getByTestId('present-next').click();
    }
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'ended');
    const beforeSize = await canvasSize(page);
    // A beat's camera glide outlives the pause and the end of the story: let it
    // land, or it would re-frame the view after the resize and look like a defect.
    await page.waitForTimeout(800);
    await settledTransform(page);

    // The same event a fullscreen flip produces: the canvas gets a different
    // size, with no beat left to re-frame it (headless fullscreen does not
    // change the layout size, so the viewport is driven directly).
    await page.setViewportSize({ width: 1100, height: 780 });
    await expect.poll(async () => (await canvasSize(page)).w).not.toBe(beforeSize.w);
    const size = await canvasSize(page);
    await page.waitForTimeout(400); // the refit is deferred to the next frame
    await settledTransform(page);
    const centre = await drawnCentre(page);
    expect(centre).not.toBeNull();
    // "In the middle" is the claim: the drawing's centre sits within a few pixels
    // of the middle of the view it now has.
    expect(Math.abs((centre?.x ?? 0) - size.w / 2)).toBeLessThan(24);
    expect(Math.abs((centre?.y ?? 0) - size.h / 2)).toBeLessThan(24);
    await capture(page, 'presentation-reframed-after-resize');
    await page.keyboard.press('Escape');
  });
});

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

// SPDX-License-Identifier: GPL-3.0-only
//
// bugs-presentation-steps.spec.ts — the presentation's step handling, from the
// reader's side. One scenario per reported item:
//
//   item 2 — the derived Default flow narrates connectors, never the boundary
//            container that frames them;
//   item 1 — the step list and back/forward keep working on the closing card;
//   item 4 — Play runs the story, *Show animation* replays the selected step's
//            own animation and stays put;
//   item 5 — a step dot says which step it is on hover and to assistive tech.
//
// They share one document and one way into the presentation because they are one
// surface: a regression in the step list is readable in all four.
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

/** The reported document: three connectors inside one framing container. */
const FRAMED = `pcd 1.0

person o1 "The Guy"
container o2 "The Container"
person o4 "Person 2"
person o6 "Person 3"
container o15 "Test" {
  contains o2 o1
  size 488 288
  z -1
}

o1 -> o2 as l3
o2 -> o4 as l5
o2 <-> o6 as l7
`;

/** Four steps, so the last dot and the closing card are both reachable. */
const FOUR = `pcd 1.0

person ada "Ada"
system shop "Shop"
system bank "Bank"
system mail "Mail"

ada -> shop : "browses" as L1
shop -> bank : "charges" as L2
shop -> mail : "confirms" as L3

flow "Checkout" as main {
  intro "Kick off"
  L1 : "browses"
  L2 : "charges"
  conclusion "done"
}
`;

async function seed(page: Page, text: string): Promise<void> {
  await openEditor(page);
  await openWorkspacePanels(page, ['code']);
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('pcd 1.0');
  await seedCode(page, text);
}

/** Present the derived Default flow of the document on screen. */
async function presentDefault(page: Page): Promise<void> {
  await page.getByTestId('present-open').click();
  await expect(page.getByTestId('present-launcher')).toBeVisible();
  await page.getByTestId('launcher-flow-default').click();
  await expect(page.getByTestId('present-dock')).toBeVisible();
}

/** Present the authored flow of the document on screen, through the header launcher. */
async function presentAuthored(page: Page): Promise<void> {
  await page.getByTestId('present-open').click();
  await expect(page.getByTestId('present-launcher')).toBeVisible();
  await page.getByTestId('launcher-flow-main').click();
  await expect(page.getByTestId('present-dock')).toBeVisible();
}

const counter = (page: Page) => page.getByTestId('present-counter');

test.describe('presentation steps (bugs.md)', () => {
  test('the default flow walks its connectors, not the container around them', async ({ page }) => {
    await seed(page, FRAMED);
    await presentDefault(page);

    // Three connectors, three steps: the container "Test" is a frame around two
    // of the endpoints, so it is not a step of its own.
    await expect(page.getByTestId('present-dot-3')).toBeVisible();
    await expect(page.getByTestId('present-dot-4')).toHaveCount(0);
    await expect(counter(page)).toHaveText('1 / 3');
    await expect(page.getByTestId('present-notes')).toHaveText('The Guy → The Container');

    await page.getByTestId('present-dot-3').click();
    await expect(counter(page)).toHaveText('3 / 3');
    await expect(page.getByTestId('present-notes')).toHaveText('The Container → Person 3');
    const notes = await page.getByTestId('present-notes').innerText();
    expect(notes).not.toBe('Test');
    await capture(page, 'bugs-presentation-default-flow');
    await page.keyboard.press('Escape');
  });

  test('the step list and back/forward still work on the closing card', async ({ page }) => {
    await seed(page, FOUR);
    await presentAuthored(page);
    await expect(counter(page)).toHaveText('1 / 4');

    // Walk to the end the way a presenter does: stop the clock, then step.
    await page.getByTestId('present-toggle').click();
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'paused');
    for (let step = 2; step <= 4; step++) {
      await page.getByTestId(`present-dot-${step}`).click();
      await expect(counter(page)).toHaveText(`${step} / 4`);
    }
    // The closing card: the story is over, the transport is not.
    await page.getByTestId('present-next').click();
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'ended');
    await capture(page, 'bugs-presentation-closing-card');

    // A dot after the end shows that step again instead of doing nothing.
    await page.getByTestId('present-dot-2').click();
    await expect(counter(page)).toHaveText('2 / 4');
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'paused');
    await expect(page.getByTestId('present-notes')).toHaveText('browses');
    await capture(page, 'bugs-presentation-after-end-dot');

    // Back and forward move one step from there.
    await page.getByTestId('present-next').click();
    await expect(counter(page)).toHaveText('3 / 4');
    await page.getByTestId('present-back').click();
    await expect(counter(page)).toHaveText('2 / 4');
    await page.keyboard.press('Escape');
  });

  test('show animation replays the step without moving on', async ({ page }) => {
    await seed(page, FOUR);
    await presentAuthored(page);
    // Park on a message step: picking a step starts that step's animation.
    await page.getByTestId('present-dot-2').click();
    await expect(counter(page)).toHaveText('2 / 4');
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'paused');
    // The step's own animation runs: a token is painted for the connector.
    await expect(page.locator('.pc-anim-layer [data-link]').first()).toBeAttached({ timeout: 5000 });

    await page.getByTestId('present-animate').click();
    // It replays and stops: the story stays on the step it was showing.
    await page.waitForTimeout(600);
    await expect(counter(page)).toHaveText('2 / 4');
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'paused');
    await capture(page, 'bugs-presentation-show-animation');

    // Play is the story: it moves on by itself from the same step.
    await page.getByTestId('present-toggle').click();
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'playing');
    await expect.poll(async () => (await counter(page).innerText()).trim(), { timeout: 6000 })
      .not.toBe('2 / 4');
    await page.keyboard.press('Escape');
  });

  test('a step dot names its step on hover and to assistive technology', async ({ page }) => {
    await seed(page, FOUR);
    await presentAuthored(page);
    const dot = page.getByTestId('present-dot-2');
    await expect(dot).toHaveAttribute('aria-label', 'Step 2: browses');
    await expect(dot).toHaveAttribute('title', 'Step 2: browses');
    await dot.hover();
    const tip = dot.locator('.present-dot-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText('Step 2: browses');
    await capture(page, 'bugs-presentation-dot-tooltip', { golden: false });
    await page.keyboard.press('Escape');
  });
});

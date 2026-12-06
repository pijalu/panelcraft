// SPDX-License-Identifier: GPL-3.0-only
// Item: "A sub-diagram cannot be presented, and a flow cannot live inside one".
// Three claims, one per test:
//
//   1. a presentation drills into an element's sub-diagram and back, following the
//      ownership chain the breadcrumb already follows, with the transport
//      reachable and the step counter intact;
//   2. a flow authored inside a sub-diagram presents from where it lives;
//   3. an owner's step can use a child's flow (`goto "api.pcd#child"`), and the
//      reader arrives in the drawing that flow belongs to.
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openFlowSteps, openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

const DOC = `pcd 1.0
title "Shop"
system shop "Webshop"
container api "Checkout API" {
  drilldown embedded "api.pcd" {
    pcd 1.0
    title "Checkout API"
    system orders "Orders"
    system payments "Payments"

    orders -> payments : "authorise" as C1

    flow "Child story" as child {
      intro "Inside checkout"
      C1 : "authorise"
      conclusion "child done"
    }
  }
}
datastore db "Orders DB"

shop -> api

flow "Owner story" as owner {
  intro "Open shop"
  goto "api.pcd#child"
  conclusion "back at the shop"
}
`;

async function seed(page: Page): Promise<void> {
  await openEditor(page);
  await openWorkspacePanels(page);
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('pcd 1.0');
  await seedCode(page, DOC);
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);
}

/** Present a flow from the launcher, the way a reader does. */
async function presentFlow(page: Page, key: string): Promise<void> {
  await page.getByTestId('present-open').click();
  await expect(page.getByTestId('present-launcher')).toBeVisible();
  await page.getByTestId(`launcher-flow-${key}`).click();
  await expect(page.getByTestId('present-dock')).toBeVisible();
}

const counter = async (page: Page): Promise<string> =>
  (await page.getByTestId('present-counter').textContent()) ?? '';

const objectIds = async (page: Page): Promise<string[]> =>
  page.getByTestId('canvas').locator('g.pc-obj').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-id') ?? ''));

test('a presentation drills into a sub-diagram and back with the transport intact', async ({ page }) => {
  await seed(page);
  await presentFlow(page, 'default');
  await expect(page.getByTestId('present-hierarchy')).toBeVisible();

  // Pause first, so the step the reader returns to cannot be a beat that moved on.
  await page.getByTestId('present-toggle').click();
  await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'paused');
  const before = await counter(page);
  await capture(page, 'present-drill-owner');

  await page.getByTestId('present-into-api').click();
  // The child's own drawing is on screen, and the way back names its owner.
  // The crumb names the file the reader came from, whatever the workspace calls it.
  await expect(page.getByTestId('present-back-0')).toHaveText(/^Back to .*\.pcd$/);
  await expect.poll(() => objectIds(page)).toEqual(['orders', 'payments']);
  await expect(page.getByTestId('present-counter')).toHaveText(before);
  // The transport is part of the presentation throughout, not chrome of the editor.
  await expect(page.getByTestId('present-dock')).toBeVisible();
  await expect(page.getByTestId('present-next')).toBeEnabled();
  await capture(page, 'present-drill-child');
  // The presentation's own chrome has to stay legible in the dark theme. The theme
  // is an application preference whose control the presentation hides, so a
  // reader-facing check moves the system scheme instead of the editor's menu.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await capture(page, 'present-drill-child-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // One step still works from inside the child, on the same counter.
  await page.getByTestId('present-next').click();
  await expect(page.getByTestId('present-counter')).not.toHaveText(before);

  await page.getByTestId('present-back-0').click();
  await expect.poll(() => objectIds(page)).toEqual(['shop', 'api', 'db']);
  await expect(page.getByTestId('present-back-0')).toHaveCount(0);
  await expect(page.getByTestId('present-into-api')).toBeVisible();
  await expect(page.getByTestId('present-dock')).toBeVisible();
});

test('a flow authored inside a sub-diagram presents where it lives', async ({ page }) => {
  await seed(page);
  await openFlowSteps(page);
  // Walk into the child through Properties, the way an author does.
  await page.getByTestId('canvas').locator('g.pc-obj[data-id="api"]').click();
  await page.getByTestId('prop-open-child').click();
  await expect(page.getByTestId('parent-context')).toContainText('Checkout API');
  await expect(page.getByTestId('flow-row-child')).toBeVisible();

  // The editor's own transport plays the child's story …
  await page.getByTestId('flow-play-child').click();
  await expect(page.getByTestId('playbar')).toBeVisible();
  await expect(page.getByTestId('playbar')).toContainText('1');
  // … and so does the presentation: the child's beats, not the owner's.
  await page.getByTestId('pb-present').click();
  await expect(page.getByTestId('present-dock')).toBeVisible();
  await expect(page.getByTestId('present-counter')).toContainText('/ 3');
  await expect(page.getByTestId('present-notes')).toContainText('Inside checkout');
  await capture(page, 'present-child-flow');
  await page.getByTestId('present-next').click();
  await expect(page.getByTestId('present-notes')).not.toContainText('Inside checkout');
});

test('an owner’s step reaches the flow inside its sub-diagram', async ({ page }) => {
  await seed(page);
  await presentFlow(page, 'owner');
  await expect(page.getByTestId('present-notes')).toContainText('Open shop');

  // The goto beat names the child's address; the reader arrives in that drawing.
  await page.getByTestId('present-next').click();
  await expect(page.getByTestId('present-notes')).toContainText('Inside checkout');
  await expect.poll(() => objectIds(page)).toEqual(['orders', 'payments']);
  await expect(page.getByTestId('present-back-0')).toHaveText(/^Back to .*\.pcd$/);
  await capture(page, 'present-goto-child');

  // Returning resumes the owner's story where the step left it. The child's last
  // beat has to finish first, which is what the extra step does.
  for (let step = 0; step < 4; step++) {
    if ((await page.getByTestId('present-notes').textContent() ?? '').includes('back at the shop')) break;
    await page.getByTestId('present-next').click();
  }
  await expect(page.getByTestId('present-notes')).toContainText('back at the shop');
  await expect.poll(() => objectIds(page)).toEqual(['shop', 'api', 'db']);
});

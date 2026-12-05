// SPDX-License-Identifier: GPL-3.0-only
// "New sub-diagram" (bugs.md item 3): the command that turns a selected element
// into the owner of a drawing. Both entry points — the canvas context menu and the
// Decomposition section of Properties — create a blank child *inside the same
// file*, in one undoable step, and open it so the author can draw. The `+` on a
// selected owner opens the drawing it already has.
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openFilesView, openWorkspacePanels, returnToEditor, setAppTheme } from './lib/panels';
import { seedCode } from './lib/seed';

const DOC = `pcd 1.0
title "Shop"
system shop "Webshop"
container api "Checkout API"
datastore db "Orders DB"

shop -> api
`;

/** Author the fixture document in a named file and wait for the canvas. */
async function seed(page: Page): Promise<void> {
  await openEditor(page);
  await openWorkspacePanels(page);
  // Creating is a file action (home, Files view); the text is authored in the editor.
  await openFilesView(page);
  await page.getByTestId('tree-new-file').click();
  const input = page.getByTestId('tree-create-input');
  await input.fill('shop.pcd');
  await input.press('Enter');
  await returnToEditor(page);
  await seedCode(page, DOC);
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);
}

const objectOn = (page: Page, id: string) =>
  page.getByTestId('canvas').locator(`g.pc-obj[data-id="${id}"]`);

/** Select an element, then open the canvas menu on it. */
async function openCanvasMenuOn(page: Page, id: string): Promise<void> {
  await objectOn(page, id).click();
  await objectOn(page, id).click({ button: 'right' });
  await expect(page.getByTestId('context-menu')).toBeVisible();
}

test('the context menu creates a blank child, opens it, and undo takes it back', async ({ page }) => {
  await seed(page);
  const editor = page.locator('.cm-content');
  await expect(editor).not.toContainText('drilldown');

  await openCanvasMenuOn(page, 'api');
  await page.getByTestId('ctx-new-subdiagram').click();

  // The command ends where it says: the author is standing in the new child — one
  // tab, the child's own text, an empty canvas.
  const crumbs = page.getByTestId('drill-crumbs');
  await expect(crumbs).toContainText('Back to shop.pcd');
  await expect(page.getByTestId('parent-context')).toContainText('Checkout API');
  await expect(page.getByTestId('tab-shop.pcd')).toBeVisible();
  await expect(editor).toContainText('title "Checkout API"');
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(0);
  await capture(page, 'subdiagram-created-empty');
  await setAppTheme(page, 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await capture(page, 'subdiagram-created-empty-dark');
  await setAppTheme(page, 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // The child travels inside the file that owns it: walk back and the parent's own
  // text carries the block, named after the element.
  await crumbs.getByText('Back to shop.pcd').click();
  await expect(editor).toContainText('drilldown embedded "api.pcd" {');
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);

  // Back inside, one undo: the child goes as one step, and the shell walks out of
  // the drawing that just disappeared instead of leaving it blank on screen.
  await objectOn(page, 'api').click();
  await page.getByTestId('prop-open-child').click();
  await expect(crumbs).toContainText('Back to shop.pcd');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('drilldown');
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);
  await expect(page.getByTestId('drill-crumbs')).toHaveCount(0);
});

test('Properties starts a sub-diagram, and the `+` opens it again', async ({ page }) => {
  await seed(page);
  await objectOn(page, 'db').click();
  // Nothing owns anything yet, so the section offers to start one.
  await expect(page.getByTestId('prop-drill-empty')).toHaveText('No subordinate diagram yet');
  // The section sits at the foot of the inspector: scroll it into the picture
  // rather than capturing a panel scrolled to its top.
  await page.locator('[data-panel="props"] .panel-host-content')
    .evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await capture(page, 'subdiagram-props-empty');
  await page.getByTestId('prop-drill-create').click();

  // The same command from the second entry point: the child opens and its owner's
  // relation is what the panel now shows.
  await expect(page.getByTestId('drill-crumbs')).toContainText('Back to shop.pcd');
  await expect(page.getByTestId('parent-context')).toContainText('Orders DB');
  await page.getByTestId('drill-crumbs').getByText('Back to shop.pcd').click();
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);

  await objectOn(page, 'db').click();
  await expect(page.getByTestId('prop-open-child')).toHaveText(/Open Orders DB diagram/);
  await expect(page.getByTestId('prop-drill-create')).toHaveCount(0);

  // The affordance on the element itself: a `+` that opens the drawing it owns.
  const badge = page.getByTestId('canvas').locator('.pc-subdiagram-badge');
  await expect(badge).toHaveCount(1);
  await expect(badge).toHaveAttribute('aria-label', 'Open sub-diagram of Orders DB');
  await capture(page, 'subdiagram-badge');
  // The affordance has to read on both themes: it sits on the element's own fill.
  await setAppTheme(page, 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await capture(page, 'subdiagram-badge-dark');
  await setAppTheme(page, 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await badge.click();
  await expect(page.getByTestId('drill-crumbs')).toContainText('Back to shop.pcd');
  await expect(page.getByTestId('parent-context')).toContainText('Orders DB');

  // The new drawing is a document like any other: it carries a title and no
  // objects, so nothing offers to replace it with a template.
  await expect(page.getByTestId('empty-state')).toHaveCount(0);
  await page.getByTestId('drill-crumbs').getByText('Back to shop.pcd').click();
  await expect(objectOn(page, 'db')).toHaveCount(1);

  const violations = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.violations).toEqual([]);
});

test('any element kind may own one, even when its id names the file', async ({ page }) => {
  await seed(page);
  await openCanvasMenuOn(page, 'shop');
  await page.getByTestId('ctx-new-subdiagram').click();
  // A `system` owns a drawing just as a container does: what a shape holds is an
  // authoring choice, not a level.
  await expect(page.getByTestId('drill-crumbs')).toContainText('Back to shop.pcd');
  await expect(page.getByTestId('parent-context')).toContainText('Webshop');
  // The element is called `shop` in `shop.pcd`, so the derived path steps aside
  // instead of colliding with the path of the file that holds it.
  await page.getByTestId('drill-crumbs').getByText('Back to shop.pcd').click();
  await expect(page.locator('.cm-content')).toContainText('drilldown embedded "shop-2.pcd" {');
  await objectOn(page, 'shop').click();
  await expect(page.getByTestId('prop-open-child')).toHaveText(/Open Webshop diagram/);
});

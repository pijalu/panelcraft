// SPDX-License-Identifier: GPL-3.0-only
// bugs.md item 6: a file row's actions lived in `.tree-actions`, which was
// `display: none` until `:hover`/`:focus-within` — so a reader who did not hover a
// row found no action menu at all, and the application "File & data" menu has no
// file commands. Every row now carries a visible hamburger that opens the same
// menu, and the scenario below renames a file through it without ever hovering
// the row first.
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openFilesView } from './lib/panels';

const NAME = 'checkout.pcd';

async function seedFile(page: Page): Promise<void> {
  await openEditor(page);
  await openFilesView(page);
  await page.getByTestId('tree-new-file').click();
  await page.getByTestId('tree-create-input').fill(NAME);
  await page.getByTestId('tree-create-input').press('Enter');
  await expect(page.getByTestId(`tree-row-${NAME}`)).toBeVisible();
}

/** The row's action menu, as the pointer would first meet it. */
const more = (page: Page, path = NAME) => page.getByTestId(`tree-more-${path}`);

test.describe('file row action hamburger (bugs.md item 6)', () => {
  test('every row offers its actions without being hovered', async ({ page }) => {
    await seedFile(page);
    // A folder appears with the file, so the reading covers both row kinds.
    await page.getByTestId('tree-new-folder').click();
    await page.getByTestId('tree-create-input').fill('notes');
    await page.getByTestId('tree-create-input').press('Enter');
    await expect(page.getByTestId('tree-row-notes')).toBeVisible();

    // The pointer is parked far from the tree: nothing is hovered, and the
    // controls are still on screen (the old ones were `display: none`).
    await page.mouse.move(5, 5);
    for (const path of [NAME, 'notes']) {
      const control = more(page, path);
      await expect(control).toBeVisible();
      await expect(control).toHaveAttribute('aria-label', `File actions for ${path}`);
    }
    const shorthand = page.getByTestId(`tree-dup-${NAME}`);
    expect(await shorthand.isVisible()).toBe(false); // the shortcut stays hover-only
    await capture(page, 'bugs6-row-hamburgers');
  });

  test('the hamburger opens the row menu and renames the file through it', async ({ page }) => {
    await seedFile(page);
    await page.mouse.move(5, 5);
    await more(page).click();

    const menu = page.getByTestId('tree-context-menu');
    await expect(menu).toBeVisible();
    await expect(page.getByTestId('tree-ctx-open')).toBeVisible();
    await expect(page.getByTestId('tree-ctx-duplicate')).toBeVisible();
    await expect(page.getByTestId('tree-ctx-rename')).toBeVisible();
    await expect(page.getByTestId('tree-ctx-delete')).toBeVisible();
    await capture(page, 'bugs6-row-menu-from-hamburger');

    await page.getByTestId('tree-ctx-rename').click();
    const input = page.locator('.tree-row input');
    await expect(input).toBeVisible();
    await input.fill('orders.pcd');
    await input.press('Enter');
    await expect(page.getByTestId('tree-row-orders.pcd')).toBeVisible();
    await expect(page.getByTestId(`tree-row-${NAME}`)).toHaveCount(0);
    // The renamed row keeps its own hamburger: the affordance follows the path.
    await expect(page.getByTestId('tree-more-orders.pcd')).toBeVisible();
    await capture(page, 'bugs6-renamed-through-hamburger');
  });

  test('a folder row opens the same menu, without a duplicate entry', async ({ page }) => {
    await seedFile(page);
    await page.getByTestId('tree-new-folder').click();
    await page.getByTestId('tree-create-input').fill('notes');
    await page.getByTestId('tree-create-input').press('Enter');
    await page.mouse.move(5, 5);
    await more(page, 'notes').click();
    await expect(page.getByTestId('tree-context-menu')).toBeVisible();
    await expect(page.getByTestId('tree-ctx-duplicate')).toHaveCount(0);
    await expect(page.getByTestId('tree-ctx-rename')).toBeVisible();
    // Escape closes it and leaves the tree usable.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tree-context-menu')).toHaveCount(0);
    await expect(page.getByTestId('tree-row-notes')).toBeVisible();
  });
});

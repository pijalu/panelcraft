// SPDX-License-Identifier: GPL-3.0-only
// Hosted smoke, item 8: a long file name must not push the file actions out of
// the Files panel on the deployed build, and the same actions stay reachable from
// the row context menu (pointer and keyboard).
import { expect, test } from '@playwright/test';
import { openApp, shoot } from './lib/hosted';
import { openFilesView } from '../e2e/lib/panels';

const LONG = 'extremely-long-unbroken-filename-that-would-overflow-any-panel.pcd';

test.describe('item 8 — long file names on the hosted build', () => {
  test('the name wraps and every file action stays reachable', async ({ page }) => {
    // Files is a full-width view of the home now, so the squeeze comes from the
    // window itself: at this width the name has to wrap instead of pushing the
    // actions out.
    await page.setViewportSize({ width: 480, height: 720 });
    await openApp(page);
    await openFilesView(page);
    await page.getByTestId('tree-new-file').click();
    await page.getByTestId('tree-create-input').fill(LONG);
    await page.getByTestId('tree-create-input').press('Enter');

    const row = page.getByTestId(`tree-row-${LONG}`);
    await expect(row).toBeVisible();
    await row.hover();
    const geometry = await row.evaluate((el) => {
      const name = el.querySelector('.tree-name') as HTMLElement;
      const tree = el.closest('.tree-rows') as HTMLElement;
      // Count line boxes, not pixels of height: a height/dividend guess breaks on
      // a machine whose line-height rounds differently.
      const range = document.createRange();
      range.selectNodeContents(name);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0).length;
      return {
        lines,
        title: name.getAttribute('title'),
        overflow: tree.scrollWidth - tree.clientWidth,
      };
    });
    // Two lines of name, the whole name in the tooltip, no horizontal overflow.
    expect(geometry.lines).toBeGreaterThan(1);
    expect(geometry.lines).toBeLessThanOrEqual(3);
    expect(geometry.title).toBe(LONG);
    expect(geometry.overflow).toBeLessThanOrEqual(1);

    for (const action of ['ren', 'dup', 'del']) {
      await expect(page.getByTestId(`tree-${action}-${LONG}`)).toBeVisible();
    }
    await shoot(page, 'hosted-item8-long-name');

    // Keyboard route: Shift+F10 opens the row menu with the same actions.
    await row.locator('.tree-name').focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('tree-context-menu')).toBeVisible();
    for (const id of ['open', 'duplicate', 'rename', 'delete']) {
      await expect(page.getByTestId(`tree-ctx-${id}`)).toBeVisible();
    }
    await shoot(page, 'hosted-item8-row-menu');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tree-context-menu')).toHaveCount(0);
  });
});

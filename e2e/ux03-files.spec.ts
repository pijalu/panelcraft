// SPDX-License-Identifier: GPL-3.0-only
// UX-03 browser acceptance: the workspace tree is a view of the home, file
// management is non-destructive, keyboard reachable, persisted and readable in
// both themes. The drawing itself carries no Files panel — the canvas owns that
// space, and switching drawings happens on the home.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor, reloadEditor } from './lib/startup';
import { chooseAppMenu, expectNoFilesPanel, leaveFilesView, openFilesView, returnToEditor } from './lib/panels';
import { seedCode } from './lib/seed';

const FLOW_DOC = `pcd 1.0
person ada "Ada"
system web "Web"
ada -> web as aw
flow "Checkout" as main {
  intro "Start"
  aw : "request"
  conclusion "Done"
}
`;

async function ready(page: Page): Promise<void> {
  await openEditor(page);
  await expect(page.getByTestId('tab-untitled.pcd')).toBeVisible();
}

async function seedFlow(page: Page): Promise<void> {
  // Code opens by default, so the source is already on screen.
  await expect(page.getByTestId('code-pane')).toBeVisible();
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('pcd 1.0');
  await seedCode(page, FLOW_DOC);
}

async function axe(page: Page): Promise<void> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const violations = result.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`),
  );
  expect(violations, violations.join('\n')).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`UX-03: the workspace tree is a view of the home (${colorScheme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme });
    await ready(page);
    // Nothing about files is docked beside the drawing any more.
    await expectNoFilesPanel(page);
    await capture(page, `ux03-drawing-${colorScheme}`);

    await openFilesView(page);
    await expect(page.getByTestId('file-tree')).toBeVisible();
    await expect(page.getByTestId('tree-row-untitled.pcd')).toBeVisible();
    await capture(page, `ux03-files-view-${colorScheme}`);
    await test.info().attach(`ux03-files-view-${colorScheme}-accessibility`, {
      body: await page.getByTestId('diagrams-home').ariaSnapshot(),
      contentType: 'text/plain',
    });
    await axe(page);

    // File management happens here and nowhere else: create, then open.
    await page.getByTestId('tree-new-folder').click();
    await page.getByTestId('tree-create-input').fill('diagrams');
    await page.getByTestId('tree-create-input').press('Enter');
    await expect(page.getByTestId('tree-row-diagrams')).toBeVisible();
    await page.getByTestId('tree-new-file').click();
    // The new folder is the target now, so only the name is typed.
    await page.getByTestId('tree-create-input').fill('order.pcd');
    await page.getByTestId('tree-create-input').press('Enter');
    await expect(page.getByTestId('tab-diagrams/order.pcd')).toHaveAttribute('data-active', 'true');
    await capture(page, `ux03-organizing-${colorScheme}`);

    // Back to the drawing: the switch is one press, and the editor kept its state.
    await leaveFilesView(page);
    await expect(page.getByTestId('diagram-card-diagrams/order.pcd')).toBeVisible();
    await capture(page, `ux03-home-cards-${colorScheme}`);
    await page.getByTestId('diagram-card-diagrams/order.pcd').click();
    await expect(page.getByTestId('diagrams-home')).toHaveCount(0);
    await expect(page.getByTestId('tab-diagrams/order.pcd')).toHaveAttribute('data-active', 'true');

    // A reload lands on the home again; the Files view still holds the tree.
    await reloadEditor(page);
    await openFilesView(page);
    await expect(page.getByTestId('tree-row-diagrams/order.pcd')).toBeVisible();
    await capture(page, `ux03-restored-${colorScheme}`);

    await page.keyboard.press('ControlOrMeta+p');
    await expect(page.getByTestId('search-overlay')).toBeVisible();
    await page.getByTestId('search-input').fill('order');
    await expect(page.getByTestId('search-results').locator('button')).not.toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('search-overlay')).toHaveCount(0);

    // Back to the drawing for the one thing only the editor can show: an open
    // buffer that no longer parses.
    await returnToEditor(page);
    await seedFlow(page);
    await capture(page, `ux03-dirty-${colorScheme}`);
  });
}

test('UX-03: keyboard reaches the Files view and comes back with the buffer intact', async ({ page }) => {
  await ready(page);
  const dirty = 'pcd 1.0\nsystem';
  await seedCode(page, dirty, { sync: 'error' });

  // Back is the keyboard route to the home, and the view switch is a plain button.
  await page.getByTestId('back-to-diagrams').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('diagrams-home')).toBeVisible();
  await page.getByTestId('diagrams-view-files').focus();
  // The home sets its own arrival focus and re-checks it one frame later; if that
  // ever runs after this focus call, Enter lands on the wrong element. Say so here
  // instead of timing out on the tree and guessing.
  await expect(page.getByTestId('diagrams-view-files')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('file-tree')).toBeVisible();
  await expect(page.getByTestId('tab-arch.pcd')).toHaveCount(0);
  await expect(page.getByTestId('tab-untitled.pcd')).toHaveCount(1);

  await page.getByTestId('tree-new-file').click();
  await page.getByTestId('tree-create-input').fill('arch.pcd');
  await page.getByTestId('tree-create-input').press('Enter');
  await expect(page.getByTestId('tab-arch.pcd')).toHaveAttribute('data-active', 'true');

  // The drawing is still in the document behind the home, buffer and all.
  await page.getByTestId('diagrams-view-cards').click();
  await page.getByTestId('diagram-card-arch.pcd').click();
  await expect(page.getByTestId('diagrams-home')).toHaveCount(0);
  await expect(page.getByTestId('diverged-dialog')).toHaveCount(0);

  await page.getByTestId('app-menu').click();
  await page.getByTestId('menu-export-current').click();
  await expect(page.getByTestId('tb-export-pcd')).toBeEnabled();
  const pendingDownload = page.waitForEvent('download');
  await page.getByTestId('tb-export-pcd').click();
  expect((await pendingDownload).suggestedFilename()).toBe('arch.pcd');
  await chooseAppMenu(page, 'tb-snapshots');
  await expect(page.getByTestId('snapshots-overlay')).toBeVisible();
  await page.getByTestId('snapshot-close').click();
  await expect(page.getByTestId('snapshots-overlay')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+p');
  await expect(page.getByTestId('search-overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-overlay')).toHaveCount(0);

  // The View menu names only the panels the drawing still has.
  await page.getByTestId('app-menu').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('menu-group-layout').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('view-panel-sidebar')).toHaveCount(0);
  await page.getByTestId('view-panel-flows').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('flow-pane')).toBeVisible();
});

test('UX-03: create, open and delete files from the view alone', async ({ page }) => {
  await ready(page);
  await openFilesView(page);
  // Every file action is here: creating and deleting never needs the canvas.
  for (const name of ['left.pcd', 'right.pcd', 'bottom.pcd']) {
    await page.getByTestId('tree-new-file').click();
    await page.getByTestId('tree-create-input').fill(name);
    await page.getByTestId('tree-create-input').press('Enter');
    await expect(page.getByTestId(`tab-${name}`)).toHaveAttribute('data-active', 'true');
    await page.getByTestId(`tree-row-${name}`).hover();
    await page.getByTestId(`tree-del-${name}`).click();
    await page.getByTestId(`tree-del-confirm-${name}`).click();
    await expect(page.getByTestId(`tree-row-${name}`)).toHaveCount(0);
    await expect(page.getByTestId(`tab-${name}`)).toHaveCount(0);
  }
  // Opening a file is choosing a drawing: one press and the editor is on screen.
  await page.getByTestId('tree-row-untitled.pcd').locator('.tree-name').click();
  await expect(page.getByTestId('diagrams-home')).toHaveCount(0);
  await expect(page.getByTestId('tab-untitled.pcd')).toHaveAttribute('data-active', 'true');
});

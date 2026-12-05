// SPDX-License-Identifier: GPL-3.0-only
// Files defects closed together (bugs.md): blank names must be refused with a
// reason, the template gallery must have a file to start in when no tab is open,
// a collapsed rail must sit at its dock's outer edge, and the Files view must
// name its storage and offer named, reachable create actions.
//
// The Files panel is gone from the drawing: the tree is a view of the home, so
// every scenario here goes there to manage files.
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { chooseAppMenu, openAppGroup, openFilesView, openWorkspacePanels } from './lib/panels';

async function ready(page: Page): Promise<void> {
  await openEditor(page);
  await expect(page.getByTestId('tab-untitled.pcd')).toBeVisible();
}

const box = async (page: Page, testId: string) => {
  const value = await page.getByTestId(testId).boundingBox();
  if (value === null) throw new Error(`no box for ${testId}`);
  return value;
};

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the drawing keeps the width the Files column held (${colorScheme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme });
    await ready(page);
    await openWorkspacePanels(page);

    // Nothing in the drawing claims to be the file browser…
    await expect(page.getByTestId('files-pane')).toHaveCount(0);
    await expect(page.getByTestId('rail-sidebar')).toHaveCount(0);
    // …and the shell has no Files column to reserve: the canvas follows the left
    // dock directly instead of a second column that is always there.
    const sidebarWidth = await page.getByTestId('app-shell').evaluate((el) =>
      getComputedStyle(el).getPropertyValue('--pc-sidebar-w').trim());
    expect(sidebarWidth).toBe('');
    const dock = await box(page, 'dock-left');
    const canvas = await box(page, 'canvas');
    expect(canvas.x).toBeGreaterThan(dock.x + dock.width - 1);
    await capture(page, `bugs4-editor-no-files-${colorScheme}`);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a narrow window arrives with the drawing on the stage (${colorScheme})`, async ({ page }) => {
    // A small window is a way of arriving, so this is a fresh profile at that
    // size: the shell recovers a layout for the width it has and the side panels
    // sit in rails, which is what leaves the drawing the whole stage.
    await page.setViewportSize({ width: 680, height: 820 });
    await page.emulateMedia({ colorScheme });
    await openEditor(page);
    await expect(page.getByTestId('canvas')).toBeVisible();
    await expect(page.getByTestId('files-pane')).toHaveCount(0);
    await expect(page.getByTestId('rail-sidebar')).toHaveCount(0);
    const canvas = await box(page, 'canvas');
    expect(canvas.width).toBeGreaterThan(560);
    await capture(page, `bugs4-editor-narrow-${colorScheme}`);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`New asks how to start before it writes a file (${colorScheme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    await expect(page.getByTestId('diagrams-home')).toBeVisible();
    const before = await page.locator('[data-testid^="diagrams-card-"]').count();
    await page.getByTestId('diagrams-new').click();

    // Every way to start is one press, and nothing has been written yet: the
    // file is created with the chosen text, so there is no empty drawing to open
    // and then fill in.
    const dialog = page.getByTestId('new-diagram-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Start from a template');
    for (const template of ['blank', 'c4', 'flow', 'mermaid'] as const) {
      await expect(page.getByTestId(`new-template-${template}`)).toBeVisible();
    }
    expect(await page.locator('[data-testid^="diagrams-card-"]').count()).toBe(before);
    await capture(page, `bugs4-template-chooser-${colorScheme}`);
    await page.getByTestId('new-diagram-cancel').click();
  });
}

test('the View menu offers the panels the shell has, and no Files panel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);
  // Fewer panels open than the menu can offer, so the entries are live rather
  // than a list of disabled rows.
  await openWorkspacePanels(page, ['code']);
  await page.getByTestId('app-menu').click();
  await openAppGroup(page, 'menu-group-layout');
  for (const panel of ['flows', 'palette', 'code', 'props'] as const) {
    await expect(page.getByTestId(`view-panel-${panel}`)).toHaveCount(1);
  }
  await expect(page.getByTestId('view-panel-sidebar')).toHaveCount(0);
  await capture(page, 'bugs4-view-menu-panels');
});

test('a blank or whitespace-only file name is refused with a reason', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);
  await openFilesView(page);

  await page.getByTestId('tree-new-file').click();
  const input = page.getByTestId('tree-create-input');
  await input.fill('   ');
  await input.press('Enter');

  // The create row stays open and says why; nothing nameless reaches the tree or
  // the tab strip.
  await expect(page.getByTestId('tree-create-error')).toContainText('Enter a name');
  await expect(input).toBeVisible();
  await expect(page.locator('[data-testid^="tree-row-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="tab-close-"]')).toHaveCount(1);
  await capture(page, 'bugs-files-blank-name-refused');

  // A typed surrounding space is trimmed rather than refused.
  await input.fill('  spaced.pcd  ');
  await input.press('Enter');
  await expect(page.getByTestId('tree-row-spaced.pcd')).toBeVisible();
  // The tab strip belongs to the editor behind the home, so the state is the
  // contract here: the new file is the active tab whether or not it is on screen.
  await expect(page.getByTestId('tab-spaced.pcd')).toHaveAttribute('data-active', 'true');
});

test('starting from a template with no open file creates the file it belongs to', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);

  // The gallery belongs to the canvas, so this scenario stays in the editor.
  await page.getByTestId('tab-close-untitled.pcd').click();
  await expect(page.getByTestId('empty-state')).toBeVisible();
  // No file is open, so the code buffer must not claim one is.
  await expect(page.locator('[data-testid^="tab-close-"]')).toHaveCount(0);

  await page.getByTestId('template-c4').click();

  // The template lands in a named file that opens, and the three objects reach the
  // canvas — instead of a buffer nobody saved plus a divergence against the file
  // that was just closed.
  await expect(page.getByTestId('tab-diagram.pcd')).toHaveAttribute('data-active', 'true');
  await expect(page.locator('g.pc-obj')).toHaveCount(3);
  await expect(page.getByTestId('diverged-dialog')).toHaveCount(0);
  await expect(page.getByTestId('empty-state')).toHaveCount(0);
  await capture(page, 'bugs-files-template-no-file');

  // …and it is a real file: the Files view lists it.
  await openFilesView(page);
  await expect(page.getByTestId('tree-row-diagram.pcd')).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a collapsed rail sits at its dock's outer edge (${colorScheme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme });
    await ready(page);
    // Mixed left dock: Shapes open, Flow Steps collapsed after it in panel order —
    // the state that used to push the rail into the middle.
    await openWorkspacePanels(page, ['palette']);
    await expect(page.getByTestId('rail-flows')).toBeVisible();

    const dockLeft = await box(page, 'dock-left');
    const railLeft = await box(page, 'collapsed-rail-left');
    const shapes = await box(page, 'panel-title-palette');
    expect(Math.abs(railLeft.x - dockLeft.x)).toBeLessThanOrEqual(1);
    expect(railLeft.x + railLeft.width).toBeLessThanOrEqual(shapes.x + 1);

    // Mixed right dock: Properties open, Code collapsed.
    await openWorkspacePanels(page, ['props']);
    await page.getByTestId('collapse-code').click();
    await expect(page.getByTestId('rail-code')).toBeVisible();

    const dockRight = await box(page, 'dock-right');
    const railRight = await box(page, 'collapsed-rail-right');
    expect(Math.abs(railRight.x + railRight.width - (dockRight.x + dockRight.width))).toBeLessThanOrEqual(1);
    await capture(page, `bugs-files-rail-edge-${colorScheme}`);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the Files view names its storage and offers named create actions (${colorScheme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme });
    await ready(page);
    await openFilesView(page);

    // Storage identity is visible text in the view, not a hover-only hint.
    const storage = page.getByTestId('workspace-storage');
    await expect(storage).toBeVisible();
    expect((await storage.innerText()).length).toBeGreaterThan(4);
    await expect(page.locator('.storage-hint')).toHaveCount(0);

    // Create actions are icon buttons with names and tooltips, at the 32 px floor.
    for (const [testId, name] of [['tree-new-file', 'New file'], ['tree-new-folder', 'New folder']] as const) {
      const button = page.getByTestId(testId);
      await expect(button).toHaveAttribute('aria-label', name);
      await expect(button).toHaveAttribute('title', name);
      const size = await box(page, testId);
      expect(size.width).toBeGreaterThanOrEqual(32);
      expect(size.height).toBeGreaterThanOrEqual(32);
    }
    await capture(page, `bugs-files-view-storage-${colorScheme}`);

    // A page-sized surface is scanned as a page: the tree, its tools and the
    // storage text all have to pass the same rules as the rest of the shell.
    const violations = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(violations.violations).toEqual([]);

    // The view switch is the only chrome the tree needs, and the drawing has no
    // storage explanation of its own to keep.
    await page.getByTestId('diagrams-view-cards').click();
    await chooseAppMenu(page, 'view-panel-props');
    await expect(page.getByTestId('panel-info-props')).toHaveCount(0);
  });
}

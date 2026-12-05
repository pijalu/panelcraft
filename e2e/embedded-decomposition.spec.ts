// SPDX-License-Identifier: GPL-3.0-only
// A sub-diagram lives inside its owner: the panel shows the one relation that
// exists, the .pcd download is exactly the document on screen, and a child edits
// in place through one root write. The browser journey uses only workspace-local
// storage.
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { capture } from './lib/screenshots';
import { EDITOR_CANVAS, openEditor, reloadEditor } from './lib/startup';
import { chooseExport, openFilesView, openWorkspacePanels, returnToEditor } from './lib/panels';
import { seedCode } from './lib/seed';

const ROOT_EMBEDDED = `pcd 1.0
title "Shop house"
level context
system shop "Webshop" {
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    title "Containers"
    level container
    container api "API" {
      drilldown embedded "components/api.pcd" {
        pcd 1.0
        title "Components"
        level component
        component handler "Handler"
      }
    }
  }
}
`;

async function seedFile(page: Page, path: string, text: string): Promise<void> {
  // Creating is a file action (home, Files view); the text is authored in the editor.
  await openFilesView(page);
  await page.getByTestId('tree-new-file').click();
  const input = page.getByTestId('tree-create-input');
  await input.fill(path);
  await input.press('Enter');
  await returnToEditor(page);
  await seedCode(page, text);
}

test('a sub-diagram travels in its owner and exports as one file', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page);
  await seedFile(page, 'root.pcd', ROOT_EMBEDDED);
  await page.getByTestId('tab-root.pcd').click();
  await page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"]').click();

  // The panel shows the one relation that exists and the two things to do with
  // it; the path picker and the linked/embedded choice are gone with the forms.
  await expect(page.getByTestId('prop-open-child')).toHaveText(/Open Webshop diagram/);
  await expect(page.getByTestId('prop-drill-clear')).toBeVisible();
  await expect(page.getByTestId('prop-drill-path')).toHaveCount(0);
  await capture(page, 'subdiagram-panel-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await capture(page, 'subdiagram-panel-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Export writes the document as it stands: the child is already part of it, so
  // there is no dialog to answer. Nothing is downloaded until the file is read.
  const downloadPromise = page.waitForEvent('download');
  await chooseExport(page, 'pcd');
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  const text = await readFile(path!, 'utf8');
  expect(page.getByTestId('export-choice-dialog')).toHaveCount(0);
  expect(text).toContain('drilldown embedded "containers/shop.pcd" {');
  expect(text).toContain('drilldown embedded "components/api.pcd" {');

  // Fresh workspace import: one file carries the whole tree.
  await page.getByTestId('import-files-input').setInputFiles({
    name: 'portable.pcd',
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  });
  await expect(page.getByTestId('tab-portable.pcd')).toBeVisible();
  // The embedded tree is a view of the workspace tree, and the workspace tree
  // lives in the Files view of the home — the drawing has no Files panel.
  await openFilesView(page);
  await expect(page.getByTestId('tree-embedded-containers/shop.pcd')).toBeVisible();
  await page.getByTestId('tree-embedded-containers/shop.pcd').click();
  await expect(page.locator(EDITOR_CANVAS)).toBeVisible();
  const violations = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.violations).toEqual([]);
});

test('embedded children edit in place through one root document and survive reload', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page);
  await seedFile(page, 'root.pcd', ROOT_EMBEDDED);
  const editor = page.locator('.cm-content');
  await openFilesView(page);
  await expect(page.getByTestId('tree-embedded-containers/shop.pcd')).toBeVisible();
  await expect(page.getByTestId('tree-embedded-containers/components/api.pcd')).toBeVisible();

  // Picking an embedded child reveals the drawing: the child only exists inside it.
  await page.getByTestId('tree-embedded-containers/shop.pcd').click();
  await expect(editor).toContainText('title "Containers"');
  await openFilesView(page);
  await expect(page.getByTestId('tree-row-root.pcd')).toHaveClass(/active/);
  await expect(page.getByTestId('tree-embedded-containers/shop.pcd')).toHaveClass(/active/);
  await capture(page, 'embedded-tree-child-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await capture(page, 'embedded-tree-child-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByTestId('tree-embedded-containers/shop.pcd').click();
  await expect(page.locator(EDITOR_CANVAS)).toBeVisible();
  await page.getByTestId('canvas').locator('g.pc-obj[data-id="api"]').click();
  const name = page.getByTestId('prop-name');
  await name.fill('API edited');
  await page.getByTestId('tab-root.pcd').click();
  await expect(editor).toContainText('API edited');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('API edited');
  await reloadEditor(page);
  await openFilesView(page);
  await expect(page.getByTestId('tree-embedded-containers/shop.pcd')).toBeVisible();
  await page.getByTestId('tree-embedded-containers/shop.pcd').click();
  await expect(editor).toContainText('title "Containers"');
});

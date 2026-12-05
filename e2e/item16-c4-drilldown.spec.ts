// SPDX-License-Identifier: GPL-3.0-only
// Item 16: genuine drill-down with breadcrumbs, a parent boundary and an
// embedded source viewer — in the real editor, offline.
//
// The journey the bug asked for: a system opens its container diagram, the
// container opens its component diagram, and the breadcrumbs walk back. The child
// is a *sub-diagram*, carried inside the same document (parent boundary + trail),
// never a ghost and never a hyperlink.
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openFilesView, openWorkspacePanels, returnToEditor, setAppTheme } from './lib/panels';
import { seedCode } from './lib/seed';

const CONTEXT = `pcd 1.0
title "Shop context"
level context
person shopper "Shopper"
system shop "Webshop" {
  description "Storefront"
  source {
    language "ts"
    text "export function charge(total: number) {"
    text "  return total * 1.2;"
    text "}"
  }
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    title "Shop containers"
    level container

    layout auto LR
    container api "Checkout API" {
      drilldown embedded "components/api.pcd" {
        pcd 1.0
        title "API components"
        level component

        component handler "Handler"
        component repo "Repository"
        handler -> repo
      }
    }
    datastore db "Orders DB"
    api -> db
  }
}
system_ext psp "Payment provider"
shopper -> shop : "browses"
shop -requests-> psp : "charges"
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

/** Select an object on the canvas so the properties panel shows it. */
async function select(page: Page, id: string): Promise<void> {
  await page.getByTestId('canvas').locator(`g.pc-obj[data-id="${id}"]`).click();
}

test('drills system → containers → components and walks back', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page);
  await seedFile(page, 'shop.pcd', CONTEXT);
  await expect(page.getByTestId('drill-crumbs')).toHaveCount(0);

  await select(page, 'shop');
  await page.getByTestId('prop-open-child').click();

  // Child opens with a trail and a parent boundary — not a ghost, not a link.
  const crumbs = page.getByTestId('drill-crumbs');
  await expect(crumbs).toBeVisible();
  await expect(crumbs).toContainText('Back to shop.pcd');
  await expect(page.getByTestId('parent-context')).toContainText('Webshop');
  await expect(page.locator('.canvas-col')).toHaveAttribute('data-parent', 'Webshop');
  await expect(page.getByTestId('canvas').locator('g.pc-obj[data-id="api"]')).toHaveCount(1);
  await capture(page, 'item16-drilldown-containers');
  // Same view in dark: the parent boundary and crumbs must stay legible.
  await setAppTheme(page, 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await capture(page, 'item16-drilldown-containers-dark');
  await setAppTheme(page, 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // One level deeper: the container opens its component diagram.
  await select(page, 'api');
  await page.getByTestId('prop-open-child').click();
  // The trail names the element that opened each level; the current crumb is the
  // element whose diagram is open now (`Checkout API` opened the components).
  await expect(page.getByTestId('drill-crumbs')).toContainText('Back to Webshop');
  await expect(page.getByTestId('drill-crumbs')).toContainText('Checkout API');

  // Back to the root in one click: the trail truncates, it does not append.
  await page.getByTestId('drill-crumbs').getByText('Back to shop.pcd').click();
  await expect(page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"]')).toHaveCount(1);
  await expect(page.getByTestId('drill-crumbs')).toHaveCount(0);

  // The child lives in the same file: one tab, one document.
  await expect(page.getByTestId('tab-shop.pcd')).toBeVisible();
});

test('shows embedded source as text and edits it without running it', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page);
  await seedFile(page, 'shop.pcd', CONTEXT);
  await select(page, 'shop');
  await page.getByTestId('prop-open-source').click();

  const read = page.getByTestId('source-read');
  await expect(read).toContainText('export function charge');
  // Text, not markup: nothing in the dialog is a live element.
  await expect(page.locator('dialog script, .dialog script')).toHaveCount(0);

  await page.getByTestId('source-edit').click();
  const editor = page.getByTestId('source-editor');
  await editor.fill('const answer = 42;\n<script>alert(1)</script>;');
  await page.getByTestId('source-save').click();

  // The document carries the new lines and the canvas never draws them.
  await expect(page.locator('.cm-content')).toContainText('const answer = 42;');
  await expect(page.locator('.cm-content')).toContainText('<script>alert(1)</script>');
  await expect(page.getByTestId('canvas')).not.toContainText('const answer = 42;');
  await capture(page, 'item16-source-viewer');
});

test('explains a child path it cannot follow instead of opening it', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page);
  // A non-`.pcd` child path is the one way a sub-diagram can be unusable now, so
  // the reader is told and stays where they are.
  await seedFile(page, 'shop.pcd', CONTEXT.replace('embedded "containers/shop.pcd"', 'embedded "notes.md"'));
  await select(page, 'shop');
  await expect(page.getByTestId('prop-drill-problem')).toContainText('not a .pcd path');
  await expect(page.getByTestId('prop-open-child')).toHaveCount(0);
  await expect(page.getByTestId('drill-crumbs')).toHaveCount(0);
  await expect(page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"]')).toHaveCount(1);
});

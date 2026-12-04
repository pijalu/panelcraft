// SPDX-License-Identifier: GPL-3.0-only
// General diagram properties own the rendering-style selector when no object,
// connector or flow step is selected. The declaration is optional: merely
// opening Properties must not write a drawing style into the document.
import { expect, test, type Page } from '@playwright/test';
import { openWorkspacePanels } from './lib/panels';
import { openEditor } from './lib/startup';
import { capture } from './lib/screenshots';
import { documentText } from './lib/seed';

async function readyWithoutSelection(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await openEditor(page);
  if (await page.getByTestId('empty-state').count()) await page.getByTestId('template-c4').click();
  await openWorkspacePanels(page, ['code', 'props']);
  await expect(page.getByTestId('prop-name')).toHaveCount(0);
  await expect(page.getByTestId('link-label')).toHaveCount(0);
}

for (const theme of ['light', 'dark'] as const) {
  test(`General properties expose Rendering without inventing a declaration (${theme})`, async ({ page }) => {
    await readyWithoutSelection(page, theme);
    const sourceBefore = await documentText(page);
    expect(sourceBefore).not.toContain('drawingStyle');
    await capture(page, `general-properties-reproduction-${theme}`, { golden: false });

    await expect(page.getByTestId('section-general')).toBeVisible();
    const rendering = page.getByTestId('general-rendering');
    await expect(rendering).toBeVisible();
    await expect(rendering).toHaveValue('');
    await expect(rendering.locator('option[value="technical"]')).toHaveText('Technical');
    await expect(rendering.locator('option[value="hand-drawn"]')).toHaveText('Hand drawn');
    expect(await documentText(page)).toBe(sourceBefore);
  });
}

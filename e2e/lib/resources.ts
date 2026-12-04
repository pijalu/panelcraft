// SPDX-License-Identifier: GPL-3.0-only
//
// resources.ts — reading a code buffer that has resource payloads folded.
//
// The code view folds every `icon` block by default (FILE-FORMAT §3.1), so the
// payload text is in the document but not in the rendered lines: `innerText` of
// the editor shows the summary instead. A scenario that asserts on the payload
// text has to unfold first, and it should do so in one place — otherwise each
// spec grows its own half-correct click sequence and the failure looks like a
// missing payload rather than a folded one.
//
//   await unfoldResources(page);                 // before reading `.cm-content`
//   const text = await unfoldedCode(page);       // unfold + innerText, one step
//
// Unfolding is a view action: the document is unchanged, so scenarios that
// compare before/after text are comparing the real bytes either way.
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

const FOLD = '.pc-resource-fold';

/**
 * Click every folded resource summary until none is left.
 *
 * Two things make this less trivial than it looks. A paste or a picker import
 * writes the document asynchronously, so the fold may not exist yet when the
 * caller arrives — the helper waits for the buffer to settle first, and a caller
 * that unfolded too early would read a document that has not arrived. And one
 * click can reveal a different fold, so the loop re-counts and requires progress
 * instead of trusting the first number it saw.
 */
export async function unfoldResources(page: Page): Promise<void> {
  const settled = page.locator('[data-testid="sync-state"]');
  if (await settled.count() > 0) {
    // Best effort: a caller may legitimately arrive mid-edit, and waiting is only
    // here so an asynchronous document write is not missed.
    await expect(settled)
      .toHaveAttribute('data-sync-state', /^(clean|error)$/, { timeout: 5000 })
      .catch(() => {});
  }
  const folds = page.locator(FOLD);
  for (let remaining = await folds.count(); remaining > 0; remaining = await folds.count()) {
    await folds.first().click();
    await expect.poll(async () => folds.count(), { timeout: 5000 }).toBeLessThan(remaining);
  }
}

/** The whole code buffer as text, with every folded resource payload revealed. */
export async function unfoldedCode(page: Page): Promise<string> {
  await unfoldResources(page);
  return page.locator('.cm-content').innerText();
}

// SPDX-License-Identifier: GPL-3.0-only
//
// startup.ts — the one way a scenario reaches the editor.
//
// The application opens on the Diagrams home. That is a product decision, not a
// test detail, so a scenario that is about *editing* has to open a drawing the
// same way a reader does: land, then pick one. Repeating those two steps by hand
// in ~150 specs is how a suite drifts — one spec keeps an old assumption, and the
// failure looks like a product bug somewhere else entirely.
//
//   await openEditor(page);                     // land, open the active drawing
//   await openEditor(page, '/?legacy');         // land on a URL, open the drawing
//   await reloadEditor(page);                   // keep the scenario's place through
//                                               // a reload, which lands on the home
//
// A spec that is *about* the home (search, cards, empty state) uses `gotoHome`
// instead and stays there — no shortcut, no bypass.
import { expect, type Page } from '@playwright/test';

/** The editor's canvas — the surface every editing scenario works on. */
export const EDITOR_CANVAS = '[data-testid="canvas"]';

/** One card of the home grid, in the DOM order the grid shows them. */
const CARD = '[data-testid^="diagram-card-"]';

/** The card of the drawing the workspace had open (the restored tab). */
const ACTIVE_CARD = `${CARD}[data-active="true"]`;

/** Land on the Diagrams home and wait for it. */
export async function gotoHome(page: Page, url = '/'): Promise<void> {
  await page.goto(url);
  await expect(page.getByTestId('diagrams-home')).toBeVisible();
}

/**
 * Open a drawing from the home and wait for the editor. The active drawing wins,
 * so a restored workspace continues where it left off; a workspace with drawings
 * but no active tab opens the first card; an empty workspace starts one.
 */
export async function openDiagramFromHome(page: Page): Promise<void> {
  await expect(page.getByTestId('diagrams-home')).toBeVisible();
  const active = page.locator(ACTIVE_CARD);
  if (await active.count() > 0) {
    await active.first().click();
  } else if (await page.locator(CARD).count() > 0) {
    await page.locator(CARD).first().click();
  } else {
    // An empty workspace starts a drawing: New asks which template first, so the
    // blank choice stands for "just give me a file to write in".
    await page.getByTestId('diagrams-new').click();
    await page.getByTestId('new-template-blank').click();
  }
  await expect(page.locator(EDITOR_CANVAS)).toBeVisible();
  await expect(page.getByTestId('diagrams-home')).toHaveCount(0);
}

/** Land in the editor: a fresh load, then the reader's one navigation step. */
export async function openEditor(page: Page, url = '/'): Promise<void> {
  await gotoHome(page, url);
  await openDiagramFromHome(page);
}

/**
 * Make sure the editor is on screen, whatever the load produced. A presentation
 * link opens the editor directly, so a scenario that only needs "the editor is up"
 * must not insist on passing through the home first.
 */
export async function ensureEditor(page: Page): Promise<void> {
  if (await page.getByTestId('diagrams-home').count() > 0) await openDiagramFromHome(page);
  await expect(page.locator(EDITOR_CANVAS)).toBeVisible();
}

/**
 * Reload the page and return to the drawing. A reload always lands on the home,
 * so a scenario that checks what survived a reload must navigate again before it
 * asserts anything about the editor.
 */
export async function reloadEditor(page: Page): Promise<void> {
  await page.reload();
  await openDiagramFromHome(page);
}

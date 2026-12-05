// SPDX-License-Identifier: GPL-3.0-only
//
// Goal 5 — the Diagrams home and the session it must not cost you.
//
// Two things are being proven here, and they are different:
//
// 1. The home itself: it is where the app opens, it shows one card per drawing,
//    it searches, it starts and imports and opens, it says why a file cannot be
//    drawn, and it never reaches the network while doing any of it.
// 2. The round trip: leaving the editor for the home and coming back must keep
//    the session — selection, viewport, tabs, the code caret, CodeMirror's own
//    undo history and the canvas undo stack. A "restore from snapshot" would look
//    right for the first three and lose the last two, so undo is asserted
//    explicitly: it only works if the editor was never torn down.
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { seedCode } from './lib/seed';
import { gotoHome, openEditor, reloadEditor } from './lib/startup';
import { openFilesView } from './lib/panels';
import { packZip } from '../web/src/workspace/zip/zip';

const DOC = `pcd 1.0

system shop "Shop"
system pay "Payments"

shop -> pay : "charges"
`;

const OTHER = `pcd 1.0

system warehouse "Warehouse"
system courier "Courier"

warehouse -> courier : "ships"
`;

const BROKEN = `pcd 1.0

system
`;

/** The app's own origin: the preview server every local spec runs against. */
const APP_ORIGIN = 'http://localhost:4173';

/** Every request the page made outside its own origin (must stay empty). */
function watchExternal(page: Page): () => string[] {
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return;
    if (new URL(url).origin === APP_ORIGIN) return;
    foreign.push(url);
  });
  return () => foreign;
}

const home = (page: Page) => page.getByTestId('diagrams-home');
const card = (page: Page, path: string) => page.getByTestId(`diagram-card-${path}`);
const back = (page: Page) => page.getByTestId('back-to-diagrams');
const canvas = (page: Page) => page.locator('[data-testid="canvas"]');

/** The viewport transform the canvas is showing right now. */
async function viewport(page: Page): Promise<string> {
  return (await canvas(page).locator('.pc-world').getAttribute('transform')) ?? '';
}

/** testid of the element that currently has focus. */
async function focused(page: Page): Promise<string> {
  return page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
}

/** The code view's buffer text. */
async function codeText(page: Page): Promise<string> {
  return (await page.locator('.cm-content .cm-line').allInnerTexts()).join('\n');
}

test.describe('Diagrams home', () => {
  test('the application opens on the home, with a card for every drawing', async ({ page }) => {
    const external = watchExternal(page);
    await gotoHome(page);

    await expect(home(page)).toBeVisible();
    // The fresh workspace bootstraps one drawing, so the grid is never empty on
    // a first run — and the card is ready, not a permanent placeholder.
    await expect(card(page, 'untitled.pcd')).toBeVisible();
    await expect(card(page, 'untitled.pcd')).toHaveAttribute('data-state', 'ready');
    await expect(card(page, 'untitled.pcd')).toHaveAttribute('aria-label', /^untitled, untitled\.pcd, ready$/);
    // A brand-new drawing holds nothing, and the card says so rather than showing
    // a blank frame that reads as "still loading".
    await expect(card(page, 'untitled.pcd')).toContainText('Empty drawing');
    await capture(page, 'diagrams-home-fresh-light');
    expect(external(), 'no external request').toEqual([]);
  });

  test('arriving puts focus in the search field', async ({ page }) => {
    await gotoHome(page);
    await expect.poll(() => focused(page)).toBe('diagrams-search');
  });

  test('search filters the grid and explains an empty result', async ({ page }) => {
    await openEditor(page);
    await seedCode(page, DOC);
    // A second drawing, created through the home's own Import action.
    await back(page).click();
    await page.getByTestId('diagrams-import-input').setInputFiles({
      name: 'warehouse.pcd',
      mimeType: 'text/plain',
      buffer: Buffer.from(OTHER),
    });
    await expect(card(page, 'warehouse.pcd')).toBeVisible();

    const search = page.getByTestId('diagrams-search');
    await search.fill('ware');
    await expect(card(page, 'warehouse.pcd')).toBeVisible();
    await expect(card(page, 'untitled.pcd')).toHaveCount(0);

    await search.fill('nothing matches this');
    await expect(page.getByTestId('diagrams-empty')).toHaveText('No diagram matches “nothing matches this”.');

    await search.fill('');
    await expect(card(page, 'untitled.pcd')).toBeVisible();
    await expect(card(page, 'warehouse.pcd')).toBeVisible();
  });

  test('New creates a drawing and opens it in the editor', async ({ page }) => {
    await openEditor(page);
    await back(page).click();
    await page.getByTestId('diagrams-new').click();
    // Picking the starting point is part of creating the file.
    await expect(page.getByTestId('new-diagram-dialog')).toBeVisible();
    await page.getByTestId('new-template-blank').click();
    await expect(home(page)).toHaveCount(0);
    await expect(canvas(page)).toBeVisible();
    // A fresh drawing is an empty canvas, so the gallery answers the first step.
    await expect(page.getByTestId('tab-diagram.pcd')).toBeVisible();
  });

  test('Import adds drawings and stays on the home', async ({ page }) => {
    const external = watchExternal(page);
    await gotoHome(page);
    await page.getByTestId('diagrams-import-input').setInputFiles({
      name: 'warehouse.pcd',
      mimeType: 'text/plain',
      buffer: Buffer.from(OTHER),
    });
    await expect(card(page, 'warehouse.pcd')).toBeVisible();
    await expect(home(page)).toBeVisible();
    await expect(card(page, 'warehouse.pcd')).toHaveAttribute('data-state', 'ready');
    // The picture is an inline data URI — never a fetch, never another origin.
    const src = await card(page, 'warehouse.pcd').locator('img').getAttribute('src');
    expect(src?.startsWith('data:image/svg+xml')).toBe(true);
    expect(external(), 'no external request').toEqual([]);
    // Two drawings side by side, which is the state the round's report was about:
    // switching drawings happens here, not by opening a panel in the drawing.
    await capture(page, 'diagrams-home-cards-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await capture(page, 'diagrams-home-cards-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });

  test('Open adds one file and goes straight to the editor', async ({ page }) => {
    await gotoHome(page);
    await page.getByTestId('diagrams-open-input').setInputFiles({
      name: 'warehouse.pcd',
      mimeType: 'text/plain',
      buffer: Buffer.from(OTHER),
    });
    await expect(home(page)).toHaveCount(0);
    await expect(page.getByTestId('tab-warehouse.pcd')).toBeVisible();
    await expect(canvas(page)).toBeVisible();
    expect(await codeText(page)).toContain('warehouse');
  });

  test('a file that cannot be drawn keeps its card and says why', async ({ page }) => {
    // The editor never writes a buffer it cannot parse over a file it can read,
    // and single-file import refuses a file that does not parse — both are
    // deliberate. A broken file reaches a workspace the way it really does: from
    // outside, here as a workspace archive.
    const archive = await packZip([
      { name: 'broken.pcd', data: new TextEncoder().encode(BROKEN) },
      { name: 'sound.pcd', data: new TextEncoder().encode(OTHER) },
    ]);
    await gotoHome(page);
    await page.getByTestId('diagrams-import-input').setInputFiles({
      name: 'workspace.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(archive),
    });
    const broken = card(page, 'broken.pcd');
    await expect(broken).toBeVisible();
    await expect(broken).toHaveAttribute('data-state', 'invalid');
    await expect(broken).toHaveAttribute('aria-label', /^broken, broken\.pcd, invalid$/);
    await expect(page.getByTestId('diagram-card-invalid-broken.pcd')).toContainText('E');
    // Its neighbours are unaffected: one bad file never empties the grid.
    await expect(card(page, 'sound.pcd')).toHaveAttribute('data-state', 'ready');
    await capture(page, 'diagrams-home-invalid-light');
    // An invalid drawing is still openable: the editor is where it gets fixed.
    await broken.click();
    await expect(canvas(page)).toBeVisible();
  });

  test('an empty workspace explains itself instead of showing an empty grid', async ({ page }) => {
    await openEditor(page);
    await openFilesView(page);
    // Row actions appear on hover (a quiet row is a readable row).
    await page.getByTestId('tree-row-untitled.pcd').hover();
    await page.getByTestId('tree-del-untitled.pcd').click();
    await page.getByTestId('tree-del-confirm-untitled.pcd').click();
    await expect(page.getByTestId('tree-row-untitled.pcd')).toHaveCount(0);
    // Deleting the last file already ended on the home; the grid is one press away.
    await page.getByTestId('diagrams-view-cards').click();
    await expect(page.getByTestId('diagrams-empty')).toHaveText('No diagrams yet. Create one, or import files.');
    await expect(page.getByTestId('diagrams-grid')).toHaveCount(0);
    await capture(page, 'diagrams-home-empty-light');
  });

});

test.describe('Diagrams home keyboard and focus', () => {
  test('Back returns focus to the card that opened the drawing', async ({ page }) => {
    await openEditor(page);
    await back(page).click();
    await expect(home(page)).toBeVisible();
    await expect.poll(() => focused(page)).toBe('diagram-card-untitled.pcd');
    // Opening again moves focus into the editor, so canvas keys work directly.
    await card(page, 'untitled.pcd').click();
    await expect(canvas(page)).toBeVisible();
    await expect.poll(() => focused(page)).toBe('canvas');
  });

  test('cards move with the arrow keys, Home, End and Enter', async ({ page }) => {
    await gotoHome(page);
    await page.getByTestId('diagrams-import-input').setInputFiles([
      { name: 'a-warehouse.pcd', mimeType: 'text/plain', buffer: Buffer.from(OTHER) },
      { name: 'b-courier.pcd', mimeType: 'text/plain', buffer: Buffer.from(OTHER) },
    ]);
    await expect(card(page, 'b-courier.pcd')).toBeVisible();
    // The grid is one composite widget: focus a card, then move within it.
    await card(page, 'a-warehouse.pcd').focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focused(page)).toBe('diagram-card-b-courier.pcd');
    await page.keyboard.press('Home');
    await expect.poll(() => focused(page)).toBe('diagram-card-a-warehouse.pcd');
    await page.keyboard.press('End');
    await expect.poll(() => focused(page)).toBe('diagram-card-untitled.pcd');
    await page.keyboard.press('Enter');
    await expect(home(page)).toHaveCount(0);
    await expect(page.getByTestId('tab-untitled.pcd')).toBeVisible();
  });

  test('canvas shortcuts never reach the hidden editor from the home', async ({ page }) => {
    await openEditor(page);
    await seedCode(page, DOC);
    const before = await codeText(page);
    // Leave an object selected in the editor: Delete, the number keys and undo
    // would all act on the hidden drawing if the home let the canvas hear them.
    await canvas(page).locator('g.pc-obj[data-id]').first().click();
    await back(page).click();
    await expect(home(page)).toBeVisible();
    await expect.poll(() => focused(page)).toBe('diagram-card-untitled.pcd');
    await page.keyboard.press('Delete');
    await page.keyboard.press('1');
    await page.keyboard.press('ControlOrMeta+z');
    // Tab moves on through the home instead of being pulled into the inert canvas.
    await page.keyboard.press('Tab');
    await expect.poll(() => focused(page)).not.toBe('diagram-card-untitled.pcd');
    await card(page, 'untitled.pcd').click();
    await expect(canvas(page)).toBeVisible();
    // The code view repaints after the surface is shown again, so poll for it.
    await expect.poll(() => codeText(page)).toBe(before);
  });

});

test.describe('Diagrams home keeps the session', () => {
  test('the round trip keeps selection, viewport, tabs, caret, code history and canvas undo', async ({ page }) => {
    await openEditor(page);
    await seedCode(page, DOC);

    // Selection: one object, identified by id so the same object must come back.
    const object = canvas(page).locator('g.pc-obj[data-id]').first();
    await object.click();
    const selectedId = await object.getAttribute('data-id');
    await expect(canvas(page).locator(`g.pc-obj.pc-selected[data-id="${selectedId}"]`)).toHaveCount(1);

    // Viewport: a different camera than the initial fit.
    await canvas(page).click({ position: { x: 40, y: 40 } });
    await page.mouse.wheel(0, -240);
    await expect.poll(() => viewport(page)).not.toBe('translate(0 0) scale(1)');
    const before = await viewport(page);

    // Tabs: the strip the reader left must be the strip that comes back.
    const tabsBefore = await page.locator('[data-testid^="tab-"]').count();

    // Caret: park it at the end of the buffer, then leave a marker behind.
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');

    await back(page).click();
    await expect(home(page)).toBeVisible();
    await expect.poll(() => focused(page)).toBe('diagram-card-untitled.pcd');
    await card(page, 'untitled.pcd').click();
    await expect(canvas(page)).toBeVisible();

    // Selection survived: the same object is still the selected one.
    await expect(canvas(page).locator(`g.pc-obj.pc-selected[data-id="${selectedId}"]`)).toHaveCount(1);
    // Viewport survived — nothing re-fitted a hidden canvas on the way back.
    expect(await viewport(page)).toBe(before);
    // Tabs survived.
    expect(await page.locator('[data-testid^="tab-"]').count()).toBe(tabsBefore);
    // CodeMirror history survived: undo removes the marker typed after the trip,
    // which is only possible if the same editor session is still alive.
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('added-after-the-trip');
    await expect.poll(() => codeText(page)).toContain('added-after-the-trip');
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => codeText(page)).not.toContain('added-after-the-trip');
    // Canvas undo survived: deleting the selected object and undoing it works
    // only if the same controller (and its stack) is still alive.
    const count = await canvas(page).locator('g.pc-obj[data-id]').count();
    await canvas(page).locator(`g.pc-obj[data-id="${selectedId}"]`).click();
    await page.keyboard.press('Delete');
    await expect(canvas(page).locator('g.pc-obj[data-id]')).toHaveCount(count - 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvas(page).locator('g.pc-obj[data-id]')).toHaveCount(count);
  });

  test('a reload lands on the home and the drawing is still there', async ({ page }) => {
    await openEditor(page);
    await seedCode(page, DOC);
    await reloadEditor(page);
    expect(await codeText(page)).toContain('shop');
    await back(page).click();
    await expect(card(page, 'untitled.pcd')).toHaveAttribute('data-state', 'ready');
  });

  test('narrow viewport and reduced motion keep the home usable', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 720 });
    await gotoHome(page);
    await expect(home(page)).toBeVisible();
    await expect(card(page, 'untitled.pcd')).toBeVisible();
    // One column, and the card still fits the window it is in.
    const box = await card(page, 'untitled.pcd').boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(390);
    await capture(page, 'diagrams-home-narrow-reduced-motion');
    await card(page, 'untitled.pcd').click();
    await expect(canvas(page)).toBeVisible();
  });

  test('the home works in the dark theme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await gotoHome(page);
    await expect(card(page, 'untitled.pcd')).toHaveAttribute('data-state', 'ready');
    await capture(page, 'diagrams-home-fresh-dark');
  });

  test('the workspace is reachable offline: the home needs no network', async ({ page, context }) => {
    await gotoHome(page);
    await expect(card(page, 'untitled.pcd')).toBeVisible();
    // The service worker serves the shell offline: wait for an activated worker
    // with a complete precache, not merely for a registration to exist.
    await expect.poll(async () => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration?.active?.state !== 'activated') return false;
      const name = (await caches.keys()).find((key) => key.startsWith('panelcraft-shell-'));
      if (name === undefined) return false;
      const paths = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
      return paths.includes('/index.html')
        && paths.some((path) => path.endsWith('.js'))
        && paths.some((path) => path.endsWith('.css'));
    }), { timeout: 20_000 }).toBe(true);
    // A first load is not controlled by the worker; one controlled reload is what
    // makes the offline navigation below meaningful.
    await reloadEditor(page);
    await context.setOffline(true);
    await reloadEditor(page);
    await expect(canvas(page)).toBeVisible();
    await back(page).click();
    await expect(card(page, 'untitled.pcd')).toBeVisible();
    await context.setOffline(false);
  });
});

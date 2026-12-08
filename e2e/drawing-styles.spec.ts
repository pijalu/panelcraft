// SPDX-License-Identifier: GPL-3.0-only
// End-to-end drawing-style journeys: source, canvas, exports, persistence and
// the explicit missing-package fallback all use the same document declaration.
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { chooseAppMenu, chooseExport, openWorkspacePanels } from './lib/panels';
import { openEditor, reloadEditor } from './lib/startup';
import { capture } from './lib/screenshots';
import { documentText, normalise, seedCode } from './lib/seed';

const DOC = `pcd 1.0
system shop "Shop"
system ext "External"
shop -> ext : "calls"
layout saved
position shop (40, 60)
position ext (300, 60)
`;

const PACKAGE = JSON.stringify({
  schemaVersion: 1,
  id: 'pencil',
  name: 'Pencil',
  description: 'Local deterministic pencil strokes',
  primitives: Object.fromEntries(['shape', 'connector', 'marker', 'label'].map((key) => [key, {
    roughness: 1, bowing: 0.6, passes: 2,
  }])),
});

async function ready(page: Page, source = DOC, theme: 'light' | 'dark' = 'light'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await openEditor(page);
  if (await page.getByTestId('empty-state').count()) await page.getByTestId('template-c4').click();
  await openWorkspacePanels(page, ['code', 'props']);
  await seedCode(page, source);
  await expect(page.getByTestId('section-general')).toBeVisible();
}

test('Hand drawn selection is undoable and reaches canvas, presentation, SVG and PNG', async ({ page }) => {
  await ready(page);
  const before = await documentText(page);
  const canvas = page.getByTestId('canvas');
  const technicalPath = await canvas.locator('.pc-obj .pc-shape').first().getAttribute('d');
  await page.getByTestId('general-rendering').selectOption('hand-drawn');
  await expect(canvas).toHaveAttribute('data-drawing-style', 'hand-drawn');
  await expect(canvas.locator('.pc-obj .pc-style-pass').first()).toBeVisible();
  await expect.poll(() => documentText(page)).toContain('drawingStyle hand-drawn');
  // Programmatic property commits share CodeMirror's isolated undo history.
  await page.locator('.cm-content').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => documentText(page).then(normalise)).not.toContain('drawingStyle');
  await expect(canvas).not.toHaveAttribute('data-drawing-style');
  await page.getByTestId('general-rendering').selectOption('hand-drawn');
  await expect.poll(() => documentText(page)).toContain('drawingStyle hand-drawn');
  // The source text lands first; the canvas paints from the committed document a
  // frame later, so compare the rendered shape itself rather than a single read.
  const shapePath = (): Promise<string | null> =>
    canvas.locator('.pc-obj .pc-shape').first().getAttribute('d');
  await expect.poll(shapePath).not.toBe(technicalPath);
  await capture(page, 'drawing-style-hand-drawn-light', { golden: false });

  await chooseAppMenu(page, 'app-menu-present');
  await expect(page.getByTestId('present-launcher')).toBeVisible();
  await page.getByTestId('launcher-flow-default').click();
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'true');
  await expect(canvas).toHaveAttribute('data-drawing-style', 'hand-drawn');
  await page.getByTestId('present-exit').click();

  const svgDownload = page.waitForEvent('download');
  await chooseExport(page, 'svg');
  const svgPath = await (await svgDownload).path();
  const svg = await readFile(svgPath!, 'utf8');
  expect(svg).toContain('data-drawing-style="hand-drawn"');
  expect(svg).toContain('pc-style-pass');
  expect(svg).not.toContain('NaN');

  const pngDownload = page.waitForEvent('download');
  await chooseExport(page, 'png');
  const png = await readFile((await (await pngDownload).path())!);
  expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  await page.getByTestId('general-rendering').selectOption('');
  await expect(canvas).not.toHaveAttribute('data-drawing-style');
  await expect.poll(() => documentText(page).then(normalise)).toBe(normalise(before));
});

test('Hand drawn stays readable in dark mode and selection-specific inspectors retain ownership', async ({ page }) => {
  await ready(page, DOC, 'dark');
  const canvas = page.getByTestId('canvas');
  await page.getByTestId('general-rendering').selectOption('hand-drawn');
  await expect(canvas).toHaveAttribute('data-drawing-style', 'hand-drawn');
  await expect.poll(() => documentText(page)).toContain('drawingStyle hand-drawn');
  await capture(page, 'drawing-style-hand-drawn-dark', { golden: false });
  await canvas.locator('g.pc-obj[data-id="shop"]').click();
  await expect(page.getByTestId('prop-name')).toBeVisible();
  await expect(page.getByTestId('section-general')).toHaveCount(0);
  await canvas.click({ position: { x: 12, y: 12 } });
  await expect(page.getByTestId('section-general')).toBeVisible();
});

const ICON_DOC = `pcd 1.0
system shop "Shop" {
  icon server
}
system ext "External" {
  icon database
}
shop -> ext : "calls"
layout saved
position shop (40, 60)
position ext (300, 60)
`;

test('Hand drawn keeps icons readable instead of sketching them into a smudge', async ({ page }) => {
  await ready(page, ICON_DOC);
  const canvas = page.getByTestId('canvas');
  const shop = canvas.locator('g.pc-obj[data-id="shop"]');
  const exact = await shop.locator('.pc-glyph-icon').first().getAttribute('d');
  expect(exact).not.toBeNull();
  await page.getByTestId('general-rendering').selectOption('hand-drawn');
  await expect(canvas).toHaveAttribute('data-drawing-style', 'hand-drawn');
  // The sketch treatment reaches the body …
  await expect(shop.locator('.pc-shape.pc-style-pass')).toHaveCount(1);
  // … but never doubles an icon stroke, which is what made the symbols unreadable.
  await expect(shop.locator('.pc-glyph-icon.pc-style-pass')).toHaveCount(0);
  const sketched = await shop.locator('.pc-glyph-icon').first().getAttribute('d');
  expect(sketched).not.toBe(exact);
  // The silhouette stays put: the symbol is re-drawn slightly, never re-shaped.
  const boxOf = (): Promise<{ x: number; y: number; width: number; height: number }> =>
    shop.locator('.pc-glyph-icon').first().evaluate((el) => {
      const box = (el as SVGGraphicsElement).getBBox();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    });
  const box = await boxOf();
  await page.getByTestId('general-rendering').selectOption('');
  await expect(canvas).not.toHaveAttribute('data-drawing-style');
  const exactBox = await boxOf();
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(box[key] - exactBox[key])).toBeLessThan(1);
  }
  await page.getByTestId('general-rendering').selectOption('hand-drawn');
  await expect(canvas).toHaveAttribute('data-drawing-style', 'hand-drawn');
  await capture(page, 'drawing-style-hand-drawn-icons-light', { golden: false });
  // Dark mode too: the review compares both on the same document, because the
  // icon has to read against two very different backgrounds.
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await capture(page, 'drawing-style-hand-drawn-icons-dark', { golden: false });

  const svgDownload = page.waitForEvent('download');
  await chooseExport(page, 'svg');
  const svg = await readFile((await (await svgDownload).path())!, 'utf8');
  expect(svg).toMatch(/class="pc-glyph-icon"[^>]*d="[^"]+"/);
  expect(svg).not.toContain('NaN');
});

test('Cyber cuts corners, paints neon and survives SVG export, PNG export and presentation', async ({ page }) => {
  await ready(page, DOC, 'dark');
  const canvas = page.getByTestId('canvas');
  const shape = canvas.locator('.pc-obj .pc-shape').first();
  const technicalPath = await shape.getAttribute('d');
  await page.getByTestId('general-rendering').selectOption('cyber');
  await expect(canvas).toHaveAttribute('data-drawing-style', 'cyber');
  await expect.poll(() => documentText(page)).toContain('drawingStyle cyber');
  // The geometry is cut, not wobbled: a chamfered body is a different path with a
  // single pass, and the paint arrives through the style's own tokens.
  expect(await shape.getAttribute('d')).not.toBe(technicalPath);
  await expect(canvas.locator('.pc-obj .pc-style-pass')).toHaveCount(0);
  const paint = await shape.evaluate((el) => {
    const style = getComputedStyle(el);
    return { stroke: style.stroke, filter: style.filter };
  });
  expect(paint.stroke).toBe('rgb(34, 211, 238)');
  expect(paint.filter).toContain('drop-shadow');
  await capture(page, 'drawing-style-cyber-dark', { golden: false });

  // A colour the reader chose is a document decision: the style gives up its hue
  // but keeps the glow, the width and the cut corners, so an edited object still
  // reads as Cyber. The object is selected while editing, and the selection ring
  // owns the stroke until the selection is cleared, so assert on the finished view.
  await canvas.locator('g.pc-obj[data-id="shop"]').click();
  await page.getByTestId('prop-style-stroke').fill('#ff2d95');
  await page.getByTestId('prop-style-fill').fill('#101820');
  await canvas.click({ position: { x: 12, y: 12 } });
  await expect.poll(async () => shape.evaluate((el) => getComputedStyle(el).stroke)).toBe('rgb(255, 45, 149)');
  await expect.poll(async () => shape.evaluate((el) => getComputedStyle(el).fill)).toBe('rgb(16, 24, 32)');
  const overridden = await shape.evaluate((el) => getComputedStyle(el).filter);
  expect(overridden).toContain('drop-shadow');
  await capture(page, 'drawing-style-cyber-overridden-dark', { golden: false });

  const svgDownload = page.waitForEvent('download');
  await chooseExport(page, 'svg');
  const svg = await readFile((await (await svgDownload).path())!, 'utf8');
  expect(svg).toContain('data-drawing-style="cyber"');
  // The exported file must carry its own palette: the embedded rules reference
  // these tokens, so a viewer without the app still sees neon instead of black.
  expect(svg).toContain('--pc-cyber-stroke');
  expect(svg).toContain('drop-shadow');
  expect(svg).not.toContain('NaN');

  const pngDownload = page.waitForEvent('download');
  await chooseExport(page, 'png');
  const png = await readFile((await (await pngDownload).path())!);
  expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  await chooseAppMenu(page, 'app-menu-present');
  await expect(page.getByTestId('present-launcher')).toBeVisible();
  await page.getByTestId('launcher-flow-default').click();
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'true');
  await expect(canvas).toHaveAttribute('data-drawing-style', 'cyber');
});

test('custom JSON uploads persist locally without changing the document until selected', async ({ page }) => {
  await ready(page);
  const before = await documentText(page);
  await page.getByTestId('general-style-file').setInputFiles({ name: 'pencil.json', mimeType: 'application/json', buffer: Buffer.from(PACKAGE) });
  await expect(page.getByTestId('general-style-message')).toHaveText(/Installed drawing style/);
  await expect(page.getByTestId('general-rendering')).toHaveValue('');
  expect(await documentText(page)).toBe(before);
  await page.getByTestId('general-rendering').selectOption('pencil');
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-drawing-style', 'pencil');
  await reloadEditor(page);
  await openWorkspacePanels(page, ['code', 'props']);
  await expect(page.getByTestId('general-rendering')).toHaveValue('pencil');
  await expect(page.getByTestId('general-rendering').locator('option[value="pencil"]')).toHaveText('Pencil');

  const selected = await documentText(page);
  await page.getByTestId('general-style-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"script":"alert(1)"}') });
  await expect(page.getByTestId('general-style-message')).toHaveAttribute('class', /error/);
  expect(await documentText(page)).toBe(selected);
  await expect(page.getByTestId('general-rendering').locator('option[value="pencil"]')).toHaveCount(1);
});

test('an unavailable custom id remains in source and paints a labelled Technical fallback', async ({ page }) => {
  await ready(page, DOC.replace('pcd 1.0', 'pcd 1.0\ndrawingStyle missing'));
  await expect(page.getByTestId('general-rendering')).toHaveValue('missing');
  await expect(page.getByTestId('general-style-warning')).toContainText('using Technical');
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-drawing-fallback', 'true');
  await expect(page.getByTestId('canvas').locator('.pc-obj .pc-style-pass')).toHaveCount(0);
  expect(await documentText(page)).toContain('drawingStyle missing');
});

// SPDX-License-Identifier: GPL-3.0-only
// Regression: downloaded SVG/PNG files must remain readable outside the app.
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { chooseExport, openFlowSteps, openWorkspacePanels } from './lib/panels';
import { openEditor } from './lib/startup';
import { seedCode } from './lib/seed';

const OUT = 'test-results/export-bug/after';
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16v16H4zM7 7h10v10H7z"/></svg>';
const SOURCE = `pcd 1.0
title "Export review"
icon brand {
  media "image/svg+xml"
  data "${Buffer.from(ICON).toString('base64')}"
}
person shopper "Shopper"
system shop "Webshop" {
  icon brand
}
queue events "Order events"
system cache "Edge cache" {
  icon database
}
shopper -> shop : "browse"
shop -publishes-> events : "order created" as curve {
  style {
    route curved
    width 2
  }
}
events -> cache : "invalidate"
flow "Checkout" as checkout {
  intro "Start checkout"
  process shop "Place the order"
  conclusion "Order stored"
}
layout saved
position shopper (80, 180)
position shop (340, 180)
position events (640, 80)
position cache (640, 280)
`;

interface PaintedStyles {
  canvasBackground: string;
  shapeFill: string;
  shapeStroke: string;
  labelFill: string;
  labelFont: string;
  labelSize: string;
  linkFill: string;
  linkBackground: string;
  routeStroke: string;
  arrowFill: string;
}

test.beforeAll(async () => {
  await mkdir(OUT, { recursive: true });
});

async function seed(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await openEditor(page);
  if (await page.getByTestId('empty-state').count()) await page.getByTestId('template-c4').click();
  await openWorkspacePanels(page, ['code']);
  await seedCode(page, SOURCE);
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(4);
}

async function downloadCurrent(page: Page, kind: 'svg' | 'png', name: string): Promise<string> {
  const pending = page.waitForEvent('download');
  await chooseExport(page, kind);
  const download = await pending;
  const path = resolve(OUT, name);
  await download.saveAs(path);
  return path;
}

async function paintedStyles(page: Page): Promise<PaintedStyles> {
  return page.evaluate(() => {
    const scope = document.querySelector('svg[data-testid="canvas"]') ?? document.querySelector('svg');
    if (!scope) throw new Error('canvas SVG not found');
    const style = (selector: string): CSSStyleDeclaration => {
      const child = scope.querySelector(selector);
      if (!child) throw new Error(`missing ${selector}`);
      return getComputedStyle(child);
    };
    return {
      canvasBackground: getComputedStyle(scope).backgroundColor,
      shapeFill: style('.pc-shape').fill,
      shapeStroke: style('.pc-shape').stroke,
      labelFill: style('.pc-label').fill,
      labelFont: style('.pc-label').fontFamily,
      labelSize: style('.pc-label').fontSize,
      linkFill: style('.pc-link-label').fill,
      linkBackground: style('.pc-link-label-bg').fill,
      routeStroke: style('.pc-route').stroke,
      arrowFill: style('.pc-arrow').fill,
    };
  });
}

function channels(rgb: string): number[] {
  const values = rgb.match(/\d+/g)?.map(Number);
  if (!values || values.length < 3) throw new Error(`not an RGB color: ${rgb}`);
  return values.slice(0, 3);
}

function pixel(png: PNG, x: number, y: number): number[] {
  const offset = (Math.round(y) * png.width + Math.round(x)) * 4;
  return Array.from(png.data.subarray(offset, offset + 4));
}

async function expectShapePixelMatchesExport(page: Page, exportPage: Page, png: PNG): Promise<void> {
  const rootBox = await exportPage.locator('svg').first().boundingBox();
  const shapeBox = await exportPage.locator('g.pc-obj[data-id="shop"] .pc-shape').boundingBox();
  if (!rootBox || !shapeBox) throw new Error('exported root or shape has no painted bounds');
  const scale = png.width / rootBox.width;
  const x = (shapeBox.x - rootBox.x + 12) * scale;
  const y = (shapeBox.y - rootBox.y + 12) * scale;
  const fill = await page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"] .pc-shape')
    .evaluate((el) => getComputedStyle(el).fill);
  expect(pixel(png, x, y), 'decoded shape fill must match the source canvas').toEqual([...channels(fill), 255]);
  expect(pixel(png, 0, 0)[3], 'decoded canvas background must be opaque').toBe(255);
}

for (const theme of ['light', 'dark'] as const) {
  test(`menu SVG and PNG are standalone and faithful in ${theme}`, async ({ page }) => {
    await seed(page, theme);
    const canvas = page.getByTestId('canvas');
    await canvas.screenshot({ path: resolve(OUT, `browser-${theme}-canvas.png`) });
    const sourceStyles = await paintedStyles(page);
    const route = await canvas.locator('g.pc-link[data-id="curve"] path.pc-route').getAttribute('d');
    const svgPath = await downloadCurrent(page, 'svg', `browser-${theme}.svg`);
    const pngPath = await downloadCurrent(page, 'png', `browser-${theme}.png`);

    const png = PNG.sync.read(await readFile(pngPath));
    expect(png.width).toBeGreaterThan(1000);
    expect(png.height).toBeGreaterThan(600);

    const svgPage = await page.context().newPage();
    await svgPage.setViewportSize({ width: png.width / 2, height: png.height / 2 });
    await svgPage.goto(`file://${svgPath}`);
    await expectShapePixelMatchesExport(page, svgPage, png);
    await svgPage.screenshot({ path: resolve(OUT, `browser-${theme}-svg-render.png`) });
    expect(await paintedStyles(svgPage)).toEqual(sourceStyles);
    await expect(svgPage.locator('style')).toHaveCount(1);
    await expect(svgPage.locator('g.pc-link[data-id="curve"] path.pc-route')).toHaveAttribute('d', route!);
    await expect(svgPage.locator('.pc-glyph-icon[href^="data:image/svg+xml;base64,"]')).toHaveCount(1);
    await expect(svgPage.locator('.pc-grid')).toHaveCount(0);
    const root = svgPage.locator('svg').first();
    await expect(root).toHaveAttribute('width', String(png.width / 2));
    await expect(root).toHaveAttribute('height', String(png.height / 2));
    await expect(root).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
    expect(await root.locator('.pc-world').getAttribute('transform')).toBeNull();
    await svgPage.close();
  });
}

test('flow closing-card SVG uses the same standalone export pipeline', async ({ page }) => {
  await seed(page, 'dark');
  await openFlowSteps(page);
  await page.getByTestId('flow-play-checkout').click();
  await expect(page.getByTestId('playbar')).toHaveAttribute('data-status', 'ended', { timeout: 30_000 });
  await expect(page.getByTestId('closing-card')).toBeVisible();
  const canvas = page.getByTestId('canvas');
  const sourceStyles = await paintedStyles(page);
  await canvas.screenshot({ path: resolve(OUT, 'browser-flow-canvas.png') });
  const pending = page.waitForEvent('download');
  await page.getByTestId('cc-export').click();
  const download = await pending;
  const svgPath = resolve(OUT, 'browser-flow.svg');
  await download.saveAs(svgPath);

  const svgPage = await page.context().newPage();
  await svgPage.setViewportSize({ width: 1000, height: 650 });
  await svgPage.goto(`file://${svgPath}`);
  await svgPage.screenshot({ path: resolve(OUT, 'browser-flow-svg-render.png') });
  expect(await paintedStyles(svgPage)).toEqual(sourceStyles);
  await svgPage.close();
});

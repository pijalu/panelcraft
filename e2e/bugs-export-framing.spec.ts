// SPDX-License-Identifier: GPL-3.0-only
// Regression: SVG/PNG downloads frame the complete drawing, not the camera.
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { chooseExport, openWorkspacePanels } from './lib/panels';
import { openEditor } from './lib/startup';
import { seedCode } from './lib/seed';

const OUT = 'test-results/export-framing/e2e';
const SOURCE = `pcd 1.0
title "Export framing"
person reader "Reader"
system service "Service"
queue events "Events"
reader -> service : "request"
service -> events : "published"
layout saved
position reader (80, 60)
position service (420, 260)
position events (80, 520)
`;

interface PixelBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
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
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);
}

async function downloadCurrent(page: Page, kind: 'svg' | 'png', name: string): Promise<Buffer> {
  const pending = page.waitForEvent('download');
  await chooseExport(page, kind);
  const download = await pending;
  const path = resolve(OUT, name);
  await download.saveAs(path);
  return readFile(path);
}

async function moveCamera(page: Page): Promise<string> {
  const canvas = page.getByTestId('canvas');
  const world = canvas.locator('.pc-world');
  const before = await world.getAttribute('transform');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas has no bounds');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down('Control');
  for (let index = 0; index < 7; index++) await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await page.mouse.wheel(500, 350);
  await expect(world).not.toHaveAttribute('transform', before ?? '');
  return (await world.getAttribute('transform')) ?? '';
}

async function expectSvgContained(page: Page, svgPath: string, camera: string, theme: string): Promise<void> {
  const svgPage = await page.context().newPage();
  await svgPage.goto(`file://${svgPath}`);
  const geometry = await svgPage.locator('svg').evaluate((root) => {
    const viewport = root.getBoundingClientRect();
    const layers = Array.from(root.querySelectorAll('.pc-layer-objects, .pc-layer-links, .pc-layer-labels'));
    const boxes = layers.map((layer) => layer.getBoundingClientRect());
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.right));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    return {
      viewport: { left: viewport.left, top: viewport.top, width: viewport.width, height: viewport.height },
      content: { left, top, right, bottom },
      objects: root.querySelectorAll('g.pc-obj').length,
      routes: root.querySelectorAll('path.pc-route').length,
      camera: root.querySelector('.pc-world')?.getAttribute('transform'),
    };
  });
  const { viewport, content } = geometry;
  expect(geometry.objects).toBe(3);
  expect(geometry.routes).toBe(2);
  expect(geometry.camera).not.toBe(camera);
  expect(content.left).toBeGreaterThanOrEqual(viewport.left - 1);
  expect(content.top).toBeGreaterThanOrEqual(viewport.top - 1);
  expect(content.right).toBeLessThanOrEqual(viewport.left + viewport.width + 1);
  expect(content.bottom).toBeLessThanOrEqual(viewport.top + viewport.height + 1);
  expect((content.left + content.right) / 2).toBeCloseTo(viewport.left + viewport.width / 2, 0);
  expect((content.top + content.bottom) / 2).toBeCloseTo(viewport.top + viewport.height / 2, 0);
  await svgPage.screenshot({ path: resolve(OUT, `export-framing-${theme}-svg.png`) });
  await svgPage.close();
}

function paintedPixels(png: PNG): PixelBounds {
  const offset = (x: number, y: number): number => (y * png.width + x) * 4;
  const background = Array.from(png.data.subarray(0, 4));
  const bounds: PixelBounds = { minX: png.width, minY: png.height, maxX: -1, maxY: -1 };
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const pixel = png.data.subarray(offset(x, y), offset(x, y) + 4);
      if (!pixel.some((channel, index) => Math.abs(channel - (background[index] ?? 0)) > 8)) continue;
      bounds.minX = Math.min(bounds.minX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.maxY = Math.max(bounds.maxY, y);
    }
  }
  return bounds;
}

function expectPngContained(bytes: Buffer): void {
  const png = PNG.sync.read(bytes);
  const painted = paintedPixels(png);
  expect(painted.maxX, 'export must not be blank').toBeGreaterThanOrEqual(0);
  expect(painted.minX, 'left edge must be clear').toBeGreaterThan(0);
  expect(painted.minY, 'top edge must be clear').toBeGreaterThan(0);
  expect(painted.maxX, 'right edge must be clear').toBeLessThan(png.width - 1);
  expect(painted.maxY, 'bottom edge must be clear').toBeLessThan(png.height - 1);
}

for (const theme of ['light', 'dark'] as const) {
  test(`complete centered SVG and PNG ignore camera movement in ${theme}`, async ({ page }) => {
    await seed(page, theme);
    const initialSvg = await downloadCurrent(page, 'svg', `initial-${theme}.svg`);
    const initialPng = await downloadCurrent(page, 'png', `initial-${theme}.png`);
    const camera = await moveCamera(page);
    await page.getByTestId('canvas').screenshot({ path: resolve(OUT, `export-framing-${theme}-canvas.png`) });
    const svgPath = resolve(OUT, `export-framing-${theme}.svg`);
    const movedSvg = await downloadCurrent(page, 'svg', `export-framing-${theme}.svg`);
    const movedPng = await downloadCurrent(page, 'png', `export-framing-${theme}.png`);

    expect(movedSvg.equals(initialSvg), 'camera pan/zoom must not change SVG output').toBe(true);
    expect(movedPng.equals(initialPng), 'camera pan/zoom must not change PNG output').toBe(true);
    await expectSvgContained(page, svgPath, camera, theme);
    expectPngContained(movedPng);
  });
}

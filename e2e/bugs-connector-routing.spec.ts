// SPDX-License-Identifier: GPL-3.0-only
// Regression: automatic connectors choose a short clear route and exact ports.
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { chooseExport, openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

const OUT = 'test-results/connector-routing';
const SOURCE = `pcd 1.0

person o1 "Person 1"
system_ext o2 "" {
  icon server
  size 400 256
}
system o3 "System 1"
system o5 "System 2"

o1 -> o3 as l4
o3 -> o5 as l6

position o1 (96, 64)
position o2 (32, 184)
position o3 (76, 235.5)
`;
// The supplied 2x screenshot has System 2 at (173,336). Its PDL omits that
// position, so the exact text and the captured geometry each get a journey.
const CAPTURE_SOURCE = `${SOURCE}position o5 (173, 336)\n`;
const NEIGHBOR_ROUTE = 'M 156 136 L 156 235.5';
const EXACT_ROUTE = 'M 236 265.5 L 423 265.5 L 423 70 L 610 70';
const CAPTURE_ROUTE = 'M 156 295.5 L 156 315.75 L 253 315.75 L 253 336';

test.beforeAll(async () => {
  await mkdir(OUT, { recursive: true });
});

async function seed(page: Page, theme: 'light' | 'dark', source: string): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/');
  await openWorkspacePanels(page, ['code']);
  await seedCode(page, source);
  const canvas = page.getByTestId('canvas');
  await expect(canvas.locator('g.pc-obj')).toHaveCount(4);
  await expect(canvas.locator('g.pc-link')).toHaveCount(2);
  await expect(canvas.locator('g.pc-link[data-id="l4"] path.pc-route')).toHaveAttribute('d', NEIGHBOR_ROUTE);
}

async function expectMainRoute(page: Page, path: string, length: number): Promise<void> {
  const route = page.getByTestId('canvas').locator('g.pc-link[data-id="l6"] path.pc-route');
  await expect(route).toHaveAttribute('d', path);
  await expect(route).toHaveAttribute('marker-end', 'url(#pc-marker-arrow)');
  const geometry = await route.evaluate((element: SVGPathElement) => {
    const total = element.getTotalLength();
    const start = element.getPointAtLength(0);
    const beforeEnd = element.getPointAtLength(total - 1);
    const end = element.getPointAtLength(total);
    return {
      total,
      start: { x: start.x, y: start.y },
      end: { x: end.x, y: end.y },
      tangent: { x: end.x - beforeEnd.x, y: end.y - beforeEnd.y },
    };
  });
  expect(geometry.total).toBeCloseTo(length, 5);
  console.log(`CONNECTOR_GEOMETRY ${JSON.stringify(geometry)}`);
}

async function downloadCurrent(page: Page, kind: 'svg' | 'png', name: string): Promise<Buffer> {
  const pending = page.waitForEvent('download');
  await chooseExport(page, kind);
  const download = await pending;
  const path = resolve(OUT, name);
  await download.saveAs(path);
  return readFile(path);
}

for (const theme of ['light', 'dark'] as const) {
  test(`exact supplied document uses the direct route (${theme})`, async ({ page }) => {
    await seed(page, theme, SOURCE);
    await expectMainRoute(page, EXACT_ROUTE, 569.5);
    await page.getByTestId('collapse-code').click();
    await page.screenshot({ path: `${OUT}/exact-${theme}-shell.png` });
    await page.getByTestId('canvas').screenshot({ path: `${OUT}/exact-${theme}-canvas.png` });
  });

  test(`captured geometry reaches canvas, exports and presentation (${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    await seed(page, theme, CAPTURE_SOURCE);
    await expectMainRoute(page, CAPTURE_ROUTE, 137.5);
    await page.getByTestId('collapse-code').click();
    await page.screenshot({ path: `${OUT}/capture-${theme}-shell.png` });
    await page.getByTestId('canvas').screenshot({ path: `${OUT}/capture-${theme}-canvas.png` });

    const svgPath = resolve(OUT, `capture-${theme}.svg`);
    const svg = await downloadCurrent(page, 'svg', `capture-${theme}.svg`);
    expect(svg.toString()).toContain(CAPTURE_ROUTE);
    const png = PNG.sync.read(await downloadCurrent(page, 'png', `capture-${theme}.png`));
    expect(png.width).toBeGreaterThan(0);
    expect(png.height).toBeGreaterThan(0);

    const exportPage = await page.context().newPage();
    await exportPage.goto(`file://${svgPath}`);
    await expect(exportPage.locator('g.pc-link[data-id="l6"] path.pc-route')).toHaveAttribute('d', CAPTURE_ROUTE);
    await exportPage.screenshot({ path: `${OUT}/capture-${theme}-svg.png` });
    await exportPage.close();

    await page.getByTestId('present-open').click();
    await expect(page.getByTestId('present-launcher')).toBeVisible();
    await page.screenshot({ path: `${OUT}/capture-${theme}-launcher.png` });
    await page.getByTestId('launcher-flow-default').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'true');
    await expectMainRoute(page, CAPTURE_ROUTE, 137.5);
    await page.screenshot({ path: `${OUT}/capture-${theme}-presentation-1.png` });
    await page.getByTestId('present-advance').click();
    await expect(page.getByTestId('present-counter')).toHaveText('3 / 3');
    await expectMainRoute(page, CAPTURE_ROUTE, 137.5);
    await page.screenshot({ path: `${OUT}/capture-${theme}-presentation-final.png` });
    await page.getByTestId('present-exit').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'false');
    await expectMainRoute(page, CAPTURE_ROUTE, 137.5);
  });
}

// SPDX-License-Identifier: GPL-3.0-only
// Step explanations are compact non-modal popups. Browser geometry proves that
// close/reopen does not resize or refit the canvas and long prose stays off the dock.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openFlowSteps, openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

const LONG_BLOCKS = Array.from({ length: 18 }, (_, index) =>
  `      text "Detail ${index + 1}: the explanation remains readable without becoming a page-height column."\n      text ""`,
).join('\n');

const DOC = `pcd 1.0

person ada "Ada"
system shop "Shop"

ada -> shop as L1

flow "Checkout" as main {
  L1 : "order" delay 10000 presentation {
    description {
      text "## Why"
      text "One order, two systems."
      text ""
      text "- Ada sends"
      text "- Shop accepts"
      text "## How"
      text "Safely and locally."
    }
    camera auto
    duration 0
  }
  process shop "Second step" delay 10000 presentation {
    description {
${LONG_BLOCKS}
    }
    camera auto
    duration 0
  }
}
`;

interface Geometry {
  canvas: { x: number; y: number; width: number; height: number };
  dock: { x: number; y: number; width: number; height: number };
  world: string | null;
  marginRight: string;
  marginTop: string;
}

async function canvasGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const box = (selector: string): { x: number; y: number; width: number; height: number } => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const wrapStyle = getComputedStyle(document.querySelector('.canvas-wrap')!);
    return {
      canvas: box('[data-testid="canvas"]'),
      dock: box('[data-testid="present-dock"]'),
      world: document.querySelector('.pc-world')!.getAttribute('transform'),
      marginRight: wrapStyle.marginRight,
      marginTop: wrapStyle.marginTop,
    };
  });
}

async function expectPopupInside(page: Page): Promise<void> {
  const popup = await page.getByTestId('step-explanation').boundingBox();
  const dock = await page.getByTestId('present-dock').boundingBox();
  const viewport = page.viewportSize()!;
  expect(popup).not.toBeNull();
  expect(dock).not.toBeNull();
  expect(popup!.x).toBeGreaterThanOrEqual(0);
  expect(popup!.y).toBeGreaterThanOrEqual(0);
  expect(popup!.x + popup!.width).toBeLessThanOrEqual(viewport.width);
  expect(popup!.y + popup!.height, 'popup clears the presentation transport').toBeLessThanOrEqual(dock!.y - 7);
  expect(popup!.height, 'card is content-sized, not a full-height column').toBeLessThan(viewport.height - dock!.height);
  const compactLimit = viewport.width < 720 ? 320 : 480;
  expect(popup!.height, 'long prose scrolls inside a compact popup').toBeLessThanOrEqual(compactLimit + 1);
}

async function seed(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'flows']);
  await expect(page.getByTestId('sync-state')).toHaveAttribute('data-sync-state', 'clean');
  await seedCode(page, DOC);
  await openFlowSteps(page);
  await page.getByTestId('flow-row-main').click();
}

for (const theme of ['light', 'dark'] as const) {
  test(`step explanation is a stable accessible popup (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await seed(page, theme);

    // Preserve the existing multiline Markdown authoring regression.
    await page.getByTestId('step-0').click();
    const field = page.getByTestId('insp-description');
    await expect(field).toBeVisible();
    await expect(field).toHaveValue('## Why\nOne order, two systems.\n\n- Ada sends\n- Shop accepts\n## How\nSafely and locally.');
    const before = (await field.boundingBox())!;
    await field.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n- Ada waits');
    await expect(page.getByTestId('sync-state')).toHaveAttribute('data-sync-state', 'clean', { timeout: 10_000 });
    expect((await field.boundingBox())!.height).toBeGreaterThan(before.height);

    await page.getByTestId('flow-play-main').click();
    await page.getByTestId('pb-present').click();
    await expect(page.getByTestId('present-dock')).toBeVisible();
    const aside = page.getByRole('complementary', { name: 'Step explanation' });
    await expect(aside).toBeVisible();
    await expect(aside).not.toContainText('Step explanation');
    await expect(aside.getByRole('heading', { name: 'Step explanation' })).toHaveCount(0);
    await expect(aside.locator('.present-explanation-title')).toHaveCount(0);
    await expect(aside.getByRole('heading', { name: 'Why' })).toBeVisible();
    await expect(aside.locator('li')).toHaveCount(3);
    await expect(aside).toContainText('Ada waits');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    await expect(page.getByTestId('present-description')).toHaveCount(0);
    await expectPopupInside(page);
    await capture(page, `step-explanation-popup-${theme}`, { golden: false });

    const violations = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(violations.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    // Keyboard dismissal returns focus to the dock toggle; neither operation
    // changes canvas bounds, camera transform, or the measured dock height.
    const initial = await canvasGeometry(page);
    expect(initial.marginRight).toBe('0px');
    expect(initial.marginTop).toBe('0px');
    const canvas = page.getByTestId('canvas');
    await canvas.evaluate((el) => {
      let cameraEvents = 0;
      el.setAttribute('data-test-camera-events', '0');
      el.addEventListener('pc-camera', () => {
        cameraEvents += 1;
        el.setAttribute('data-test-camera-events', String(cameraEvents));
      });
    });
    await page.getByRole('button', { name: 'Close step explanation' }).focus();
    await page.keyboard.press('Enter');
    await expect(aside).toHaveCount(0);
    const reopen = page.getByRole('button', { name: 'Show step explanation' });
    await expect(reopen).toBeFocused();
    expect(await canvasGeometry(page)).toEqual(initial);
    await expect(canvas).toHaveAttribute('data-test-camera-events', '0');
    await capture(page, `step-explanation-closed-${theme}`, { golden: false });
    await page.keyboard.press('Enter');
    await expect(aside).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show step explanation' })).toHaveCount(0);
    expect(await canvasGeometry(page)).toEqual(initial);
    await expect(canvas).toHaveAttribute('data-test-camera-events', '0');

    // Pointer dismissal is scoped to this step. Navigation opens the next
    // step's card without pulling focus away from the transport.
    await page.getByRole('button', { name: 'Close step explanation' }).click();
    await expect(reopen).toBeVisible();
    expect(await canvasGeometry(page)).toEqual(initial);
    await expect(canvas).toHaveAttribute('data-test-camera-events', '0');
    const next = page.getByTestId('present-next');
    await next.click();
    await expect(aside).toContainText('Detail 18');
    await expect(next).toBeFocused();
    await expectPopupInside(page);
    const body = aside.locator('.present-explanation-body');
    await expect.poll(() => body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await capture(page, `step-explanation-long-${theme}`, { golden: false });

    // A genuinely narrow viewport keeps the card and controls reachable. Only
    // the body scrolls; the close control remains visible above the content.
    await page.setViewportSize({ width: 360, height: 740 });
    await expectPopupInside(page);
    const close = page.getByRole('button', { name: 'Close step explanation' });
    const closeBefore = await close.boundingBox();
    await body.hover();
    await page.mouse.wheel(0, 500);
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await close.boundingBox()).toEqual(closeBefore);
    await expect(close).toBeVisible();
    await capture(page, `step-explanation-long-narrow-${theme}`, { golden: false });

    await page.getByTestId('present-exit').click();
    await expect(page.getByTestId('step-explanation')).toHaveCount(0);
    await expect(page.getByTestId('step-explanation-toggle')).toHaveCount(0);
  });
}

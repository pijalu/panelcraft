// SPDX-License-Identifier: GPL-3.0-only
// Goal 10: selection-driven connection emphasis.
//
// Selecting one object animates every connector that touches it — incoming and
// outgoing at the same time, each on its own timeline — with no Play, no flow,
// no camera move and no document change. These assertions run in real Chromium
// against the waapi animations the reader actually sees, because the interesting
// failures here (a shared step override swallowing one link's speed, two parallel
// links collapsing onto one element, a session left running after the selection
// moved on) are invisible to DOM-count-only tests.
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { capture } from './lib/screenshots';
import { openEditor, reloadEditor } from './lib/startup';
import { openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

/** shopper ⇄ shop (two parallel connectors), shop ⇄ erp (bidirectional), a fast
 * one-way connector for the speed comparison, and one connector that does not
 * touch `shop` at all. Settings differ per link so a shared override would show
 * up as identical timelines. */
const DOC = `pcd 1.0

person shopper "Shopper"
system shop "Webshop"
system erp "ERP"

shopper -requests-> shop as L1 {
  style {
    sparks 4
  }
}
shop -replies-> shopper as L2
shop <-> erp as L3
erp -alerts-> shop as L5 {
  style {
    speed 2
  }
}
shopper -browses-> erp as L4

flow "Sync" as sync {
  process shop
  L1 : "browse"
}

layout saved
position shopper (60, 90)
position shop (340, 90)
position erp (620, 90)
`;

const canvas = (page: Page) => page.getByTestId('canvas');
const emphasis = (page: Page) => canvas(page).locator('.pc-emph-link');
const layers = (page: Page) => canvas(page).locator('.pc-anim-layer');

async function seed(page: Page): Promise<void> {
  await openWorkspacePanels(page, ['code', 'flows', 'props']);
  await expect(page.getByTestId('sync-state')).toHaveAttribute('data-sync-state', 'clean');
  await seedCode(page, DOC);
  await page.getByTestId('collapse-code').click();
  await expect(canvas(page).locator('g.pc-link')).toHaveCount(5);
}

async function pick(page: Page, id: string): Promise<void> {
  await canvas(page).locator(`g.pc-obj[data-id="${id}"]`).click();
  await expect(canvas(page).locator(`g.pc-obj[data-id="${id}"]`)).toHaveClass(/pc-selected/);
}

/** World-space box of an object: its own bbox mapped through its transform into
 * the `.pc-world` coordinate system the spark keyframes are written in. */
async function boxOf(page: Page, id: string): Promise<{ x: number; y: number; w: number; h: number }> {
  return canvas(page).evaluate((svg, objectId) => {
    const el = svg.querySelector(`g.pc-obj[data-id="${objectId}"]`) as SVGGraphicsElement | null;
    if (el === null) throw new Error(`missing object ${objectId}`);
    const world = (svg.querySelector('.pc-world') as SVGGraphicsElement).getScreenCTM()!.inverse();
    const local = el.getScreenCTM()!.multiply(world);
    const box = el.getBBox();
    const a = new DOMPoint(box.x, box.y).matrixTransform(local);
    const b = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(local);
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(b.x - a.x),
      h: Math.abs(b.y - a.y),
    };
  }, id);
}

/** One connector's live spark: its travel keyframes and its duration. */
interface SparkSample {
  route: { x: number; y: number }[];
  duration: number;
}

/** A pass is worth measuring only when it carries a route and a duration. */
const isLivePass = (sample: Record<string, SparkSample>, id: string): boolean =>
  (sample[id]?.route.length ?? 0) > 2 && (sample[id]?.duration ?? 0) > 0;

/**
 * Every requested connector's spark, read in one instant.
 *
 * The emphasis loops: a pass paints the sparks, then the container rests empty for
 * a moment before the next turn. Reading one connector per call therefore raced
 * the gap — a sample that landed in it saw no spark at all, and the geometry
 * assertions failed on an empty route. Here one evaluate reads all of them, and
 * the poll keeps the sample that demonstrably came from a live pass.
 */
async function sparks(page: Page, ids: readonly string[]): Promise<Record<string, SparkSample>> {
  const read = (): Promise<Record<string, SparkSample>> =>
    canvas(page).evaluate((svg, linkIds) => {
      const out: Record<string, SparkSample> = {};
      for (const id of linkIds) {
        const spark = svg.querySelector(`.pc-emph-link[data-link="${id}"] [data-role="spark"]`);
        const effect = (spark?.getAnimations()[0]?.effect ?? null) as KeyframeEffect | null;
        out[id] = {
          duration: Number(effect?.getTiming().duration ?? 0),
          route: (effect?.getKeyframes() ?? []).flatMap((frame) => {
            const t = (frame as { transform?: string }).transform;
            const m = t === undefined ? null : /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(t);
            return m === null ? [] : [{ x: Number(m[1]), y: Number(m[2]) }];
          }),
        };
      }
      return out;
    }, ids);
  let sample = await read();
  await expect
    .poll(
      async () => {
        sample = await read();
        return ids.every((id) => isLivePass(sample, id));
      },
      { message: 'every connector carries a live spark pass', timeout: 15_000 },
    )
    .toBe(true);
  return sample;
}

/** Every emphasis connector's spark animation state, sampled in one instant. */
async function running(page: Page): Promise<{ link: string; running: number; time: number }[]> {
  return canvas(page).evaluate((svg) =>
    [...svg.querySelectorAll('.pc-emph-link')].map((container) => {
      const spark = container.querySelector('[data-role="spark"]');
      const anim = (spark as Element | null)?.getAnimations()[0];
      return {
        link: container.getAttribute('data-link') ?? '',
        running: (spark as Element | null)?.getAnimations().filter((a) => a.playState === 'running').length ?? 0,
        time: Number(anim?.currentTime ?? 0),
      };
    }),
  );
}

/** How far a world point sits outside a world box (0 inside it). */
const outside = (p: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }): number =>
  Math.hypot(
    Math.max(b.x - p.x, 0, p.x - (b.x + b.w)),
    Math.max(b.y - p.y, 0, p.y - (b.y + b.h)),
  );

async function axe(page: Page): Promise<void> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const violations = result.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`),
  );
  expect(violations, violations.join('\n')).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test(`selecting an object animates its connectors at once, each on its own timeline (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: theme });
    await openEditor(page);
    await seed(page);

    // No selection, no session: an idle editor carries no animation DOM.
    await expect(emphasis(page)).toHaveCount(0);
    await expect(layers(page)).toHaveCount(0);

    const before = await canvas(page).locator('.pc-world').evaluate((w) => getComputedStyle(w).transform);

    await pick(page, 'shop');
    // Exactly the four connectors that touch `shop`, in document order, with
    // the parallel pair keeping its two distinct ids.
    await expect(emphasis(page)).toHaveCount(4);
    expect(await emphasis(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-link')))).toEqual([
      'L1',
      'L2',
      'L3',
      'L5',
    ]);
    expect(await canvas(page).locator('.pc-emph-link[data-link="L4"]').count()).toBe(0);
    await expect(layers(page)).toHaveCount(1);
    await capture(page, `selection-emphasis-${theme}`);
    await axe(page);

    // All of them begin together: no Play was pressed, and every connector has a
    // running spark of its own, already past its first frame. A freshly attached CSS
    // animation reports `pending` for a frame before it runs, so the whole invariant
    // is polled — sampling twice and asserting on the second sample read that
    // transient as a stopped spark whenever the runner was busy.
    await expect.poll(async () => (await running(page))
      .filter((r) => r.running > 0 && r.time > 0).length).toBe(4);

    // Per-link settings, not one shared step: L1 has four sparks, the others one
    // each, and L5's doubled speed shortens its own travel against L2, which is
    // the same shape (one spark, one direction, same dwell).
    await expect(canvas(page).locator('.pc-emph-link[data-link="L1"] [data-role="spark"]')).toHaveCount(4);
    await expect(canvas(page).locator('.pc-emph-link[data-link="L2"] [data-role="spark"]')).toHaveCount(1);
    await expect(canvas(page).locator('.pc-emph-link[data-link="L3"] [data-role="spark"]')).toHaveCount(1);
    await expect(canvas(page).locator('.pc-emph-link[data-link="L5"] [data-role="spark"]')).toHaveCount(1);
    const pass = await sparks(page, ['L1', 'L2', 'L3', 'L5']);
    const [slow, fast] = [pass.L2!.duration, pass.L5!.duration];
    expect(fast, 'speed 2 travels in less time than speed 1').toBeLessThan(slow);

    // Direction: each connector travels the way the document writes it. An
    // incoming link arrives at the selection, an outgoing one leaves it, and a
    // bidirectional one comes back. Endpoints are compared with the objects'
    // world boxes, because an orthogonal route starts on a border, not a centre.
    const [shopperBox, shopBox, erpBox] = [
      await boxOf(page, 'shopper'),
      await boxOf(page, 'shop'),
      await boxOf(page, 'erp'),
    ];
    const [l1, l2, l3] = [pass.L1!.route, pass.L2!.route, pass.L3!.route];
    for (const route of [l1, l2, l3]) expect(route.length).toBeGreaterThan(2);

    const first = (r: { x: number; y: number }[]): { x: number; y: number } => r[0]!;
    const last = (r: { x: number; y: number }[]): { x: number; y: number } => r.at(-1)!;
    expect(outside(first(l1), shopperBox), 'L1 starts at shopper').toBeLessThan(2);
    expect(outside(last(l1), shopBox), 'L1 arrives at shop').toBeLessThan(2);
    expect(outside(first(l2), shopBox), 'L2 leaves shop').toBeLessThan(2);
    expect(outside(last(l2), shopperBox), 'L2 arrives at shopper').toBeLessThan(2);

    // The bidirectional connector reaches erp and returns to shop inside one
    // pass, so its route is not monotonic.
    const reachErp = l3.findIndex((p) => outside(p, erpBox) < 4);
    expect(reachErp, 'L3 reaches erp').toBeGreaterThan(0);
    expect(
      l3.slice(reachErp).some((p) => outside(p, shopBox) < 4),
      'L3 travels back to shop',
    ).toBe(true);

    // Nothing else changes: no dim, no badge, no narration, no camera move.
    expect(await canvas(page).locator('.pc-dim, .pc-dim-history, .pc-badge').count()).toBe(0);
    await expect(page.getByTestId('playbar')).toHaveCount(0);
    expect(await canvas(page).locator('.pc-world').evaluate((w) => getComputedStyle(w).transform)).toBe(before);

    // Cleanup 1 — clearing the selection removes every handle, timer and layer.
    await canvas(page).click({ position: { x: 5, y: 5 } });
    await expect(emphasis(page)).toHaveCount(0);
    await expect(layers(page)).toHaveCount(0);

    // Cleanup 2 — repeated selection and a different object never accumulate.
    for (const id of ['shop', 'erp', 'shop', 'shopper', 'shop']) {
      await pick(page, id);
      await expect(layers(page)).toHaveCount(1);
    }
    await expect(emphasis(page)).toHaveCount(4);

    // Cleanup 3 — a multi-selection is an editing gesture, not a reading one.
    await canvas(page).locator('g.pc-obj[data-id="erp"]').click({ modifiers: ['Shift'] });
    await expect(emphasis(page)).toHaveCount(0);
    await expect(layers(page)).toHaveCount(0);

    // Cleanup 4 — playback owns the connectors while it runs, and hands them
    // back when it ends.
    await canvas(page).click({ position: { x: 5, y: 5 } });
    await pick(page, 'shop');
    await expect(emphasis(page)).toHaveCount(4);
    await page.getByTestId('flow-row-sync').click();
    await page.getByTestId('step-play-1').click();
    await expect(page.getByTestId('playbar')).toBeVisible();
    await expect(emphasis(page)).toHaveCount(0);
    await page.getByTestId('pb-exit').click();
    await expect(page.getByTestId('playbar')).toHaveCount(0);
    await expect(emphasis(page)).toHaveCount(4);

    // Cleanup 5 — the Diagrams home hides the editor, so the session ends.
    await page.getByTestId('back-to-diagrams').click();
    await expect(page.getByTestId('diagrams-home')).toBeVisible();
    await expect(emphasis(page)).toHaveCount(0);
    await expect(layers(page)).toHaveCount(0);
    await page.locator('[data-testid^="diagram-card-"][data-active="true"]').first().click();
    await expect(canvas(page)).toBeVisible();

    // Reduced motion: static emphasis only, switched live while selected.
    await pick(page, 'shop');
    await expect(emphasis(page)).toHaveCount(4);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(canvas(page).locator('.pc-emph-link .pc-token-static')).toHaveCount(4);
    await expect(canvas(page).locator('.pc-emph-link [data-role="spark"]')).toHaveCount(0);
    expect(
      await canvas(page).evaluate((svg) =>
        [...svg.querySelectorAll('.pc-emph-link *')].flatMap((el) => el.getAnimations()).length,
      ),
      'static emphasis must not animate',
    ).toBe(0);
    await capture(page, `selection-emphasis-reduced-${theme}`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(canvas(page).locator('.pc-emph-link [data-role="spark"]')).toHaveCount(7);
    await expect(canvas(page).locator('.pc-emph-link .pc-token-static')).toHaveCount(0);

    // Cleanup 6 — a reload starts from a clean scene (no selection survives).
    await reloadEditor(page);
    await expect(canvas(page).locator('g.pc-link')).toHaveCount(5);
    await expect(emphasis(page)).toHaveCount(0);
    await expect(layers(page)).toHaveCount(0);
  });
}

test('a drag carries no sparks until the gesture ends', async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);
  await seed(page);
  await pick(page, 'shop');
  await expect(emphasis(page)).toHaveCount(4);
  await expect.poll(async () => (await running(page)).filter((r) => r.running > 0).length).toBeGreaterThan(0);

  // Take the object by its middle and move it: while the pointer is down the
  // connectors are mid-flight, so the emphasis stands down instead of painting
  // sparks along geometry that is being rewritten under them.
  const box = await canvas(page).locator('g.pc-obj[data-id="shop"]').boundingBox();
  if (box === null) throw new Error('shop has no box');
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 40, { steps: 6 });
  await expect(emphasis(page)).toHaveCount(0);
  expect(await canvas(page).locator('.pc-emph-link [data-role="spark"]').count()).toBe(0);

  await page.mouse.up();
  // The gesture is over: the same selection resumes on the new geometry.
  await expect(emphasis(page)).toHaveCount(4);
  await expect
    .poll(async () => (await running(page)).filter((r) => r.running > 0).length, {
      message: 'emphasis returns after the drag',
      timeout: 10_000,
    })
    .toBeGreaterThan(0);
});

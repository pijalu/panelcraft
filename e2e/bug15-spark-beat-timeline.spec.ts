// SPDX-License-Identifier: GPL-3.0-only
// Bug: spark and border effects need one beat timeline. Real Chromium WAAPI
// evidence: sample the source pulse, mid-travel, arrival and settled frame of
// one/multiple/reverse/bidirectional sparks in both themes, plus reduced motion.
import { expect, test, type Page } from '@playwright/test';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openFlowSteps, openWorkspacePanels } from './lib/panels';
import { beatTimeline, type BeatTimeline } from '../web/src/engine/anim/timeline';
import { MOTION } from '../web/src/engine/anim/timings';
import { seedCode } from './lib/seed';

const DOC = `pcd 1.0

person ada "Ada"
system shop "Shop"
system bank "Bank"
system ledger "Ledger"

ada -single-> shop as L1
shop -many-> bank as L2 {
  style {
    sparks 3
    speed 2
  }
}
bank -rev-> ledger as L3
shop <-> ledger as L4

layout saved
position ada (60, 120)
position shop (320, 120)
position bank (580, 120)
position ledger (840, 120)

flow "Beats" as beats {
  intro "Start"
  L1 : "one"
  L2 : "many"
  L3 : "reverse" flip
  L4 : "both"
  par "lane pair" {
    { L1 : "lane one" }
    { L2 : "lane two" }
  }
  conclusion "Done"
}
`;

interface Scenario {
  name: string;
  step: number;
  linkId: string;
  count: number;
  speed: number;
  bidir?: boolean;
  /** Direction of the first leg in path-distance coordinates. */
  pathDirection: 1 | -1;
}

const SCENARIOS: readonly Scenario[] = [
  { name: 'one', step: 1, linkId: 'L1', count: 1, speed: 1, pathDirection: 1 },
  { name: 'multiple', step: 2, linkId: 'L2', count: 3, speed: 2, pathDirection: 1 },
  { name: 'reverse', step: 3, linkId: 'L3', count: 1, speed: 1, pathDirection: -1 },
  { name: 'bidirectional', step: 4, linkId: 'L4', count: 1, speed: 1, bidir: true, pathDirection: 1 },
];

/**
 * Wait until the canvas has its final size.
 *
 * Opening the Flow Steps and Properties panels docks them with a layout
 * transition, and `toBeVisible` answers while the width is still animating. A fit
 * computed in that window measures a canvas that is about to get narrower, so the
 * diagram ends up past the new right edge — which is what the filmstrip used to
 * report as a token outside the canvas.
 */
async function waitForCanvasLayout(page: Page): Promise<void> {
  await expect.poll(async () => {
    const first = await page.getByTestId('canvas').boundingBox();
    await page.waitForTimeout(120);
    const second = await page.getByTestId('canvas').boundingBox();
    return first !== null && second !== null
      && first.width === second.width && first.height === second.height;
  }, { message: 'the canvas settles before the diagram is fitted', timeout: 15_000 }).toBe(true);
}

async function seed(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'flows']);
  await expect(page.getByTestId('sync-state')).toHaveAttribute('data-sync-state', 'clean');
  await seedCode(page, DOC);
  await openFlowSteps(page);
  await expect(page.getByTestId('flow-row-beats')).toBeVisible();
  // Playback no longer moves the camera: fitting the diagram is the reader's own
  // action, so the filmstrip asks for it explicitly and the tokens stay on screen.
  await waitForCanvasLayout(page);
  await page.getByTestId('mini-map').focus();
  await page.keyboard.press('Home');
  // Prove the fit happened rather than assuming the key landed: a fit that never
  // took effect leaves the last object past the right edge, and the filmstrip then
  // reports a token "outside the canvas" — a framing that never happened, blamed on
  // the token.
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="canvas"]');
    const objects = [...document.querySelectorAll('g.pc-obj')];
    if (canvas === null || objects.length === 0) return false;
    const view = canvas.getBoundingClientRect();
    return objects.every((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= view.left && box.right <= view.right
        && box.top >= view.top && box.bottom <= view.bottom;
    });
  }), { message: 'Home fits the whole diagram inside the canvas', timeout: 15_000 }).toBe(true);
}

/** Freeze the beat transport, then seek every layer animation to one instant. */
async function seek(page: Page, at: number): Promise<void> {
  await page.evaluate((time) => {
    const layer = document.querySelector('.pc-anim-layer');
    if (layer === null) return;
    for (const el of layer.querySelectorAll('*')) {
      for (const animation of el.getAnimations()) {
        animation.pause();
        animation.currentTime = time;
      }
    }
  }, at);
  // One frame for WAAPI to commit the sampled style before a capture.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

interface LiveState {
  count: number;
  state: string;
  time: number;
}

/**
 * Freeze the beat's animation layer the moment its first spark exists.
 *
 * A finished `fill: none` animation no longer affects its element, so Chromium
 * drops it from `Element.getAnimations()`: a later seek to an earlier instant
 * silently skips it and the ring stays at the invisible base opacity the CSS
 * gives rings before their animation reveals them. Parking the transport after
 * a fixed wait raced exactly that boundary. Freezing the layer inside the task
 * that first sees the spark keeps every pulse seekable, and the transport is
 * still parked separately by the caller.
 */
async function freezeLayer(page: Page): Promise<LiveState> {
  return page.evaluate(() => new Promise<LiveState>((resolve) => {
    const deadline = performance.now() + 5000;
    const step = (): void => {
      const spark = document.querySelector('.pc-anim-layer [data-role="spark"]');
      if (spark === null) {
        if (performance.now() > deadline) {
          resolve({ count: 0, state: 'missing', time: -1 });
          return;
        }
        requestAnimationFrame(step);
        return;
      }
      // Real Chromium WAAPI, not a fake player: read the live state first, then
      // freeze the layer so every later seek can rewind every phase.
      const animation = spark.getAnimations()[0];
      const live: LiveState = {
        count: spark.getAnimations().length,
        state: animation?.playState ?? 'none',
        time: Number(animation?.currentTime ?? -1),
      };
      const layer = document.querySelector('.pc-anim-layer');
      if (layer !== null) {
        for (const el of layer.querySelectorAll('*')) {
          for (const a of el.getAnimations()) a.pause();
        }
      }
      resolve(live);
    };
    step();
  }));
}

/** Drop the finished camera glide so the transform its own clock timer applied
 *  is the one on screen; a paused mid-glide animation would otherwise keep
 *  framing the endpoints half-way. */
async function cancelCamera(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      const target = (animation.effect as KeyframeEffect | null)?.target;
      if (!(target instanceof Element) || target.closest('.pc-anim-layer') !== null) continue;
      animation.cancel();
    }
  });
}

/**
 * Wait until the camera glide has landed, i.e. `.pc-world` carries no animation
 * at all.
 *
 * The glide holds its last frame with `fill: forwards` and commits the
 * authoritative transform in `CameraController.commitGlide` when its own clock
 * timer fires — commit first, cancel second, so no paint shows the old framing.
 * Cancelling the animation before that timer fires therefore throws the framing
 * away and leaves the world at the transform from *before* the glide, which is
 * how a settled token ended up painted past the canvas edge on a loaded machine:
 * the fixed `cameraMs + 80` sleep measured wall-clock time, while the timer that
 * matters can fire late. Waiting for the element to carry no animation is the
 * state the assertions need, and it says nothing about how long a timer takes.
 */
async function waitForFraming(page: Page): Promise<void> {
  await expect.poll(async () => page.evaluate(() => {
    const world = document.querySelector('.pc-world');
    return world === null ? 0 : world.getAnimations().length;
  }), {
    message: 'the camera glide lands before it is measured',
    timeout: 15_000,
  }).toBe(0);
}

interface Sample {
  source: number | null;
  target: number | null;
  spark: number | null;
  arrived: number | null;
  sparkX: number | null;
}

async function sample(page: Page): Promise<Sample> {
  return page.evaluate(() => {
    const read = (role: string): Element | null =>
      document.querySelector(`.pc-anim-layer [data-role="${role}"]`);
    const opacity = (el: Element | null): number | null =>
      el === null ? null : Number(getComputedStyle(el).opacity);
    const spark = read('spark');
    const matrix = spark === null ? null : getComputedStyle(spark).transform;
    const x = matrix === null || matrix === 'none'
      ? null
      : Number(/matrix\([^,]+,[^,]+,[^,]+,[^,]+,\s*([-\d.]+)/.exec(matrix)?.[1] ?? NaN);
    return {
      source: opacity(read('source-pulse')),
      target: opacity(read('target-pulse')),
      spark: opacity(spark),
      arrived: opacity(read('arrival-token')),
      sparkX: x,
    };
  });
}

interface TrailSync {
  sparkDist: number;
  dashStart: number;
  dashEnd: number;
  opacity: number;
}

/** Read the real WAAPI dash and spark position in one frozen frame. */
async function trailSync(
  page: Page,
  linkId: string,
  sparkIndex: number,
  passIndex: number,
): Promise<TrailSync> {
  return page.evaluate(({ link, spark, pass }) => {
    const token = document.querySelector(
      `.pc-anim-layer [data-role="spark"][data-link="${link}"][data-spark="${spark}"]`,
    );
    const trail = document.querySelector(
      `.pc-anim-layer [data-role="trail"][data-link="${link}"][data-spark="${spark}"][data-pass="${pass}"]`,
    );
    const route = document.querySelector(`.pc-link[data-id="${link}"] .pc-route`) as SVGPathElement | null;
    if (token === null || trail === null || route === null) {
      return { sparkDist: NaN, dashStart: NaN, dashEnd: NaN, opacity: 0 };
    }
    const matrix = new DOMMatrixReadOnly(getComputedStyle(token).transform);
    const point = { x: matrix.m41, y: matrix.m42 };
    const total = route.getTotalLength();
    let sparkDist = 0;
    let nearest = Infinity;
    for (let i = 0; i <= 800; i++) {
      const dist = (total * i) / 800;
      const p = route.getPointAtLength(dist);
      const error = Math.hypot(p.x - point.x, p.y - point.y);
      if (error < nearest) {
        nearest = error;
        sparkDist = dist;
      }
    }
    const style = getComputedStyle(trail);
    const dashLen = Number.parseFloat(style.strokeDasharray);
    const offset = Number.parseFloat(style.strokeDashoffset);
    const clamp = (dist: number): number => Math.max(0, Math.min(total, dist));
    return {
      sparkDist,
      dashStart: clamp(-offset),
      dashEnd: clamp(-offset + dashLen),
      opacity: Number(style.opacity),
    };
  }, { link: linkId, spark: sparkIndex, pass: passIndex });
}

async function verifyTrails(
  page: Page,
  scenario: Scenario,
  timeline: BeatTimeline,
  theme: 'light' | 'dark',
  passIndex: number,
): Promise<void> {
  for (const spark of timeline.sparks) {
    for (const pass of spark.passes.filter((item) => item.index === passIndex)) {
      const at = pass.travel.start + (pass.travel.arrival - pass.travel.start) / 2;
      await seek(page, at);
      const sync = await trailSync(page, scenario.linkId, spark.index, pass.index);
      const direction = pass.index % 2 === 0 ? scenario.pathDirection : -scenario.pathDirection;
      expect(sync.opacity, `${scenario.name} spark ${spark.index} leg ${pass.index} trail visible`)
        .toBeGreaterThan(0.25);
      if (direction > 0) {
        expect(sync.dashStart, 'forward trail stays behind').toBeLessThanOrEqual(sync.sparkDist + 2);
        expect(Math.abs(sync.dashEnd - sync.sparkDist), 'forward dash ends at spark').toBeLessThan(2);
      } else {
        expect(sync.dashEnd, 'reverse trail stays behind').toBeGreaterThanOrEqual(sync.sparkDist - 2);
        expect(Math.abs(sync.dashStart - sync.sparkDist), 'reverse dash starts at spark').toBeLessThan(2);
      }
      console.log('TRAIL_SYNC', JSON.stringify({ theme, scenario: scenario.name,
        spark: spark.index, pass: pass.index, direction, ...sync }));
      await capture(page, `bug15-${scenario.name}-spark-${spark.index}-leg-${pass.index}-trail-${theme}`,
        { golden: false });
    }
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`one beat timeline: WAAPI filmstrip (${theme})`, async ({ page }) => {
    test.setTimeout(240_000);
    await seed(page, theme);

    for (const scenario of SCENARIOS) {
      const routeLen = await page.locator(`.pc-link[data-id="${scenario.linkId}"] .pc-route`)
        .evaluate((path) => (path as SVGPathElement).getTotalLength());
      const t = beatTimeline({
        dwellMs: MOTION.stepDelayMs,
        count: scenario.count,
        speed: scenario.speed,
        bidir: scenario.bidir,
        distance: routeLen,
      });
      const pass = t.sparks[0]!.passes[0]!;
      const finalPass = t.sparks[0]!.passes.at(-1)!;
      const shots = {
        source: pass.source.peak,
        travel: pass.travel.start + (pass.travel.arrival - pass.travel.start) / 2,
        firstArrival: pass.target.peak,
        arrival: finalPass.target.peak,
        settled: t.finalRestMs + Math.max(1, t.settleMs),
      };

      await page.getByTestId(`step-play-${scenario.step}`).click();
      // Freeze the layer as soon as the spark exists, then read the WAAPI state
      // it had while running: parking the transport after a fixed wait raced the
      // source pulse's own end and made the filmstrip flaky under load.
      const live = await freezeLayer(page);
      expect(live.count).toBeGreaterThan(0);
      expect(live.state).toBe('running');
      expect(live.time).toBeGreaterThanOrEqual(0);

      // The camera glide lands through its own clock timer, so pause the transport
      // (no new glide can start) and wait for that landing, then drop the glide so
      // the applied framing is the visible one. A fixed sleep here measured the
      // wrong thing and let a loaded machine cancel the glide mid-flight.
      await page.getByTestId('pb-toggle').click();
      await expect(page.getByTestId('playbar')).toHaveAttribute('data-status', 'paused');
      await waitForFraming(page);
      await cancelCamera(page);
      const expectedTrails = t.sparks.reduce((sum, spark) => sum + spark.passes.length, 0);
      await expect(page.locator(`.pc-anim-layer [data-role="trail"][data-link="${scenario.linkId}"]`))
        .toHaveCount(expectedTrails);

      await seek(page, shots.source);
      const atSource = await sample(page);
      expect(atSource.source, `${scenario.name} source border`).toBeGreaterThan(0.5);
      expect(atSource.target, `${scenario.name} target still at rest`).toBe(0);
      expect(atSource.arrived, `${scenario.name} no settled token yet`).toBe(0);
      await capture(page, `bug15-${scenario.name}-source-${theme}`, { golden: false });

      await seek(page, shots.travel);
      const atTravel = await sample(page);
      expect(atTravel.spark, `${scenario.name} spark visible mid-travel`).toBeGreaterThan(0.5);
      expect(atTravel.target, `${scenario.name} target still at rest mid-travel`).toBe(0);
      await capture(page, `bug15-${scenario.name}-travel-${theme}`, { golden: false });

      await verifyTrails(page, scenario, t, theme, 0);

      await seek(page, shots.firstArrival);
      const atFirstArrival = await sample(page);
      expect(atFirstArrival.target, `${scenario.name} target border pulses on arrival`).toBeGreaterThan(0.5);
      expect(atFirstArrival.spark, `${scenario.name} spark gone on arrival`).toBe(0);
      if (scenario.bidir === true) {
        // The first leg's arrival is a border pulse; the settled token appears
        // at the last arrival, after the spark has come back.
        expect(atFirstArrival.arrived, 'no token until the final bidir arrival').toBe(0);
        await capture(page, `bug15-${scenario.name}-first-arrival-${theme}`, { golden: false });
        await verifyTrails(page, scenario, t, theme, 1);
        await seek(page, shots.arrival);
      } else {
        expect(atFirstArrival.arrived, `${scenario.name} settled token on arrival`).toBeGreaterThan(0.5);
      }
      const atArrival = await sample(page);
      expect(atArrival.arrived, `${scenario.name} settled token on final arrival`).toBeGreaterThan(0.5);
      await capture(page, `bug15-${scenario.name}-arrival-${theme}`, { golden: false });

      await seek(page, shots.settled);
      const atSettled = await sample(page);
      expect(atSettled.source, `${scenario.name} source at rest`).toBe(0);
      expect(atSettled.target, `${scenario.name} target at rest`).toBe(0);
      expect(atSettled.spark, `${scenario.name} no moving spark when settled`).toBe(0);
      expect(atSettled.arrived, `${scenario.name} arrived token remains`).toBe(1);
      // Computed opacity alone is not enough: an SVG transform written with px
      // units is ignored by Chromium and parks the token off-canvas.
      const tokenBox = await page.locator('[data-role="arrival-token"]').first().boundingBox();
      const canvasBox = await page.getByTestId('canvas').boundingBox();
      expect(tokenBox, `${scenario.name} token is painted`).not.toBeNull();
      expect(tokenBox!.x, `${scenario.name} token ${JSON.stringify(tokenBox)} canvas ${JSON.stringify(canvasBox)}`).toBeGreaterThan(canvasBox!.x);
      expect(tokenBox!.y, `${scenario.name} token inside canvas`).toBeGreaterThan(canvasBox!.y);
      expect(tokenBox!.x + tokenBox!.width, `${scenario.name} token inside canvas`)
        .toBeLessThan(canvasBox!.x + canvasBox!.width);
      await capture(page, `bug15-${scenario.name}-settled-${theme}`, { golden: false });

      // Travel direction follows the resolved endpoints, not the actor ring.
      console.log('BEAT_FILMSTRIP', JSON.stringify({
        theme,
        scenario: scenario.name,
        times: shots,
        live,
        source: atSource,
        travel: atTravel,
        firstArrival: atFirstArrival,
        settled: atSettled,
      }));
      const direction = scenario.name === 'reverse' ? -1 : 1;
      expect((atTravel.sparkX! - atSource.sparkX!) * direction, `${scenario.name} leaves source`).toBeGreaterThan(2);
      expect((atFirstArrival.sparkX! - atTravel.sparkX!) * direction, `${scenario.name} reaches target`).toBeGreaterThan(2);

      await page.getByTestId('pb-exit').click();
      await expect(page.locator('.pc-anim-layer [data-role="spark"]')).toHaveCount(0);
    }

    // Parallel lanes run their own spark timelines under one beat.
    await page.getByTestId('step-play-5').click();
    await expect(page.getByTestId('playbar')).toBeVisible();
    // Freeze first for the same reason as the scenarios above: a finished pulse
    // cannot be rewound by seek(), and this capture shows the settled frame.
    await freezeLayer(page);
    await page.getByTestId('pb-toggle').click();
    await waitForFraming(page);
    await cancelCamera(page);
    // Lane one has one spark; lane two uses the three-spark connector.
    await expect(page.locator('.pc-anim-layer [data-role="source-pulse"]')).toHaveCount(4);
    await seek(page, MOTION.stepDelayMs);
    await capture(page, `bug15-parallel-settled-${theme}`, { golden: false });
    await page.getByTestId('pb-exit').click();

    // Reduced motion: only the final visible state, no WAAPI work at all.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByTestId('step-play-1').click();
    await expect(page.locator('.pc-anim-layer .pc-token-static')).toHaveCount(1);
    const animations = await page.evaluate(() =>
      [...document.querySelectorAll('.pc-anim-layer *')].flatMap((el) => el.getAnimations()).length,
    );
    expect(animations, 'reduced motion must not animate').toBe(0);
    expect(await page.locator('.pc-anim-layer [data-role="source-pulse"]').count()).toBe(0);
    const stillBox = await page.locator('.pc-anim-layer .pc-token-static').boundingBox();
    const canvasBox = await page.getByTestId('canvas').boundingBox();
    expect(stillBox, 'reduced-motion token is painted').not.toBeNull();
    expect(stillBox!.x).toBeGreaterThan(canvasBox!.x);
    expect(stillBox!.y).toBeGreaterThan(canvasBox!.y);
    await capture(page, `bug15-reduced-motion-${theme}`, { golden: false });
    await page.getByTestId('pb-exit').click();
  });
}

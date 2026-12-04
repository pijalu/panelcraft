// SPDX-License-Identifier: GPL-3.0-only
// Default-flow playback must not visibly restart its opening camera move when
// the presentation dock and full-window canvas finish laying out.
import { expect, test, type Page } from '@playwright/test';
import { openWorkspacePanels } from './lib/panels';
import { openEditor } from './lib/startup';
import { seedCode } from './lib/seed';
import { capture } from './lib/screenshots';

const DOC = `pcd 1.0

person o1 "Person 1"
container o2 "Container 1"
person o4 "Person 2"

o1 -> o2 as l3
o2 -> o4 as l5 {
  style {
    route curved
  }
}

position o1 (88, 56)
position o2 (304, 184)
position o4 (568, 56)
`;

interface CameraSample {
  at: number;
  x: number;
  y: number;
  scale: number;
  objectX: number;
  objectY: number;
  viewWidth: number;
  viewHeight: number;
}

interface CameraAnimationStart {
  at: number;
  from: string;
  to: string;
  painted: string;
}

async function installCameraProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const world = document.querySelector('.pc-world');
    const object = document.querySelector('g.pc-obj[data-id="o1"]');
    const canvas = document.querySelector('[data-testid="canvas"]');
    if (!(world instanceof SVGGElement) || !(object instanceof SVGGElement) || !(canvas instanceof SVGSVGElement)) {
      throw new Error('camera probe requires the rendered canvas');
    }
    const scope = window as unknown as {
      cameraSamples: CameraSample[];
      cameraAnimations: CameraAnimationStart[];
    };
    scope.cameraSamples = [];
    scope.cameraAnimations = [];
    const started = performance.now();
    const originalAnimate = world.animate.bind(world);
    world.animate = (keyframes, options) => {
      const frames = keyframes as Keyframe[];
      const css = getComputedStyle(world).transform;
      const painted = new DOMMatrixReadOnly(css === 'none' ? undefined : css);
      scope.cameraAnimations.push({
        at: performance.now() - started,
        from: String(frames[0]?.transform),
        to: String(frames[1]?.transform),
        painted: `translate(${painted.e}px, ${painted.f}px) scale(${painted.a})`,
      });
      return originalAnimate(keyframes, options);
    };
    const sample = (): void => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(world).transform);
      const box = object.getBoundingClientRect();
      scope.cameraSamples.push({
        at: performance.now() - started,
        x: matrix.e,
        y: matrix.f,
        scale: matrix.a,
        objectX: box.x + box.width / 2,
        objectY: box.y + box.height / 2,
        viewWidth: canvas.clientWidth,
        viewHeight: canvas.clientHeight,
      });
      if (performance.now() - started < 1100) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

test('opening Default-flow camera refits without stale or duplicate restarts', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page, ['code']);
  await seedCode(page, DOC);
  await page.getByTestId('present-open').click();
  await expect(page.getByTestId('launcher-title-default')).toHaveText('Default flow');
  await installCameraProbe(page);
  await page.getByTestId('launcher-flow-default').click();
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'true');
  await expect.poll(() => page.evaluate(() => {
    const samples = (window as unknown as { cameraSamples: CameraSample[] }).cameraSamples;
    return samples.at(-1)?.at ?? 0;
  })).toBeGreaterThan(1000);
  const probe = await page.evaluate(() => {
    const scope = window as unknown as { cameraSamples: CameraSample[]; cameraAnimations: CameraAnimationStart[] };
    return { samples: scope.cameraSamples, animations: scope.cameraAnimations };
  });
  await test.info().attach('default-camera-opening-probe', {
    contentType: 'application/json',
    body: JSON.stringify(probe, null, 2),
  });
  expect(probe.samples.length).toBeGreaterThan(10);
  // One editor-sized opening intent and one full-window refit are meaningful.
  // The old third request repeated the full-window target and restarted the
  // opening easing from the stale pre-play transform.
  expect(probe.animations).toHaveLength(2);
  expect(new Set(probe.animations.map((animation) => animation.to)).size).toBe(2);
  for (const animation of probe.animations) expect(animation.from).toBe(animation.painted);
});

test('opening Default-flow light/dark filmstrip', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page, ['code']);
  await seedCode(page, DOC);
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'no-preference' });
    await page.getByTestId('present-open').click();
    await page.getByTestId('launcher-flow-default').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'true');
    for (const [phase, delay] of [['launch', 0], ['early', 60], ['landed', 300], ['settled', 100]] as const) {
      await page.waitForTimeout(delay);
      await expect(page.getByTestId('present-counter')).toHaveText('1 / 2');
      await capture(page, `default-camera-opening-${theme}-${phase}`, { golden: false });
    }
    await page.getByTestId('present-exit').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'false');
    await page.waitForTimeout(350);
  }
});

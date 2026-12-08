// SPDX-License-Identifier: GPL-3.0-only
// M5-WP3 unit tests — CameraController (fit-step target computation, glide,
// exit-restore). Fake player + fake clock: no real timers (handover protocol c).
import { describe, expect, it } from 'vitest';
import { CameraController, PRESENT_ZOOM_MAX } from './camera';
import { MOTION } from './timings';
import type { AnimHandle, AnimPlayer } from './ports';
import type { Clock } from './ports';
import type { Transform } from '../render/viewport';
import { applyRect, unionRects, ZOOM_MIN } from '../render/viewport';

interface CamCall {
  kf: Record<string, string | number>[];
  durationMs: number;
  fill?: 'none' | 'forwards';
}

const mkDeps = (
  view: { w: number; h: number } = { w: 800, h: 600 },
  reducedMotion = false,
  read?: () => Transform,
  bbox?: { x: number; y: number; width: number; height: number },
) => {
  const calls: CamCall[] = [];
  let cancelled = 0;
  /** Order of side effects: a commit must land before the held frame is dropped. */
  const events: string[] = [];
  const player: AnimPlayer = {
    animate: (_el, kf, opts): AnimHandle => {
      calls.push({ kf: [...kf], durationMs: opts.durationMs, fill: opts.fill });
      return { cancel: () => { cancelled++; events.push('cancel'); } };
    },
  };
  const timers = new Map<number, { fn: () => void; at: number }>();
  const cancelledT = new Set<number>();
  let now = 0;
  const clock: Clock = {
    now: () => now,
    delay: (fn, ms) => {
      const token = timers.size + 1;
      timers.set(token, { fn, at: now + ms });
      return token;
    },
    cancel: (token) => {
      cancelledT.add(token);
      timers.delete(token);
    },
  };
  const tick = (ms: number): void => {
    now += ms;
    for (const t of [...timers.values()]) if (t.at <= now) t.fn();
  };
  const applied: Transform[] = [];
  const apply = (t: Transform): void => {
    applied.push(t);
    events.push('apply');
  };
  const current = (): Transform => applied.at(-1) ?? { x: 0, y: 0, k: 1 };
  // A rendered scene answers getBBox; the bare object is the "not a scene" case.
  const el = (bbox === undefined ? {} : { getBBox: () => bbox }) as unknown as Element;
  const cam = new CameraController({ el, apply, view: () => view, player, clock, reducedMotion, read });
  return { cam, calls, applied, tick, events, cancelled: () => cancelled, current };
};

const R_A = { x: 0, y: 0, w: 120, h: 80 };
const R_B = { x: 200, y: 0, w: 120, h: 80 };

describe('presentation framing (item 9)', () => {
  it('caps an automatic fit so neighbours are not cropped away', () => {
    const fx = mkDeps({ w: 1200, h: 700 });
    // Two shapes a short hop apart: an unbounded fit would zoom to ~370 %.
    const a = { x: 0, y: 0, w: 140, h: 70 };
    const b = { x: 260, y: 0, w: 140, h: 70 };
    fx.cam.snapTo([a, b], { x: 0, y: 0, k: 1 });
    const t = fx.current();
    expect(t.k).toBeCloseTo(PRESENT_ZOOM_MAX, 5);
    // The union stays centred in the viewport…
    const u = unionRects([a, b]) as NonNullable<ReturnType<typeof unionRects>>;
    expect(t.x + (u.x + u.w / 2) * t.k).toBeCloseTo(600, 5);
    expect(t.y + (u.y + u.h / 2) * t.k).toBeCloseTo(350, 5);
    // …and the visible canvas is several times the pair, i.e. context remains.
    expect(1200 / t.k).toBeGreaterThan(u.w * 2);
  });

  it('caps a single-shape step the same way', () => {
    const fx = mkDeps({ w: 1200, h: 700 });
    fx.cam.snapTo([{ x: 0, y: 0, w: 120, h: 80 }], { x: 0, y: 0, k: 1 });
    expect(fx.current().k).toBeCloseTo(PRESENT_ZOOM_MAX, 5);
  });

  it('still zooms out for a wide step (the cap is an upper bound only)', () => {
    const fx = mkDeps({ w: 1200, h: 700 });
    const far = [
      { x: 0, y: 0, w: 120, h: 80 },
      { x: 4000, y: 1900, w: 120, h: 80 },
    ];
    fx.cam.snapTo(far, { x: 0, y: 0, k: 1 });
    const k = fx.current().k;
    expect(k).toBeLessThan(0.5);
    expect(k).toBeGreaterThan(ZOOM_MIN);
  });

  it('ignores the manual canvas zoom it was called with', () => {
    const wide = mkDeps({ w: 1200, h: 700 });
    const zoomed = mkDeps({ w: 1200, h: 700 });
    const rects = [R_A, R_B];
    wide.cam.snapTo(rects, { x: 0, y: 0, k: 1 });
    zoomed.cam.snapTo(rects, { x: -900, y: -400, k: 4 });
    expect(zoomed.current()).toEqual(wide.current());
  });

  it('keeps an authored focus zoom but caps an inherited one', () => {
    const authored = mkDeps({ w: 1200, h: 700 });
    authored.cam.snapTo([R_A], { x: 0, y: 0, k: 1 });
    authored.cam.focus([], { x: 0, y: 0, k: 1 }, { mode: 'focus', x: 100, y: 100, zoom: 3, durationMs: 0 });
    expect(authored.current().k).toBeCloseTo(3, 5);

    const inherited = mkDeps({ w: 1200, h: 700 });
    inherited.cam.focus([], { x: 0, y: 0, k: 4 }, { mode: 'focus', x: 100, y: 100, durationMs: 0 });
    expect(inherited.current().k).toBeCloseTo(PRESENT_ZOOM_MAX, 5);
  });
});

describe('CameraController (M5-WP3)', () => {
  it('glides to the fit-transform of the actor union after the camera duration', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 });
    fx.tick(MOTION.cameraMs);
    // the fitted union must sit inside the padded view (48px padding)
    const u = unionRects([R_A, R_B]);
    const sr = applyRect(fx.current(), u as NonNullable<typeof u>);
    expect(sr.x).toBeGreaterThanOrEqual(47.9);
    expect(sr.x + sr.w).toBeLessThanOrEqual(800.1);
    expect(sr.y).toBeGreaterThanOrEqual(47.9);
    expect(sr.y + sr.h).toBeLessThanOrEqual(600.1);
  });

  it('animation runs exactly cameraMs with from→to keyframes', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 });
    expect(fx.calls.length).toBe(1);
    expect(fx.calls[0]?.durationMs).toBe(MOTION.cameraMs);
    expect(fx.calls[0]?.kf.length).toBe(2);
    expect(fx.calls[0]?.kf[0]?.transform).toContain('scale(1)');
  });

  it('empty actor list is a no-op', () => {
    const fx = mkDeps();
    fx.cam.focus([], { x: 0, y: 0, k: 1 });
    expect(fx.calls.length).toBe(0);
    expect(fx.applied.length).toBe(0);
  });

  it('a new focus cancels the in-flight glide (no stacked timers)', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 });
    fx.cam.focus([R_B], { x: 0, y: 0, k: 1 });
    expect(fx.cancelled()).toBe(1);
    fx.tick(MOTION.cameraMs);
    // exactly one commit: the LAST target (first timer cancelled)
    expect(fx.applied.length).toBe(1);
  });

  it('retargets an interrupted glide from its painted frame, not the stale committed viewport', () => {
    let painted = { x: 0, y: 0, k: 1 };
    const fx = mkDeps({ w: 800, h: 600 }, false, () => painted);
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 });
    painted = { x: 45, y: 30, k: 1.1 };
    fx.cam.focus([R_B], { x: 0, y: 0, k: 1 });
    expect(fx.calls[1]?.kf[0]?.transform).toBe('translate(45px, 30px) scale(1.1)');
  });

  it('does not restart an active glide when a layout echo requests the same target', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 });
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 });
    expect(fx.calls).toHaveLength(1);
    expect(fx.cancelled()).toBe(0);
    fx.tick(MOTION.cameraMs);
    expect(fx.applied).toHaveLength(1);
  });

  it('snapTo applies the target immediately (reduced-motion path)', () => {
    const fx = mkDeps();
    fx.cam.snapTo([R_A], { x: 0, y: 0, k: 1 });
    expect(fx.calls.length).toBe(0);
    expect(fx.applied.length).toBe(1);
    const u = unionRects([R_A]);
    const sr = applyRect(fx.current(), u as NonNullable<typeof u>);
    expect(sr.x).toBeGreaterThanOrEqual(47.9);
    expect(sr.y + sr.h).toBeLessThanOrEqual(600.1);
  });

  it('save + restoreSaved returns to the pre-play viewport', () => {
    const fx = mkDeps();
    const prePlay = { x: -40, y: -12, k: 1.25 };
    fx.cam.save(prePlay);
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 });
    fx.tick(MOTION.cameraMs);
    fx.cam.restoreSaved({ x: 0, y: 0, k: 1 });
    fx.tick(MOTION.cameraMs);
    expect(fx.current()).toEqual(prePlay);
  });

  it('restoreSaved without save is a no-op', () => {
    const fx = mkDeps();
    fx.cam.restoreSaved({ x: 5, y: 5, k: 2 });
    expect(fx.applied.length).toBe(0);
  });
});

// UX08-WP13 — presentation camera intents. The plan resolves each beat to an
// intent (auto/hold/focus/overview); the controller only executes it.
describe('CameraController presentation intents (UX08-WP13)', () => {
  it('hold leaves the viewport untouched (no glide, no commit)', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 }, { mode: 'hold' });
    expect(fx.calls.length).toBe(0);
    fx.tick(MOTION.cameraMs);
    expect(fx.applied.length).toBe(0);
  });

  it('overview fits the supplied rects like auto', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 }, { mode: 'overview' });
    fx.tick(MOTION.cameraMs);
    const u = unionRects([R_A, R_B]) as NonNullable<ReturnType<typeof unionRects>>;
    const sr = applyRect(fx.current(), u);
    expect(sr.x + sr.w).toBeLessThanOrEqual(800.1);
    expect(sr.y + sr.h).toBeLessThanOrEqual(600.1);
  });

  it('focus centres the named canvas point at the requested zoom', () => {
    const fx = mkDeps();
    fx.cam.focus([], { x: 0, y: 0, k: 1 }, { mode: 'focus', x: 400, y: 300, zoom: 2 });
    fx.tick(MOTION.cameraMs);
    expect(fx.current()).toEqual({ x: 400 - 400 * 2, y: 300 - 300 * 2, k: 2 });
  });

  it('focus clamps an out-of-range zoom and caps a zoom inherited from the canvas', () => {
    const fx = mkDeps();
    fx.cam.focus([], { x: 0, y: 0, k: 1 }, { mode: 'focus', x: 10, y: 10, zoom: 99 });
    fx.tick(MOTION.cameraMs);
    expect(fx.current().k).toBe(4);
    // A step with no zoom of its own used to inherit the manual canvas zoom, so
    // a close-up on the canvas became a close-up in the presentation.
    const kept = mkDeps();
    kept.cam.focus([], { x: 0, y: 0, k: 1.5 }, { mode: 'focus', x: 0, y: 0 });
    kept.tick(MOTION.cameraMs);
    expect(kept.current().k).toBe(PRESENT_ZOOM_MAX);
  });

  it('a duration override sets the glide length; zero applies immediately', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 }, { mode: 'auto', durationMs: 120 });
    expect(fx.calls[0]?.durationMs).toBe(120);
    fx.tick(120);
    expect(fx.applied.length).toBe(1);
    const instant = mkDeps();
    instant.cam.focus([R_B], { x: 0, y: 0, k: 1 }, { mode: 'auto', durationMs: 0 });
    expect(instant.calls.length).toBe(0);
    expect(instant.applied.length).toBe(1);
  });

  it('reduced motion applies the same target with no glide', () => {
    const fx = mkDeps({ w: 800, h: 600 }, true);
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 }, { mode: 'auto' });
    expect(fx.calls.length).toBe(0);
    expect(fx.applied.length).toBe(1);
    const u = unionRects([R_A, R_B]) as NonNullable<ReturnType<typeof unionRects>>;
    const sr = applyRect(fx.current(), u);
    expect(sr.x + sr.w).toBeLessThanOrEqual(800.1);
  });
});

describe('a camera move never shows the previous framing mid-flight', () => {
  it('holds the last keyframe so the animation cannot end before the commit', () => {
    // Without a held last frame the CSS transform is dropped the moment the
    // animation clock reaches the duration, while the commit still waits on a
    // timer. Those disagree by a frame or two, and the diagram snaps back to the
    // old framing and forward again — the blink reported on playback start.
    const fx = mkDeps();
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 });
    expect(fx.calls[0]?.fill).toBe('forwards');
  });

  it('commits the target before the held frame is dropped', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 });
    fx.tick(MOTION.cameraMs);
    expect(fx.applied).toHaveLength(1);
    expect(fx.events).toEqual(['apply', 'cancel']);
  });

  it('restores the pre-play viewport the same way', () => {
    const fx = mkDeps();
    const saved: Transform = { x: -20, y: 8, k: 0.8 };
    fx.cam.save(saved);
    fx.cam.restoreSaved({ x: 0, y: 0, k: 1 });
    expect(fx.calls[0]?.fill).toBe('forwards');
    fx.tick(MOTION.cameraMs);
    expect(fx.current()).toEqual(saved);
    expect(fx.events).toEqual(['apply', 'cancel']);
  });
});

// bugs.md item 3: entering or leaving fullscreen resizes the canvas, and nothing
// re-framed the drawing, so the wider view showed it off-centre. A `hold` step
// does not move the view — but it still has to stay where the reader put it on
// screen, and with no step open the whole drawing has to be framed.
describe('camera recentring across a viewport change (item 3)', () => {
  it('a hold keeps the drawing centred when the viewport grows', () => {
    const view = { w: 800, h: 600 };
    const fx = mkDeps(view);
    fx.cam.focus([R_A, R_B], { x: 0, y: 0, k: 1 });
    fx.tick(MOTION.cameraMs);
    const framed = fx.current();
    view.w = 1600; // fullscreen: twice as wide, one and a half times as tall
    view.h = 900;
    fx.cam.focus([R_A, R_B], framed, { mode: 'hold', keepCentred: true });
    expect(fx.current()).toEqual({ x: framed.x + 400, y: framed.y + 150, k: framed.k });
  });

  it('a hold that did not ask to keep centred leaves the view alone', () => {
    // Playback inside the editor: the canvas changes size under it, but the reader
    // framed this view themselves, so nothing may move it.
    const view = { w: 800, h: 600 };
    const fx = mkDeps(view);
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 });
    fx.tick(MOTION.cameraMs);
    const framed = fx.current();
    view.w = 1600;
    view.h = 900;
    fx.cam.focus([R_A], framed, { mode: 'hold' });
    expect(fx.current()).toEqual(framed);
  });

  it('a hold with an unchanged viewport is still a no-op', () => {
    const fx = mkDeps();
    fx.cam.focus([R_A], { x: 0, y: 0, k: 1 });
    fx.tick(MOTION.cameraMs);
    const before = fx.applied.length;
    fx.cam.focus([R_A], fx.current(), { mode: 'hold', keepCentred: true });
    expect(fx.applied).toHaveLength(before);
  });

  it('a hold with nothing framed yet keeps the caller’s view', () => {
    const fx = mkDeps({ w: 1600, h: 900 });
    fx.cam.focus([R_A], { x: 12, y: 34, k: 1 }, { mode: 'hold', keepCentred: true });
    expect(fx.applied).toHaveLength(0);
  });

  it('fitAll frames the whole drawing after the viewport grew', () => {
    const view = { w: 800, h: 600 };
    const fx = mkDeps(view, false, undefined, { x: 0, y: 0, width: 400, height: 300 });
    fx.cam.fitAll();
    const before = fx.current();
    // The scene (400×300) is centred in the 800×600 view at the padded fit.
    expect(fx.applied).toHaveLength(1);
    view.w = 1600;
    view.h = 900;
    fx.cam.fitAll();
    const after = fx.current();
    expect(after.k).toBeGreaterThan(before.k); // the wider view fits it larger
    // The scene's own centre (200,150) lands on the new view's centre.
    expect(after.x + 200 * after.k).toBeCloseTo(800, 0);
    expect(after.y + 150 * after.k).toBeCloseTo(450, 0);
  });

  it('fitAll without a rendered scene is a no-op', () => {
    const fx = mkDeps();
    fx.cam.fitAll();
    expect(fx.applied).toHaveLength(0);
  });
});

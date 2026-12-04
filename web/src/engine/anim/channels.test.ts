// SPDX-License-Identifier: GPL-3.0-only
// Channel isolation (UX-adoption plan §4 Goal 9): two animators may paint the
// same SVG, and a camera glide shares the scene too. Each owner must keep its
// own DOM layer and its own transport controls — stop/pause/settle in one
// channel must leave the others exactly as they were.
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { FlowAnimator, type BeatCtx } from './engine';
import type { AnimHandle, AnimPlayer } from './ports';
import { MOTION } from './timings';
import type { Beat } from '../flows/plan';

const NS = 'http://www.w3.org/2000/svg';

const RECTS: Record<string, { x: number; y: number; w: number; h: number }> = {
  a: { x: 0, y: 0, w: 120, h: 80 },
  b: { x: 200, y: 0, w: 120, h: 80 },
};

const ctx: BeatCtx = { rectOf: (id) => RECTS[id] ?? null };

const mkGeometry = () => ({
  length: () => 100,
  pointAt: (_path: Element, dist: number) => ({ x: dist, y: 0 }),
});

/** Scene: two objects and one routed link, world group for the anim layer. */
const mkSvg = (): SVGSVGElement => {
  const svg = document.createElementNS(NS, 'svg') as unknown as SVGSVGElement;
  const world = document.createElementNS(NS, 'g');
  world.setAttribute('class', 'pc-world');
  svg.appendChild(world);
  for (const id of ['a', 'b']) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'pc-obj');
    g.setAttribute('data-id', id);
    world.appendChild(g);
  }
  const link = document.createElementNS(NS, 'g');
  link.setAttribute('class', 'pc-link');
  link.setAttribute('data-id', 'ab');
  const route = document.createElementNS(NS, 'path');
  route.setAttribute('class', 'pc-route');
  route.setAttribute('d', 'M0 0 L100 0');
  link.appendChild(route);
  world.appendChild(link);
  return svg;
};

const beatOf = (index: number): Beat => ({
  index,
  kind: 'msg',
  title: '',
  actors: ['a', 'b'],
  links: [{ linkId: 'ab', from: 'a', to: 'b', flipped: false }],
  dim: [],
  delayMs: MOTION.stepDelayMs,
  camera: { mode: 'hold' },
  cameraIds: [],
});

interface HandleLog {
  cancelled: number;
  paused: number;
  resumed: number;
  finished: number;
  owner: string;
}

/** Player that hands out logged handles so each channel's traffic is visible. */
const mkPlayer = (owner: string, log: HandleLog[]): AnimPlayer => ({
  animate: (): AnimHandle => {
    const entry: HandleLog = { cancelled: 0, paused: 0, resumed: 0, finished: 0, owner };
    log.push(entry);
    return {
      cancel: () => {
        entry.cancelled += 1;
      },
      pause: () => {
        entry.paused += 1;
      },
      resume: () => {
        entry.resumed += 1;
      },
      finish: () => {
        entry.finished += 1;
      },
    };
  },
});

const sum = (log: HandleLog[], key: 'cancelled' | 'paused' | 'resumed' | 'finished', owner?: string): number =>
  log.filter((e) => owner === undefined || e.owner === owner).reduce((n, e) => n + e[key], 0);

const layersOf = (svg: SVGSVGElement): Element[] => [...svg.querySelectorAll('.pc-anim-layer')];

describe('animation channels on one SVG', () => {
  let svg: SVGSVGElement;
  let log: HandleLog[];

  beforeEach(() => {
    svg = mkSvg();
    log = [];
  });

  it('gives each animator its own layer instead of sharing .pc-anim-layer', () => {
    const first = new FlowAnimator(svg, { player: mkPlayer('first', log), geometry: mkGeometry() });
    const second = new FlowAnimator(svg, { player: mkPlayer('second', log), geometry: mkGeometry() });
    first.play(beatOf(1), ctx);
    second.play(beatOf(2), ctx);

    const layers = layersOf(svg);
    expect(layers).toHaveLength(2);
    // Distinct channel identities, both inside the world group so they pan and
    // zoom with the camera.
    const channels = layers.map((l) => l.getAttribute('data-pc-anim-channel'));
    expect(new Set(channels).size).toBe(2);
    expect(layers.every((l) => l.parentElement?.getAttribute('class') === 'pc-world')).toBe(true);
    // Each channel drew its own beat badge; neither cleared the other's.
    expect(layers.map((l) => l.querySelectorAll('.pc-badge').length)).toEqual([1, 1]);
  });

  it('stop() removes only its own layer and leaves the other channel painting', () => {
    const first = new FlowAnimator(svg, { player: mkPlayer('first', log), geometry: mkGeometry() });
    const second = new FlowAnimator(svg, { player: mkPlayer('second', log), geometry: mkGeometry() });
    first.play(beatOf(1), ctx);
    second.play(beatOf(2), ctx);
    const secondLayer = layersOf(svg).find(
      (l) => l.querySelector('.pc-badge-num')?.textContent === '2',
    );
    expect(secondLayer).toBeDefined();

    first.stop();

    const remaining = layersOf(svg);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toBe(secondLayer);
    // The survivor still holds the second beat's visuals.
    expect(remaining[0]?.querySelectorAll('.pc-badge').length).toBe(1);
    // Only the stopping channel's animations were cancelled.
    expect(sum(log, 'cancelled', 'first')).toBeGreaterThan(0);
    expect(sum(log, 'cancelled', 'second')).toBe(0);
  });

  it('play() in one channel clears only that channel, not the other layer', () => {
    const first = new FlowAnimator(svg, { player: mkPlayer('first', log), geometry: mkGeometry() });
    const second = new FlowAnimator(svg, { player: mkPlayer('second', log), geometry: mkGeometry() });
    first.play(beatOf(1), ctx);
    second.play(beatOf(2), ctx);
    const before = layersOf(svg).map((l) => l.querySelector('.pc-badge-num')?.textContent);
    first.play(beatOf(3), ctx);
    const after = layersOf(svg).map((l) => l.querySelector('.pc-badge-num')?.textContent);
    // The second channel's badge number is untouched by a beat change elsewhere.
    expect(after).toContain('2');
    expect(after).toContain('3');
    expect(before).toContain('2');
  });

  it('pause() and resume() reach only the pausing channel handles', () => {
    const first = new FlowAnimator(svg, { player: mkPlayer('first', log), geometry: mkGeometry() });
    const second = new FlowAnimator(svg, { player: mkPlayer('second', log), geometry: mkGeometry() });
    first.play(beatOf(1), ctx);
    second.play(beatOf(2), ctx);

    first.pause();
    expect(sum(log, 'paused', 'first')).toBeGreaterThan(0);
    expect(sum(log, 'paused', 'second')).toBe(0);
    expect(sum(log, 'resumed', 'second')).toBe(0);

    second.pause();
    expect(sum(log, 'paused', 'second')).toBeGreaterThan(0);
    first.resume();
    expect(sum(log, 'resumed', 'first')).toBe(sum(log, 'paused', 'first'));
    // The second channel is still frozen: its resume never ran.
    expect(sum(log, 'resumed', 'second')).toBe(0);
  });

  it('settle() finishes only the settling channel handles', () => {
    const first = new FlowAnimator(svg, { player: mkPlayer('first', log), geometry: mkGeometry() });
    const second = new FlowAnimator(svg, { player: mkPlayer('second', log), geometry: mkGeometry() });
    first.play(beatOf(1), ctx);
    second.play(beatOf(2), ctx);

    first.settle();
    expect(sum(log, 'finished', 'first')).toBeGreaterThan(0);
    expect(sum(log, 'finished', 'second')).toBe(0);
  });

  it('never pauses or settles the camera glide', () => {
    // The camera shares the scene and its own channel but not the animator.
    const camera = mkPlayer('camera', log);
    const glide = camera.animate(svg, [], { durationMs: 200 });
    const anim = new FlowAnimator(svg, { player: mkPlayer('beat', log), geometry: mkGeometry() });
    anim.play(beatOf(1), ctx);
    anim.pause();
    anim.resume();
    anim.settle();
    anim.stop();

    expect(sum(log, 'paused', 'camera')).toBe(0);
    expect(sum(log, 'finished', 'camera')).toBe(0);
    expect(sum(log, 'cancelled', 'camera')).toBe(0);
    glide.cancel();
    expect(sum(log, 'cancelled', 'camera')).toBe(1);
  });

  it('leaves no orphan layer, animation or scene class after repeated start/stop', () => {
    const anim = new FlowAnimator(svg, { player: mkPlayer('beat', log), geometry: mkGeometry() });
    for (let i = 0; i < 5; i++) {
      anim.play(beatOf(i + 1), ctx);
      anim.pause();
      anim.resume();
      anim.settle();
      anim.stop();
    }
    // Every element animated in a cycle was cancelled exactly once: no handle
    // accumulated in the animator between cycles.
    expect(sum(log, 'cancelled')).toBe(log.length);
    expect(log.filter((e) => e.cancelled !== 1)).toEqual([]);
    expect(layersOf(svg)).toEqual([]);
    // The scene is back to its authored state: no dim/emphasis classes remain.
    expect(svg.querySelectorAll('.pc-dim, .pc-dim-history, .pc-emph')).toHaveLength(0);
  });

  it('a new layer is created after a scene wipe and still belongs to the channel', () => {
    const anim = new FlowAnimator(svg, { player: mkPlayer('beat', log), geometry: mkGeometry() });
    anim.play(beatOf(1), ctx);
    const world = svg.querySelector('.pc-world')!;
    // loadState re-renders the world group, dropping the anim layer with it.
    world.textContent = '';
    anim.play(beatOf(2), ctx);

    const layers = layersOf(svg);
    expect(layers).toHaveLength(1);
    expect(layers[0]?.parentElement).toBe(world);
    expect(layers[0]?.querySelectorAll('.pc-badge').length).toBe(1);
    anim.stop();
    expect(layersOf(svg)).toEqual([]);
  });
});

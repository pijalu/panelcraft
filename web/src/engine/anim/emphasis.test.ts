// SPDX-License-Identifier: GPL-3.0-only
// Goal 10 unit tests — selection emphasis in the animator. All ports faked
// (player records animations, geometry serves a straight line, clock hands out
// tokens) so simultaneity, per-link timelines, direction, repetition and
// cleanup are deterministic instead of timing-dependent.
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FlowAnimator, type BeatCtx } from './engine';
import type { AnimHandle, AnimPlayer, Clock } from './ports';
import { MOTION } from './timings';
import { beatTimeline } from './timeline';
import type { BeatLink } from '../flows/plan';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface Call {
  el: Element;
  kf: Record<string, string | number>[];
  durationMs: number;
  delayMs: number;
  iterations: number;
}

const mkPlayer = (): { player: AnimPlayer; calls: Call[]; cancelled: number } => {
  const calls: Call[] = [];
  const state = { cancelled: 0 };
  const player: AnimPlayer = {
    animate: (el, kf, opts): AnimHandle => {
      calls.push({
        el,
        kf: [...kf],
        durationMs: opts.durationMs,
        delayMs: opts.delayMs ?? 0,
        iterations: opts.iterations ?? 1,
      });
      return { cancel: () => { state.cancelled++; } };
    },
  };
  return {
    player,
    calls,
    get cancelled(): number {
      return state.cancelled;
    },
  } as { player: AnimPlayer; calls: Call[]; cancelled: number };
};

/** A clock whose timers only fire when the test says so. */
const mkClock = (): {
  clock: Clock;
  pending: { fn: () => void; ms: number; token: number }[];
  runNext(): void;
  cancelledTokens: number[];
} => {
  const pending: { fn: () => void; ms: number; token: number }[] = [];
  const cancelledTokens: number[] = [];
  let seq = 0;
  return {
    pending,
    cancelledTokens,
    clock: {
      now: () => 0,
      delay: (fn, ms) => {
        const token = ++seq;
        pending.push({ fn, ms, token });
        return token;
      },
      cancel: (token) => {
        cancelledTokens.push(token);
        const i = pending.findIndex((p) => p.token === token);
        if (i >= 0) pending.splice(i, 1);
      },
    },
    runNext: () => {
      const next = pending.shift();
      next?.fn();
    },
  };
};

const mkGeometry = () => ({
  length: () => 200,
  pointAt: (_path: Element, dist: number) => ({ x: dist, y: 0 }),
});

const RECTS: Record<string, { x: number; y: number; w: number; h: number }> = {
  a: { x: 0, y: 0, w: 100, h: 60 },
  b: { x: 300, y: 0, w: 100, h: 60 },
  c: { x: 600, y: 0, w: 100, h: 60 },
};

const ctx: BeatCtx = { rectOf: (id) => RECTS[id] ?? null };

/** Scene: three objects, four connectors — a→b, b→a (parallel, same pair with
 * a lower id above), b→c, and an unrelated a→c. Routes are straight lines. */
const mkSvg = (): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg') as unknown as SVGSVGElement;
  const world = document.createElementNS(SVG_NS, 'g');
  world.setAttribute('class', 'pc-world');
  svg.appendChild(world);
  for (const id of ['a', 'b', 'c']) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'pc-obj');
    g.setAttribute('data-id', id);
    world.appendChild(g);
  }
  for (const id of ['L1', 'L2', 'L3']) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'pc-link');
    g.setAttribute('data-id', id);
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('class', 'pc-route');
    p.setAttribute('d', 'M0 0 L200 0');
    g.appendChild(p);
    world.appendChild(g);
  }
  return svg;
};

const build = () => {
  const player = mkPlayer();
  const timers = mkClock();
  const svg = mkSvg();
  const animator = new FlowAnimator(svg, {
    player: player.player,
    geometry: mkGeometry(),
    clock: timers.clock,
    reducedMotion: false,
  });
  return { svg, player, timers, animator };
};

const link = (partial: Partial<BeatLink> & Pick<BeatLink, 'linkId' | 'from' | 'to'>): BeatLink => ({
  flipped: false,
  ...partial,
});

/** Every animation started for one link's container, in call order. */
const callsFor = (calls: Call[], linkId: string): Call[] =>
  calls.filter((c) => (c.el.closest('.pc-emph-link') as Element | null)?.getAttribute('data-link') === linkId);

describe('selection emphasis in the animator', () => {
  it('starts every incident connector at the same time, each with its own spark count', () => {
    const { player, animator, svg } = build();
    animator.emphasize(
      [link({ linkId: 'L1', from: 'a', to: 'b', sparks: 1 }), link({ linkId: 'L2', from: 'b', to: 'a', sparks: 4 })],
      ctx,
    );

    const containers = [...svg.querySelectorAll('.pc-emph-link')];
    expect(containers.map((c) => c.getAttribute('data-link'))).toEqual(['L1', 'L2']);

    // One region per link — a parallel pair never shares a container.
    const l1 = callsFor(player.calls, 'L1');
    const l2 = callsFor(player.calls, 'L2');
    expect(l1.length).toBeGreaterThan(0);
    expect(l2.length).toBeGreaterThan(l1.length);

    // "Together": both links' first animations start at t=0 with no stagger
    // between the links (a per-link delay would make the second one arrive late).
    const firstStarts = ['L1', 'L2'].map((id) => Math.min(...callsFor(player.calls, id).map((c) => c.delayMs)));
    expect(firstStarts).toEqual([0, 0]);

    // The denser link really has more travel: four sparks, four trails, four tokens.
    const sparks = (id: string): number =>
      callsFor(player.calls, id).filter((c) => (c.el.getAttribute('data-spark') ?? '') !== '').length;
    expect(sparks('L1')).toBeGreaterThan(0);
    expect(sparks('L2')).toBeGreaterThan(sparks('L1'));
  });

  it('honours each link’s own speed instead of one shared step timing', () => {
    const { player, animator } = build();
    animator.emphasize(
      [link({ linkId: 'L1', from: 'a', to: 'b', speed: 1 }), link({ linkId: 'L2', from: 'b', to: 'a', speed: 4 })],
      ctx,
    );

    const travel = (id: string): number => {
      const glyph = callsFor(player.calls, id).find((c) => c.el.getAttribute('data-role') === 'spark');
      return glyph?.durationMs ?? 0;
    };
    // A faster link travels the same route in less time.
    expect(travel('L2')).toBeLessThan(travel('L1'));

    // And the numbers are the timeline's own, not a playback default.
    const fast = beatTimeline({
      dwellMs: MOTION.stepDelayMs,
      count: 1,
      speed: 4,
      distance: 200,
      motion: { ringMs: MOTION.ringMs, tokenMs: MOTION.tokenMs },
    });
    const glyph = callsFor(player.calls, 'L2').find((c) => c.el.getAttribute('data-role') === 'spark')!;
    expect(glyph.durationMs).toBeCloseTo(
      fast.sparks[0]!.passes.at(-1)!.target.end - fast.sparks[0]!.start,
      5,
    );
  });

  it('turns a bidirectional connector into ping-pong passes', () => {
    const { player, animator } = build();
    animator.emphasize([link({ linkId: 'L1', from: 'a', to: 'b', bidir: true })], ctx);

    // A single-direction link paints one source pulse; a bidirectional one
    // reverses inside its own timeline, so it paints more than one.
    const pulses = callsFor(player.calls, 'L1').filter((c) => c.el.getAttribute('data-role') === 'source-pulse');
    expect(pulses.length).toBeGreaterThan(1);

    // The direction alternates: the first pass starts at the from end, the
    // second at the to end (geometry: from = 0, to = 200 on the sampled route).
    const glyph = callsFor(player.calls, 'L1').find((c) => c.el.getAttribute('data-role') === 'spark')!;
    const xs = glyph.kf
      .filter((f) => typeof f.transform === 'string' && f.transform.startsWith('translate('))
      .map((f) => Number(/translate\(([-\d.]+)px/.exec(String(f.transform))![1]));
    const forward = xs.some((x) => x > 150);
    const backward = xs.slice(xs.findIndex((x) => x > 150)).some((x) => x < 50);
    expect(forward, 'the first pass reaches the to end').toBe(true);
    expect(backward, 'a later pass travels back to the from end').toBe(true);
  });

  it('repeats a single-direction connector until it is stopped', () => {
    const { player, timers, animator } = build();
    animator.emphasize([link({ linkId: 'L1', from: 'a', to: 'b' })], ctx);
    const firstTurn = player.calls.length;
    expect(timers.pending).toHaveLength(1);

    // The repeat is scheduled on this link's own timeline, not a fixed step.
    const rest = beatTimeline({ dwellMs: MOTION.stepDelayMs, count: 1, distance: 200 }).finalRestMs;
    expect(timers.pending[0]!.ms).toBeGreaterThanOrEqual(Math.round(rest));

    timers.runNext();
    expect(player.calls.length).toBeGreaterThan(firstTurn);
    expect(timers.pending).toHaveLength(1);

    animator.stopEmphasis();
    expect(timers.pending).toHaveLength(0);
  });

  it('cancels the previous handles and containers before a new selection starts', () => {
    const { player, timers, animator, svg } = build();
    animator.emphasize([link({ linkId: 'L1', from: 'a', to: 'b' }), link({ linkId: 'L2', from: 'b', to: 'a' })], ctx);
    const handles = player.calls.length;
    expect(handles).toBeGreaterThan(0);

    animator.emphasize([link({ linkId: 'L3', from: 'b', to: 'c' })], ctx);

    expect(player.cancelled).toBe(handles);
    expect([...svg.querySelectorAll('.pc-emph-link')].map((c) => c.getAttribute('data-link'))).toEqual(['L3']);
    expect(timers.pending).toHaveLength(1);
  });

  it('leaves no layer, timer or token behind when stopped', () => {
    const { animator, player, timers, svg } = build();
    animator.emphasize([link({ linkId: 'L1', from: 'a', to: 'b', sparks: 2 })], ctx);
    expect(svg.querySelectorAll('.pc-anim-layer').length).toBe(1);

    animator.stopEmphasis();

    expect(svg.querySelectorAll('.pc-anim-layer').length).toBe(0);
    expect(svg.querySelectorAll('.pc-emph-link').length).toBe(0);
    expect(svg.querySelectorAll('.pc-token').length).toBe(0);
    expect(timers.pending).toHaveLength(0);
    expect(player.cancelled).toBe(player.calls.length);

    // Stopping twice is a no-op, not an error (the shell calls it on every path).
    expect(() => animator.stopEmphasis()).not.toThrow();
  });

  it('shows a static token instead of travel under reduced motion', () => {
    const { animator, player, timers, svg } = build();
    animator.emphasize([link({ linkId: 'L1', from: 'a', to: 'b', sparks: 3 })], ctx, { reducedMotion: true });

    expect(player.calls).toHaveLength(0);
    expect(timers.pending).toHaveLength(0);
    expect(svg.querySelectorAll('.pc-emph-link .pc-token-static').length).toBe(1);
    // The token sits at the arrival end, so the direction is still readable.
    const token = svg.querySelector('.pc-emph-link .pc-token-static')!;
    expect(token.getAttribute('transform')).toBe('translate(200, 0)');
  });

  it('does not animate a connector that is not in the scene and does not schedule it', () => {
    const { animator, timers, svg } = build();
    animator.emphasize([link({ linkId: 'missing', from: 'a', to: 'b' })], ctx);

    expect(timers.pending).toHaveLength(0);
    // The session still owns a container, so a later repaint would find it.
    expect(svg.querySelectorAll('.pc-emph-link').length).toBe(1);
  });
});

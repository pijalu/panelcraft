// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Goal 10 unit tests — the selection-emphasis projection and owner.
//
// The projection decides *what* is animated (incident connectors only, document
// order, original direction, parallel ids kept apart, each link's own sparks /
// speed / bidirectional flag). The owner decides *when* it starts and stops, and
// it must never leak a handle, a timer or a layer across a selection change, a
// file change, playback, presentation, the Diagrams home or unmount.
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/preact';
import {
  SelectionEmphasis,
  emphasisObjectId,
  incidentLinks,
  useSelectionEmphasis,
  type SelectionEmphasisWiring,
  type SelectionIds,
} from './selectionEmphasis';
import { FlowAnimator } from '../engine/anim/engine';
import type { AnimHandle, AnimPlayer, Clock } from '../engine/anim/ports';
import type { Doc } from '../engine/model/types';
import type { Rect } from '../engine/render/viewport';

const SVG_NS = 'http://www.w3.org/2000/svg';

const doc = (): Doc =>
  ({
    version: 1,
    objects: [
      { id: 'a', kind: 'system', name: 'A', pos: { line: 1 } },
      { id: 'b', kind: 'system', name: 'B', pos: { line: 2 } },
      { id: 'c', kind: 'system', name: 'C', pos: { line: 3 } },
    ],
    links: [
      { id: 'L1', from: 'a', to: 'b', pos: { line: 4 } },
      { id: 'L2', from: 'c', to: 'a', pos: { line: 5 } },
      { id: 'L3', from: 'b', to: 'c', pos: { line: 6 } },
    ],
    groups: [],
    flows: [],
  }) as unknown as Doc;

const RECTS: Record<string, Rect> = {
  a: { x: 0, y: 0, w: 100, h: 60 },
  b: { x: 300, y: 0, w: 100, h: 60 },
  c: { x: 600, y: 0, w: 100, h: 60 },
};

const rectOf = (id: string): Rect | null => RECTS[id] ?? null;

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

const mkPlayer = (): { player: AnimPlayer; calls: number; cancelled: number } => {
  const state = { calls: 0, cancelled: 0 };
  const player: AnimPlayer = {
    animate: (): AnimHandle => {
      state.calls++;
      return { cancel: () => { state.cancelled++; } };
    },
  };
  return {
    player,
    get calls(): number {
      return state.calls;
    },
    get cancelled(): number {
      return state.cancelled;
    },
  } as { player: AnimPlayer; calls: number; cancelled: number };
};

const mkClock = (): { clock: Clock; pending: Map<number, () => void>; cancel: number } => {
  const pending = new Map<number, () => void>();
  const state = { cancel: 0 };
  let seq = 0;
  return {
    clock: {
      now: () => 0,
      delay: (fn) => {
        const token = ++seq;
        pending.set(token, fn);
        return token;
      },
      cancel: (token) => {
        state.cancel++;
        pending.delete(token);
      },
    },
    pending,
    get cancel(): number {
      return state.cancel;
    },
  } as { clock: Clock; pending: Map<number, () => void>; cancel: number };
};

describe('incidentLinks projection', () => {
  it('keeps only incoming and outgoing connectors, in document order', () => {
    const links = incidentLinks(doc(), 'a');
    expect(links.map((l) => l.linkId)).toEqual(['L1', 'L2']);
    // Outgoing first (L1 is a→b, authored first), then the incoming L2.
    expect(links[0]).toMatchObject({ from: 'a', to: 'b' });
    expect(links[1]).toMatchObject({ from: 'c', to: 'a' });
  });

  it('keeps the document direction and never claims a flip', () => {
    for (const link of incidentLinks(doc(), 'a')) {
      expect(link.flipped).toBe(false);
    }
    // The incoming connector stays c→a; emphasis travels towards the selection.
    expect(incidentLinks(doc(), 'a')[1]).toMatchObject({ from: 'c', to: 'a', flipped: false });
  });

  it('carries each link’s own sparks, speed and bidirectional flag', () => {
    const d = doc();
    d.links[0]!.style = { sparks: 4, speed: 2 };
    d.links[1]!.bidir = true;
    const [outgoing, incoming] = incidentLinks(d, 'a');
    expect(outgoing).toMatchObject({ sparks: 4, speed: 2 });
    expect(outgoing?.bidir).toBeUndefined();
    expect(incoming).toMatchObject({ bidir: true });
    // Unset settings stay absent, so the animator applies its own defaults.
    expect(incoming?.sparks).toBeUndefined();
    expect(incoming?.speed).toBeUndefined();
  });

  it('keeps parallel connectors apart by their canvas ids', () => {
    const d = doc();
    d.links.push({ from: 'a', to: 'b', pos: { line: 7 } } as Doc['links'][number]);
    d.links.push({ id: 'L9', from: 'b', to: 'a', pos: { line: 8 } } as Doc['links'][number]);
    const ids = incidentLinks(d, 'a').map((l) => l.linkId);
    // Two anonymous links would collide as "#0"; the canvas id rule keeps them
    // distinct, and an authored id is used as written.
    expect(ids).toEqual(['L1', 'L2', '#3', 'L9']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('returns nothing for an object without connectors', () => {
    expect(incidentLinks(doc(), 'zzz')).toEqual([]);
  });

  it('treats a self-connector as one incident link', () => {
    const d = doc();
    d.links.push({ id: 'SELF', from: 'a', to: 'a', pos: { line: 9 } } as Doc['links'][number]);
    expect(incidentLinks(d, 'a').map((l) => l.linkId)).toEqual(['L1', 'L2', 'SELF']);
  });
});

describe('emphasisObjectId', () => {
  it('accepts exactly one object and no link', () => {
    expect(emphasisObjectId({ objects: ['a'], links: [] })).toBe('a');
  });

  it('rejects multi-selection, a selected link, a mixed selection and an empty one', () => {
    expect(emphasisObjectId({ objects: ['a', 'b'], links: [] })).toBeNull();
    expect(emphasisObjectId({ objects: [], links: ['L1'] })).toBeNull();
    expect(emphasisObjectId({ objects: ['a'], links: ['L1'] })).toBeNull();
    expect(emphasisObjectId({ objects: [], links: [] })).toBeNull();
  });
});

describe('SelectionEmphasis owner', () => {
  const build = () => {
    const svg = mkSvg();
    const player = mkPlayer();
    const timers = mkClock();
    const owner = new SelectionEmphasis({
      svg,
      rectOf,
      player: player.player,
      geometry: { length: () => 200, pointAt: (_p, d) => ({ x: d, y: 0 }) },
      clock: timers.clock,
    });
    return { svg, player, timers, owner };
  };

  it('starts a session on show and marks itself active', () => {
    const { owner, svg } = build();
    expect(owner.active).toBe(false);
    owner.show(incidentLinks(doc(), 'a'), false);
    expect(owner.active).toBe(true);
    expect(svg.querySelectorAll('.pc-emph-link').length).toBe(2);
  });

  it('does not restart an unchanged selection', () => {
    const { owner, player } = build();
    const links = incidentLinks(doc(), 'a');
    owner.show(links, false);
    const afterFirst = player.calls;
    owner.show(links, false);
    owner.show(incidentLinks(doc(), 'a'), false); // a fresh array, same links
    expect(player.calls).toBe(afterFirst);
  });

  it('cancels every previous handle before the new selection starts', () => {
    const { owner, player } = build();
    owner.show(incidentLinks(doc(), 'a'), false);
    const firstRun = player.calls;
    owner.show(incidentLinks(doc(), 'c'), false);
    expect(player.cancelled).toBe(firstRun);
  });

  it('stops on an empty selection and leaves no DOM or timer behind', () => {
    const { owner, svg, timers } = build();
    owner.show(incidentLinks(doc(), 'a'), false);
    expect(timers.pending.size).toBeGreaterThan(0);

    owner.show([], false);

    expect(owner.active).toBe(false);
    expect(svg.querySelectorAll('.pc-anim-layer').length).toBe(0);
    expect(timers.pending.size).toBe(0);
  });

  it('re-runs when the reduced-motion preference changes while selected', () => {
    const { owner, svg, player } = build();
    owner.show(incidentLinks(doc(), 'a'), false);
    const moving = player.calls;
    expect(moving).toBeGreaterThan(0);

    owner.show(incidentLinks(doc(), 'a'), true);

    // Static emphasis: tokens at the arrival ends, no animations, no timers.
    expect(svg.querySelectorAll('.pc-emph-link .pc-token-static').length).toBe(2);
    expect(player.cancelled).toBe(moving);
  });

  it('survives repeated show/stop cycles without accumulating layers', () => {
    const { owner, svg } = build();
    for (let i = 0; i < 5; i++) {
      owner.show(incidentLinks(doc(), 'a'), false);
      owner.stop();
      owner.show(incidentLinks(doc(), 'c'), false);
      owner.stop();
    }
    expect(svg.querySelectorAll('.pc-anim-layer').length).toBe(0);
    expect(svg.querySelectorAll('.pc-emph-link').length).toBe(0);
  });
});

describe('useSelectionEmphasis wiring', () => {
  const harness = () => {
    const svg = mkSvg();
    const base: Omit<SelectionEmphasisWiring, 'selection'> = {
      svg,
      doc: doc(),
      activePath: 'main.pcd',
      rectOf,
      suspended: false,
      hidden: false,
      moving: false,
      ports: {
        player: { animate: () => ({ cancel: () => {} }) },
        geometry: { length: () => 200, pointAt: (_p, d) => ({ x: d, y: 0 }) },
        clock: { now: () => 0, delay: () => 0, cancel: () => {} },
      },
    };
    const hook = renderHook(
      (p: SelectionEmphasisWiring) => useSelectionEmphasis(p),
      { initialProps: { ...base, selection: { objects: [], links: [] } as SelectionIds } },
    );
    const run = (selection: SelectionEmphasisWiring['selection'], patch: Partial<SelectionEmphasisWiring> = {}) =>
      hook.rerender({ ...base, ...patch, selection });
    return { svg, run, hook, base };
  };

  const layers = (svg: SVGSVGElement): number => svg.querySelectorAll('.pc-anim-layer').length;

  it('starts on a single-object selection and stops when it clears', () => {
    const h = harness();
    act(() => h.run({ objects: ['a'], links: [] }));
    expect(layers(h.svg)).toBe(1);
    act(() => h.run({ objects: [], links: [] }));
    expect(layers(h.svg)).toBe(0);
  });

  it('stands down for multi-selection, link selection, the home view and playback', () => {
    const h = harness();
    act(() => h.run({ objects: ['a'], links: [] }));
    expect(layers(h.svg)).toBe(1);

    act(() => h.run({ objects: ['a', 'b'], links: [] }));
    expect(layers(h.svg)).toBe(0);

    act(() => h.run({ objects: ['a'], links: ['L1'] }));
    expect(layers(h.svg)).toBe(0);

    act(() => h.run({ objects: ['a'], links: [] }, { hidden: true }));
    expect(layers(h.svg)).toBe(0);

    act(() => h.run({ objects: ['a'], links: [] }, { suspended: true }));
    expect(layers(h.svg)).toBe(0);

    // A drag moves the object these connectors are attached to, so the sparks
    // stand down until the gesture ends.
    act(() => h.run({ objects: ['a'], links: [] }, { moving: true }));
    expect(layers(h.svg)).toBe(0);
    act(() => h.run({ objects: ['a'], links: [] }, { moving: false }));
    expect(layers(h.svg)).toBe(1);

    // Returning from playback resumes the same selection.
    act(() => h.run({ objects: ['a'], links: [] }, { suspended: false }));
    expect(layers(h.svg)).toBe(1);
  });

  it('restarts for a different object and stops when the document goes away', () => {
    const h = harness();
    act(() => h.run({ objects: ['a'], links: [] }));
    const first = [...h.svg.querySelectorAll('.pc-emph-link')].map((c) => c.getAttribute('data-link'));
    act(() => h.run({ objects: ['c'], links: [] }));
    const second = [...h.svg.querySelectorAll('.pc-emph-link')].map((c) => c.getAttribute('data-link'));
    expect(first).toEqual(['L1', 'L2']);
    expect(second).toEqual(['L2', 'L3']);
    expect(layers(h.svg)).toBe(1);

    act(() => h.run({ objects: ['c'], links: [] }, { doc: null, activePath: null }));
    expect(layers(h.svg)).toBe(0);
  });

  it('drops everything on unmount', async () => {
    const h = harness();
    act(() => h.run({ objects: ['a'], links: [] }));
    expect(layers(h.svg)).toBe(1);
    // Effect cleanups flush inside an async act; a bare unmount leaves them
    // pending in preact, so the assertion below would read stale DOM.
    await act(async () => h.hook.unmount());
    expect(layers(h.svg)).toBe(0);
  });
});

describe('animator ownership', () => {
  it('gives emphasis its own channel, so a beat in another animator survives it', () => {
    const svg = mkSvg();
    const beatPlayer: AnimPlayer = { animate: () => ({ cancel: () => {} }) };
    const beat = new FlowAnimator(svg, { player: beatPlayer, geometry: { length: () => 200, pointAt: (_p, d) => ({ x: d, y: 0 }) } });
    beat.play(
      {
        index: 1,
        kind: 'msg',
        title: 'send',
        actors: ['a', 'b'],
        links: [{ linkId: 'L1', from: 'a', to: 'b', flipped: false }],
        dim: [],
        delayMs: 2500,
        camera: { mode: 'hold' },
        cameraIds: [],
      },
      { rectOf },
    );
    const beatTokens = svg.querySelectorAll('.pc-anim-layer [data-role="spark"]').length;
    expect(beatTokens).toBeGreaterThan(0);

    const emphasis = new SelectionEmphasis({
      svg,
      rectOf,
      player: { animate: () => ({ cancel: () => {} }) },
      geometry: { length: () => 200, pointAt: (_p, d) => ({ x: d, y: 0 }) },
    });
    emphasis.show(incidentLinks(doc(), 'a'), false);
    emphasis.stop();
    emphasis.show(incidentLinks(doc(), 'b'), false);
    emphasis.stop();

    // The beat's sparks are still there after two emphasis sessions ended.
    expect(svg.querySelectorAll('.pc-anim-layer [data-role="spark"]').length).toBe(beatTokens);
    beat.stop();
  });
});

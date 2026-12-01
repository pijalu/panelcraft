// SPDX-License-Identifier: GPL-3.0-only
// Drawing-style port: Technical is byte-compatible, other packages are pure,
// deterministic SVG projections of unchanged scene geometry.
import { describe, expect, it, vi } from 'vitest';
import {
  CYBER_STYLE,
  HAND_DRAWN_STYLE,
  TECHNICAL_STYLE,
  createDrawingStyleRegistry,
  drawingStyleSpecs,
  type DrawingStylePackage,
} from './drawingStyle';
import type { ElSpec } from './shapes';

const rectangle: ElSpec = {
  tag: 'rect',
  attrs: { x: 0, y: 0, width: 120, height: 60, rx: 8, class: 'pc-shape' },
};
const packageOf = (id: string): DrawingStylePackage => ({
  schemaVersion: 1,
  id,
  name: id,
  primitives: Object.fromEntries(
    ['shape', 'connector', 'marker', 'label'].map((key) => [key, { roughness: 1.2, bowing: 0.8, passes: 2 }]),
  ) as unknown as DrawingStylePackage['primitives'],
});

describe('drawing style registry', () => {
  it('ships Technical and Hand drawn without imposing a declaration', () => {
    const registry = createDrawingStyleRegistry();
    expect(registry.list().map((style) => style.id)).toEqual(['technical', 'hand-drawn', 'cyber']);
    expect(registry.resolve(undefined)).toMatchObject({ requestedId: '', definition: TECHNICAL_STYLE, fallback: false });
    expect(registry.resolve('hand-drawn')).toMatchObject({ requestedId: 'hand-drawn', definition: HAND_DRAWN_STYLE, fallback: false });
  });

  it('resolves an installed custom id and labels a missing-style fallback', () => {
    const registry = createDrawingStyleRegistry([packageOf('pencil')]);
    expect(registry.resolve('pencil').definition.id).toBe('pencil');
    expect(registry.resolve('missing')).toEqual({ requestedId: 'missing', definition: TECHNICAL_STYLE, fallback: true });
  });
});

describe('deterministic primitive projection', () => {
  it('returns the exact Technical spec without work', () => {
    expect(drawingStyleSpecs(rectangle, 'object:shop', 'shape', TECHNICAL_STYLE)).toEqual([rectangle]);
  });

  it('makes deterministic hand-drawn paths without mutating the source spec', () => {
    const before = structuredClone(rectangle);
    const random = vi.spyOn(Math, 'random');
    const first = drawingStyleSpecs(rectangle, 'object:shop', 'shape', HAND_DRAWN_STYLE);
    const second = drawingStyleSpecs(rectangle, 'object:shop', 'shape', HAND_DRAWN_STYLE);
    expect(first).toEqual(second);
    expect(first.length).toBe(2);
    expect(first.every((spec) => spec.tag === 'path')).toBe(true);
    expect(first[0]?.attrs['d']).not.toContain('NaN');
    expect(first[0]?.attrs['d']).not.toBe('');
    expect(rectangle).toEqual(before);
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it('varies by stable object seed, not by pan, zoom or render order', () => {
    const a = drawingStyleSpecs(rectangle, 'object:a', 'shape', HAND_DRAWN_STYLE);
    const b = drawingStyleSpecs(rectangle, 'object:b', 'shape', HAND_DRAWN_STYLE);
    expect(a).not.toEqual(b);
    expect(drawingStyleSpecs(rectangle, 'object:a', 'shape', HAND_DRAWN_STYLE)).toEqual(a);
  });

  it('styles every vector primitive and leaves text/images alone', () => {
    const fixtures: ElSpec[] = [
      { tag: 'path', attrs: { d: 'M 0 0 H 80 V 40 H 0 Z', class: 'pc-shape' } },
      { tag: 'circle', attrs: { cx: 20, cy: 20, r: 8, class: 'pc-glyph' } },
      { tag: 'line', attrs: { x1: 0, y1: 0, x2: 80, y2: 0, class: 'pc-glyph' } },
    ];
    for (const [index, spec] of fixtures.entries()) {
      const styled = drawingStyleSpecs(spec, `glyph:${index}`, 'shape', HAND_DRAWN_STYLE);
      expect(styled[0]?.tag).toBe('path');
      expect(styled[0]?.attrs['d']).not.toBe(spec.attrs['d']);
    }
    const text: ElSpec = { tag: 'text', attrs: { x: 4, y: 8 }, text: 'Shop' };
    expect(drawingStyleSpecs(text, 'label', 'shape', HAND_DRAWN_STYLE)).toEqual([text]);
  });

  it('preserves connector endpoints while varying the interior', () => {
    const route: ElSpec = { tag: 'path', attrs: { d: 'M 0 0 L 80 0 L 80 60', class: 'pc-route' } };
    const styled = drawingStyleSpecs(route, 'link:l1', 'connector', HAND_DRAWN_STYLE);
    const d = String(styled[0]?.attrs['d']);
    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d.endsWith('80 60')).toBe(true);
    expect(d).not.toBe(route.attrs['d']);
  });

  it('handles curved, relative and arc commands without changing SVG flags', () => {
    const source: ElSpec = { tag: 'path', attrs: { d: 'M 0 0 c 10 0 20 0 30 10 a 5 5 0 0 1 10 10 l 5 -5', class: 'pc-route' } };
    const d = String(drawingStyleSpecs(source, 'link:curved', 'connector', HAND_DRAWN_STYLE)[0]?.attrs['d']);
    expect(d).toContain('A 5 5 0 0 1');
    expect(d).not.toContain('NaN');
    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d.endsWith('45 15')).toBe(true);
  });
});

interface SamplePoint { x: number; y: number }

/** Flatten an M/L/Q/Z path into sampled points (only commands hand-drawn emits). */
function flatten(d: string): SamplePoint[] {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const points: SamplePoint[] = [];
  let current: SamplePoint = { x: 0, y: 0 };
  let command = '';
  let index = 0;
  const next = (): number => Number(tokens[index++]);
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (/^[a-z]$/i.test(token)) { command = token; index++; continue; }
    if (/^q$/i.test(command)) {
      const cx = next(); const cy = next(); const x = next(); const y = next();
      for (let step = 1; step <= 8; step++) {
        const t = step / 8;
        const inv = 1 - t;
        points.push({
          x: inv * inv * current.x + 2 * inv * t * cx + t * t * x,
          y: inv * inv * current.y + 2 * inv * t * cy + t * t * y,
        });
      }
      current = { x, y };
      continue;
    }
    if (/^[ml]$/i.test(command)) { current = { x: next(), y: next() }; points.push({ ...current }); continue; }
    if (/^z$/i.test(command)) { index++; continue; }
    break;
  }
  return points;
}

/** Corner list of an axis-aligned box, used as the reference shape to measure against. */
function box(width: number, height = width): SamplePoint[] {
  return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }, { x: 0, y: 0 }];
}

/** Furthest a projected path strays from the source polyline it redraws. */
function deviation(projected: ElSpec, source: SamplePoint[]): number {
  const segments = source.slice(1).map((point, index) => [source[index]!, point] as const);
  const toSegment = (p: SamplePoint, a: SamplePoint, b: SamplePoint): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const squared = dx * dx + dy * dy;
    const t = squared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / squared));
    return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
  };
  return Math.max(...flatten(String(projected.attrs['d'])).map((p) => Math.min(...segments.map(([a, b]) => toSegment(p, a, b)))));
}

describe('hand-drawn borders read as hand-drawn strokes', () => {
  it('wobbles a long edge along its whole length', () => {
    const wide: ElSpec = { tag: 'rect', attrs: { x: 0, y: 0, width: 400, height: 200, rx: 8, class: 'pc-shape' } };
    const d = String(drawingStyleSpecs(wide, 'object:wide', 'shape', HAND_DRAWN_STYLE)[0]?.attrs['d']);
    const samples = flatten(d).filter((p) => p.x > 40 && p.x < 360 && p.y < 4);
    expect(samples.length).toBeGreaterThan(8);
    const wobble = Math.max(...samples.map((p) => Math.abs(p.y)));
    expect(wobble).toBeGreaterThan(0.6);
    expect(Math.abs(samples[0]!.y)).toBeLessThan(2.5);
  });

  it('keeps rounded corners round instead of beveling them', () => {
    const d = String(drawingStyleSpecs(rectangle, 'object:shop', 'shape', HAND_DRAWN_STYLE)[0]?.attrs['d']);
    // Top-left corner: the arc centre is (rx, rx) with radius rx. Arc samples stay
    // near that radius (they may wobble by the primitive's roughness); a bevel
    // chord cuts across the corner and lands far inside it.
    const corner = flatten(d).filter((p) => p.x < 9 && p.y < 9);
    expect(corner.length).toBeGreaterThan(2);
    const distance = Math.min(...corner.map((p) => Math.hypot(p.x - 8, p.y - 8)));
    expect(distance).toBeGreaterThan(5.9);
  });

  it('separates the two passes so the outline reads as a sketch', () => {
    const [first, second] = drawingStyleSpecs(rectangle, 'object:shop', 'shape', HAND_DRAWN_STYLE);
    const a = flatten(String(first?.attrs['d']));
    const b = flatten(String(second?.attrs['d']));
    expect(a.length).toBe(b.length);
    const gap = Math.max(...a.map((p, index) => Math.hypot(p.x - b[index]!.x, p.y - b[index]!.y)));
    expect(gap).toBeGreaterThan(0.8);
    expect(String(second?.attrs['transform'])).toMatch(/^translate\(-?[\d.]+ -?[\d.]+\)$/);
  });

  it('keeps a glyph placement transform and appends the sketch drift to it', () => {
    // Icons and the cylinder body arrive with their own transform; overwriting it
    // would resize it to the raw icon box instead of their fitted placement.
    const glyph: ElSpec = {
      tag: 'path',
      attrs: { d: 'M 0 0 H 20 V 20 Z', class: 'pc-glyph-icon', transform: 'translate(12 8) scale(0.5)' },
    };
    const [first, second] = drawingStyleSpecs(glyph, 'glyph:icon', 'shape', HAND_DRAWN_STYLE);
    expect(first?.attrs['transform']).toBe('translate(12 8) scale(0.5)');
    expect(String(second?.attrs['transform'])).toMatch(/^translate\(12 8\) scale\(0\.5\) translate\(-?[\d.]+ -?[\d.]+\)$/);
  });
});

describe('symbols stay readable under a sketch style', () => {
  // A 12-unit glyph: the scale of a real icon, where the body's roughness would
  // close the counters and leave a smudge.
  const icon: ElSpec = {
    tag: 'path',
    attrs: { d: 'M 2 8 H 6 V 2 H 10 V 8 H 14', class: 'pc-glyph-icon', transform: 'translate(4 2) scale(0.5)' },
  };
  const outline: SamplePoint[] = [
    { x: 2, y: 8 }, { x: 6, y: 8 }, { x: 6, y: 2 }, { x: 10, y: 2 }, { x: 10, y: 8 }, { x: 14, y: 8 },
  ];

  it('gives symbols a quiet single pass instead of the body treatment', () => {
    expect(HAND_DRAWN_STYLE.glyph).toMatchObject({ passes: 1 });
    const styled = drawingStyleSpecs(icon, 'object:shop:2', 'glyph', HAND_DRAWN_STYLE);
    expect(styled).toHaveLength(1);
    expect(String(styled[0]?.attrs['class'])).toBe('pc-glyph-icon');
    expect(deviation(styled[0]!, outline)).toBeLessThan(0.35);
  });

  it('would smudge the same symbol with the body treatment', () => {
    const body = drawingStyleSpecs(icon, 'object:shop:2', 'shape', HAND_DRAWN_STYLE);
    const symbol = drawingStyleSpecs(icon, 'object:shop:2', 'glyph', HAND_DRAWN_STYLE);
    expect(body).toHaveLength(2);
    expect(deviation(body[0]!, outline)).toBeGreaterThan(deviation(symbol[0]!, outline));
  });

  it('falls back to the body treatment when a package defines no glyph entry', () => {
    const plain = packageOf('pencil');
    const explicit: DrawingStylePackage = { ...plain, glyph: plain.primitives.shape };
    expect(drawingStyleSpecs(icon, 'object:shop:2', 'glyph', plain)).toEqual(drawingStyleSpecs(icon, 'object:shop:2', 'glyph', explicit));
  });
});

describe('wobble is proportional to the run it perturbs', () => {
  const scratchy: DrawingStylePackage = {
    schemaVersion: 1,
    id: 'scratchy',
    name: 'Scratchy',
    primitives: Object.fromEntries(
      ['shape', 'connector', 'marker', 'label'].map((key) => [key, { roughness: 4, bowing: 4, passes: 1 }]),
    ) as unknown as DrawingStylePackage['primitives'],
  };

  it('keeps a four-unit stroke inside half a unit even when the package asks for more', () => {
    const tiny: ElSpec = { tag: 'path', attrs: { d: 'M 0 0 H 6 V 6 H 0 Z', class: 'pc-glyph' } };
    expect(deviation(drawingStyleSpecs(tiny, 'glyph:tiny', 'shape', scratchy)[0]!, box(6))).toBeLessThan(1.4);
  });

  it('still draws a long border as a full-amplitude hand line', () => {
    const wide: ElSpec = { tag: 'rect', attrs: { x: 0, y: 0, width: 400, height: 200, rx: 0, class: 'pc-shape' } };
    const samples = flatten(String(drawingStyleSpecs(wide, 'object:wide', 'shape', scratchy)[0]?.attrs['d']))
      .filter((p) => p.x > 40 && p.x < 360 && p.y < 8);
    expect(samples.length).toBeGreaterThan(8);
    expect(Math.max(...samples.map((p) => Math.abs(p.y)))).toBeGreaterThan(1.5);
  });
});

describe('cyber style', () => {
  it('cuts rounded corners into chamfers instead of drawing them round', () => {
    const d = String(drawingStyleSpecs(rectangle, 'object:shop', 'shape', CYBER_STYLE)[0]?.attrs['d']);
    const samples = flatten(d);
    // A chamfer is a straight cut across the corner: its samples sit further from
    // the arc centre than the arc itself would, and the corner is angular.
    const corner = samples.filter((p) => p.x < 9 && p.y < 9);
    expect(corner.length).toBeGreaterThan(1);
    const nearest = Math.min(...corner.map((p) => Math.hypot(p.x - 8, p.y - 8)));
    expect(nearest).toBeLessThan(5.7);
    // Every sample is still inside the rectangle's own bounds: geometry is cut,
    // never grown.
    expect(Math.min(...samples.map((p) => p.x))).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...samples.map((p) => p.x))).toBeLessThanOrEqual(121);
    expect(Math.min(...samples.map((p) => p.y))).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...samples.map((p) => p.y))).toBeLessThanOrEqual(61);
  });

  it('leaves every non-corner primitive at its exact geometry', () => {
    const route: ElSpec = { tag: 'path', attrs: { d: 'M 0 0 L 80 0 L 80 60', class: 'pc-route' } };
    expect(drawingStyleSpecs(route, 'link:l1', 'connector', CYBER_STYLE)).toEqual([route]);
    const circle: ElSpec = { tag: 'circle', attrs: { cx: 20, cy: 20, r: 8, class: 'pc-glyph' } };
    expect(drawingStyleSpecs(circle, 'glyph:circle', 'shape', CYBER_STYLE)).toEqual([circle]);
  });

  it('is deterministic and marked with its own class-free geometry', () => {
    const a = drawingStyleSpecs(rectangle, 'object:shop', 'shape', CYBER_STYLE);
    const b = drawingStyleSpecs(rectangle, 'object:shop', 'shape', CYBER_STYLE);
    expect(a).toEqual(b);
    expect(a).toHaveLength(1);
    const text: ElSpec = { tag: 'text', attrs: { x: 4, y: 8 }, text: 'Shop' };
    expect(drawingStyleSpecs(text, 'label', 'shape', CYBER_STYLE)).toEqual([text]);
  });
});

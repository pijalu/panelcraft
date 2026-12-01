// SPDX-License-Identifier: GPL-3.0-only
// Drawing-style port: Technical is byte-compatible, other packages are pure,
// deterministic SVG projections of unchanged scene geometry.
import { describe, expect, it, vi } from 'vitest';
import {
  CARTOON_STYLE,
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
  it('ships Technical and Cartoon without imposing a declaration', () => {
    const registry = createDrawingStyleRegistry();
    expect(registry.list().map((style) => style.id)).toEqual(['technical', 'cartoon']);
    expect(registry.resolve(undefined)).toMatchObject({ requestedId: '', definition: TECHNICAL_STYLE, fallback: false });
    expect(registry.resolve('cartoon')).toMatchObject({ requestedId: 'cartoon', definition: CARTOON_STYLE, fallback: false });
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
    const first = drawingStyleSpecs(rectangle, 'object:shop', 'shape', CARTOON_STYLE);
    const second = drawingStyleSpecs(rectangle, 'object:shop', 'shape', CARTOON_STYLE);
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
    const a = drawingStyleSpecs(rectangle, 'object:a', 'shape', CARTOON_STYLE);
    const b = drawingStyleSpecs(rectangle, 'object:b', 'shape', CARTOON_STYLE);
    expect(a).not.toEqual(b);
    expect(drawingStyleSpecs(rectangle, 'object:a', 'shape', CARTOON_STYLE)).toEqual(a);
  });

  it('styles every vector primitive and leaves text/images alone', () => {
    const fixtures: ElSpec[] = [
      { tag: 'path', attrs: { d: 'M 0 0 H 80 V 40 H 0 Z', class: 'pc-shape' } },
      { tag: 'circle', attrs: { cx: 20, cy: 20, r: 8, class: 'pc-glyph' } },
      { tag: 'line', attrs: { x1: 0, y1: 0, x2: 80, y2: 0, class: 'pc-glyph' } },
    ];
    for (const [index, spec] of fixtures.entries()) {
      const styled = drawingStyleSpecs(spec, `glyph:${index}`, 'shape', CARTOON_STYLE);
      expect(styled[0]?.tag).toBe('path');
      expect(styled[0]?.attrs['d']).not.toBe(spec.attrs['d']);
    }
    const text: ElSpec = { tag: 'text', attrs: { x: 4, y: 8 }, text: 'Shop' };
    expect(drawingStyleSpecs(text, 'label', 'shape', CARTOON_STYLE)).toEqual([text]);
  });

  it('preserves connector endpoints while varying the interior', () => {
    const route: ElSpec = { tag: 'path', attrs: { d: 'M 0 0 L 80 0 L 80 60', class: 'pc-route' } };
    const styled = drawingStyleSpecs(route, 'link:l1', 'connector', CARTOON_STYLE);
    const d = String(styled[0]?.attrs['d']);
    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d.endsWith('80 60')).toBe(true);
    expect(d).not.toBe(route.attrs['d']);
  });

  it('handles curved, relative and arc commands without changing SVG flags', () => {
    const source: ElSpec = { tag: 'path', attrs: { d: 'M 0 0 c 10 0 20 0 30 10 a 5 5 0 0 1 10 10 l 5 -5', class: 'pc-route' } };
    const d = String(drawingStyleSpecs(source, 'link:curved', 'connector', CARTOON_STYLE)[0]?.attrs['d']);
    expect(d).toContain('A 5 5 0 0 1');
    expect(d).not.toContain('NaN');
    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d.endsWith('45 15')).toBe(true);
  });
});

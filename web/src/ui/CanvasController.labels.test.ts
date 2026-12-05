// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// A container's icon shares the name's first row (FILE-FORMAT §3.4), so a wrapped
// name loses that icon's width instead of merely starting further right. Before
// this rule the wrap used the whole content width, and a name long enough to fill
// it ran past the boundary it was supposed to live in.

import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { CanvasController, type DiagramObject, type DiagramState } from './CanvasController';
import { CONTENT_PAD, contentBox, headerIconAdvance } from '../engine/render/shapes';
import type { TextMeasurer } from '../engine/render/measure';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 10 px per character, so the arithmetic in this file is readable. */
const tenPx: TextMeasurer = { measure: (t) => ({ w: t.length * 10, h: 16 }) };

let svg: SVGSVGElement;
let ctrl: CanvasController;

beforeEach(() => {
  svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  svg.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(svg);
  ctrl = new CanvasController(svg, { measure: tenPx });
});

afterEach(() => {
  ctrl.destroy();
  svg.remove();
});

/** A 200 px box: the wrap cap (176) is 14 px wider than the name's room (162). */
const W = 200;
const H = 60;
const NAME = 'Checkout Payments Gateway';

const load = (over: Partial<DiagramObject> = {}): DiagramObject => {
  const object: DiagramObject = {
    id: 'c', kind: 'container', x: 0, y: 0, w: W, h: H, name: NAME, size: { w: W, h: H }, ...over,
  };
  const state: DiagramState = { objects: [object], links: [] };
  ctrl.loadState(state);
  return ctrl.snapshot.objects[0]!;
};

/** Where the painted name of `o` starts, and where its room ends. */
const room = (o: DiagramObject): { left: number; right: number } => {
  const box = contentBox({ ...o, name: o.name ?? o.id, labelLines: o.lines });
  return { left: box.label.left, right: box.label.right };
};

const widest = (o: DiagramObject): number =>
  Math.max(...(o.lines ?? []).map((line) => tenPx.measure(line).w));

describe('a container name wraps into the room beside its heading icon', () => {
  it('wraps a heading that would otherwise run past the boundary', () => {
    const o = load({ icon: 'cloud' });
    const { left, right } = room(o);
    // The icon sits on the name's row, so the name starts after it…
    expect(left).toBe(CONTENT_PAD.x + headerIconAdvance(H));
    // …and no wrapped line may be wider than what is left of the box.
    for (const line of o.lines ?? []) {
      expect(left + tenPx.measure(line).w, `"${line}" overflows the container`)
        .toBeLessThanOrEqual(right);
    }
    // "Checkout Payments" is 170 px: it fits the wrap cap (176) but not the room
    // left beside the icon (162), so the name has to break earlier than that.
    expect(tenPx.measure('Checkout Payments').w).toBeGreaterThan(right - left);
    expect(widest(o), 'the name still uses the header, not a narrow column').toBeGreaterThan(0);
    expect(o.lines).toEqual(['Checkout', 'Payments', 'Gateway']);
  });

  it('gives a container without an icon the whole content width', () => {
    const o = load();
    const { left, right } = room(o);
    expect(left).toBe(CONTENT_PAD.x);
    // Nothing shares the row, so "Checkout Payments" (170 px) fits: two lines.
    expect(o.lines).toEqual(['Checkout Payments', 'Gateway']);
    for (const line of o.lines!) {
      expect(left + tenPx.measure(line).w).toBeLessThanOrEqual(right);
    }
  });

  it('leaves a stacked icon out of the name’s width — it costs height instead', () => {
    const o = load({ kind: 'system', icon: 'cloud' });
    // A system's icon has its own band above the label, so the name keeps the
    // whole content width, exactly like a container with no icon.
    expect(o.lines).toEqual(['Checkout Payments', 'Gateway']);
    const { left, right } = room(o);
    expect(left).toBe(CONTENT_PAD.x);
    for (const line of o.lines!) {
      expect(left + tenPx.measure(line).w).toBeLessThanOrEqual(right);
    }
  });
});

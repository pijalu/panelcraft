// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// IR v16 project resources on the canvas: the controller resolves an object's
// icon by its *current* name, so picking a different icon in the properties panel
// swaps the drawn glyph immediately, and a handle that resolves to nothing draws
// the broken-resource placeholder instead of silently disappearing.
//
// This is a regression test: the first implementation copied the payload onto the
// canvas object at load time, so after a pick the object kept drawing the old
// project icon (the code view said `icon queue`, the canvas still showed the
// brand mark).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CanvasController } from './CanvasController';
import { iconResourcesOf } from '../engine/render/resourceResolver';
import { encodeIconSvg } from '../engine/format/iconSvg';
import { parsePDL } from '../engine/format/parser';
import { docToState } from '../workspace/workspace';
import type { Doc } from '../engine/model/types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>';

const SRC = `pcd 1.0
icon brand {
  media "image/svg+xml"
  data "${encodeIconSvg(MARK)}"
}
system shop "Webshop" {
  icon brand
}
system plain "Plain"
shop -> plain
`;

let svg: SVGSVGElement;
let ctrl: CanvasController;

const doc = (): Doc => {
  const parsed = parsePDL(SRC).doc;
  if (parsed === null) throw new Error('fixture must parse');
  return parsed;
};

const glyphs = (id: string): Element[] => {
  const group = svg.querySelector(`g.pc-obj[data-id="${id}"]`);
  return group === null ? [] : [...group.querySelectorAll('.pc-glyph-icon')];
};

beforeEach(() => {
  svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  svg.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(svg);
  ctrl = new CanvasController(svg);
  const d = doc();
  ctrl.loadState(docToState(d));
  ctrl.setIconResources(iconResourcesOf(d));
});

afterEach(() => {
  ctrl.destroy();
  svg.remove();
});

describe('project icons on the canvas', () => {
  it('draws a declared icon as an embedded image', () => {
    const drawn = glyphs('shop');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.tagName.toLowerCase()).toBe('image');
    expect(drawn[0]?.getAttribute('href')).toMatch(/^data:image\/svg\+xml;base64,/);
    // an object without an icon draws none
    expect(glyphs('plain')).toEqual([]);
  });

  it('swaps to a built-in icon when the name changes, and back again', () => {
    ctrl.updateObject('shop', { style: { icon: 'queue' } });
    const builtIn = glyphs('shop');
    expect(builtIn.length).toBeGreaterThan(0);
    for (const g of builtIn) expect(g.tagName.toLowerCase()).toBe('path');

    ctrl.updateObject('shop', { style: { icon: 'brand' } });
    const project = glyphs('shop');
    expect(project).toHaveLength(1);
    expect(project[0]?.tagName.toLowerCase()).toBe('image');
  });

  it('draws a broken placeholder for a name the document does not deliver', () => {
    ctrl.updateObject('shop', { style: { icon: 'ghost' } });
    const group = svg.querySelector('g.pc-obj[data-id="shop"]') as SVGGElement;
    expect(glyphs('shop')).toEqual([]);
    expect(group.querySelector('.pc-glyph-broken-box')).not.toBeNull();
    // the reason reaches assistive tech and the tooltip, not just the drawing
    expect(group.querySelector('title')?.textContent).toContain('cannot be drawn');
    expect(group.getAttribute('aria-label')).toContain('cannot be drawn');
    // and the object keeps its label and geometry
    expect(group.getAttribute('aria-label')).toContain('Webshop');
  });

  it('forgets a payload as soon as the document stops declaring it', () => {
    const d = doc();
    ctrl.setIconResources(iconResourcesOf({ ...d, icons: [] }));
    expect(glyphs('shop')).toEqual([]);
    expect(svg.querySelector('g.pc-obj[data-id="shop"] .pc-glyph-broken-box')).not.toBeNull();
  });

  it('publishing the same payloads again is not a repaint', () => {
    // Loop guard: the shell publishes from a render effect, so a publish that
    // always repainted would re-enter the effect forever (it did — the App tests
    // hung). Equal content must be a no-op; new content must repaint once.
    const seen: string[] = [];
    const counted = new CanvasController(svg, { onState: () => seen.push('state') });
    const d = doc();
    counted.loadState(docToState(d));
    counted.setIconResources(iconResourcesOf(d));
    const first = seen.length;
    counted.setIconResources(iconResourcesOf(d));
    expect(seen.length).toBe(first);
    counted.setIconResources(iconResourcesOf({ ...d, icons: [] }));
    expect(seen.length).toBe(first + 1);
    counted.destroy();
  });
});

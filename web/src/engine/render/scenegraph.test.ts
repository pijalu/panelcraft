// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Scene renderer tests (M2-WP2): layers, stable ids, diff-patch stats,
// re-render count assertions (WP2 acceptance), selection toggling.
import { describe, it, expect, beforeEach } from 'vitest';
import { SceneRenderer, pointsToPath, structuralKey, type Scene } from './scenegraph';
import type { SceneObject } from './shapes';
import { HAND_DRAWN_STYLE, TECHNICAL_STYLE } from './drawingStyle';

const SVG_NS = 'http://www.w3.org/2000/svg';

const obj = (id: string, over: Partial<SceneObject> = {}): SceneObject => ({
  id,
  kind: 'system',
  x: 0,
  y: 0,
  w: 120,
  h: 60,
  name: id,
  ...over,
});

const scene = (objects: SceneObject[], links: Scene['links'] = []): Scene => ({
  objects,
  links,
});

let svg: SVGSVGElement;
let r: SceneRenderer;

beforeEach(() => {
  svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  r = new SceneRenderer(svg);
});

const poly = [{ x: 120, y: 30 }, { x: 200, y: 30 }];

describe('renderer scaffolding', () => {
  it('creates defs + world wrapper + four layers in paint order', () => {
    const classes = [...svg.children].map((c) => c.getAttribute('class'));
    expect(classes).toEqual([null, 'pc-world']); // defs, world
    const world = svg.querySelector('.pc-world') as SVGGElement;
    const worldChildren = [...world.children].map((c) => c.getAttribute('class'));
    expect(worldChildren).toEqual([
      'pc-grid', // hidden by default
      'pc-layer pc-layer-objects',
      // Connections paint above shapes: an arrow is never hidden by a fill.
      'pc-layer pc-layer-links',
      // UX08-WP10: labels paint above objects and routes.
      'pc-layer pc-layer-labels',
      'pc-layer pc-layer-overlay',
    ]);
  });

  it('world transform applies viewport (translate+scale)', () => {
    const world = svg.querySelector('.pc-world') as SVGGElement;
    r.setWorldTransform({ x: 12, y: -4, k: 1.5 });
    expect(world.getAttribute('transform')).toBe('translate(12 -4) scale(1.5)');
  });

  it('grid draws dots, lines or nothing (UX08-WP05)', () => {
    const grid = svg.querySelector('.pc-grid') as SVGRectElement;
    expect(grid.getAttribute('display')).toBe('none');

    r.setGrid('dots');
    expect(grid.getAttribute('display')).toBe('');
    expect(grid.getAttribute('fill')).toBe('url(#pc-grid-pattern-dots)');

    r.setGrid('lines');
    expect(grid.getAttribute('display')).toBe('');
    expect(grid.getAttribute('fill')).toBe('url(#pc-grid-pattern-lines)');

    r.setGrid('off');
    expect(grid.getAttribute('display')).toBe('none');
  });

  it('both grid patterns exist once, whichever type is active', () => {
    r.setGrid('lines');
    expect(svg.querySelectorAll('#pc-grid-pattern-dots').length).toBe(1);
    expect(svg.querySelectorAll('#pc-grid-pattern-lines').length).toBe(1);
    const lines = svg.querySelector('#pc-grid-pattern-lines') as SVGPatternElement;
    expect(lines.getAttribute('width')).toBe(String(8));
    // A non-scaling stroke keeps the line one screen pixel at any zoom.
    const path = lines.querySelector('path');
    expect(path?.getAttribute('vector-effect')).toBe('non-scaling-stroke');
  });

  it('hides the grid when zoomed far out, to avoid a moiré texture', () => {
    const grid = svg.querySelector('.pc-grid') as SVGRectElement;
    r.setGrid('dots');
    r.setWorldTransform({ x: 0, y: 0, k: 0.2 });
    expect(grid.getAttribute('display')).toBe('none');
    // Zooming back in restores it without touching the preference.
    r.setWorldTransform({ x: 0, y: 0, k: 1 });
    expect(grid.getAttribute('display')).toBe('');
  });

  it('creates the shared arrowhead marker def', () => {
    const marker = svg.querySelector('marker#pc-marker-arrow');
    expect(marker).not.toBeNull();
    expect(marker?.getAttribute('orient')).toBe('auto-start-reverse');
  });

  it('clears any pre-existing svg content', () => {
    const other = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
    other.appendChild(document.createElementNS(SVG_NS, 'g'));
    new SceneRenderer(other);
    expect(other.querySelectorAll('g.pc-layer')).toHaveLength(4);
  });
});

describe('diff-patch (re-render count assertions)', () => {
  it('initial render creates all nodes', () => {
    const stats = r.render(scene([obj('a'), obj('b')]));
    expect(stats).toEqual({ created: 2, updated: 0, removed: 0, reordered: false });
    expect(svg.querySelectorAll('g.pc-obj')).toHaveLength(2);
  });

  it('switches drawing style without changing scene geometry or text', () => {
    const initial = scene([obj('a')], [{ id: 'L1', points: poly, label: 'calls' }]);
    r.render(initial);
    const technical = r.elementFor('a')?.querySelector('.pc-shape')?.outerHTML;
    const beforeText = r.elementFor('a')?.textContent;
    r.setDrawingStyle({ requestedId: 'hand-drawn', definition: HAND_DRAWN_STYLE, fallback: false });
    expect(svg.getAttribute('data-drawing-style')).toBe('hand-drawn');
    expect(svg.querySelector('.pc-obj .pc-style-pass')).not.toBeNull();
    expect(svg.querySelector('.pc-link .pc-style-pass')).not.toBeNull();
    expect(svg.querySelector('.pc-link-label-bg')?.tagName.toLowerCase()).toBe('path');
    expect(r.elementFor('a')?.textContent).toBe(beforeText);
    expect(svg.querySelector('.pc-route')?.getAttribute('data-route-geometry')).toBe(pointsToPath(poly));
    r.setDrawingStyle({ requestedId: '', definition: TECHNICAL_STYLE, fallback: false });
    expect(svg.querySelector('.pc-obj .pc-style-pass')).toBeNull();
    expect(r.elementFor('a')?.querySelector('.pc-shape')?.outerHTML).toBe(technical);
  });

  it('keeps an object icon legible: quiet geometry, no re-trace', () => {
    const s = scene([obj('a', { icon: 'server' })]);
    r.render(s);
    const exact = r.elementFor('a')?.querySelector('.pc-glyph-icon')?.getAttribute('d');
    const body = r.elementFor('a')?.querySelector('.pc-shape')?.getAttribute('d');
    r.setDrawingStyle({ requestedId: 'hand-drawn', definition: HAND_DRAWN_STYLE, fallback: false });
    const group = r.elementFor('a');
    const icon = group?.querySelector('.pc-glyph-icon');
    expect(icon).not.toBeNull();
    // The glyph treatment is a single pass: a re-trace at icon scale would double
    // the strokes and make the symbol unreadable. The body's own second pass is
    // still there, so the style keeps its sketch look.
    expect(group?.querySelectorAll('.pc-style-pass.pc-glyph, .pc-style-pass.pc-glyph-icon, .pc-style-pass.pc-glyph-outline')).toHaveLength(0);
    expect(group?.querySelectorAll('.pc-style-pass')).not.toHaveLength(0);
    expect(icon?.getAttribute('d')).not.toBe(exact);
    // The body still gets the sketch treatment, so the style is visible.
    expect(group?.querySelector('.pc-shape')?.getAttribute('d')).not.toBe(body);
    expect(group?.querySelector('.pc-shape.pc-style-pass')).not.toBeNull();
  });

  it('identical re-render touches nothing (0 ops)', () => {
    const s = scene([obj('a'), obj('b')]);
    r.render(s);
    const stats = r.render(scene([obj('a'), obj('b')]));
    expect(stats).toEqual({ created: 0, updated: 0, removed: 0, reordered: false });
  });

  it('move-only change updates transform, keeps the same DOM node', () => {
    r.render(scene([obj('a')]));
    const before = r.elementFor('a');
    const stats = r.render(scene([obj('a', { x: 40, y: 24 })]));
    expect(stats).toEqual({ created: 0, updated: 1, removed: 0, reordered: false });
    const after = r.elementFor('a');
    expect(after).toBe(before); // stable identity (drag path)
    expect(after?.getAttribute('transform')).toBe('translate(40 24)');
  });

  it('structural change rebuilds children in the same <g>', () => {
    r.render(scene([obj('a', { kind: 'system' })]));
    const before = r.elementFor('a');
    r.render(scene([obj('a', { kind: 'datastore' })]));
    const after = r.elementFor('a');
    expect(after).toBe(before);
    expect(after?.getAttribute('class')).toContain('pc-kind-datastore');
    expect(after?.querySelector('path')).not.toBeNull(); // cylinder glyph
  });

  it('renames update the visible label and accessible name on the same node', () => {
    r.render(scene([obj('a', { name: 'System 1' })]));
    const before = r.elementFor('a');
    r.render(scene([obj('a', { name: 'Checkout API' })]));
    expect(r.elementFor('a')).toBe(before);
    expect(before?.getAttribute('aria-label')).toBe('system Checkout API');
    expect(before?.textContent).toContain('Checkout API');
    r.render(scene([obj('a', { name: undefined })]));
    expect(before?.getAttribute('aria-label')).toBe('system a');
  });

  it('removes deleted objects', () => {
    r.render(scene([obj('a'), obj('b')]));
    const stats = r.render(scene([obj('a')]));
    expect(stats.removed).toBe(1);
    expect(r.elementFor('b')).toBeUndefined();
    expect(svg.querySelectorAll('g.pc-obj')).toHaveLength(1);
  });

  it('z-order change re-appends in scene order without recreate', () => {
    r.render(scene([obj('a'), obj('b'), obj('c')]));
    const layer = svg.querySelector('.pc-layer-objects') as SVGGElement;
    const order1 = [...layer.children].map((c) => c.getAttribute('data-id'));
    expect(order1).toEqual(['a', 'b', 'c']);
    const stats = r.render(scene([obj('c'), obj('a'), obj('b')]));
    expect(stats.reordered).toBe(true);
    expect(stats.created).toBe(0);
    const order2 = [...layer.children].map((c) => c.getAttribute('data-id'));
    expect(order2).toEqual(['c', 'a', 'b']);
  });

  it('sorts explicit z while keeping links in their upper layer', () => {
    r.render(scene([
      obj('auto'), obj('front', { z: 2 }), obj('back', { z: -1 }), obj('tied', { z: 2 }),
    ], [{ id: 'L1', points: poly }]));
    const order = [...svg.querySelectorAll('.pc-layer-objects .pc-obj')].map((el) => el.getAttribute('data-id'));
    expect(order).toEqual(['back', 'auto', 'front', 'tied']);
    const layers = [...svg.querySelector('.pc-world')!.children].map((el) => el.getAttribute('class'));
    // A connection is information, a box fill is background: links paint above.
    expect(layers.indexOf('pc-layer pc-layer-objects')).toBeLessThan(layers.indexOf('pc-layer pc-layer-links'));
  });

  it('equal scene after move reports no reorder', () => {
    r.render(scene([obj('a'), obj('b')]));
    const stats = r.render(scene([obj('b', { x: 10 }), obj('a')]));
    expect(stats.reordered).toBe(true); // order changed b,a
    const stats2 = r.render(scene([obj('b', { x: 10 }), obj('a')]));
    expect(stats2.reordered).toBe(false);
    expect(stats2.created + stats2.updated + stats2.removed).toBe(0);
  });
});

describe('links', () => {
  const poly = [
    { x: 120, y: 30 },
    { x: 200, y: 30 },
  ];

  it('creates path with d + arrow marker + optional label', () => {
    r.render(scene([obj('a')], [{ id: 'l1', points: poly, label: 'uses' }]));
    const path = svg.querySelector('.pc-route');
    expect(path?.getAttribute('d')).toBe('M 120 30 L 200 30');
    expect(path?.getAttribute('marker-end')).toBe('url(#pc-marker-arrow)');
    const label = svg.querySelector('.pc-link-label');
    expect(label?.textContent).toBe('uses');
    // label box centred on the longest-segment midpoint
    const box = svg.querySelector('.pc-link-label-bg');
    const centre = Number(box?.getAttribute('x')) + Number(box?.getAttribute('width')) / 2;
    expect(centre).toBe(160);
  });

  it('route change updates d in place (same node)', () => {
    r.render(scene([], [{ id: 'l1', points: poly }]));
    const before = svg.querySelector('g.pc-link');
    const stats = r.render(
      scene([], [{ id: 'l1', points: [{ x: 120, y: 30 }, { x: 200, y: 80 }] }]),
    );
    expect(stats.updated).toBe(1);
    expect(svg.querySelector('g.pc-link')).toBe(before);
    expect(svg.querySelector('.pc-route')?.getAttribute('d')).toBe('M 120 30 L 200 80');
  });

  it('renders curved routes and updates when only the route mode changes', () => {
    r.render(scene([], [{ id: 'l1', points: poly }]));
    const before = svg.querySelector('g.pc-link');
    const stats = r.render(scene([], [{ id: 'l1', points: poly, route: 'curved' }]));
    expect(stats.updated).toBe(1);
    expect(svg.querySelector('g.pc-link')).toBe(before);
    expect(svg.querySelector('.pc-route')?.getAttribute('d')).toContain(' C ');
    expect(svg.querySelector('.pc-route')?.getAttribute('d')).not.toContain(' L ');
  });

  it('adds a label to a label-less link rebuilds the node', () => {
    r.render(scene([], [{ id: 'l1', points: poly }]));
    expect(svg.querySelector('.pc-link-label')).toBeNull();
    const stats = r.render(scene([], [{ id: 'l1', points: poly, label: 'x' }]));
    expect(stats.updated).toBe(1);
    expect(svg.querySelector('.pc-link-label')?.textContent).toBe('x');
  });

  it('paints labels in their own layer above objects (UX08-WP10)', () => {
    r.render(scene([obj('a')], [{ id: 'l1', points: poly, label: 'uses' }]));
    const layers = [...svg.querySelectorAll('g.pc-layer')].map((l) => l.getAttribute('class'));
    const labels = layers.findIndex((c) => c?.includes('pc-layer-labels'));
    const objects = layers.findIndex((c) => c?.includes('pc-layer-objects'));
    expect(labels).toBeGreaterThan(objects);
    const label = svg.querySelector('.pc-link-label');
    expect(label?.closest('g.pc-layer-labels')).not.toBeNull();
    // The route itself stays below the objects it must not cover.
    expect(svg.querySelector('.pc-route')?.closest('g.pc-layer-links')).not.toBeNull();
  });

  it('keeps the full label text for assistive tech even when wrapped', () => {
    const long = 'Subscribes to order events and republishes fulfilment updates';
    r.render(scene([], [{ id: 'l1', points: poly, label: long }]));
    const label = svg.querySelector('.pc-link-label');
    // Wrapped into tspans, but the accessible/export text stays complete.
    const tspans = [...label!.querySelectorAll('tspan')].map((t) => t.textContent);
    expect(tspans.length).toBeGreaterThan(1);
    // Full text stays available to assistive tech and export…
    expect(label?.getAttribute('aria-label')).toBe(long);
    // …and no word is dropped by the wrap.
    expect(tspans.join(' ')).toBe(long);
  });

  it('gives every label a backing box so it stays readable over objects', () => {
    r.render(scene([], [{ id: 'l1', points: poly, label: 'uses' }]));
    const bg = svg.querySelector('.pc-link-label-bg');
    expect(bg).not.toBeNull();
    expect(Number(bg?.getAttribute('width'))).toBeGreaterThan(0);
    expect(Number(bg?.getAttribute('height'))).toBeGreaterThan(0);
  });

  it('keeps the full label text on the route for hover', () => {
    const long = 'Subscribes to order events and republishes fulfilment updates';
    r.render(scene([], [{ id: 'l1', points: poly, label: long }]));
    // The label group floats above objects and is pointer-transparent (CSS), so
    // the route carries the untruncated text for hover.
    expect(svg.querySelector('g.pc-link path.pc-route title')?.textContent).toContain(long);
    // An unlabelled route still names itself rather than showing nothing.
    r.render(scene([], [{ id: 'l2', points: poly }]));
    expect(svg.querySelector('g.pc-link path.pc-route title')?.textContent).toContain('l2');
  });

  it('dashed flag toggles class without rebuild', () => {
    r.render(scene([], [{ id: 'l1', points: poly }]));
    const before = svg.querySelector('g.pc-link');
    r.render(scene([], [{ id: 'l1', points: poly, dashed: true }]));
    expect(svg.querySelector('g.pc-link')).toBe(before);
    expect(before?.classList.contains('pc-dashed')).toBe(true);
    r.render(scene([], [{ id: 'l1', points: poly }]));
    expect(before?.classList.contains('pc-dashed')).toBe(false);
  });

  it('removes deleted links', () => {
    r.render(scene([], [{ id: 'l1', points: poly }]));
    const stats = r.render(scene([]));
    expect(stats.removed).toBe(1);
    expect(svg.querySelectorAll('g.pc-link')).toHaveLength(0);
  });
});

describe('selection (FR-C4 visual)', () => {
  it('setSelection toggles pc-selected only on listed ids (links too)', () => {
    r.render(scene([obj('a'), obj('b')], [{ id: 'l1', points: poly }]));
    r.setSelection(['a'], ['l1']);
    expect(r.elementFor('a')?.classList.contains('pc-selected')).toBe(true);
    expect(r.elementFor('b')?.classList.contains('pc-selected')).toBe(false);
    expect(svg.querySelector('g.pc-link')?.classList.contains('pc-link-selected')).toBe(true);
    r.setSelection([], []);
    expect(r.elementFor('a')?.classList.contains('pc-selected')).toBe(false);
    expect(svg.querySelector('g.pc-link')?.classList.contains('pc-link-selected')).toBe(false);
  });

  it('selection survives structural rebuilds', () => {
    r.render(scene([obj('a')]));
    r.setSelection(['a']);
    r.render(scene([obj('a', { kind: 'note' })]));
    // structural rebuild preserves the <g> and selection state must persist
    expect(r.elementFor('a')?.classList.contains('pc-selected')).toBe(true);
  });

  it('setFade toggles pc-faded on objects + links and survives re-renders (M6 FR-V1)', () => {
    r.render(scene([obj('a'), obj('b')], [{ id: 'l1', points: poly }]));
    r.setFade(['a'], ['l1']);
    expect(r.elementFor('a')?.classList.contains('pc-faded')).toBe(true);
    expect(r.elementFor('b')?.classList.contains('pc-faded')).toBe(false);
    expect(svg.querySelector('g.pc-link')?.classList.contains('pc-faded')).toBe(true);
    // fade state survives a patch pass (rebuild resets class attributes)
    r.render(scene([obj('a', { name: 'renamed' }), obj('b')], [{ id: 'l1', points: poly }]));
    expect(r.elementFor('a')?.classList.contains('pc-faded')).toBe(true);
    // clearing works
    r.setFade([], []);
    expect(r.elementFor('a')?.classList.contains('pc-faded')).toBe(false);
    // new elements created while faded get the class applied on render
    r.setFade(['new'], []);
    r.render(scene([obj('a'), obj('new')]));
    expect(r.elementFor('new')?.classList.contains('pc-faded')).toBe(true);
  });
});

describe('resource decode failures', () => {
  const resource = {
    kind: 'project' as const,
    handle: 'shot',
    mediaType: 'image/png',
    dataUri: 'data:image/png;base64,iVBORw0KGgo=',
    width: 8,
    height: 4,
    identity: 'asset:shot:image/png:abc12345',
  };

  const failImage = (id: string): void => {
    const image = r.elementFor(id)?.querySelector('image.pc-glyph-project');
    expect(image).not.toBeNull();
    image?.dispatchEvent(new Event('error'));
  };

  it('swaps an image the browser cannot decode for the shared placeholder', () => {
    r.render(scene([obj('a', { icon: 'shot', iconResource: resource })]));
    expect(r.elementFor('a')?.querySelector('image.pc-glyph-project')).not.toBeNull();

    // The header passed the resolver, the decoder still refused the pixels: the
    // object must not keep the browser's own broken-image glyph, which says
    // nothing and looks different from every other unreadable resource.
    failImage('a');
    const group = r.elementFor('a');
    expect(group?.querySelector('image.pc-glyph-project')).toBeNull();
    expect(group?.querySelector('.pc-glyph-broken-box')).not.toBeNull();
    expect(group?.querySelector('.pc-glyph-broken-mark')?.textContent).toBe('?');
    expect(group?.querySelector('title')?.textContent).toContain('could not be decoded');
    expect(group?.getAttribute('aria-label')).toContain('could not be decoded');
    // label and geometry survive the substitution
    expect(group?.querySelector('.pc-label')?.textContent).toBe('a');
  });

  it('keeps the failure across re-renders and forgets it for new bytes', () => {
    r.render(scene([obj('a', { icon: 'shot', iconResource: resource })]));
    failImage('a');
    // A later render of the same payload stays broken: retrying on every frame
    // would repaint a doomed image forever.
    r.render(scene([obj('a', { icon: 'shot', iconResource: resource })]));
    expect(r.elementFor('a')?.querySelector('.pc-glyph-broken-box')).not.toBeNull();
    // Repaired bytes carry a new identity, so the object draws again.
    r.render(scene([obj('a', { icon: 'shot', iconResource: { ...resource, identity: 'asset:shot:image/png:def67890' } })]));
    expect(r.elementFor('a')?.querySelector('image.pc-glyph-project')).not.toBeNull();
    expect(r.elementFor('a')?.querySelector('.pc-glyph-broken-box')).toBeNull();
  });

  it('leaves an object without a resource untouched by a failing neighbour', () => {
    r.render(scene([obj('a', { icon: 'shot', iconResource: resource }), obj('b')]));
    failImage('a');
    expect(r.elementFor('b')?.querySelector('.pc-label')?.textContent).toBe('b');
    expect(r.elementFor('b')?.querySelector('.pc-glyph-broken-box')).toBeNull();
  });
});

describe('pointsToPath + structuralKey', () => {
  it('pointsToPath renders M/L commands', () => {
    expect(pointsToPath([])).toBe('');
    expect(pointsToPath([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe('M 1 2 L 3 4');
  });

  it('structuralKey ignores position, includes kind/size/name/dashed', () => {
    const base = obj('a');
    expect(structuralKey(base)).toBe(structuralKey(obj('a', { x: 9, y: 9 })));
    expect(structuralKey(base)).not.toBe(structuralKey(obj('a', { w: 121 })));
    expect(structuralKey(base)).not.toBe(structuralKey(obj('a', { name: 'z' })));
    expect(structuralKey(base)).not.toBe(structuralKey(obj('a', { dashed: true })));
  });
});

describe('boundary captions', () => {
  const boundary = (over: Partial<SceneObject> = {}): SceneObject =>
    obj('g1', { kind: 'group', name: 'Payment', w: 480, h: 160, ...over });

  it('paints the name in the label layer, above the objects it holds', () => {
    r.render(scene([boundary(), obj('a', { x: 80, y: 80 })]));
    expect(r.elementFor('g1')?.querySelector('.pc-label-title')).toBeNull();
    const caption = svg.querySelector('.pc-caption') as SVGGElement;
    expect(caption.getAttribute('data-caption-for')).toBe('g1');
    expect(caption.getAttribute('aria-hidden')).toBe('true');
    expect(caption.textContent).toBe('Payment');
    // Label layer is painted after the object layer, so a member cannot cover it.
    expect(caption.closest('.pc-layer-labels')).not.toBeNull();
    expect(caption.getAttribute('transform')).toBe('translate(0 0)');
    expect(caption.querySelector('.pc-label')?.getAttribute('class')).toBe('pc-label pc-label-title');
  });

  it('follows the boundary when it moves and drops it when it stops being one', () => {
    r.render(scene([boundary()]));
    r.render(scene([boundary({ x: 40, y: 60 })]));
    expect(svg.querySelector('.pc-caption')?.getAttribute('transform')).toBe('translate(40 60)');
    r.render(scene([boundary({ kind: 'system' })]));
    expect(svg.querySelector('.pc-caption')).toBeNull();
  });

  it('fades with its boundary so the caption never outlives the focus', () => {
    r.render(scene([boundary()]));
    r.setFade(['g1'], []);
    expect(svg.querySelector('.pc-caption')?.classList.contains('pc-faded')).toBe(true);
    r.setFade([], []);
    expect(svg.querySelector('.pc-caption')?.classList.contains('pc-faded')).toBe(false);
  });
});

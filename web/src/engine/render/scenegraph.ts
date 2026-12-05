// SPDX-License-Identifier: GPL-3.0-only
// Scene graph → SVG renderer (M2-WP2): layers (links/objects/overlay),
// diff-patch updates, stable id→DOM map. DOM writes go through this module
// only; the canvas controller holds scene state and calls render() per frame.
//
// Diff contract (perf, N1):
// - unchanged object (same kind/w/h/name/dashed) → touch nothing
// - move-only change (x/y) → update the group's transform attribute (drag path)
// - structural change → rebuild the group's children in place (same <g> node:
//   stable identity for hit-testing, rebuild cost bounded by glyph size)
// - links: path d + label repositioned in place
// - removals/order changes → remove nodes / re-append in z order

import {
  captionGlyphs, iconProblemText, iconStructuralKey, shapeGlyphs, type ElSpec, type SceneObject,
} from './shapes';
import { decodeFailure } from './resourceResolver';
import type { Polyline, RouteMode } from './router';
import type { Point, Rect } from './viewport';
import { routeToPath } from './routePath';
import {
  LABEL_LINE_HEIGHT, LABEL_PAD_Y, layoutLinkLabels, type LabelPlacement,
} from './labelLayout';
import { stubMeasurer, type TextMeasurer } from './measure';
import { GRID_SIZE } from './snap';
import type { GridType } from './grid';
import { stackObjects } from './stacking';
import {
  drawingStyleSpecs,
  TECHNICAL_STYLE,
  type DrawingStyleKind,
  type ResolvedDrawingStyle,
} from './drawingStyle';

/**
 * Below this zoom an 8 px grid cell is under 4 screen pixels — the pattern
 * turns into an even texture (moiré) that competes with the shapes, so it is
 * dropped. The preference is untouched: zooming back in restores the grid.
 */
export const MIN_GRID_ZOOM = 0.5;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Marker geometry per shape, in a 10×10 viewBox (F-12). */
const MARKER_GLYPHS: Record<Exclude<MarkerShape, 'none'>, { tag: string; attrs: Record<string, string> }> = {
  arrow: { tag: 'path', attrs: { d: 'M 0 0 L 10 5 L 0 10 z' } },
  open: { tag: 'path', attrs: { d: 'M 0 0 L 10 5 L 0 10', fill: 'none', 'stroke-width': '1.6' } },
  diamond: { tag: 'path', attrs: { d: 'M 0 5 L 5 0 L 10 5 L 5 10 z' } },
  circle: { tag: 'circle', attrs: { cx: '5', cy: '5', r: '4' } },
  square: { tag: 'rect', attrs: { x: '1.5', y: '1.5', width: '7', height: '7' } },
};

/** Arrow marker shapes (F-12); `none` draws no marker. */
export type MarkerShape = 'arrow' | 'open' | 'diamond' | 'circle' | 'square' | 'none';

export const MARKER_SHAPES: readonly MarkerShape[] = ['arrow', 'open', 'diamond', 'circle', 'square', 'none'];

export interface SceneLink {
  id: string;
  points: Polyline;
  /** Direction of travel at each end (curved routes): drives the end handles so
   *  the arrowhead points into the entity rather than along its edge. */
  ends?: { start: Point; end: Point };
  label?: string;
  dashed?: boolean;
  /** Arrow type — drives the per-type colour hint (F-12). */
  type?: string;
  head?: MarkerShape;
  tail?: MarkerShape;
  /** Line texture (F-12). */
  line?: 'solid' | 'dashed' | 'dotted';
  /** Stroke width in document units (F-12). */
  width?: number;
  /** Geometry mode; absent preserves orthogonal routing. */
  route?: RouteMode;
  /**
   * Route problems the reader must know about: an authored bend that no valid
   * route can honour, or a residual crossing no candidate could clear. Exposed
   * on the element (tooltip + assistive description), never silent.
   */
  warnings?: string[];
}

export interface Scene {
  objects: SceneObject[];
  links: SceneLink[];
}

export interface PatchStats {
  created: number;
  updated: number;
  removed: number;
  reordered: boolean;
}

interface ObjEntry {
  el: SVGGElement;
  obj: SceneObject;
}

interface LinkEntry {
  el: SVGGElement;
  path: SVGPathElement;
  pass?: SVGPathElement;
  title: SVGTitleElement;
  link: SceneLink;
}

/**
 * UX08-WP10: a link label is its own paint unit in a layer above the objects,
 * so a fallback placement can never be buried under a shape. `bg` is the box
 * the layout scored — the same rect is painted.
 */
interface LabelEntry {
  g: SVGGElement;
  bg: SVGElement;
  bgPass?: SVGElement;
  text: SVGTextElement;
  leader: SVGLineElement;
}

/**
 * A boundary's caption, painted in the label layer above objects and links.
 * `key` covers everything the caption text and placement depend on, so an
 * unchanged boundary costs one string compare per frame.
 */
interface CaptionEntry {
  g: SVGGElement;
  key: string;
}

/**
 * Accessible name of an object. A broken icon is part of the description, not a
 * silent omission: the reader learns that the picture is missing and why, while
 * the label and geometry stay exactly as authored.
 */
function ariaLabelOf(o: SceneObject): string {
  const base = `${o.kind.replace(/_/g, ' ')} ${o.name ?? o.id}`;
  const problem = iconProblemText(o);
  return problem === '' ? base : `${base}, ${problem}`;
}

export function structuralKey(o: SceneObject): string {
  const style = o.style;
  const styleKey = style ? `${style.fill ?? ''}/${style.stroke ?? ''}/${style.text ?? ''}` : '';
  return [
    o.kind, o.w, o.h, o.name ?? '', o.dashed ? 1 : 0,
    o.labelLines?.join('\u0001') ?? '', styleKey, o.ghost ? 'ghost' : '',
    // the drawn icon is part of the shape: changing it must rebuild the node
    iconStructuralKey(o),
  ].join('|');
}

function structuralKeyLink(l: SceneLink): string {
  return l.label === undefined ? 'nolabel' : 'label';
}

/**
 * `url(#…)` for a marker shape; `none` removes the marker attribute. The prefix
 * keeps two live scene graphs in one document from sharing an id: a preview card
 * and the editor must never resolve each other's marker definitions.
 */
function markerRef(shape: MarkerShape, idPrefix: string): string {
  return shape === 'none' ? 'none' : `url(#${idPrefix}pc-marker-${shape})`;
}

/** Everything `updateLink` writes besides the polyline (F-12 visual model). */
function visualKey(l: SceneLink): string {
  return [l.head ?? 'arrow', l.tail ?? 'none', l.line ?? (l.dashed ? 'dashed' : 'solid'), l.width ?? '', l.type ?? '', l.route ?? 'orthogonal', (l.warnings ?? []).join('\u0001')].join('|');
}

function polylineKey(points: Polyline): string {
  return points.map((p) => `${p.x},${p.y}`).join(' ');
}

/**
 * What a boundary caption depends on: where it is pinned, the words it shows, and
 * the icon a container puts in front of them — a repaint that ignored the icon
 * would leave the old glyph heading a renamed or re-iconed container.
 */
function captionKey(o: SceneObject): string {
  return [
    o.x, o.y, o.name ?? o.id, o.w,
    (o.labelLines ?? []).join('\u0000'),
    iconStructuralKey(o),
  ].join('|');
}

export class SceneRenderer {
  private svg: SVGSVGElement;
  private objectsLayer: SVGGElement;
  private linksLayer: SVGGElement;
  private labelsLayer: SVGGElement;
  private overlayLayer: SVGGElement;
  /** World wrapper — carries the viewport transform (canvas ⇄ screen). */
  private worldEl: SVGGElement;
  private gridRect: SVGRectElement;
  private gridType: GridType = 'off';
  private zoom = 1;
  private objEntries = new Map<string, ObjEntry>();
  private linkEntries = new Map<string, LinkEntry>();
  /** Object id order as of last render — detects z-order changes. */
  private lastOrder = '';
  /** Selection survives rebuilds: reapplied after each patch. */
  private selectedIds = new Set<string>();
  private selectedLinkIds = new Set<string>();
  private labelPlacements: ReturnType<typeof layoutLinkLabels> = new Map();
  private labelEntries = new Map<string, LabelEntry>();
  /** Boundary captions by object id (painted above the members). */
  private captionEntries = new Map<string, CaptionEntry>();
  private measure: TextMeasurer = stubMeasurer;
  /** Per-instance `defs` id prefix (`''` for the editor's canvas). */
  private readonly idPrefix: string;
  private drawingStyle: ResolvedDrawingStyle = {
    requestedId: '', definition: TECHNICAL_STYLE, fallback: false,
  };
  private scene: Scene = { objects: [], links: [] };
  /**
   * Resource identities the browser accepted from the header but could not
   * decode. Kept here (not in the document model) because it is a fact about the
   * running browser, not about the file: the same bytes may draw on one machine
   * and fail on another, and the file must never be rewritten to say so.
   */
  private readonly undecodable = new Set<string>();

  constructor(svg: SVGSVGElement, options: { measure?: TextMeasurer; idPrefix?: string } = {}) {
    this.svg = svg;
    // Labels wrap on measured text, not a character count (UX08-WP10).
    this.measure = options.measure ?? stubMeasurer;
    // Read-only previews share the document with the editor (Goal 4): a prefix
    // makes their `defs` ids unique instead of relying on separate documents.
    this.idPrefix = options.idPrefix ?? '';
    this.svg.textContent = '';
    this.svg.appendChild(this.makeDefs());
    this.worldEl = this.el('g') as SVGGElement;
    this.worldEl.setAttribute('class', 'pc-world');
    this.svg.appendChild(this.worldEl);
    this.gridRect = this.makeGrid();
    // Objects first, links above them: a connection must never be hidden
    // behind a shape — the arrow is information, the box fill is background.
    this.objectsLayer = this.makeLayer('pc-layer-objects');
    this.linksLayer = this.makeLayer('pc-layer-links');
    // UX08-WP10: labels sit above both objects and routes.
    this.labelsLayer = this.makeLayer('pc-layer-labels');
    this.overlayLayer = this.makeLayer('pc-layer-overlay');
  }

  /** Resolve and paint a document style without changing the scene model. */
  setDrawingStyle(style: ResolvedDrawingStyle): void {
    if (this.drawingStyle.requestedId === style.requestedId &&
      this.drawingStyle.definition === style.definition && this.drawingStyle.fallback === style.fallback) return;
    this.drawingStyle = style;
    if (style.requestedId) this.svg.setAttribute('data-drawing-style', style.requestedId);
    else this.svg.removeAttribute('data-drawing-style');
    if (style.fallback) this.svg.setAttribute('data-drawing-fallback', 'true');
    else this.svg.removeAttribute('data-drawing-fallback');
    this.rebuildMarkerDefs();
    this.objEntries.clear();
    this.linkEntries.clear();
    this.labelEntries.clear();
    this.objectsLayer.replaceChildren();
    this.linksLayer.replaceChildren();
    this.labelsLayer.replaceChildren();
    this.lastOrder = '';
    this.render(this.scene);
  }

  private styledSpecs(spec: ElSpec, seed: string, kind: DrawingStyleKind): ElSpec[] {
    return drawingStyleSpecs(spec, seed, kind, this.drawingStyle.definition);
  }

  /**
   * One object's specs arrive as a single list — its body, then its built-in
   * glyph marks and icon — so the kind is read from the class the spec already
   * carries. Bodies keep the shape treatment; symbols take the glyph treatment,
   * which is the quiet one (see drawingStyle.ts).
   */
  private static specKind(spec: ElSpec): DrawingStyleKind {
    return String(spec.attrs.class ?? '').includes('pc-glyph') ? 'glyph' : 'shape';
  }

  /** Overlay layer (guides, rubber band, halos) — painted by the controller. */
  get overlay(): SVGGElement {
    return this.overlayLayer;
  }

  /** Painted label bounds in the same world coordinates as editing handles. */
  linkLabelRect(linkId: string): Rect | undefined {
    return this.labelPlacements.get(linkId)?.rect;
  }

  /** Apply the viewport transform to the world wrapper (WP1 wiring). */
  setWorldTransform(t: { x: number; y: number; k: number }): void {
    this.worldEl.setAttribute('transform', `translate(${t.x} ${t.y}) scale(${t.k})`);
    this.zoom = t.k;
    this.paintGrid();
  }

  /** Grid toggle (FR-C2, UX08-WP05). The grid lives in world space, so it pans/zooms. */
  setGrid(type: GridType): void {
    this.gridType = type;
    this.paintGrid();
  }

  private makeGrid(): SVGRectElement {
    const defs = this.svg.querySelector('defs') as SVGDefsElement;
    defs.appendChild(this.makeDotPattern());
    defs.appendChild(this.makeLinePattern());
    const rect = this.el('rect') as SVGRectElement;
    rect.setAttribute('class', 'pc-grid');
    rect.setAttribute('x', '-100000');
    rect.setAttribute('y', '-100000');
    rect.setAttribute('width', '200000');
    rect.setAttribute('height', '200000');
    rect.setAttribute('pointer-events', 'none');
    rect.setAttribute('display', 'none');
    this.worldEl.appendChild(rect);
    return rect;
  }

  /** Dots: one faint dot per GRID_SIZE cell. */
  private makeDotPattern(): SVGPatternElement {
    const pattern = this.el('pattern') as SVGPatternElement;
    pattern.setAttribute('id', `${this.idPrefix}pc-grid-pattern-dots`);
    pattern.setAttribute('width', String(GRID_SIZE));
    pattern.setAttribute('height', String(GRID_SIZE));
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    const dot = this.el('circle') as SVGCircleElement;
    dot.setAttribute('cx', '0.5');
    dot.setAttribute('cy', '0.5');
    dot.setAttribute('r', '0.5');
    dot.setAttribute('class', 'pc-grid-dot');
    pattern.appendChild(dot);
    return pattern;
  }

  /**
   * Lines: the top and left cell edges. `non-scaling-stroke` keeps the line a
   * single screen pixel, so zooming out thins the grid instead of thickening it
   * into a solid tint.
   */
  private makeLinePattern(): SVGPatternElement {
    const pattern = this.el('pattern') as SVGPatternElement;
    pattern.setAttribute('id', `${this.idPrefix}pc-grid-pattern-lines`);
    pattern.setAttribute('width', String(GRID_SIZE));
    pattern.setAttribute('height', String(GRID_SIZE));
    pattern.setAttribute('patternUnits', 'userSpaceOnUse');
    const path = this.el('path') as SVGPathElement;
    path.setAttribute('d', `M ${GRID_SIZE} 0 H 0 V ${GRID_SIZE}`);
    path.setAttribute('class', 'pc-grid-line');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke-width', '1');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    pattern.appendChild(path);
    return pattern;
  }

  /**
   * One place decides whether the grid is painted: off, or too far zoomed out
   * (where a 8 px grid degenerates into an even texture — moiré that competes
   * with the shapes, so it is dropped by zoom rather than by contrast).
   */
  private paintGrid(): void {
    const paint = this.gridType !== 'off' && this.zoom >= MIN_GRID_ZOOM;
    this.gridRect.setAttribute('display', paint ? '' : 'none');
    if (!paint) return;
    this.gridRect.setAttribute('fill', `url(#${this.idPrefix}pc-grid-pattern-${this.gridType})`);
  }

  private makeLayer(name: string): SVGGElement {
    const g = this.el('g') as SVGGElement;
    g.setAttribute('class', `pc-layer ${name}`);
    this.worldEl.appendChild(g);
    return g;
  }

  /** One marker per head/tail shape (F-12), coloured by `context-stroke`. */
  private makeDefs(): SVGDefsElement {
    const defs = this.el('defs') as SVGDefsElement;
    for (const shape of ['arrow', 'open', 'diamond', 'circle', 'square'] as const) {
      defs.appendChild(this.makeMarker(shape));
    }
    return defs;
  }

  private makeMarker(shape: Exclude<MarkerShape, 'none'>): SVGMarkerElement {
    const marker = this.el('marker') as SVGMarkerElement;
    marker.setAttribute('id', `${this.idPrefix}pc-marker-${shape}`);
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', shape === 'circle' || shape === 'diamond' || shape === 'square' ? '5' : '9');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '7');
    marker.setAttribute('markerHeight', '7');
    marker.setAttribute('orient', 'auto-start-reverse');
    const base = MARKER_GLYPHS[shape];
    const spec: ElSpec = { tag: base.tag as ElSpec['tag'], attrs: { ...base.attrs, class: 'pc-arrow' } };
    for (const glyph of this.styledSpecs(spec, `marker:${shape}`, 'marker')) {
      this.applySpec(marker, glyph);
    }
    return marker;
  }

  private rebuildMarkerDefs(): void {
    const defs = this.svg.querySelector('defs');
    if (!defs) return;
    for (const marker of [...defs.querySelectorAll(`marker[id^="${this.idPrefix}pc-marker-"]`)]) marker.remove();
    for (const shape of ['arrow', 'open', 'diamond', 'circle', 'square'] as const) defs.appendChild(this.makeMarker(shape));
  }

  private el(tag: string): Element {
    return document.createElementNS(SVG_NS, tag);
  }

  private applySpec(el: Element, spec: ElSpec): Element {
    const node = this.el(spec.tag);
    for (const [k, v] of Object.entries(spec.attrs)) node.setAttribute(k, String(v));
    if (spec.text !== undefined) node.textContent = spec.text;
    el.appendChild(node);
    return node;
  }

  private buildObject(obj: SceneObject): SVGGElement {
    const g = this.el('g') as SVGGElement;
    g.setAttribute('class', `pc-obj pc-kind-${obj.kind}`);
    // F-07: object `dashed` (style block on disk) must be visible, not just
    // round-tripped — the properties checkbox and the file used to disagree
    // with the drawing.
    g.classList.toggle('pc-dashed', obj.dashed === true);
    g.classList.toggle('pc-ghost', obj.ghost === true);
    g.setAttribute('data-id', obj.id);
    // F-22: scene nodes are reachable by assistive tech and keyboard navigation
    g.setAttribute('role', 'button');
    g.setAttribute('tabindex', '-1');
    g.setAttribute('aria-label', ariaLabelOf(obj));
    this.applyStyleOverrides(g, obj);
    for (const [index, spec] of shapeGlyphs(obj).entries()) {
      for (const styled of this.styledSpecs(spec, `object:${obj.id}:${index}`, SceneRenderer.specKind(spec))) this.applySpec(g, styled);
    }
    this.watchResourceImages(g);
    return g;
  }

  /**
   * F-11 style overrides: fill/stroke/text are exposed as CSS custom properties
   * on the object group, so the theme tokens stay the default and a per-object
   * override simply wins (no inline attributes to fight the stylesheet).
   */
  private applyStyleOverrides(g: SVGGElement, obj: SceneObject): void {
    const style = obj.style;
    if (!style) {
      g.style.removeProperty('--pc-shape-fill');
      g.style.removeProperty('--pc-shape-stroke');
      g.style.removeProperty('--pc-label-fill');
      return;
    }
    if (style.fill) g.style.setProperty('--pc-shape-fill', style.fill);
    else g.style.removeProperty('--pc-shape-fill');
    if (style.stroke) g.style.setProperty('--pc-shape-stroke', style.stroke);
    else g.style.removeProperty('--pc-shape-stroke');
    if (style.text) g.style.setProperty('--pc-label-fill', style.text);
    else g.style.removeProperty('--pc-label-fill');
  }

  private positionObject(g: SVGGElement, obj: SceneObject): void {
    g.setAttribute('transform', `translate(${obj.x} ${obj.y})`);
  }

  private buildLink(link: SceneLink): LinkEntry {
    const g = this.el('g') as SVGGElement;
    g.setAttribute('class', 'pc-link');
    g.setAttribute('data-id', link.id);
    const path = this.el('path') as SVGPathElement;
    path.setAttribute('class', 'pc-route');
    // UX08-WP10: the label group is pointer-transparent so clicks reach the
    // objects underneath, so the route carries the full text for hover instead.
    const title = this.el('title') as SVGTitleElement;
    path.appendChild(title);
    g.appendChild(path);
    this.linksLayer.appendChild(g);
    const entry: LinkEntry = { el: g, path, link, title };
    this.updateLink(entry, link);
    return entry;
  }

  private paintPath(path: SVGPathElement, spec: ElSpec, title?: SVGTitleElement): void {
    for (const attr of path.getAttributeNames()) path.removeAttribute(attr);
    for (const [key, value] of Object.entries(spec.attrs)) path.setAttribute(key, String(value));
    path.replaceChildren(...(title ? [title] : []));
  }

  private paintRoute(entry: LinkEntry, link: SceneLink): void {
    const warnings = link.warnings ?? [];
    const attrs: ElSpec['attrs'] = {
      class: 'pc-route',
      'marker-end': markerRef(link.head ?? 'arrow', this.idPrefix),
      'marker-start': markerRef(link.tail ?? 'none', this.idPrefix),
      d: pointsToPath(link.points, link.route, link.ends),
    };
    if (link.width !== undefined) attrs['stroke-width'] = String(link.width);
    if (warnings.length > 0) attrs['data-route-warning'] = String(warnings.length);
    const specs = this.styledSpecs({ tag: 'path', attrs }, `link:${link.id}`, 'connector');
    this.paintPath(entry.path, specs[0]!, entry.title);
    if (!specs[1]) {
      entry.pass?.remove();
      entry.pass = undefined;
      return;
    }
    if (!entry.pass) {
      entry.pass = this.el('path') as SVGPathElement;
      entry.el.appendChild(entry.pass);
    }
    this.paintPath(entry.pass, specs[1]);
  }

  private updateLink(entry: LinkEntry, link: SceneLink): void {
    entry.link = link;
    const line = link.line ?? (link.dashed === true ? 'dashed' : 'solid');
    entry.el.classList.toggle('pc-dashed', line === 'dashed');
    entry.el.classList.toggle('pc-dotted', line === 'dotted');
    // F-12: per-type colour hint (unknown types fall back to the base token)
    entry.el.setAttribute('data-link-type', link.type ?? '');
    this.paintRoute(entry, link);
    const label = link.label ? `${link.label} (${link.id})` : link.id;
    const warnings = link.warnings ?? [];
    // A route that could not be drawn as authored says so where the reader is
    // already looking: the connector itself.
    entry.el.classList.toggle('pc-link-warning', warnings.length > 0);
    if (warnings.length > 0) {
      entry.el.setAttribute('data-route-warning', warnings.join(' '));
      entry.el.setAttribute('aria-description', warnings.join(' '));
    } else {
      entry.el.removeAttribute('data-route-warning');
      entry.el.removeAttribute('aria-description');
    }
    entry.title.textContent = warnings.length > 0 ? `${label} — ${warnings.join(' ')}` : label;
  }

  // ---- UX08-WP10 link labels ---------------------------------------------

  /** Create or update the label paint unit for one link. */
  private syncLabel(link: SceneLink, placement: LabelPlacement): LabelEntry {
    let entry = this.labelEntries.get(link.id);
    if (!entry) {
      const g = this.el('g') as SVGGElement;
      g.setAttribute('class', 'pc-link-label-group');
      g.setAttribute('data-id', link.id);
      const leader = this.el('line') as SVGLineElement;
      leader.setAttribute('class', 'pc-link-leader');
      const bg = this.el('rect') as SVGRectElement;
      bg.setAttribute('class', 'pc-link-label-bg');
      bg.setAttribute('rx', '3');
      const text = this.el('text') as SVGTextElement;
      text.setAttribute('class', 'pc-link-label');
      g.appendChild(leader);
      g.appendChild(bg);
      g.appendChild(text);
      this.labelsLayer.appendChild(g);
      entry = { g, bg, text, leader };
      this.labelEntries.set(link.id, entry);
    }
    const { rect } = placement;
    const background: ElSpec = {
      tag: 'rect',
      attrs: { x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: 3, class: 'pc-link-label-bg' },
    };
    const backgrounds = this.styledSpecs(background, `label:${link.id}`, 'label');
    entry.bg = this.paintLabelSpec(entry, entry.bg, backgrounds[0]!, false);
    if (backgrounds[1]) entry.bgPass = this.paintLabelSpec(entry, entry.bgPass, backgrounds[1], true);
    else {
      entry.bgPass?.remove();
      entry.bgPass = undefined;
    }
    // The full text always reaches assistive tech and exports, even when the
    // painted form is wrapped.
    entry.text.setAttribute('aria-label', placement.text);
    const centreX = rect.x + rect.w / 2;
    const firstBaseline = rect.y + LABEL_PAD_Y + LABEL_LINE_HEIGHT - 3;
    const lines = placement.lines.map((line, i) => {
      const tspan = this.el('tspan') as SVGTSpanElement;
      tspan.setAttribute('x', String(centreX));
      tspan.setAttribute('y', String(firstBaseline + i * LABEL_LINE_HEIGHT));
      tspan.textContent = line;
      return tspan;
    });
    entry.text.replaceChildren(...lines);
    // A leader appears only when the label was pushed far enough from its route
    // that ownership would otherwise be ambiguous.
    entry.leader.setAttribute('display', placement.leader ? 'inline' : 'none');
    if (placement.leader) {
      const x = Math.max(rect.x, Math.min(placement.anchor.x, rect.x + rect.w));
      const y = Math.max(rect.y, Math.min(placement.anchor.y, rect.y + rect.h));
      entry.leader.setAttribute('x1', String(x));
      entry.leader.setAttribute('y1', String(y));
      entry.leader.setAttribute('x2', String(placement.anchor.x));
      entry.leader.setAttribute('y2', String(placement.anchor.y));
    }
    entry.g.classList.toggle('pc-faded', this.fadedLinks.has(link.id));
    entry.g.classList.toggle('pc-link-selected', this.selectedLinkIds.has(link.id));
    return entry;
  }

  private paintLabelSpec(entry: LabelEntry, current: SVGElement | undefined, spec: ElSpec, pass: boolean): SVGElement {
    let node = current;
    if (!node || node.tagName.toLowerCase() !== spec.tag) {
      const replacement = this.el(spec.tag) as SVGElement;
      if (node) node.replaceWith(replacement);
      else entry.g.insertBefore(replacement, entry.text);
      node = replacement;
    }
    for (const attr of node.getAttributeNames()) node.removeAttribute(attr);
    for (const [key, value] of Object.entries(spec.attrs)) node.setAttribute(key, String(value));
    if (pass) node.setAttribute('pointer-events', 'none');
    return node;
  }

  /** Drop label units for links that no longer carry a label. */
  private pruneLabels(keep: Set<string>): void {
    for (const [id, entry] of this.labelEntries) {
      if (keep.has(id)) continue;
      entry.g.remove();
      this.labelEntries.delete(id);
    }
  }

  /**
   * Diff-patch the scene. Returns operation counts for perf/test assertions.
   */
  render(scene: Scene): PatchStats {
    this.scene = scene;
    this.labelPlacements = layoutLinkLabels(scene, { measure: this.measure });
    const stats: PatchStats = { created: 0, updated: 0, removed: 0, reordered: false };
    const objects = stackObjects(scene.objects).map((o) => this.effectiveObject(o));
    this.patchObjects(objects, stats);
    this.patchCaptions(objects);
    this.patchLinks(scene.links, stats);
    const labelled = new Set<string>();
    for (const link of scene.links) {
      const placement = this.labelPlacements.get(link.id);
      if (!placement) continue;
      this.syncLabel(link, placement);
      labelled.add(link.id);
    }
    this.pruneLabels(labelled);
    this.applyFade(); // rebuilds reset classes — fade state must survive patches
    return stats;
  }

  /** Create node for a new object (render pass). */
  private createObject(obj: SceneObject, stats: PatchStats): void {
    const g = this.buildObject(obj);
    this.positionObject(g, obj);
    this.objectsLayer.appendChild(g);
    this.objEntries.set(obj.id, { el: g, obj });
    stats.created++;
  }

  /** Rebuild children of an existing <g> (structural change, same node). */
  private rebuildObject(prev: ObjEntry, obj: SceneObject, stats: PatchStats): void {
    const g = prev.el;
    g.textContent = '';
    g.setAttribute('class', `pc-obj pc-kind-${obj.kind}`);
    g.classList.toggle('pc-dashed', obj.dashed === true);
    g.classList.toggle('pc-ghost', obj.ghost === true);
    g.setAttribute('aria-label', ariaLabelOf(obj));
    this.applyStyleOverrides(g, obj);
    for (const [index, spec] of shapeGlyphs(obj).entries()) {
      for (const styled of this.styledSpecs(spec, `object:${obj.id}:${index}`, SceneRenderer.specKind(spec))) this.applySpec(g, styled);
    }
    this.watchResourceImages(g);
    this.positionObject(g, obj);
    this.objEntries.set(obj.id, { el: g, obj });
    stats.updated++;
  }

  /** Move-only update: transform attr swap (drag fast path). */
  private moveObject(prev: ObjEntry, obj: SceneObject, stats: PatchStats): void {
    const prevKey = `translate(${prev.obj.x} ${prev.obj.y})`;
    if (prevKey === `translate(${obj.x} ${obj.y})`) return;
    this.positionObject(prev.el, obj);
    this.objEntries.set(obj.id, { el: prev.el, obj });
    stats.updated++;
  }

  /**
   * The object as it must be drawn right now: a project resource whose bytes
   * this browser failed to decode is presented exactly like a broken
   * declaration, so one placeholder covers every "this picture is not here"
   * cause. Everything downstream — glyphs, accessible name, structural key —
   * reads the one field, which is what keeps the three surfaces in agreement.
   */
  private effectiveObject(obj: SceneObject): SceneObject {
    const res = obj.iconResource;
    if (res?.kind !== 'project' || !this.undecodable.has(res.identity)) return obj;
    return { ...obj, iconResource: decodeFailure(res) };
  }

  /**
   * Watch the embedded images of one object: an `error` event means the bytes
   * passed the header checks and the decoder still refused them. Record the
   * identity and repaint, which replaces the image with the shared placeholder.
   */
  private watchResourceImages(g: SVGGElement): void {
    for (const img of g.querySelectorAll('image[data-resource-identity]')) {
      const identity = img.getAttribute('data-resource-identity') ?? '';
      if (identity === '' || this.undecodable.has(identity)) continue;
      img.addEventListener('error', () => {
        if (this.undecodable.has(identity)) return;
        this.undecodable.add(identity);
        this.render(this.scene);
      });
    }
  }

  private patchObjects(objects: SceneObject[], stats: PatchStats): void {
    const nextIds = new Set(objects.map((o) => o.id));
    for (const [id, entry] of this.objEntries) {
      if (!nextIds.has(id)) {
        entry.el.remove();
        this.objEntries.delete(id);
        stats.removed++;
      }
    }
    const nextOrder = objects.map((o) => o.id).join('\u0000');
    const prevOrder = this.lastOrder;
    for (const obj of objects) {
      const prev = this.objEntries.get(obj.id);
      if (!prev) this.createObject(obj, stats);
      else if (structuralKey(prev.obj) !== structuralKey(obj)) this.rebuildObject(prev, obj, stats);
      else this.moveObject(prev, obj, stats);
    }
    if (prevOrder !== '' && nextOrder !== prevOrder) {
      for (const obj of objects) {
        const entry = this.objEntries.get(obj.id);
        if (entry) this.objectsLayer.appendChild(entry.el);
      }
      stats.reordered = true;
    }
    this.lastOrder = nextOrder;
    // structural rebuilds reset the class attribute → reapply selection state
    if (stats.updated > 0 || stats.created > 0) this.applySelection();
  }

  /**
   * Boundary captions. They live in the label layer because a boundary sits
   * behind its members: drawn inside the boundary group, a member placed hard
   * against the top-left corner would cover the boundary's own name. The caption
   * is `aria-hidden` — the object group already carries the accessible name, and
   * repeating it would announce every boundary twice.
   */
  private patchCaptions(objects: SceneObject[]): void {
    const keep = new Set<string>();
    for (const obj of objects) {
      const specs = captionGlyphs(obj);
      if (specs.length === 0) continue;
      keep.add(obj.id);
      const key = captionKey(obj);
      const prev = this.captionEntries.get(obj.id);
      if (prev !== undefined && prev.key === key) continue;
      prev?.g.remove();
      const g = this.el('g') as SVGGElement;
      g.setAttribute('class', 'pc-caption');
      g.setAttribute('data-caption-for', obj.id);
      g.setAttribute('aria-hidden', 'true');
      for (const [index, spec] of specs.entries()) {
        for (const styled of this.styledSpecs(spec, `caption:${obj.id}:${index}`, 'label')) this.applySpec(g, styled);
      }
      this.applyStyleOverrides(g, obj);
      g.setAttribute('transform', `translate(${obj.x} ${obj.y})`);
      this.labelsLayer.appendChild(g);
      this.captionEntries.set(obj.id, { g, key });
    }
    for (const [id, entry] of this.captionEntries) {
      if (keep.has(id)) continue;
      entry.g.remove();
      this.captionEntries.delete(id);
    }
  }

  private patchLinks(links: SceneLink[], stats: PatchStats): void {
    const nextIds = new Set(links.map((l) => l.id));
    for (const [id, entry] of this.linkEntries) {
      if (!nextIds.has(id)) {
        entry.el.remove();
        this.linkEntries.delete(id);
        stats.removed++;
      }
    }
    for (const link of links) {
      const prev = this.linkEntries.get(link.id);
      if (!prev) {
        this.linkEntries.set(link.id, this.buildLink(link));
        stats.created++;
        continue;
      }
      if (structuralKeyLink(prev.link) !== structuralKeyLink(link)) {
        // label presence/dashed changed → rebuild node
        prev.el.remove();
        this.linkEntries.set(link.id, this.buildLink(link));
        stats.updated++;
        continue;
      }
      if (
        polylineKey(prev.link.points) !== polylineKey(link.points) ||
        prev.link.dashed !== link.dashed ||
        visualKey(prev.link) !== visualKey(link)
      ) {
        this.updateLink(prev, link);
        stats.updated++;
      }
    }
  }

  /** Toggle selection classes by object/link id (FR-C4 visual). */
  setSelection(ids: string[], linkIds: string[] = []): void {
    this.selectedIds = new Set(ids);
    this.selectedLinkIds = new Set(linkIds);
    this.applySelection();
  }

  // ---- M6 fade (FR-V1): render-layer opacity via the pc-faded class --------

  private fadedObjects = new Set<string>();
  private fadedLinks = new Set<string>();

  /**
   * Set faded ids and apply classes. Called by the controller; re-applied on
   * every render() so structural rebuilds (which reset the class attribute)
   * cannot lose the fade state.
   */
  setFade(objects: Iterable<string>, links: Iterable<string>): void {
    this.fadedObjects = new Set(objects);
    this.fadedLinks = new Set(links);
    this.applyFade();
  }

  private applyFade(): void {
    for (const [id, entry] of this.objEntries) {
      entry.el.classList.toggle('pc-faded', this.fadedObjects.has(id));
    }
    for (const [id, entry] of this.linkEntries) {
      entry.el.classList.toggle('pc-faded', this.fadedLinks.has(id));
    }
    // UX08-WP10: a faded/selected link takes its label with it, so the label
    // never contradicts the route's state.
    for (const [id, entry] of this.labelEntries) {
      entry.g.classList.toggle('pc-faded', this.fadedLinks.has(id));
    }
    for (const [id, entry] of this.captionEntries) {
      entry.g.classList.toggle('pc-faded', this.fadedObjects.has(id));
    }
  }

  private applySelection(): void {
    for (const [id, entry] of this.objEntries) {
      entry.el.classList.toggle('pc-selected', this.selectedIds.has(id));
    }
    for (const [id, entry] of this.linkEntries) {
      entry.el.classList.toggle('pc-link-selected', this.selectedLinkIds.has(id));
    }
    for (const [id, entry] of this.labelEntries) {
      entry.g.classList.toggle('pc-link-selected', this.selectedLinkIds.has(id));
    }
  }

  /** Stable DOM node for an object id (hit-testing/identity, tests). */
  elementFor(id: string): SVGGElement | undefined {
    return this.objEntries.get(id)?.el;
  }
}

/** Polyline → SVG path d string. */
export function pointsToPath(
  points: Polyline,
  mode: RouteMode = 'orthogonal',
  ends?: { start: Point; end: Point },
): string {
  return routeToPath(points, mode, ends);
}

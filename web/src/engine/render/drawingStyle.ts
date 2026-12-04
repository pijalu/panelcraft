// SPDX-License-Identifier: GPL-3.0-only
// Declarative drawing styles: deterministic SVG projections of scene geometry.
// The scene, routes and text layout stay authoritative; only paint geometry is
// transformed. Technical is deliberately an exact no-op.

import type { ElSpec } from './shapes';

export type DrawingStylePrimitive = 'shape' | 'connector' | 'marker' | 'label';

/**
 * Everything the renderer can project, including the `glyph` kind that carries
 * icons and built-in shape marks. `glyph` is deliberately not part of the
 * required primitive record: it is optional on the package, and a style that
 * does not define it keeps the shape treatment for symbols.
 */
export type DrawingStyleKind = DrawingStylePrimitive | 'glyph';

export interface DrawingStylePrimitiveSpec {
  roughness: number;
  bowing: number;
  passes: 1 | 2;
}

/**
 * How a style treats the corners of a rectangle. `round` follows the shape's own
 * radius; `chamfer` cuts a straight 45° corner instead — the angular cut a neon,
 * circuit-board look is built from. Uploaded packages cannot choose this: schema 1
 * is geometry-only (see docs/DRAWING-STYLES.md), so it stays a built-in decision.
 */
export type DrawingStyleCorners = 'round' | 'chamfer';

export interface DrawingStylePackage {
  schemaVersion: 1;
  id: string;
  name: string;
  description?: string;
  corners?: DrawingStyleCorners;
  primitives: Record<DrawingStylePrimitive, DrawingStylePrimitiveSpec>;
  /** Optional treatment for icons and built-in glyph marks (defaults to `shape`). */
  glyph?: DrawingStylePrimitiveSpec;
}

export interface ResolvedDrawingStyle {
  requestedId: string;
  definition: DrawingStylePackage;
  fallback: boolean;
}

export interface DrawingStyleRegistry {
  list(): readonly DrawingStylePackage[];
  resolve(id: string | undefined): ResolvedDrawingStyle;
}

const primitive = (roughness: number, bowing: number, passes: 1 | 2): DrawingStylePrimitiveSpec => ({
  roughness, bowing, passes,
});

export const TECHNICAL_STYLE: DrawingStylePackage = {
  schemaVersion: 1,
  id: 'technical',
  name: 'Technical',
  description: 'Precise geometry with a single clean stroke.',
  primitives: {
    shape: primitive(0, 0, 1),
    connector: primitive(0, 0, 1),
    marker: primitive(0, 0, 1),
    label: primitive(0, 0, 1),
  },
};

export const HAND_DRAWN_STYLE: DrawingStylePackage = {
  schemaVersion: 1,
  id: 'hand-drawn',
  name: 'Hand drawn',
  description: 'A restrained, deterministic hand-drawn treatment.',
  // Units are document units of variation (see docs/DRAWING-STYLES.md), so these
  // values are what the eye measures: about one pixel of wobble per unit at 100%.
  primitives: {
    shape: primitive(3.2, 2.4, 2),
    connector: primitive(2.2, 2, 2),
    marker: primitive(0.6, 0.4, 1),
    label: primitive(1, 0.7, 1),
  },
  // Icons and built-in marks get their own, much quieter treatment: a single
  // pass with a slight bow. A symbol drawn at 16 units cannot carry the body's
  // 3.2 units of roughness — the wobble closes its counters and it stops being
  // readable, which defeats the point of drawing the icon at all.
  glyph: primitive(0.6, 0.5, 1),
};

export const CYBER_STYLE: DrawingStylePackage = {
  schemaVersion: 1,
  id: 'cyber',
  name: 'Cyber',
  description: 'Neon strokes and chamfered corners over a terminal palette.',
  // Geometry only: straight edges stay exact, only the corners are cut. The neon
  // stroke, glow and dashes live in the stylesheet, keyed on the style id, so the
  // same treatment reaches canvas, presentation, SVG and PNG without any asset.
  corners: 'chamfer',
  primitives: {
    shape: primitive(0, 0, 1),
    connector: primitive(0, 0, 1),
    marker: primitive(0, 0, 1),
    label: primitive(0, 0, 1),
  },
};

/** Built-ins cannot be replaced by an uploaded package with the same id. */
export function createDrawingStyleRegistry(custom: readonly DrawingStylePackage[] = []): DrawingStyleRegistry {
  const styles = new Map<string, DrawingStylePackage>([
    [TECHNICAL_STYLE.id, TECHNICAL_STYLE],
    [HAND_DRAWN_STYLE.id, HAND_DRAWN_STYLE],
    [CYBER_STYLE.id, CYBER_STYLE],
  ]);
  for (const style of custom) if (!styles.has(style.id)) styles.set(style.id, style);
  return {
    list: () => [...styles.values()],
    resolve(id) {
      const requestedId = id ?? '';
      const definition = styles.get(requestedId);
      if (definition) return { requestedId, definition, fallback: false };
      return { requestedId, definition: TECHNICAL_STYLE, fallback: requestedId !== '' };
    },
  };
}

/** Stable 32-bit seed; render order, viewport and wall-clock time never enter it. */
function hashSeed(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Mulberry32-style local PRNG. No global or Math.random state is consulted. */
function randomSource(seed: string): () => number {
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

interface Point { x: number; y: number }

const number = (value: number): string => String(Number(value.toFixed(3)));
const point = (prefix: string, p: Point): string => `${prefix} ${number(p.x)} ${number(p.y)}`;
const numeric = (value: string | number | undefined, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

function jitter(p: Point, random: () => number, amount: number): Point {
  return { x: p.x + (random() * 2 - 1) * amount, y: p.y + (random() * 2 - 1) * amount };
}

/** Longest stretch of straight line between two wobbles, in document units. */
const WOBBLE_STEP = 22;

/** Largest share of a run's own length that its wobble may consume. */
const AMPLITUDE_SHARE = 0.12;

/**
 * Sketch amplitude capped by the length of the run it perturbs. A package's
 * roughness is a document-unit value and reads correctly on a 400-unit border,
 * but the same 3.2 units is a fifth of an icon stroke: the bends collide, the
 * counters close and the symbol turns into a smudge at 16 px. Capping it by the
 * run keeps long edges at their full wobble and lets short strokes stay
 * readable, without either the style author or the renderer special-casing
 * icons.
 */
function amplitude(amount: number, run: number): number {
  return Math.min(amount, Math.abs(run) * AMPLITUDE_SHARE);
}

/** One shallow quadratic between two points, bowed along the segment normal. */
function bendOne(a: Point, b: Point, random: () => number, spec: DrawingStylePrimitiveSpec): string {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const amount = spec.bowing * Math.min(1, length / 40);
  const offset = (random() * 2 - 1) * amount;
  const control = {
    x: (a.x + b.x) / 2 + (length === 0 ? 0 : -(b.y - a.y) / length) * offset,
    y: (a.y + b.y) / 2 + (length === 0 ? 0 : (b.x - a.x) / length) * offset,
  };
  return `Q ${number(control.x)} ${number(control.y)} ${number(b.x)} ${number(b.y)}`;
}

/**
 * A straight run becomes a chain of bowed pieces, so a long border wobbles along
 * its whole length instead of drifting once in the middle. Endpoints stay put:
 * corners and arrow tips remain where the scene put them.
 */
function bentSegment(a: Point, b: Point, random: () => number, spec: DrawingStylePrimitiveSpec): string {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.min(24, Math.round(length / WOBBLE_STEP)));
  const output: string[] = [];
  let previous = a;
  for (let step = 1; step <= steps; step++) {
    const t = step / steps;
    const next = step === steps
      ? b
      : jitter({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, random, amplitude(spec.roughness * 0.35, length / steps));
    output.push(bendOne(previous, next, random, spec));
    previous = next;
  }
  return output.join(' ');
}

interface Corner { cx: number; cy: number; from: number; to: number }

/**
 * Chamfered rectangle: every rounded corner becomes one straight 45° cut of the
 * same size. Nothing is added outside the shape's own bounds, so hit testing, the
 * selection box and the layout keep describing the rectangle they always did.
 */
function chamferedRect(x: number, y: number, w: number, h: number, cut: number): Point[] {
  const c = Math.min(cut, w / 2, h / 2);
  return [
    { x: x + c, y },
    { x: x + w - c, y },
    { x: x + w, y: y + c },
    { x: x + w, y: y + h - c },
    { x: x + w - c, y: y + h },
    { x: x + c, y: y + h },
    { x, y: y + h - c },
    { x, y: y + c },
    { x: x + c, y },
  ];
}

/** Sample a quarter arc so a rounded corner stays round, not a bevel. */
function arcPoints(corner: Corner, radius: number): Point[] {
  const steps = Math.max(3, Math.min(12, Math.ceil(radius / 2)));
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = corner.from + ((corner.to - corner.from) * index) / steps;
    return { x: corner.cx + Math.cos(angle) * radius, y: corner.cy + Math.sin(angle) * radius };
  });
}

function roundedRect(spec: ElSpec, corners: DrawingStyleCorners = 'round'): Point[] {
  const x = numeric(spec.attrs.x);
  const y = numeric(spec.attrs.y);
  const w = Math.max(0, numeric(spec.attrs.width));
  const h = Math.max(0, numeric(spec.attrs.height));
  const r = Math.max(0, Math.min(numeric(spec.attrs.rx), w / 2, h / 2));
  if (r === 0) return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }];
  if (corners === 'chamfer') return chamferedRect(x, y, w, h, r);
  const half = Math.PI / 2;
  const arcs: Corner[] = [
    { cx: x + r, cy: y + r, from: Math.PI, to: Math.PI + half },
    { cx: x + w - r, cy: y + r, from: -half, to: 0 },
    { cx: x + w - r, cy: y + h - r, from: 0, to: half },
    { cx: x + r, cy: y + h - r, from: half, to: Math.PI },
  ];
  // Close on the first arc sample: the four corners already cover both runs of
  // each edge, so the loop needs no extra segment (a leftover corner point used
  // to cut diagonally across the shape).
  return [...arcs.flatMap((arc) => arcPoints(arc, r)), { x, y: y + r }];
}

function circlePoints(spec: ElSpec): Point[] {
  const cx = numeric(spec.attrs.cx);
  const cy = numeric(spec.attrs.cy);
  const r = Math.max(0, numeric(spec.attrs.r));
  return Array.from({ length: 17 }, (_, index) => {
    const angle = (index / 16) * Math.PI * 2;
    return { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
  });
}

function linePoints(spec: ElSpec): Point[] {
  return [
    { x: numeric(spec.attrs.x1), y: numeric(spec.attrs.y1) },
    { x: numeric(spec.attrs.x2), y: numeric(spec.attrs.y2) },
  ];
}

/** Shortest edge meeting a vertex: a wobble may not exceed its own share of it. */
function runAround(points: Point[], index: number): number {
  const current = points[index]!;
  const runs = [points[index - 1], points[index + 1]]
    .filter((neighbour): neighbour is Point => neighbour !== undefined)
    .map((neighbour) => Math.hypot(neighbour.x - current.x, neighbour.y - current.y));
  return runs.length === 0 ? 0 : Math.min(...runs);
}

function polygonPath(points: Point[], random: () => number, spec: DrawingStylePrimitiveSpec): string {
  if (points.length === 0) return '';
  const first = jitter(points[0]!, random, amplitude(spec.roughness * 0.5, runAround(points, 0)));
  const output = [point('M', first)];
  let previous = first;
  for (const [offset, original] of points.slice(1).entries()) {
    const next = jitter(original, random, amplitude(spec.roughness * 0.5, runAround(points, offset + 1)));
    output.push(bentSegment(previous, next, random, spec));
    previous = next;
  }
  return output.join(' ');
}

const ARITY: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7 };

function readPoint(tokens: string[], index: number, current: Point, relative: boolean): Point {
  const x = numeric(tokens[index]);
  const y = numeric(tokens[index + 1]);
  return relative ? { x: current.x + x, y: current.y + y } : { x, y };
}

function isFinalSegment(tokens: string[], index: number, arity: number): boolean {
  return tokens.slice(index + arity).every((token) => token.toLowerCase() === 'z');
}

interface PathState {
  tokens: string[];
  index: number;
  command: string;
  current: Point;
  start: Point;
  sourceCurrent: Point;
  sourceStart: Point;
  first: boolean;
}

function lineSegment(state: PathState, lower: string, relative: boolean, final: boolean, random: () => number, spec: DrawingStylePrimitiveSpec): string {
  const value = numeric(state.tokens[state.index]);
  const base = state.sourceCurrent;
  const next = lower === 'h'
    ? { x: relative ? base.x + value : value, y: base.y }
    : { x: base.x, y: relative ? base.y + value : value };
  const from = state.current;
  state.sourceCurrent = next;
  state.current = final ? next : jitter(next, random, amplitude(spec.roughness * 0.5, Math.hypot(next.x - base.x, next.y - base.y)));
  state.index++;
  return bentSegment(from, state.current, random, spec);
}

function arcSegment(state: PathState, relative: boolean, final: boolean, random: () => number, spec: DrawingStylePrimitiveSpec): string {
  const index = state.index;
  const end = readPoint(state.tokens, index + 5, state.sourceCurrent, relative);
  const chord = Math.hypot(end.x - state.current.x, end.y - state.current.y);
  const next = final ? end : jitter(end, random, amplitude(spec.roughness * 0.5, chord));
  state.sourceCurrent = end;
  state.current = next;
  state.index += 7;
  return `A ${state.tokens[index]} ${state.tokens[index + 1]} ${state.tokens[index + 2]} ${state.tokens[index + 3]} ${state.tokens[index + 4]} ${number(next.x)} ${number(next.y)}`;
}

function movedPoints(points: Point[], lower: string, state: PathState, final: boolean, random: () => number, spec: DrawingStylePrimitiveSpec): Point[] {
  // A curve is perturbed as a whole: its own chord is the run the wobble has to
  // fit into, so a tiny control polygon stays a tiny, readable curve.
  const end = points[points.length - 1]!;
  const chord = Math.hypot(end.x - state.current.x, end.y - state.current.y);
  return points.map((p, index) => {
    if ((state.first && lower === 'm') || (final && index === points.length - 1)) return p;
    return jitter(p, random, amplitude(spec.roughness * (index === points.length - 1 ? 0.45 : 0.7), chord));
  });
}

function pointSegment(state: PathState, lower: string, arity: number, relative: boolean, final: boolean, random: () => number, spec: DrawingStylePrimitiveSpec): string {
  const points: Point[] = [];
  for (let offset = 0; offset < arity; offset += 2) points.push(readPoint(state.tokens, state.index + offset, state.sourceCurrent, relative));
  const from = state.current;
  const moved = movedPoints(points, lower, state, final, random, spec);
  state.index += arity;
  state.sourceCurrent = points[points.length - 1]!;
  state.current = final ? points[points.length - 1]! : moved[moved.length - 1]!;
  if (lower === 'm') {
    state.start = moved[0]!;
    state.sourceStart = points[0]!;
    state.command = relative ? 'l' : 'L';
    return point('M', moved[0]!);
  }
  if (lower === 'l' || lower === 't') return bentSegment(from, moved[0]!, random, spec);
  return `${lower.toUpperCase()} ${moved.map((p) => `${number(p.x)} ${number(p.y)}`).join(' ')}`;
}

function sketchSegment(state: PathState, random: () => number, spec: DrawingStylePrimitiveSpec, connector: boolean): string | null {
  if (/^[a-z]$/i.test(state.tokens[state.index]!)) state.command = state.tokens[state.index++]!;
  const lower = state.command.toLowerCase();
  if (lower === 'z') {
    state.current = state.start;
    state.sourceCurrent = state.sourceStart;
    state.command = '';
    return 'Z';
  }
  const arity = ARITY[lower];
  if (arity === undefined || state.index + arity > state.tokens.length) return null;
  const relative = state.command === lower;
  const final = connector && isFinalSegment(state.tokens, state.index, arity);
  if (lower === 'h' || lower === 'v') return lineSegment(state, lower, relative, final, random, spec);
  if (lower === 'a') return arcSegment(state, relative, final, random, spec);
  return pointSegment(state, lower, arity, relative, final, random, spec);
}

/** Normalize one path while jittering coordinates, never arc flags or radii. */
function sketchPath(d: string, random: () => number, spec: DrawingStylePrimitiveSpec, connector: boolean): string {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  if (tokens.length === 0) return d;
  const state: PathState = {
    tokens, index: 0, command: '', current: { x: 0, y: 0 }, start: { x: 0, y: 0 },
    sourceCurrent: { x: 0, y: 0 }, sourceStart: { x: 0, y: 0 }, first: true,
  };
  const output: string[] = [];
  while (state.index < tokens.length) {
    const segment = sketchSegment(state, random, spec, connector);
    if (segment === null) break;
    output.push(segment);
    state.first = false;
  }
  return output.join(' ');
}

const GEOMETRY_ATTRS = new Set(['d', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2']);

function paintedSpec(source: ElSpec, d: string): ElSpec {
  const attrs = Object.fromEntries(Object.entries(source.attrs).filter(([key]) => !GEOMETRY_ATTRS.has(key)));
  return { tag: 'path', attrs: { ...attrs, d }, ...(source.text === undefined ? {} : { text: source.text }) };
}

function projectedPath(
  source: ElSpec,
  random: () => number,
  spec: DrawingStylePrimitiveSpec,
  kind: DrawingStyleKind,
  corners: DrawingStyleCorners,
): string {
  const original = String(source.attrs.d ?? '');
  if (source.tag === 'path') return sketchPath(original, random, spec, kind === 'connector');
  const points = source.tag === 'rect' ? roundedRect(source, corners)
    : source.tag === 'circle' ? circlePoints(source) : linePoints(source);
  return polygonPath(points, random, spec);
}

/** Corner cuts apply to the shapes a rectangle stands for: object bodies and label
 * backgrounds. Routes, glyph strokes and arrow markers keep their exact geometry. */
function cutsCorners(source: ElSpec, kind: DrawingStyleKind, style: DrawingStylePackage): boolean {
  return style.corners === 'chamfer' && source.tag === 'rect' && (kind === 'shape' || kind === 'label');
}

function secondPass(source: ElSpec, first: ElSpec, offset: Point): ElSpec {
  const attrs: ElSpec['attrs'] = { ...first.attrs, fill: 'none', class: `${String(first.attrs.class ?? '')} pc-style-pass`.trim(), 'pointer-events': 'none' };
  // The re-trace is nudged off the first stroke: two lines drawn exactly on top of
  // each other only look like one darker stroke, which is why the treatment read as
  // a regular border before. Glyphs already carry their own placement transform
  // (icons, cylinder body), so the drift is appended, never written over it.
  if (offset.x !== 0 || offset.y !== 0) {
    const drift = `translate(${number(offset.x)} ${number(offset.y)})`;
    const existing = first.attrs['transform'];
    attrs['transform'] = existing === undefined ? drift : `${existing} ${drift}`;
  }
  delete attrs['marker-start'];
  delete attrs['marker-end'];
  if (source.tag === 'path' && String(source.attrs.class ?? '').includes('pc-route')) attrs['data-route-geometry'] = source.attrs.d ?? '';
  return { ...first, attrs };
}

/**
 * The spec that governs one kind. A package that defines no `glyph` entry keeps
 * the shape treatment for symbols, which is what every package written before
 * the glyph kind existed does.
 */
function primitiveSpec(style: DrawingStylePackage, kind: DrawingStyleKind): DrawingStylePrimitiveSpec {
  if (kind === 'glyph') return style.glyph ?? style.primitives.shape;
  return style.primitives[kind];
}

/**
 * Specs a style draws exactly once, as authored: a style with no variation and no
 * corner treatment returns the original geometry by identity (Technical, and the
 * untouched primitives of a paint-only style like Cyber), and non-geometry specs
 * (labels, embedded resource images, a resource's accessible title) are never
 * roughened — inferring a path for them would draw a second, meaningless shape.
 */
function unchangedByStyle(
  source: ElSpec,
  style: DrawingStylePackage,
  spec: DrawingStylePrimitiveSpec,
  chamfer: boolean,
): boolean {
  if (style.id === TECHNICAL_STYLE.id) return true;
  if (spec.roughness === 0 && spec.bowing === 0 && !chamfer) return true;
  return source.tag === 'text' || source.tag === 'image' || source.tag === 'title';
}

/**
 * Project one glyph/route/background. Input specs and scene state are never
 * mutated. Non-vector content is returned by identity for every style.
 */
export function drawingStyleSpecs(
  source: ElSpec,
  seed: string,
  kind: DrawingStyleKind,
  style: DrawingStylePackage,
): ElSpec[] {
  const spec = primitiveSpec(style, kind);
  const chamfer = cutsCorners(source, kind, style);
  if (unchangedByStyle(source, style, spec, chamfer)) return [source];
  const paths: ElSpec[] = [];
  for (let pass = 0; pass < spec.passes; pass++) {
    const random = randomSource(`${style.id}:${kind}:${seed}:${pass}`);
    const projected = paintedSpec(source, projectedPath(source, random, spec, kind, style.corners ?? 'round'));
    if (pass === 0) {
      paths.push(projected);
      continue;
    }
    const drift = spec.roughness * 0.75;
    const offset = { x: (random() * 2 - 1) * drift, y: (random() * 2 - 1) * drift };
    paths.push(secondPass(source, projected, offset));
  }
  if (kind === 'connector' && source.attrs.d !== undefined) {
    paths[0] = { ...paths[0]!, attrs: { ...paths[0]!.attrs, 'data-route-geometry': source.attrs.d } };
  }
  return paths;
}

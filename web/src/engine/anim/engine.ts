// SPDX-License-Identifier: GPL-3.0-only
// FlowAnimator (M5-WP2, PLAN §7; SPEC FR-F4/F5): executes one playback beat
// against the rendered scene. Visuals only — dim sets, token travel, trailing
// dash, emphasis rings, step badges; reduced-motion applies end states
// instantly (STYLE-GUIDE Motion). Timing/animation come from injected ports
// (ports.ts); geometry from a PathGeometry port so tests serve polylines.
//
// Layering: the anim layer lives INSIDE .pc-world so tokens/rings/badges pan
// and zoom with the camera (world coordinates). Dim/emphasis are classes on
// the scene elements themselves (.pc-dim / .pc-emph) — CSS owns the opacity
// transition (app.css), reduced-motion kills it via media query.
import type { Beat, BeatLink } from '../flows/plan';
import { MOTION } from './timings';
import { beatTimeline, type Endpoint, type PulseTimes, type SparkPass, type SparkTimes, type BeatTimeline } from './timeline';
import { systemClock, type AnimHandle, type AnimPlayer, type Clock, type Keyframe } from './ports';

export interface PathGeometry {
  length(path: Element): number;
  pointAt(path: Element, dist: number): { x: number; y: number };
}

/** DOM geometry via SVGGeometryElement (production). */
export const domGeometry: PathGeometry = {
  length: (path) => (path as SVGGeometryElement).getTotalLength(),
  pointAt: (path, dist) => {
    const p = (path as SVGGeometryElement).getPointAtLength(dist);
    return { x: p.x, y: p.y };
  },
};

export interface BeatCtx {
  /** World-space rect of a scene object (camera + ring placement). */
  rectOf(id: string): { x: number; y: number; w: number; h: number } | null;
}

export interface AnimatorDeps {
  player: AnimPlayer;
  geometry?: PathGeometry;
  motion?: typeof MOTION;
  /** FR-F5: prefer-reduced-motion → jump to end states, no movement. */
  reducedMotion?: boolean;
  /** Schedules the repeat of a selection-emphasis loop; tests inject a fake. */
  clock?: Clock;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const TOKEN_R = 6;
const TRAIL_FRAC = 0.18;

/** Channel identities are unique per animator instance: two animators may paint
 * the same SVG (canvas plus a preview, or two beats' worth of owners) and must
 * each get their own layer. */
let channelSeq = 0;
const nextChannel = (): string => `pc-anim-${++channelSeq}`;

/** Rest between two turns of a selection-emphasis loop, so a repeat reads as a
 * new pass along the connector rather than a jump back to the start. */
const EMPHASIS_REST_MS = 320;

/** Spark spacing along the route, in world units. Short spans still get one
 * interior sample; long ones get no more than the cap below. */
const SAMPLE_STEP = 24;
/** Keyframes per travel leg are bounded: a long route must not flood the list. */
export const MAX_SPARK_SAMPLES = 64;

/** Distances to visit along a connector when travelling from `fromDist` to
 * `toDist`, in travel order (reversed travel yields a descending list). The
 * endpoints are always included, so a degenerate leg returns both ends. Pure:
 * the animator turns these into keyframes, the geometry port places them. */
export function sparkRoute(fromDist: number, toDist: number): number[] {
  const delta = toDist - fromDist;
  const span = Math.abs(delta);
  const steps = Math.min(MAX_SPARK_SAMPLES, Math.max(1, Math.ceil(span / SAMPLE_STEP)));
  const out: number[] = [];
  for (let i = 0; i <= steps; i++) out.push(fromDist + (delta * i) / steps);
  return out;
}

const mkEl = (tag: string, cls: string): SVGGElement => {
  const e = document.createElementNS(SVG_NS, tag) as unknown as SVGGElement;
  e.setAttribute('class', cls);
  return e;
};

/** One repeating connector of a selection-emphasis session. Its own container
 * keeps one link's repaint from touching another's, so two parallel connectors
 * (and two different speeds) can animate side by side without coordination. */
interface EmphasisLoop {
  link: BeatLink;
  container: SVGGElement;
  handles: AnimHandle[];
  timer: number | null;
}

/** Where one link's travel elements go, and which handles own them. Playback
 * omits it and gets the beat's layer and session. */
interface PaintTarget {
  layer: SVGGElement;
  session: AnimHandle[];
}

import { resolveIllustration, type IllustrationId } from './illustrations';

export class FlowAnimator {
  private readonly svg: SVGSVGElement;
  private readonly player: AnimPlayer;
  private readonly geometry: PathGeometry;
  private readonly motion: typeof MOTION;
  /** Schedules emphasis loop repeats; a port so tests stay deterministic. */
  private readonly clock: Clock;
  /** FR-F5: evaluated per beat so a media-query change takes effect live. */
  private readonly reducedAtMount: boolean;
  /** This animator's channel: the DOM layer it owns inside the SVG. Generated
   * per instance so two animators painting one scene can never share, clear or
   * remove each other's tokens, rings and badges. */
  private readonly channel: string;
  private dimmed: Element[] = [];
  private emphasized: Element[] = [];
  /** Immediately previous participants stay readable as narrative context. */
  private previous = new Set<string>();
  /** F-17: flow-level illustration choice (null = auto per beat kind). */
  private illustration: IllustrationId | null = null;
  /** Animations owned by the current beat. One session per play; a camera
   * glide lives in another channel and is never part of it. */
  private session: AnimHandle[] = [];
  /** Selection-emphasis loops, one per incident connector. This is a separate
   * owner from the beat above: its own handles, its own containers, its own
   * timers, so stopping a session can never cut a running playback (and the
   * reverse). */
  private emphasis: EmphasisLoop[] = [];

  constructor(svg: SVGSVGElement, deps: AnimatorDeps) {
    this.svg = svg;
    this.player = deps.player;
    this.geometry = deps.geometry ?? domGeometry;
    this.motion = deps.motion ?? MOTION;
    this.clock = deps.clock ?? systemClock;
    this.reducedAtMount = deps.reducedMotion ?? false;
    this.channel = nextChannel();
  }

  /** F-17: pick the illustration style for this flow (null = auto). */
  setIllustration(id: IllustrationId | null): void {
    this.illustration = id;
  }

  /** Reduced motion now: the injected value OR the live media query. */
  private reduced(): boolean {
    if (this.reducedAtMount) return true;
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  }

  /** Prep this channel's anim layer (world child). Called lazily; idempotent.
   * Queried (not cached) so a scene wipe (loadState re-render) self-heals. */
  private ensureLayer(): SVGGElement {
    const existing = this.svg.querySelector(this.layerSelector());
    if (existing !== null) return existing as SVGGElement;
    const layer = mkEl('g', 'pc-anim-layer');
    layer.setAttribute('data-pc-anim-channel', this.channel);
    const world = this.svg.querySelector('.pc-world');
    (world ?? this.svg).appendChild(layer);
    return layer;
  }

  private layerSelector(): string {
    return `.pc-anim-layer[data-pc-anim-channel="${this.channel}"]`;
  }

  private findEl(id: string): Element | null {
    return this.svg.querySelector(`[data-id="${id}"]`);
  }

  /** Links of the beat including all par-lane sub-beats (concurrent travel). */
  private allLinks(beat: Beat): BeatLink[] {
    return [...beat.links, ...(beat.lanes ?? []).flat().flatMap((b) => b.links)];
  }

  private allActors(beat: Beat): string[] {
    return [...beat.actors, ...(beat.lanes ?? []).flat().flatMap((b) => b.actors)];
  }

  /** Play a beat: cancel the previous beat's motion, clear visuals, then apply
   * dim/emphasis/visuals. Called again for replay and every step change. */
  play(beat: Beat, ctx: BeatCtx): void {
    this.cancelSession();
    this.clearVisuals();
    for (const id of beat.dim) {
      const el = this.findEl(id);
      if (el !== null) {
        el.classList.add(this.previous.has(id) ? 'pc-dim-history' : 'pc-dim');
        this.dimmed.push(el);
      }
    }
    this.previous = new Set([
      ...this.allActors(beat),
      ...this.allLinks(beat).map((link) => link.linkId),
    ]);
    this.badge(beat, ctx);
    if (this.reduced()) this.reducedEndState(beat, ctx);
    else this.motionForBeat(beat, ctx);
  }

  /**
   * Selection emphasis (Goal 10): animate every incident connector of the
   * selected object at once — incoming and outgoing together — each on its own
   * timeline (its own spark count, speed and ping-pong) and repeat until
   * stopped. Until now a reader had to press Play on a flow to see travel at
   * all; selecting an object is enough to see how it is wired.
   *
   * Only this owner's DOM and handles are touched: no dim set, no emphasis
   * class, no badge, no narration, no camera. `reducedMotion` is explicit
   * because the caller knows the live media preference; a static token at the
   * arrival end is the honest settled state.
   */
  emphasize(links: BeatLink[], ctx: BeatCtx, opts: { reducedMotion?: boolean } = {}): void {
    this.stopEmphasis();
    if (links.length === 0) return;
    const reduced = opts.reducedMotion ?? this.reduced();
    const layer = this.ensureLayer();
    for (const link of links) {
      const container = mkEl('g', 'pc-emph-link');
      container.setAttribute('data-link', link.linkId);
      layer.appendChild(container);
      const loop: EmphasisLoop = { link, container, handles: [], timer: null };
      this.emphasis.push(loop);
      if (reduced) this.staticToken(link, ctx, container);
      else this.cycleEmphasis(loop, ctx);
    }
  }

  /** One turn of a loop: repaint the connector, then schedule the next turn for
   * when this link's own timeline has rested. A connector that is not in the
   * scene is not scheduled — there is nothing a timer could draw. */
  private cycleEmphasis(loop: EmphasisLoop, ctx: BeatCtx): void {
    for (const handle of loop.handles) handle.cancel();
    loop.handles = [];
    loop.container.textContent = '';
    // A scene wipe (loadState re-render) detaches the container; re-attach it to
    // the channel's layer, which is queried (not cached) for the same reason.
    if (!loop.container.isConnected) this.ensureLayer().appendChild(loop.container);
    const restMs = this.sequencedLink(loop.link, this.motion.stepDelayMs, ctx, true, {
      layer: loop.container,
      session: loop.handles,
    });
    if (restMs <= 0) return;
    loop.timer = this.clock.delay(
      () => this.cycleEmphasis(loop, ctx),
      Math.round(restMs + EMPHASIS_REST_MS),
    );
  }

  /** Stop the emphasis session: its timers, its handles and its own layer. The
   * layer goes with it so an idle canvas carries no animation DOM at all — a
   * leftover empty layer would still answer `.pc-anim-layer` queries. */
  stopEmphasis(): void {
    for (const loop of this.emphasis) {
      if (loop.timer !== null) this.clock.cancel(loop.timer);
      for (const handle of loop.handles) handle.cancel();
      loop.container.remove();
    }
    this.emphasis = [];
    if (this.session.length === 0) this.svg.querySelector(this.layerSelector())?.remove();
  }

  /** Reduced motion jumps to the settled frame: emphasis plus one token at
   * the last arrival endpoint, with no WAAPI animation at all. */
  private reducedEndState(beat: Beat, ctx: BeatCtx): void {
    for (const id of this.allActors(beat)) {
      const el = this.findEl(id);
      if (el !== null) {
        el.classList.add('pc-emph');
        this.emphasized.push(el);
      }
    }
    for (const link of this.allLinks(beat)) {
      const el = this.findEl(link.linkId);
      if (el === null) continue;
      el.classList.add('pc-emph');
      this.emphasized.push(el);
      this.staticToken(link, ctx);
    }
  }

  /** Non-reduced visuals. Link-bearing travel illustrations use the shared
   * timeline; static illustrations keep the plain actor rings. */
  private motionForBeat(beat: Beat, ctx: BeatCtx): void {
    const links = this.allLinks(beat);
    const illu = resolveIllustration(this.illustration, beat.kind, links.length);
    const timelineStyles = illu !== 'pulse' && illu !== 'packet-burst' && illu !== 'compare-split';
    if (links.length > 0 && timelineStyles) {
      for (const link of links) {
        this.sequencedLink(link, beat.delayMs, ctx, illu !== 'trail-fade');
      }
      return;
    }
    this.rings(this.allActors(beat), ctx, illu === 'sequential-glow' ? 90 : 0);
    this.applyIllustration(illu, beat, ctx);
  }

  /** F-17: draw the chosen illustration for this beat. */
  private applyIllustration(illu: IllustrationId, beat: Beat, ctx: BeatCtx): void {
    switch (illu) {
      case 'travel-token':
      case 'trail-fade':
      case 'sequential-glow':
        // These travel illustrations are driven by beatTimeline in play();
        // the border pulses now belong to that same sequence.
        return;
      case 'packet-burst': {
        const first = this.allActors(beat)[0];
        if (first !== undefined) this.burst(first, ctx);
        return;
      }
      case 'compare-split': {
        const actors = this.allActors(beat);
        if (actors.length >= 2) this.split(actors[0]!, actors[1]!, ctx);
        return;
      }
      default:
        return; // pulse / sequential-glow: the rings already carry the beat
    }
  }

  /** Reduced motion: the token, already arrived, at the connector's endpoint. */
  private staticToken(link: BeatLink, ctx: BeatCtx, into?: SVGGElement): void {
    const pathEl = this.svg.querySelector(`.pc-link[data-id="${link.linkId}"] .pc-route`);
    if (pathEl === null) return;
    const len = this.geometry.length(pathEl);
    // Reduced motion shows the final visible state of the same timeline: one
    // settled token at the last arrival endpoint, plus static emphasis.
    const timeline = beatTimeline({ dwellMs: this.motion.stepDelayMs, count: link.sparks, speed: link.speed, bidir: link.bidir, distance: len });
    const endpoint = timeline.sparks[0]!.finalTo;
    const geometry = this.linkGeometry(pathEl, len, link, ctx);
    const p = this.geometry.pointAt(pathEl, endpoint === 'from' ? geometry.fromDist : geometry.toDist);
    const token = mkEl('circle', 'pc-token pc-token-static');
    token.setAttribute('r', String(TOKEN_R));
    token.setAttribute('transform', `translate(${p.x}, ${p.y})`);
    (into ?? this.ensureLayer()).appendChild(token);
  }

  /** F-17 packet-burst: six dots leave the actor's box and fade out. */
  private burst(id: string, ctx: BeatCtx): void {
    const r = ctx.rectOf(id);
    if (r === null) return;
    const layer = this.ensureLayer();
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI * 2 * i) / 6;
      const dot = mkEl('circle', 'pc-burst');
      dot.setAttribute('r', '3');
      layer.appendChild(dot);
      this.track(this.player.animate(
        dot,
        [
          { transform: `translate(${cx}px, ${cy}px)`, opacity: 1 },
          {
            transform: `translate(${cx + Math.cos(angle) * 34}px, ${cy + Math.sin(angle) * 34}px)`,
            opacity: 0,
          },
        ],
        { durationMs: this.motion.ringMs, easing: 'ease-out' },
      ));
    }
  }

  /** F-17 compare-split: a divider between the two alternatives. */
  private split(a: string, b: string, ctx: BeatCtx): void {
    const ra = ctx.rectOf(a);
    const rb = ctx.rectOf(b);
    if (ra === null || rb === null) return;
    const x = (ra.x + ra.w / 2 + rb.x + rb.w / 2) / 2;
    const top = Math.min(ra.y, rb.y) - 16;
    const bottom = Math.max(ra.y + ra.h, rb.y + rb.h) + 16;
    const line = mkEl('line', 'pc-split');
    line.setAttribute('x1', String(x));
    line.setAttribute('y1', String(top));
    line.setAttribute('x2', String(x));
    line.setAttribute('y2', String(bottom));
    this.ensureLayer().appendChild(line);
  }

  private clearVisuals(): void {
    for (const el of this.dimmed) el.classList.remove('pc-dim', 'pc-dim-history');
    for (const el of this.emphasized) el.classList.remove('pc-emph');
    this.dimmed = [];
    this.emphasized = [];
    this.ensureLayer().textContent = '';
  }

  private track(handle: AnimHandle, session: AnimHandle[] = this.session): void {
    session.push(handle);
  }

  /** Cancel exactly the animations this animator created for the last beat.
   * Detached WAAPI animations must not stay registered; camera glides must. */
  private cancelSession(): void {
    for (const handle of this.session) handle.cancel();
    this.session = [];
  }

  /** Cancel nothing (CSS transitions finish naturally) but restore the scene. */
  stop(): void {
    this.cancelSession();
    this.stopEmphasis();
    this.clearVisuals();
    this.previous.clear();
    // Remove this channel's emptied layer: one left behind is an orphan element
    // that accumulates across presentations. Another animator's layer is not
    // ours to remove — its beat may still be on screen.
    this.svg.querySelector(this.layerSelector())?.remove();
  }

  /** Transport pause: freeze this beat's motion, do not remove it. Only the
   * handles this animator created are frozen — the camera keeps framing. */
  pause(): void {
    for (const handle of this.session) handle.pause?.();
  }

  /** Transport resume: continue what pause froze, in this channel only. */
  resume(): void {
    for (const handle of this.session) handle.resume?.();
  }

  /** Parked step (transport stepper / progress dot): show the beat's settled
   * state at once. The transport reports "paused", so nothing may still be
   * moving — the token is left at its endpoint instead (item 9). */
  settle(): void {
    for (const handle of this.session) handle.finish?.();
  }

  private badge(beat: Beat, ctx: BeatCtx): void {
    const layer = this.ensureLayer();
    const g = mkEl('g', 'pc-badge');
    const first = this.allActors(beat)[0];
    const r = first === undefined ? null : ctx.rectOf(first);
    const x = r === null ? 24 : r.x - 14;
    const y = r === null ? 24 : r.y - 14;
    const c = mkEl('circle', 'pc-badge-dot');
    c.setAttribute('cx', String(x));
    c.setAttribute('cy', String(y));
    c.setAttribute('r', '11');
    const t = mkEl('text', 'pc-badge-num');
    t.setAttribute('x', String(x));
    // CSS gives .pc-badge-num text-anchor: middle and dominant-baseline:
    // central, so x/y are the glyph box centre. Put the number exactly on
    // the dot's centre; an extra offset pushes it low inside the circle.
    t.setAttribute('y', String(y));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = String(beat.index);
    g.appendChild(c);
    g.appendChild(t);
    layer.appendChild(g);
  }

  private rings(actors: string[], ctx: BeatCtx, staggerMs = 0): void {
    const layer = this.ensureLayer();
    actors.forEach((id, i) => {
      const r = ctx.rectOf(id);
      if (r === null) return;
      const ring = mkEl('rect', 'pc-ring');
      ring.setAttribute('x', String(r.x - 6));
      ring.setAttribute('y', String(r.y - 6));
      ring.setAttribute('width', String(r.w + 12));
      ring.setAttribute('height', String(r.h + 12));
      ring.setAttribute('rx', '12');
      layer.appendChild(ring);
      this.track(this.player.animate(
        ring,
        [
          { opacity: 0, transform: 'scale(1)', offset: 0 },
          { opacity: 1, transform: 'scale(1.06)', offset: 0.5 },
          { opacity: 0, transform: 'scale(1)', offset: 1 },
        ],
        { durationMs: this.motion.ringMs, easing: 'ease-in-out', delayMs: staggerMs * i },
      ));
    });
  }

  /** Which end of the drawn path is `link.from`? Compare path endpoints with
   * the resolved actor rectangles — a step may reverse a link without `flip`,
   * so the written direction, not the ring order, decides the travel. */
  private linkGeometry(
    pathEl: Element,
    len: number,
    link: BeatLink,
    ctx: BeatCtx,
  ): { fromDist: number; toDist: number } {
    const fromRect = ctx.rectOf(link.from);
    const toRect = ctx.rectOf(link.to);
    if (fromRect !== null && toRect !== null) {
      const p0 = this.geometry.pointAt(pathEl, 0);
      const p1 = this.geometry.pointAt(pathEl, len);
      const dist = (p: { x: number; y: number }, r: { x: number; y: number; w: number; h: number }): number =>
        (p.x - r.x - r.w / 2) ** 2 + (p.y - r.y - r.h / 2) ** 2;
      const fromAtStart =
        dist(p0, fromRect) + dist(p1, toRect) <= dist(p0, toRect) + dist(p1, fromRect);
      if (fromAtStart) return { fromDist: 0, toDist: len };
      return { fromDist: len, toDist: 0 };
    }
    return link.flipped ? { fromDist: len, toDist: 0 } : { fromDist: 0, toDist: len };
  }

  private endpointId(link: BeatLink, endpoint: Endpoint): string {
    return endpoint === 'from' ? link.from : link.to;
  }

  /** One border pulse: invisible at rest, expanded at the peak, invisible
   * again at rest. Scheduled on the shared timeline, never at t=0 en masse. */
  private pulse(
    layer: SVGGElement,
    link: BeatLink,
    ctx: BeatCtx,
    sparkIndex: number,
    pass: SparkPass,
    times: PulseTimes,
    role: 'source-pulse' | 'target-pulse',
    session?: AnimHandle[],
  ): void {
    const id = this.endpointId(link, times.actor);
    const r = ctx.rectOf(id);
    if (r === null) return;
    const ring = mkEl('rect', 'pc-ring');
    ring.setAttribute('data-role', role);
    ring.setAttribute('data-link', link.linkId);
    ring.setAttribute('data-spark', String(sparkIndex));
    ring.setAttribute('data-pass', String(pass.index));
    ring.setAttribute('data-actor-id', id);
    ring.setAttribute('x', String(r.x - 6));
    ring.setAttribute('y', String(r.y - 6));
    ring.setAttribute('width', String(r.w + 12));
    ring.setAttribute('height', String(r.h + 12));
    ring.setAttribute('rx', '12');
    layer.appendChild(ring);
    this.track(
      this.player.animate(
        ring,
        [
          { opacity: 0, transform: 'scale(1)', offset: 0 },
          { opacity: 1, transform: 'scale(1.06)', offset: 0.5 },
          { opacity: 0, transform: 'scale(1)', offset: 1 },
        ],
        { durationMs: times.end - times.start, easing: 'ease-in-out', delayMs: times.start },
      ),
      session,
    );
  }

  /** One moving spark per logical spark: every bidirectional pass is a leg of
   * the same element, invisible across the border pulses between legs. */
  private sparkGlyph(
    layer: SVGGElement,
    pathEl: Element,
    link: BeatLink,
    spark: SparkTimes,
    geometry: { fromDist: number; toDist: number },
    session?: AnimHandle[],
  ): void {
    const token = mkEl('circle', 'pc-token');
    token.setAttribute('r', String(TOKEN_R));
    token.setAttribute('data-role', 'spark');
    token.setAttribute('data-link', link.linkId);
    token.setAttribute('data-spark', String(spark.index));
    layer.appendChild(token);
    const last = spark.passes.at(-1)!;
    const lastPoint = this.geometry.pointAt(
      pathEl,
      geometry[last.travel.to === 'from' ? 'fromDist' : 'toDist'],
    );
    const duration = last.target.end - spark.start;
    const gap = Math.min(1, duration * 0.02);
    const kf: Keyframe[] = [];
    for (const pass of spark.passes) {
      const fromDist = geometry[pass.travel.from === 'from' ? 'fromDist' : 'toDist'];
      const toDist = geometry[pass.travel.to === 'from' ? 'fromDist' : 'toDist'];
      const fromPoint = this.geometry.pointAt(pathEl, fromDist);
      const toPoint = this.geometry.pointAt(pathEl, toDist);
      const frame = (at: number, p: { x: number; y: number }, opacity: number): Keyframe => ({
        offset: Math.min(1, Math.max(0, (at - spark.start) / duration)),
        transform: `translate(${p.x}px, ${p.y}px)`,
        opacity,
      });
      kf.push(frame(pass.source.start, fromPoint, 0));
      kf.push(frame(pass.source.peak, fromPoint, 1));
      // Follow the drawn connector instead of cutting across it: sample the
      // route between the resolved ends and place each sample at the moment the
      // spark reaches it. The endpoints are already keyframes above and below.
      const route = sparkRoute(fromDist, toDist);
      for (let i = 1; i < route.length - 1; i++) {
        const frac = i / (route.length - 1);
        const at = pass.travel.start + (pass.travel.arrival - pass.travel.start) * frac;
        kf.push(frame(at, this.geometry.pointAt(pathEl, route[i]!), 1));
      }
      kf.push(frame(pass.travel.arrival, toPoint, 1));
      kf.push(frame(pass.travel.arrival + gap, toPoint, 0));
    }
    kf.push({
      offset: 1,
      transform: `translate(${lastPoint.x}px, ${lastPoint.y}px)`,
      opacity: 0,
    });
    this.track(
      this.player.animate(token, kf, {
        durationMs: duration,
        easing: 'linear',
        delayMs: spark.start,
      }),
      session,
    );
  }

  /** The settled token appears at the last arrival and stays for the rest of
   * the beat (and under a parked transport), so the arrival remains visible. */
  private arrivalToken(
    layer: SVGGElement,
    pathEl: Element,
    link: BeatLink,
    timeline: BeatTimeline,
    spark: SparkTimes,
    geometry: { fromDist: number; toDist: number },
    session?: AnimHandle[],
  ): void {
    const last = spark.passes.at(-1)!;
    const p = this.geometry.pointAt(pathEl, geometry[last.travel.to === 'from' ? 'fromDist' : 'toDist']);
    const token = mkEl('circle', 'pc-token pc-token-arrival');
    token.setAttribute('data-role', 'arrival-token');
    token.setAttribute('data-link', link.linkId);
    token.setAttribute('data-spark', String(spark.index));
    token.setAttribute('r', String(TOKEN_R));
    token.setAttribute('transform', `translate(${p.x}, ${p.y})`);
    token.setAttribute('opacity', '0');
    layer.appendChild(token);
    this.track(
      this.player.animate(
        token,
        [{ opacity: 0 }, { opacity: 1 }],
        {
          durationMs: Math.max(0.01, Math.min(1, timeline.settleMs || 1)),
          easing: 'linear',
          delayMs: last.target.start,
          fill: 'forwards',
        },
      ),
      session,
    );
  }

  /** The no-token trail-fade illustration keeps its historical sweep. */
  private fadeTrail(
    layer: SVGGElement,
    pathEl: Element,
    timeline: BeatTimeline,
    len: number,
    session?: AnimHandle[],
  ): void {
    const first = timeline.sparks[0];
    if (first === undefined) return;
    const pass = first.passes[0]!;
    const trailLen = Math.max(len * TRAIL_FRAC, 1);
    const trail = mkEl('path', 'pc-trail');
    trail.setAttribute('data-role', 'trail');
    trail.setAttribute('d', pathEl.getAttribute('d') ?? '');
    trail.setAttribute('stroke-dasharray', `${trailLen} ${len + trailLen}`);
    layer.appendChild(trail);
    this.track(
      this.player.animate(
        trail,
        [
          { opacity: 1, strokeDashoffset: len },
          { opacity: 0, strokeDashoffset: -trailLen },
        ],
        {
          durationMs: timeline.travelMs,
          easing: 'linear',
          delayMs: pass.source.peak,
        },
      ),
      session,
    );
  }

  /** One synchronized dash per travel leg. A forward dash ends at the spark;
   * a reverse dash starts there, so the painted segment is always behind. */
  private sparkTrails(
    layer: SVGGElement,
    pathEl: Element,
    link: BeatLink,
    spark: SparkTimes,
    geometry: { fromDist: number; toDist: number },
    len: number,
    session?: AnimHandle[],
  ): void {
    const trailLen = Math.max(len * TRAIL_FRAC, 1);
    for (const pass of spark.passes) {
      const fromDist = geometry[pass.travel.from === 'from' ? 'fromDist' : 'toDist'];
      const toDist = geometry[pass.travel.to === 'from' ? 'fromDist' : 'toDist'];
      const forward = toDist >= fromDist;
      const offsetAt = (dist: number): number => forward ? trailLen - dist : -dist;
      const trail = mkEl('path', 'pc-trail');
      trail.setAttribute('data-role', 'trail');
      trail.setAttribute('data-link', link.linkId);
      trail.setAttribute('data-spark', String(spark.index));
      trail.setAttribute('data-pass', String(pass.index));
      trail.setAttribute('d', pathEl.getAttribute('d') ?? '');
      trail.setAttribute('stroke-dasharray', `${trailLen} ${len + trailLen}`);
      layer.appendChild(trail);
      this.track(
        this.player.animate(
          trail,
          [
            { opacity: 1, strokeDashoffset: offsetAt(fromDist) },
            { opacity: 0, strokeDashoffset: offsetAt(toDist) },
          ],
          {
            durationMs: pass.travel.arrival - pass.travel.start,
            easing: 'linear',
            delayMs: pass.travel.start,
          },
        ),
        session,
      );
    }
  }

  /** Drive one link's border pulses, sparks and trails from one numeric beat.
   * Returns how long the timeline ran (the last target rest), so the selection
   * owner knows when to repeat; 0 when the connector is not in the scene. */
  private sequencedLink(
    link: BeatLink,
    dwellMs: number,
    ctx: BeatCtx,
    withToken: boolean,
    target?: PaintTarget,
  ): number {
    const pathEl = this.svg.querySelector(`.pc-link[data-id="${link.linkId}"] .pc-route`);
    if (pathEl === null) return 0;
    const len = this.geometry.length(pathEl);
    const timeline = beatTimeline({
      dwellMs,
      count: link.sparks,
      speed: link.speed,
      bidir: link.bidir,
      distance: len,
      motion: { ringMs: this.motion.ringMs, tokenMs: this.motion.tokenMs },
    });
    const geometry = this.linkGeometry(pathEl, len, link, ctx);
    const layer = target?.layer ?? this.ensureLayer();
    const session = target?.session;
    for (const spark of timeline.sparks) {
      for (const pass of spark.passes) {
        this.pulse(layer, link, ctx, spark.index, pass, pass.source, 'source-pulse', session);
        this.pulse(layer, link, ctx, spark.index, pass, pass.target, 'target-pulse', session);
      }
      if (withToken) {
        this.sparkTrails(layer, pathEl, link, spark, geometry, len, session);
        this.sparkGlyph(layer, pathEl, link, spark, geometry, session);
        this.arrivalToken(layer, pathEl, link, timeline, spark, geometry, session);
      }
    }
    if (!withToken && timeline.sparks.length === 1 && link.bidir !== true) {
      this.fadeTrail(layer, pathEl, timeline, len, session);
    }
    return timeline.finalRestMs;
  }

}

// SPDX-License-Identifier: GPL-3.0-only
// CameraController (M5-WP3, PLAN §7; SPEC FR-F4/F3; UX08-WP13): smooth pan/zoom
// to the step's resolved camera intent — `auto`/`overview` fit the supplied
// participant rects, `focus` centres a named canvas point at a zoom, `hold`
// leaves the view alone — plus a snap variant for reduced motion and
// exit-restore of the pre-play viewport (FR-F3).
//
// The glide animates `transform` on the world group via the AnimPlayer port;
// the final transform is COMMITTED through `apply` (the controller's
// setWorldTransform) after the intent's duration on the injected Clock —
// cancelled when a newer focus supersedes it. Target computation is pure
// viewport math (unionRects + fitRect + clampZoom, engine/render/viewport.ts).
import {
  clampZoom,
  fitRect,
  panBy,
  unionRects,
  type Rect,
  type Size,
  type Transform,
} from '../render/viewport';
import { MOTION } from './timings';
import type { AnimHandle, AnimPlayer, Clock } from './ports';

/** Camera intent for one step — the plan resolves it (engine/flows/plan.ts).
 * `auto`/`overview` fit the supplied rects; `focus` centres (x, y) at `zoom`;
 * `hold` is a no-op. */
export interface CameraIntent {
  mode: 'auto' | 'hold' | 'focus' | 'overview';
  x?: number;
  y?: number;
  zoom?: number;
  durationMs?: number;
  /** `hold` only: recentre the held drawing when the viewport changes size. */
  keepCentred?: boolean;
}

/** Default intent: fit the participants (pre-WP13 behaviour). */
const AUTO: CameraIntent = { mode: 'auto' };

/**
 * Presentation framing stays restrained. An automatic fit never zooms past this,
 * so a message between two neighbouring shapes keeps the diagram around it
 * instead of cropping to a close-up of their boxes (item 9). Manual canvas zoom
 * is a separate control and is never consulted here.
 */
export const PRESENT_ZOOM_MAX = 1.25;

const toCss = (t: Transform): string => `translate(${t.x}px, ${t.y}px) scale(${t.k})`;
const sameTransform = (a: Transform, b: Transform): boolean => a.x === b.x && a.y === b.y && a.k === b.k;

export interface CameraDeps {
  /** world group (animation target) */
  el: Element;
  /** commit the authoritative viewport transform */
  apply(t: Transform): void;
  /** Read the painted transform, including an in-flight WAAPI glide. */
  read?(): Transform;
  view(): Size;
  player: AnimPlayer;
  clock: Clock;
  motion?: typeof MOTION;
  reducedMotion?: boolean;
  /** Upper bound for an automatic fit (presentation only; not the canvas). */
  maxZoom?: number;
}

export class CameraController {
  private readonly deps: CameraDeps;
  private readonly motion: typeof MOTION;
  private readonly reduced: boolean;
  private readonly maxZoom: number;
  private saved: Transform | null = null;
  private glide: AnimHandle | null = null;
  private destination: Transform | null = null;
  private timer: number | null = null;
  /** The view size the last applied framing was computed for. A `hold` intent
   *  keeps the drawing where it looks, so it needs to know what it kept. */
  private lastView: Size | null = null;

  constructor(deps: CameraDeps) {
    this.deps = deps;
    this.motion = deps.motion ?? MOTION;
    this.reduced = deps.reducedMotion ?? false;
    this.maxZoom = deps.maxZoom ?? PRESENT_ZOOM_MAX;
  }

  /** Fit-transform for a set of rects (view padding 48px), bounded by the
   * presentation zoom cap. fitRect already clamps zoom to ZOOM_MIN/MAX. */
  private target(rects: Rect[]): Transform | null {
    const union = unionRects(rects);
    if (union === null) return null;
    const fit = fitRect(union, this.deps.view(), 48);
    if (fit.k <= this.maxZoom) return fit;
    // Centred on the same union, just less close: the step keeps the diagram
    // around its participants (route, labels and neighbours stay readable).
    const view = this.deps.view();
    const k = this.maxZoom;
    return {
      x: view.w / 2 - (union.x + union.w / 2) * k,
      y: view.h / 2 - (union.y + union.h / 2) * k,
      k,
    };
  }

  /** Viewport transform that frames the intent (null = nothing to do). */
  private intentTarget(intent: CameraIntent, rects: Rect[], current: Transform): Transform | null {
    if (intent.mode === 'auto' || intent.mode === 'overview') return this.target(rects);
    // focus: centre the named canvas point. An authored zoom is a deliberate
    // close-up and is kept; otherwise the current zoom is used, still capped so
    // an inherited manual zoom cannot turn a step into a crop.
    const view = this.deps.view();
    const k = clampZoom(intent.zoom ?? Math.min(current.k, this.maxZoom));
    const x = intent.x ?? 0;
    const y = intent.y ?? 0;
    return { x: view.w / 2 - x * k, y: view.h / 2 - y * k, k };
  }

  /** Glide to the intent's target; instant when reduced motion or the duration
   * is 0. Empty rects for auto/overview = no-op. `hold` does not move the view —
   * unless it asked to keep the drawing centred across a viewport change. */
  focus(rects: Rect[], current: Transform, intent: CameraIntent = AUTO): void {
    if (intent.mode === 'hold') {
      if (intent.keepCentred === true) this.keepFramed(current);
      return;
    }
    const to = this.intentTarget(intent, rects, current);
    if (to === null) return;
    const durationMs = intent.durationMs ?? this.motion.cameraMs;
    if (this.isDuplicateGlide(to, durationMs)) return;
    const from = this.painted(current);
    if (this.reduced || durationMs <= 0) {
      this.cancelGlide();
      this.applyView(to);
      return;
    }
    this.cancelGlide();
    this.destination = to;
    this.glide = this.deps.player.animate(
      this.deps.el,
      [{ transform: toCss(from) }, { transform: toCss(to) }],
      // A held last frame is what keeps the painted view at the target once the
      // animation clock runs out. Without it the CSS transform disappears while
      // the commit is still waiting on a timer, so the diagram paints at its old
      // transform for a frame or two and appears to blink back and forth.
      { durationMs, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' },
    );
    this.timer = this.deps.clock.delay(() => this.commitGlide(to), durationMs);
  }

  /** Immediate apply (no animation) — reduced motion / programmatic jumps. */
  snapTo(rects: Rect[], _current: Transform): void {
    const to = this.target(rects);
    if (to === null) return;
    this.cancelGlide();
    this.applyView(to);
  }

  /**
   * Frame the whole scene, for when there is no step to frame: the closing card
   * of a story. The drawing is centred in whatever viewport it has — including
   * the wider one a fullscreen presentation just gave it.
   */
  fitAll(): void {
    const el = this.deps.el as SVGGraphicsElement;
    if (typeof el.getBBox !== 'function') return; // not a rendered scene (jsdom)
    const box = el.getBBox();
    if (box.width === 0 && box.height === 0) return;
    this.cancelGlide();
    this.applyView(fitRect({ x: box.x, y: box.y, w: box.width, h: box.height }, this.deps.view(), 48));
  }

  /** Remember the pre-play viewport (FR-F3 exit-restore). */
  save(t: Transform): void {
    this.saved = t;
  }

  /** Glide back to the saved viewport; no-op when nothing was saved. */
  restoreSaved(current: Transform): void {
    if (this.saved === null) return;
    const saved = this.saved;
    if (this.reduced) {
      this.cancelGlide();
      this.applyView(saved);
      return;
    }
    const from = this.painted(current);
    this.cancelGlide();
    this.destination = saved;
    this.glide = this.deps.player.animate(
      this.deps.el,
      [{ transform: toCss(from) }, { transform: toCss(saved) }],
      { durationMs: this.motion.cameraMs, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' },
    );
    this.timer = this.deps.clock.delay(() => this.commitGlide(saved), this.motion.cameraMs);
  }

  /**
   * Land a finished glide. The authoritative transform is committed first and the
   * held animation frame released afterwards, in one task, so no paint can happen
   * between them: reversing the order would show the previous framing for a frame.
   */
  private commitGlide(to: Transform): void {
    const glide = this.glide;
    this.glide = null;
    this.destination = null;
    this.timer = null;
    this.applyView(to);
    glide?.cancel();
  }

  /** Commit a transform through the port, remembering the view it was sized for. */
  private applyView(to: Transform): void {
    const view = this.deps.view();
    // A copy: `view()` may hand back the same object it mutates in place.
    this.lastView = { w: view.w, h: view.h };
    this.deps.apply(to);
  }

  /**
   * A `hold` step does not move the view, so nothing re-frames the drawing when
   * the viewport itself changes size — a wider canvas would show it off-centre.
   * Shifting the applied transform by half the size change keeps what the reader
   * was looking at in the same place on screen.
   */
  private keepFramed(current: Transform): void {
    const view = this.deps.view();
    const last = this.lastView;
    this.lastView = { w: view.w, h: view.h };
    if (last === null) return; // nothing framed yet: the caller keeps its view
    const dx = (view.w - last.w) / 2;
    const dy = (view.h - last.h) / 2;
    if (dx === 0 && dy === 0) return;
    this.applyView(panBy(this.painted(current), dx, dy));
  }

  private painted(current: Transform): Transform {
    return this.glide === null ? current : (this.deps.read?.() ?? current);
  }

  private isDuplicateGlide(to: Transform, durationMs: number): boolean {
    return !this.reduced && durationMs > 0 && this.glide !== null && this.destination !== null &&
      sameTransform(to, this.destination);
  }

  private cancelGlide(): void {
    if (this.glide !== null) this.glide.cancel();
    if (this.timer !== null) this.deps.clock.cancel(this.timer);
    this.glide = null;
    this.destination = null;
    this.timer = null;
  }
}

// SPDX-License-Identifier: GPL-3.0-only
// Injectable timing/animation ports (M5-WP2, PLAN §7): Clock for timers and
// AnimPlayer for element animations. Production wires systemClock + waapiPlayer
// (WAAPI); tests inject fakes — deterministic, no real timers in CI
// (handover protocol c). Shape mirrors what the app actually uses: no
// speculative surface.
export interface Clock {
  now(): number;
  /** One-shot timer; returns a token usable with cancel(). */
  delay(fn: () => void, ms: number): number;
  cancel(token: number): void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  delay: (fn, ms) => setTimeout(fn, ms) as unknown as number,
  cancel: (token) => clearTimeout(token),
};

export type Keyframe = Record<string, string | number>;

export interface AnimOpts {
  durationMs: number;
  /** CSS easing; 'linear' for progress-like motion (STYLE-GUIDE Motion). */
  easing?: string;
  /** Start offset (F-17 sequential-glow staggers parallel actors). */
  delayMs?: number;
  /** FLOW-02: repeat count; `Infinity` keeps bidirectional sparks ping-ponging. */
  iterations?: number;
  /** Keep the last keyframe applied — a token must stay at its endpoint. */
  fill?: 'none' | 'forwards';
}

export interface AnimHandle {
  cancel(): void;
  /** Freeze this animation where it stands (transport pause). */
  pause?(): void;
  /** Continue this animation after pause(); a no-op when it never froze. */
  resume?(): void;
  /** Jump this animation to its settled end state (a parked step). An endless
   * animation has no end to reach and freezes instead. */
  finish?(): void;
}

/**
 * Element-animation port. The handle IS the ownership record: a player keeps no
 * registry of what it started, so a transport control (pause, resume, settle,
 * cancel) can only ever reach the animation that owns the handle it was given.
 * One player instance per channel (flow beat, camera glide, illustration
 * preview) makes that identity explicit at the wiring site.
 */
export interface AnimPlayer {
  animate(el: Element, keyframes: Keyframe[], opts: AnimOpts): AnimHandle;
}

/** The WAAPI surface this port needs, typed narrowly: the DOM types expect
 * their own keyframe/option shape, and jsdom has no Element.animate at all. */
interface WaapiTiming {
  duration: number;
  easing: string;
  fill: 'none' | 'forwards';
  delay?: number;
  iterations?: number;
  getComputedTiming(): { iterations?: number };
}

interface WaapiAnimation {
  cancel(): void;
  pause?(): void;
  play?(): void;
  finish?(): void;
  playState?: string;
  effect?: WaapiTiming | null;
}

type WaapiTarget = Element & {
  animate?: (kf: Keyframe[], o: Omit<WaapiTiming, 'getComputedTiming'>) => WaapiAnimation;
};

/** Handle for a scene without WAAPI (jsdom smoke renders): nothing to control. */
const INERT: AnimHandle = { cancel: () => {} };

/** Build a WAAPI-backed player (browsers). Each call returns an independent
 * player: it holds no animation registry, so pause/resume/finish/cancel reach
 * exactly the animation whose handle they are called on. jsdom has no
 * Element.animate — guarded, degraded to an inert handle so component smoke
 * renders stay silent. */
export const waapiPlayer = (): AnimPlayer => ({
  animate: (el, keyframes, opts) => {
    const start = (el as WaapiTarget).animate;
    if (typeof start !== 'function') return INERT;
    const anim = start.call(el, keyframes, {
      duration: opts.durationMs,
      easing: opts.easing ?? 'linear',
      fill: opts.fill ?? 'none',
      delay: opts.delayMs ?? 0,
      iterations: opts.iterations ?? 1,
    });
    if (anim === undefined) return INERT;
    return {
      cancel: () => anim.cancel(),
      // Only an animation that is actually running is frozen: pausing a settled
      // one would leave a resume() able to replay it from the top.
      pause: () => {
        if (anim.playState === 'running') anim.pause?.();
      },
      resume: () => {
        if (anim.playState === 'paused') anim.play?.();
      },
      finish: () => {
        // A repainting (infinite) spark has no end to jump to; freezing it is
        // the honest settled state. An animation that already ran out is
        // settled — finishing it again would throw.
        if (anim.playState === 'finished') return;
        const iterations = anim.effect?.getComputedTiming().iterations;
        if (iterations === Infinity) anim.pause?.();
        else anim.finish?.();
      },
    };
  },
});

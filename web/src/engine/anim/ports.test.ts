// SPDX-License-Identifier: GPL-3.0-only
// AnimPlayer handling (UX-adoption plan §4 Goal 9): a player keeps no registry,
// so pause/resume/finish/cancel act on exactly the animation whose handle they
// are called on — a camera glide can never be frozen or settled by a flow
// transport control.
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { waapiPlayer, type Keyframe } from './ports';

interface FakeAnimation {
  playState: string;
  calls: string[];
  cancel(): void;
  pause(): void;
  play(): void;
  finish(): void;
  effect: { getComputedTiming(): { iterations?: number } } | null;
}

/** Element with a WAAPI stand-in: jsdom has no Element.animate at all. */
const mkEl = (iterations: number = 1): { el: Element; anim: FakeAnimation } => {
  const calls: string[] = [];
  const anim: FakeAnimation = {
    playState: 'running',
    calls,
    effect: { getComputedTiming: () => ({ iterations }) },
    cancel: () => {
      calls.push('cancel');
      anim.playState = 'idle';
    },
    pause: () => {
      calls.push('pause');
      anim.playState = 'paused';
    },
    play: () => {
      calls.push('play');
      anim.playState = 'running';
    },
    finish: () => {
      calls.push('finish');
      anim.playState = 'finished';
    },
  };
  const el = document.createElement('div');
  Object.defineProperty(el, 'animate', {
    value: (_kf: Keyframe[]) => anim,
    configurable: true,
  });
  return { el, anim };
};

describe('waapiPlayer handle ownership', () => {
  it('controls only its own animation', () => {
    const player = waapiPlayer();
    const a = mkEl();
    const b = mkEl();
    const first = player.animate(a.el, [], { durationMs: 100 });
    player.animate(b.el, [], { durationMs: 100 });

    first.pause?.();
    expect(a.anim.calls).toEqual(['pause']);
    expect(b.anim.calls).toEqual([]);

    first.resume?.();
    expect(a.anim.calls).toEqual(['pause', 'play']);
    expect(b.anim.calls).toEqual([]);

    first.finish?.();
    expect(a.anim.calls).toEqual(['pause', 'play', 'finish']);
    expect(b.anim.calls).toEqual([]);

    first.cancel();
    expect(a.anim.calls.at(-1)).toBe('cancel');
    expect(b.anim.calls).toEqual([]);
  });

  it('freezes an endless animation on settle instead of finishing it', () => {
    const { el, anim } = mkEl(Infinity);
    const handle = waapiPlayer().animate(el, [], { durationMs: 100, iterations: Infinity });
    handle.finish?.();
    // A ping-pong spark has no end frame; freezing is the honest settled state.
    expect(anim.calls).toEqual(['pause']);
  });

  it('leaves an already settled animation alone', () => {
    const { el, anim } = mkEl();
    anim.playState = 'finished';
    const handle = waapiPlayer().animate(el, [], { durationMs: 100 });
    handle.finish?.();
    handle.resume?.();
    expect(anim.calls).toEqual([]);
  });

  it('does not freeze an animation that is not running', () => {
    const { el, anim } = mkEl();
    anim.playState = 'idle';
    waapiPlayer().animate(el, [], { durationMs: 100 }).pause?.();
    expect(anim.calls).toEqual([]);
  });

  it('degrades to an inert handle without WAAPI', () => {
    const el = document.createElement('div'); // no Element.animate in jsdom
    const handle = waapiPlayer().animate(el, [], { durationMs: 100 });
    expect(() => {
      handle.cancel();
      handle.pause?.();
      handle.resume?.();
      handle.finish?.();
    }).not.toThrow();
  });

  it('gives every player its own channel with no shared state', () => {
    const one = waapiPlayer();
    const two = waapiPlayer();
    const a = mkEl();
    const b = mkEl();
    const ha = one.animate(a.el, [], { durationMs: 10 });
    two.animate(b.el, [], { durationMs: 10 });
    ha.cancel();
    expect(a.anim.calls).toEqual(['cancel']);
    expect(b.anim.calls).toEqual([]);
  });
});

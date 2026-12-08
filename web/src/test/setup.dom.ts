// SPDX-License-Identifier: GPL-3.0-only
// jsdom setup loaded before every test file (vitest `setupFiles`). CodeMirror's
// measuring code calls Range.getClientRects, which jsdom does not implement
// (the uncaught rAF-driven measure exception poisoned full runs randomly); a
// no-op stub keeps the editor tests deterministic. Real browsers implement it —
// production measurement is unaffected. Node-environment files have no Range
// and are untouched.
import { beforeEach } from 'vitest';
import { LOCAL_WORKSPACE_KEY } from '../workspace/store/local';

/**
 * Frame callbacks, which jsdom does not provide unless it runs in visual mode.
 *
 * Their absence is not neutral: Preact records whether frames exist the first time it
 * defers an effect, then calls `cancelAnimationFrame` by name from a timer. A test that
 * stubs the pair to control timing and then unstubs it therefore leaves Preact calling a
 * global that no longer exists — a `ReferenceError` thrown from the timer, after the test
 * has already passed, which fails the whole run on a slower machine. Providing both for
 * every DOM file keeps that flag honest. A test that wants frames to be absent stubs them
 * away deliberately.
 */
// Frame timers, shared by every call so a frame installed by one call is still
// cancellable by a pair restored by another.
const frameTimers = new Map<number, ReturnType<typeof setTimeout>>();
let nextFrame = 1;

export function installFrames(): void {
  const globals = globalThis as unknown as Record<string, unknown>;
  // Installed one by one, and only the missing half: an environment that has
  // `requestAnimationFrame` without `cancelAnimationFrame` is the state that makes
  // Preact throw (it decides once, then cancels from a timer), so half a pair is
  // never left in place.
  const implementations = {
    requestAnimationFrame: (callback: (time: number) => void): number => {
      const id = nextFrame++;
      frameTimers.set(id, setTimeout(() => {
        frameTimers.delete(id);
        callback(Date.now());
      }, 16));
      return id;
    },
    cancelAnimationFrame: (id: number): void => {
      const timer = frameTimers.get(id);
      if (timer === undefined) return;
      clearTimeout(timer);
      frameTimers.delete(id);
    },
  };
  for (const [name, implementation] of Object.entries(implementations)) {
    if (typeof globals[name] === 'function') continue;
    globals[name] = implementation;
  }
}

installFrames();

beforeEach(() => {
  // F-10: the shell collapses the code pane below 1440 px (canvas-first). jsdom
  // reports 1024, which would hide the editor from every component test — pin
  // the design width so the chrome under test is the desktop layout.
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
  }
  // jsdom keeps Web Storage for the whole file, so the Web Storage workspace
  // backend would carry one test's workspace (and its panel layout) into the
  // next. Every other backend is absent in jsdom and cannot leak like this.
  try {
    globalThis.localStorage?.removeItem(LOCAL_WORKSPACE_KEY);
  } catch {
    // Blocked Web Storage: nothing to isolate.
  }
  const rangeCtor = (globalThis as unknown as { Range?: new () => Range }).Range;
  if (rangeCtor === undefined) return; // node environment — nothing to stub
  const proto = rangeCtor.prototype as unknown as Record<string, unknown>;
  if (typeof proto.getClientRects !== 'function') {
    proto.getClientRects = () => ({
      length: 0,
      item: () => null,
      [Symbol.iterator]: function* () {},
    });
  }
  if (typeof proto.getBoundingClientRect !== 'function') {
    proto.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0,
      toJSON: () => ({}),
    });
  }
});

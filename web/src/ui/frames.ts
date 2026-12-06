// SPDX-License-Identifier: GPL-3.0-only
// One frame pair, so scheduling and cancelling cannot disagree. `requestAnimationFrame`
// is not guaranteed to exist (jsdom without visual mode, older engines), and
// `cancelAnimationFrame` is not guaranteed merely because the first one was — guarding
// only the schedule leaves the cleanup calling an undefined global, which is a
// ReferenceError thrown from a component's teardown, where nothing can catch it.

/**
 * Run `callback` on the next animation frame, or immediately where the environment has
 * no frames. Returns the cancel, which is always safe to call.
 */
export function onNextFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame !== 'function') {
    callback();
    return () => {};
  }
  const id = requestAnimationFrame(callback);
  if (typeof cancelAnimationFrame !== 'function') return () => {};
  return () => cancelAnimationFrame(id);
}

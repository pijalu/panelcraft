// SPDX-License-Identifier: GPL-3.0-only
// Presentation fullscreen (bugs.md "Presentation has no fullscreen mode"): the
// browser's own Fullscreen API, treated as an optional capability. The
// presentation stays usable whether the request is granted, refused or absent,
// so every outcome is a value here and never a thrown error. Pure functions, so
// the three outcomes are testable without a browser; `usePresentFullscreen`
// owns the DOM wiring.

export type FullscreenOutcome = 'granted' | 'refused' | 'unsupported';

/** The one method the API needs from an element. */
export interface FullscreenHost {
  requestFullscreen?: () => Promise<unknown> | undefined;
}

/** The one method, plus the state, the API needs from the document. */
export interface FullscreenDocument {
  fullscreenElement?: Element | null;
  exitFullscreen?: () => Promise<unknown> | undefined;
}

/** True when an element can be asked at all (`false` in embedded/older views). */
export function canRequestFullscreen(host: FullscreenHost | null | undefined): boolean {
  return typeof host?.requestFullscreen === 'function';
}

/** True while some element holds the screen — ours or the page's own. */
export function isFullscreen(doc: FullscreenDocument | null | undefined): boolean {
  return doc?.fullscreenElement != null;
}

/**
 * Ask for the screen. A refusal (not a user gesture, permissions policy, an
 * embedded frame) and a missing API are outcomes the presentation reports, not
 * errors that stop it.
 */
export async function requestFullscreenOn(
  host: FullscreenHost | null | undefined,
): Promise<FullscreenOutcome> {
  if (!canRequestFullscreen(host)) return 'unsupported';
  try {
    await host?.requestFullscreen?.();
    return 'granted';
  } catch {
    return 'refused';
  }
}

/** Give the screen back, but only if something is holding it. */
export async function leaveFullscreen(doc: FullscreenDocument | null | undefined): Promise<void> {
  if (!isFullscreen(doc) || typeof doc?.exitFullscreen !== 'function') return;
  try {
    await doc.exitFullscreen();
  } catch {
    // The browser already left fullscreen (Escape, a tab switch): nothing to do.
  }
}

// SPDX-License-Identifier: GPL-3.0-only
// Which screen the shell shows. Two views, one rule: the Diagrams home is the
// normal entry point, and the only things that override it are a URL that names
// a presentation (a link someone pasted means "show me this flow, not a grid")
// and the editor itself once a drawing is open.
//
// Kept pure and separate from `App` so the rule is testable without mounting the
// shell — the startup decision is exactly the kind of thing that silently drifts.
export type AppView = 'diagrams' | 'editor';

/** True when the URL names a presentation flow (`#present=…`, `#present`). */
/** The presentation fragment, and only it: `#presents` is somebody's heading. */
const PRESENT_ANCHOR = /^#present(?:=|$)/;

export function hasPresentAnchor(hash: string): boolean {
  return PRESENT_ANCHOR.test(hash);
}

/**
 * The view a fresh page load starts in. A presentation link is honoured;
 * everything else lands on the home, including a restored workspace — the home
 * shows exactly the drawings that were there, so nothing is hidden by it.
 */
export function initialView(hash: string): AppView {
  return hasPresentAnchor(hash) ? 'editor' : 'diagrams';
}

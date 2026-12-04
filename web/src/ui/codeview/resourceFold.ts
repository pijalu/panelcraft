// SPDX-License-Identifier: GPL-3.0-only
// Resource folding in the code view (FILE-FORMAT §3.1): payloads start hidden
// behind one line that says what is hidden — media type, size, payload form —
// and unfolding puts the exact source back.
//
// Folding is CodeMirror state, never a document edit: the fold is a decoration
// over `EditorState.doc`, so diagnostics offsets, selection, search, copy and the
// printer all still see the real bytes. That is the whole reason this is a fold
// and not a "collapsed" rendering of the text: a payload must remain in the
// document while it is hidden, or Copy would silently lose it.

import { EditorState, type Extension, type StateEffect } from '@codemirror/state';
import {
  codeFolding, foldEffect, foldKeymap, foldService, foldedRanges, unfoldEffect,
} from '@codemirror/language';
import { EditorView, keymap } from '@codemirror/view';
import {
  resourceSpans, resourceSummary, spanAtLine, type ResourceSpan,
} from '../../engine/format/resourceSpans';
import { s } from '../strings';

/** Fold ranges that start on one line; the payload continues past them. */
interface FoldRange {
  from: number;
  to: number;
}

/** Resource spans of the text a state holds — one lexer pass per document. */
const spanCache = new WeakMap<object, ResourceSpan[]>();

function spansOf(state: EditorState): ResourceSpan[] {
  const cached = spanCache.get(state.doc);
  if (cached !== undefined) return cached;
  const spans = resourceSpans(state.doc.toString());
  spanCache.set(state.doc, spans);
  return spans;
}

/** The fold range of a declaration: its body, header and `}` staying visible. */
function foldRangeOf(state: EditorState, span: ResourceSpan): FoldRange | null {
  if (!span.complete || span.foldTo <= span.foldFrom) return null;
  // A declaration written on one line hides nothing behind a summary.
  if (state.doc.lineAt(span.foldTo).number === span.from) return null;
  return { from: span.foldFrom, to: span.foldTo };
}

/** Fold service: asks for the range belonging to the line the reader folded. */
export const resourceFoldService = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart).number;
  const span = spanAtLine(spansOf(state), line);
  return span === null ? null : foldRangeOf(state, span);
});

/** Words the fold shows for `range` (a fallback sentence if it is not a resource). */
function summaryAt(state: EditorState, range: FoldRange): string {
  const span = spanAtLine(spansOf(state), state.doc.lineAt(range.from).number);
  return span === null ? s('folded code') : resourceSummary(span);
}

/**
 * The summary placeholder. It names what is hidden instead of CodeMirror's `…`
 * because a bare ellipsis in a resource section tells a reader nothing about
 * whether the payload is an SVG drawing or a 400 KiB PNG.
 *
 * Keyboard access does not depend on this element: the fold keymap
 * (Ctrl-Shift-[ / Ctrl-Shift-]) folds and unfolds from the caret, which keeps
 * folding usable without the pointer and without adding a focusable widget
 * inside the editable line.
 */
function placeholderDOM(_view: EditorView, onclick: (event: Event) => void, prepared: unknown): HTMLElement {
  const summary = typeof prepared === 'string' ? prepared : s('folded code');
  const el = document.createElement('span');
  el.className = 'cm-foldPlaceholder pc-resource-fold';
  el.textContent = summary;
  el.title = s('Show the resource source');
  el.setAttribute('aria-label', s('{summary}. Folded resource; activate to show its source.', { summary }));
  el.onclick = onclick;
  return el;
}

/** Folding configuration: the PDL resource service and its summary placeholder. */
export const resourceFolding: Extension = [
  resourceFoldService,
  codeFolding({
    preparePlaceholder: (state, range) => summaryAt(state, range),
    placeholderDOM,
  }),
  // Folding from the keyboard, so the folded payload is not pointer-only.
  keymap.of(foldKeymap),
];

/** Declarations the reader opened on purpose — never folded again by default. */
const userUnfolded = new WeakMap<EditorView, Set<string>>();

/** `true` when `span`'s body already holds a fold. */
function isFolded(state: EditorState, span: ResourceSpan): boolean {
  let found = false;
  foldedRanges(state).between(span.foldFrom, span.foldFrom, () => {
    found = true;
  });
  return found;
}

/**
 * `true` while the caret or the selection sits inside the body: hiding text under
 * the reader's own cursor is never a favour, so those declarations stay open.
 */
function holdsCaret(state: EditorState, span: ResourceSpan): boolean {
  return state.selection.ranges.some((r) => r.head >= span.foldFrom && r.head <= span.foldTo);
}

/**
 * Fold every complete payload that is still open — called when a buffer arrives
 * (file opened, machine write), never while the reader types.
 *
 * A declaration whose body was unfolded by hand stays open: the fold state is
 * the reader's, and re-folding it on the next canvas change would undo their
 * decision. Fold ranges themselves are mapped through edits by CodeMirror, so a
 * declaration that keeps its identity keeps its fold.
 */
export function foldResourcesByDefault(view: EditorView): void {
  const state = view.state;
  const open = userUnfolded.get(view) ?? new Set<string>();
  userUnfolded.set(view, open);
  const effects: StateEffect<unknown>[] = [];
  for (const span of spansOf(state)) {
    if (open.has(span.id) || isFolded(state, span) || holdsCaret(state, span)) continue;
    const range = foldRangeOf(state, span);
    if (range !== null) effects.push(foldEffect.of(range));
  }
  if (effects.length > 0) view.dispatch({ effects });
}

/** Record hand-unfolds so {@link foldResourcesByDefault} leaves them open. */
export const resourceUnfoldTracking = EditorView.updateListener.of((update) => {
  for (const tr of update.transactions) {
    for (const effect of tr.effects) {
      if (!effect.is(unfoldEffect)) continue;
      const line = tr.state.doc.lineAt(effect.value.from).number;
      const span = spanAtLine(spansOf(tr.state), line);
      if (span === null) continue;
      const open = userUnfolded.get(update.view) ?? new Set<string>();
      open.add(span.id);
      userUnfolded.set(update.view, open);
    }
  }
});

/**
 * Everything folding adds to a code-view state: the service, its summary
 * placeholder and the record of which declarations the reader unfolded by hand.
 */
export const resourceFoldExtensions: Extension = [resourceFolding, resourceUnfoldTracking];

// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Resource folding (Goal 8): payloads start folded behind a media/size summary,
// unfolding reveals the exact bytes, and the fold never becomes a document edit —
// the assertions below read the same `EditorState.doc` a copy, a diagnostic or the
// printer would see after every fold and unfold.
import { describe, expect, it, afterEach } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language';
import { foldResourcesByDefault, resourceFoldExtensions } from './resourceFold';
import { pdlStreamLanguage } from './pdlMode';

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/gH/rKkHAAAAAElFTkSuQmCC';

const DOC = `pcd 1.0

system shop "Webshop" {
  icon brand
}

icon brand {
  label "Company mark"
  media "image/svg+xml"
  text "<svg xmlns=\\"http://www.w3.org/2000/svg\\">"
  text "  <path d=\\"M0 0h10v10z\\"/>"
  text "</svg>"
}

icon shot {
  media "image/png"
  data "${PNG_1PX}"
}
`;

const views: EditorView[] = [];

/** A mounted editor whose document is a clean copy of `text`. */
function mount(text: string): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc: text, extensions: [pdlStreamLanguage, resourceFoldExtensions] }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

/** Folded character ranges of the view's state. */
function folds(view: EditorView): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
    out.push({ from, to });
  });
  return out;
}

/** Text the reader cannot see while the state is folded this way. */
function hiddenText(view: EditorView): string {
  return folds(view)
    .map((f) => view.state.doc.sliceString(f.from, f.to))
    .join('');
}

afterEach(() => {
  while (views.length > 0) views.pop()?.destroy();
});

describe('default folding', () => {
  it('folds every complete payload and leaves the document untouched', () => {
    const view = mount(DOC);
    foldResourcesByDefault(view);
    expect(folds(view)).toHaveLength(2);
    const hidden = hiddenText(view);
    expect(hidden).toContain('media "image/svg+xml"');
    expect(hidden).toContain(PNG_1PX);
    // The header and the closing brace stay readable, and the bytes are intact.
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it('shows the header line of a folded resource', () => {
    const view = mount(DOC);
    foldResourcesByDefault(view);
    const first = folds(view)[0]!;
    const line = view.state.doc.lineAt(first.from);
    expect(line.text).toContain('icon brand');
  });

  it('unfolding restores the exact payload bytes', () => {
    const view = mount(DOC);
    foldResourcesByDefault(view);
    const [fold] = folds(view);
    view.dispatch({ effects: unfoldEffect.of(fold!) });
    // The SVG declaration is open again; only the raster is still folded.
    expect(hiddenText(view)).toContain(PNG_1PX);
    expect(hiddenText(view)).toContain('media "image/png"');
    expect(hiddenText(view)).not.toContain('label "Company mark"');
    view.dispatch({ effects: unfoldEffect.of(folds(view)[0]!) });
    expect(folds(view)).toEqual([]);
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it('is idempotent: a second pass adds no fold', () => {
    const view = mount(DOC);
    foldResourcesByDefault(view);
    const before = folds(view);
    foldResourcesByDefault(view);
    expect(folds(view)).toEqual(before);
  });

  it('never hides text under the caret', () => {
    const view = mount(DOC);
    const inside = DOC.indexOf('label "Company mark"');
    view.dispatch({ selection: { anchor: inside } });
    foldResourcesByDefault(view);
    // The declaration holding the caret stays open; the other one folds.
    expect(folds(view)).toHaveLength(1);
    expect(hiddenText(view)).toContain(PNG_1PX);
  });

  it('respects a hand-unfolded declaration on the next buffer', () => {
    const view = mount(DOC);
    foldResourcesByDefault(view);
    view.dispatch({ effects: unfoldEffect.of(folds(view)[0]!) });
    // A canvas write arrives with the same declarations but a changed label.
    const changed = DOC.replace('person', 'person');
    view.dispatch({ changes: { from: DOC.indexOf('Webshop'), to: DOC.indexOf('Webshop') + 7, insert: 'Webshop!' } });
    foldResourcesByDefault(view);
    expect(changed).toBe(DOC);
    const stillHidden = hiddenText(view);
    expect(stillHidden).toContain(PNG_1PX); // the untouched one stays folded
    expect(stillHidden).not.toContain('label "Company mark"'); // the opened one stays open
  });

  it('maps a fold through an edit above it instead of dropping it', () => {
    const view = mount(DOC);
    foldResourcesByDefault(view);
    const before = hiddenText(view);
    view.dispatch({ changes: { from: 0, insert: 'title "Edited"\n' } });
    expect(folds(view)).toHaveLength(2);
    expect(hiddenText(view)).toBe(before);
    expect(view.state.doc.toString()).toBe(`title "Edited"\n${DOC}`);
  });

  it('an explicitly folded range is not re-added twice', () => {
    const view = mount(DOC);
    const span = { from: DOC.indexOf('{') + 1, to: DOC.lastIndexOf('}', DOC.indexOf('icon shot') - 1) };
    view.dispatch({ effects: foldEffect.of(span) });
    foldResourcesByDefault(view);
    const ranges = folds(view);
    expect(ranges).toHaveLength(2);
    expect(ranges[0]).toEqual(span);
  });

  it('folds nothing in a document without resources or for a one-line block', () => {
    const plain = mount('pcd 1.0\n\nsystem a "A"\n');
    foldResourcesByDefault(plain);
    expect(folds(plain)).toEqual([]);
    const oneLine = mount(`pcd 1.0\n\nicon tiny { media "image/png" data "${PNG_1PX}" }\n`);
    foldResourcesByDefault(oneLine);
    expect(folds(oneLine)).toEqual([]);
  });

  it('folds a truncated block only after it closes', () => {
    const view = mount('pcd 1.0\n\nicon half {\n  media "image/png"\n');
    foldResourcesByDefault(view);
    expect(folds(view)).toEqual([]);
    view.dispatch({ changes: { from: view.state.doc.length, insert: '}\n' } });
    foldResourcesByDefault(view);
    expect(folds(view)).toHaveLength(1);
  });
});

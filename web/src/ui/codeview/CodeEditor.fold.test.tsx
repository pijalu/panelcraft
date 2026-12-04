// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// The code view's folded resource line (Goal 8, FILE-FORMAT §3.1): what a reader
// sees instead of a payload, and what still works while it is folded. These are
// DOM assertions — the editor state assertions live in resourceFold.test.ts.
import { describe, expect, it, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { EditorView } from '@codemirror/view';
import { CodeEditor } from './CodeEditor';
import { createSyncMachine, type SyncMachine } from './sync';

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/gH/rKkHAAAAAElFTkSuQmCC';

/** 1 KiB of Base64-shaped payload: a summary has to say something about size. */
const BIG_SVG = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'>${'<path d=\'M0 0h10v10z\'/>'.repeat(60)}</svg>`;

const DOC = `pcd 1.0

system shop "Webshop" {
  icon brand
}

icon brand {
  label "Company mark"
  media "image/svg+xml"
  text "${BIG_SVG}"
}

icon shot {
  media "image/png"
  data "${PNG_1PX}"
}
`;

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value() {
      return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) };
    },
  });
});
afterEach(cleanup);

function machine(initial = DOC): SyncMachine {
  const m = createSyncMachine({
    schedule: (fn) => {
      fn();
      return 0;
    },
    cancel: () => {},
    apply: () => {},
  });
  m.loadFile(initial);
  return m;
}

/** Folded-placeholder elements of the mounted editor. */
const placeholders = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('.pc-resource-fold')];

/** Visible text of the editor, one string per rendered line. */
const lines = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('.cm-line')].map((el) => el.textContent ?? '');

describe('folded resource line', () => {
  it('replaces each payload with one media/size summary', () => {
    render(<CodeEditor machine={machine()} />);
    const summaries = placeholders().map((el) => el.textContent);
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toMatch(/^image\/svg\+xml · [\d.]+ KiB$/);
    expect(summaries[1]).toBe('image/png · 69 B');
  });

  it('keeps the declaration header and the closing brace readable', () => {
    render(<CodeEditor machine={machine()} />);
    const text = lines().join('\n');
    expect(text).toContain('icon brand {');
    expect(text).toContain('icon shot {');
    expect(text).toContain('}');
    // The payload itself is not on screen while folded.
    expect(text).not.toContain(PNG_1PX);
    expect(text).not.toContain(BIG_SVG.slice(0, 80));
  });

  it('names itself for assistive technology', () => {
    render(<CodeEditor machine={machine()} />);
    const [first] = placeholders();
    expect(first?.getAttribute('aria-label')).toContain('image/svg+xml');
    expect(first?.getAttribute('aria-label')).toContain('Folded resource');
    expect(first?.getAttribute('title')).toBe('Show the resource source');
  });

  it('unfolds to the exact source on activation', () => {
    render(<CodeEditor machine={machine()} />);
    const [first] = placeholders();
    act(() => { first?.click(); });
    const text = lines().join('\n');
    expect(text).toContain(BIG_SVG);
    expect(placeholders()).toHaveLength(1); // the raster is still folded
  });

  it('keeps the exact bytes in the document, so a copy carries them', () => {
    render(<CodeEditor machine={machine()} />);
    const host = document.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(host);
    expect(view?.state.doc.toString()).toBe(DOC);
  });

  it('does not fold while the caret is inside the payload', () => {
    const m = machine();
    render(<CodeEditor machine={m} />);
    const host = document.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(host)!;
    act(() => {
      view.dispatch({ selection: { anchor: DOC.indexOf('label "Company mark"') } });
    });
    // Typing inside the declaration re-renders the buffer; the payload holding
    // the caret stays open, the other declaration keeps its fold.
    act(() => {
      view.dispatch({ changes: { from: DOC.indexOf('Company mark'), to: DOC.indexOf('Company') + 8, insert: 'Company' } });
    });
    expect(placeholders()).toHaveLength(1);
    expect(view.state.doc.toString()).toContain(BIG_SVG);
  });

  it('leaves the plain buffer untouched when there is nothing to fold', () => {
    render(<CodeEditor machine={machine('pcd 1.0\n\nsystem a "A"\n')} />);
    expect(placeholders()).toHaveLength(0);
  });
});

describe('folding a buffer that arrives by typing', () => {
  it('folds the payloads once the typed document settles', () => {
    // An empty file, then the document typed the way an author types it: the
    // machine writes nothing here (the buffer already holds the text), so the
    // fold has to follow the state settling rather than a machine write.
    const m = machine('pcd 1.0\n');
    render(<CodeEditor machine={m} />);
    expect(placeholders()).toHaveLength(0);
    const host = document.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(host)!;
    act(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: DOC } });
    });
    expect(placeholders()).toHaveLength(2);
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it('keeps the payload open while the reader is still typing in it', () => {
    const m = machine('pcd 1.0\n');
    render(<CodeEditor machine={m} />);
    const host = document.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(host)!;
    act(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: DOC } });
      view.dispatch({ selection: { anchor: DOC.indexOf('label "Company mark"') } });
    });
    // The declaration holding the caret is open; the untouched one is folded.
    expect(placeholders()).toHaveLength(1);
  });
});

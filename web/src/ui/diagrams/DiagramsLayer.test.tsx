// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// The layer's one rule: a hidden editor is not just out of sight, it takes no
// input. `inert` covers focus and pointer events; the browser's own editing
// commands (Undo above all) are not covered by it — Chromium delivers them to
// the last editing host even when that host is inert and not focused — so the
// layer has to refuse them itself while the home is showing.
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { DiagramLibrary } from './useDiagramLibrary';
import { DiagramPreviewStore } from './previewStore';
import { DiagramsLayer } from './DiagramsLayer';

afterEach(cleanup);

function libraryOf(view: 'diagrams' | 'editor'): DiagramLibrary {
  return {
    view,
    entries: [],
    previews: new DiagramPreviewStore(
      { render: async () => ({ kind: 'svg', svg: '<svg/>', width: 320, height: 180, diagnostics: [] }), dispose() {} },
      { read: () => null },
    ),
    theme: 'light',
    focusPath: null,
    open() {},
    back() {},
    showEditor() {},
    create() {},
    importFiles() {},
    openFile() {},
  };
}

function mountLayer(view: 'diagrams' | 'editor') {
  const seen: string[] = [];
  const { container, rerender } = render(
    <DiagramsLayer library={libraryOf(view)} workspaceName="ws" ready files={null}>
      <div class="fake-editor" contenteditable />
    </DiagramsLayer>,
  );
  const editor = () => container.querySelector('.fake-editor') as HTMLElement;
  // What the editor itself would see: its own listener on the editable host.
  editor().addEventListener('beforeinput', (e) => seen.push(`child:${e.type}`));
  /** A native editing command as the browser delivers it: cancelable, bubbling. */
  const native = (): Event => {
    const event = new Event('beforeinput', { bubbles: true, cancelable: true });
    editor().dispatchEvent(event);
    return event;
  };
  return { seen, editor, native, rerender };
}

describe('DiagramsLayer: a hidden editor takes no input', () => {
  it('refuses the browser\u2019s editing commands while the home is showing', () => {
    const { native, editor, seen } = mountLayer('diagrams');
    expect(editor().closest('[inert]')).not.toBeNull();
    const event = native();
    // Cancelled before the editor sees it: nothing for CodeMirror to adopt.
    expect(event.defaultPrevented).toBe(true);
    expect(seen).toEqual([]);
  });

  it('hands input back once the editor is the shown surface', () => {
    const { native, editor, seen, rerender } = mountLayer('diagrams');
    rerender(
      <DiagramsLayer library={libraryOf('editor')} workspaceName="ws" ready files={null}>
        <div class="fake-editor" contenteditable />
      </DiagramsLayer>,
    );
    expect(editor().closest('[inert]')).toBeNull();
    const event = native();
    expect(event.defaultPrevented).toBe(false);
    expect(seen).toEqual(['child:beforeinput']);
  });
});

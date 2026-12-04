// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// The code pane must not offer an editor before the open file's text is in the
// sync machine. The machine reports "clean" while it is still empty (nothing has
// been loaded yet), so an editor rendered on that signal invites a keystroke the
// incoming file text then overwrites — the document ends up duplicated and
// unparsable. The pane therefore gates on `loaded`, and this file pins that.
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/preact';
import { CodePane } from './CodePane';
import { createSyncMachine } from './codeview/sync';

function machine() {
  return createSyncMachine({
    schedule: (fn, ms) => setTimeout(fn, ms) as unknown as number,
    cancel: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
    apply: () => {},
  });
}

function mount(loaded: boolean) {
  const m = machine();
  return render(
    <CodePane
      machine={m}
      snapshot={m.snapshot()}
      loaded={loaded}
      onFormat={vi.fn()}
    />,
  );
}

describe('code pane readiness', () => {
  it('shows no editor while the file has not been loaded', () => {
    const { container } = mount(false);
    expect(container.querySelector('[data-testid="code-loading"]')).not.toBeNull();
    expect(container.querySelector('.cm-content')).toBeNull();
    // the chip is still readable, so the pane is not simply blank
    expect(container.querySelector('[data-testid="sync-state"]')).not.toBeNull();
  });

  it('shows the editor once the file is loaded', () => {
    const { container } = mount(true);
    expect(container.querySelector('[data-testid="code-loading"]')).toBeNull();
    expect(container.querySelector('.cm-editor')).not.toBeNull();
  });
});

describe('copy structure action (Goal 8)', () => {
  /** A machine holding `text` (typed, so the idle parse has run), then the pane. */
  function pane(text: string) {
    // Inline scheduler: the idle parse runs immediately, so the snapshot below is
    // the state the pane would show after typing stopped.
    const m = createSyncMachine({
      schedule: (fn) => { fn(); return 0; },
      cancel: () => {},
      apply: () => {},
    });
    m.loadFile('pcd 1.0\n\nsystem a "A"\n');
    // Typing is what moves the machine to `error`; loading a file only sets the buffer.
    m.textChanged(text);
    return render(
      <CodePane machine={m} snapshot={m.snapshot()} loaded onFormat={vi.fn()} />,
    );
  }

  const button = (c: Element): HTMLButtonElement =>
    c.querySelector<HTMLButtonElement>('[data-testid="copy-structure"]')!;
  const note = (c: Element): HTMLElement | null =>
    c.querySelector<HTMLElement>('[data-testid="copy-structure-note"]');

  it('offers the copy for a document that parsed, and says nothing', () => {
    const { container } = pane('pcd 1.0\n\nsystem a "A"\n');
    expect(button(container).disabled).toBe(false);
    expect(button(container).title).toBe(
      'Copy the document structure without its resource payloads',
    );
    expect(note(container)).toBeNull();
  });

  it('disables the copy with the reason visible while the code has an error', () => {
    const { container } = pane('pcd 1.0\n\nsystem\n');
    expect(button(container).disabled).toBe(true);
    const text = note(container)?.textContent ?? '';
    expect(text).toMatch(/The code has an error at \d+:\d+ \(E\d+\)\. Fix it to copy the structure\./);
    expect(note(container)?.getAttribute('role')).toBe('status');
  });
});

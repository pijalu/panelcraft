// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only

import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { chooseAppMenu, choosePanelAction } from '../test/menu';

async function mountReady(): Promise<void> {
  render(<App />);
  await act(async () => {});
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  for (const panel of ['code', 'props']) {
    // Code opens by default (no rail to expand); the others start collapsed.
    const expand = screen.queryByTestId(`expand-${panel}`);
    if (expand) fireEvent.click(expand);
  }
  expect(screen.getByTestId('code-pane')).not.toBeNull();
}

function codeView(): EditorView {
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement);
  if (!view) throw new Error('no EditorView in DOM');
  return view;
}

describe('UX-03 independent workspace browser panels', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(cleanup);

  it('keeps the dirty active tab and code buffer across a visit to the Files view', async () => {
    await mountReady();
    const view = codeView();
    act(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'pcd 1.0\nsystem' } });
    });
    // The tree is a view of the home now: reaching it must not disturb the
    // drawing that is still open in the editor behind it.
    fireEvent.click(screen.getByTestId('diagrams-view-files'));
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(screen.getByTestId('file-tree')).not.toBeNull();
    expect(screen.getByTestId('tab-untitled.pcd')).not.toBeNull();
    expect(view.state.doc.toString()).toBe('pcd 1.0\nsystem');
    expect(screen.queryByTestId('diverged-dialog')).toBeNull();

    fireEvent.click(screen.getByTestId('diagrams-view-cards'));
    expect(screen.getByTestId('tab-untitled.pcd')).not.toBeNull();
    expect(view.state.doc.toString()).toBe('pcd 1.0\nsystem');
  });

  it('opens Flow Steps independently and preserves its selection across remounts', async () => {
    await mountReady();
    const view = codeView();
    act(() => {
      view.dispatch({
        changes: {
          from: 0,
          to: view.state.doc.length,
          insert: 'pcd 1.0\nsystem web "Web"\nflow "Main" as main {\n  intro "Start"\n}',
        },
      });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(screen.queryByTestId('flow-pane')).toBeNull();
    chooseAppMenu('view-panel-flows');
    fireEvent.click(screen.getByTestId('flow-row-main'));
    expect(screen.getByTestId('flow-steps')).not.toBeNull();
    expect(screen.getByTestId('code-pane')).not.toBeNull();

    // Opening the Files view on the home leaves the Flow Steps editor mounted.
    fireEvent.click(screen.getByTestId('diagrams-view-files'));
    expect(screen.getByTestId('flow-steps')).not.toBeNull();
    fireEvent.click(screen.getByTestId('diagrams-view-cards'));
    choosePanelAction('flows', 'dock-flows-right');
    expect(screen.getByTestId('flow-steps')).not.toBeNull();
    choosePanelAction('flows', 'close-flows');
    chooseAppMenu('view-panel-flows');
    expect(screen.getByTestId('flow-steps')).not.toBeNull();
  });
});

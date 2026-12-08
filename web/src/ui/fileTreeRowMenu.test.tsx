// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// bugs.md item 6: the row actions were hover-only (`display: none` until
// `:hover`/`:focus-within`), so a reader who did not hover a row found no action
// menu at all. Every row now carries a hamburger at its right edge, always shown,
// which opens the same row menu the context menu opens.
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceManager } from '../workspace/workspace';
import { FileTree } from './FileTree';

afterEach(cleanup);

/** A tree with one file at the root and one inside a folder. */
function makeManager(): WorkspaceManager {
  const manager = new WorkspaceManager({ skipWelcome: true });
  manager.createFileAt('alpha.pcd', 'pcd 1.0\n');
  manager.createFileAt('docs/beta.pcd', 'pcd 1.0\n');
  return manager;
}

function renderTree(): { onOpen: ReturnType<typeof vi.fn> } {
  const onOpen = vi.fn();
  render(<FileTree manager={makeManager()} version={1} onOpen={onOpen} />);
  return { onOpen };
}

describe('file row action menu (bugs.md item 6)', () => {
  it('gives every row a hamburger, without hovering it first', () => {
    renderTree();
    const file = screen.getByTestId('tree-more-alpha.pcd');
    const folder = screen.getByTestId('tree-more-docs');
    // Visible because the control is always rendered — not because the row is
    // hovered: the CSS no longer hides it behind `:hover`.
    expect(file.getAttribute('aria-label')).toBe('File actions for alpha.pcd');
    expect(file.getAttribute('title')).toBe('File actions for alpha.pcd');
    expect(folder.getAttribute('aria-label')).toBe('File actions for docs');
    expect(file.hasAttribute('hidden')).toBe(false);
    expect(folder.hasAttribute('hidden')).toBe(false);
    // It must not start a drag: pressing it is not grabbing the row.
    expect(file.closest('[data-no-drag]')).not.toBeNull();
  });

  it('opens the shared row menu for a file, anchored to the hamburger', () => {
    const { onOpen } = renderTree();
    fireEvent.click(screen.getByTestId('tree-more-alpha.pcd'));
    const menu = screen.getByTestId('tree-context-menu');
    expect(menu).toBeTruthy();
    const labels = ['open', 'duplicate', 'rename', 'delete'].map(
      (id) => screen.getByTestId(`tree-ctx-${id}`).textContent,
    );
    expect(labels).toEqual(['Open', 'Duplicate', 'Rename', 'Delete']);
    // Opening a menu is not opening the file.
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('offers only rename and delete for a folder row', () => {
    renderTree();
    fireEvent.click(screen.getByTestId('tree-more-docs'));
    expect(screen.queryByTestId('tree-ctx-open')).toBeNull();
    expect(screen.queryByTestId('tree-ctx-duplicate')).toBeNull();
    expect(screen.getByTestId('tree-ctx-rename')).toBeTruthy();
    expect(screen.getByTestId('tree-ctx-delete')).toBeTruthy();
  });

  it('does not select the row or start a drag when pressed', () => {
    const { onOpen } = renderTree();
    const more = screen.getByTestId('tree-more-alpha.pcd');
    fireEvent.pointerDown(more, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(more, { clientX: 5, clientY: 5 });
    // A drag in progress would mark the row; a click would open the file.
    expect(document.querySelector('.tree-row.dragging')).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });
});

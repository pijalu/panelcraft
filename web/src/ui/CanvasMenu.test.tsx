// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// The canvas context menu's "New sub-diagram" entry (bugs.md item 3): the
// command is offered on exactly one selected element, and the menu never shows a
// live command that would do nothing.
import { describe, expect, it, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/preact';
import type { CanvasController } from './CanvasController';
import { CanvasMenu } from './CanvasMenu';

afterEach(cleanup);

/** The menu only reads the selection and the ordering capabilities. */
const ctrl = {
  canOrder: () => false,
  canPaste: () => false,
  snapshot: { selection: { objects: [], links: [] } },
} as unknown as CanvasController;

function mount(props: {
  objects?: string[];
  canCreateSubdiagram?: boolean;
  onCreate?: () => void;
}) {
  let created = 0;
  render(
    <CanvasMenu
      ctrl={ctrl}
      x={10}
      y={10}
      selectionCount={props.objects?.length ?? 0}
      selection={{ objects: props.objects ?? [], links: [] }}
      canCreateSubdiagram={props.canCreateSubdiagram ?? false}
      onNewSubdiagram={() => {
        created += 1;
        props.onCreate?.();
      }}
      onResetDiagramLayout={() => {}}
      onClose={() => {}}
    />,
  );
  return { created: () => created };
}

describe('canvas menu — new sub-diagram', () => {
  it('runs the command for the one selected element', () => {
    const calls = mount({ objects: ['api'], canCreateSubdiagram: true });
    fireEvent.click(screen.getByTestId('ctx-new-subdiagram'));
    expect(calls.created()).toBe(1);
  });

  it('is present but disabled when the selection cannot own a new drawing', () => {
    // A reader who selects nothing still learns the command exists, and the
    // entry explains itself instead of vanishing between two right-clicks.
    mount({ objects: [] });
    const entry = screen.getByTestId<HTMLButtonElement>('ctx-new-subdiagram');
    expect(entry.disabled).toBe(true);
  });
});

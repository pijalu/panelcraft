// SPDX-License-Identifier: GPL-3.0-only
// Canvas context menu contents (F-19): derives the available commands from the
// controller's selection so the menu never offers a no-op. Item 7 groups the
// advanced arrangement commands behind one submenu: the common actions
// (Properties, Duplicate, Copy, Paste, Delete) stay one click away, while
// align/distribute/equal-size — mostly disabled unless several objects are
// selected — no longer compete with them for attention.
import type { CanvasController } from './CanvasController';
import { s } from './strings';
import { ContextMenu, type ContextEntry, type MenuItem, type MenuGroup } from './ContextMenu';
import { routeResetTarget, type CommandSelection } from './commandPolicy';
import { runRouteReset } from './diagramCommands';

export interface CanvasMenuProps {
  ctrl: CanvasController;
  x: number;
  y: number;
  /** Object count in the current selection (menu enablement). */
  selectionCount: number;
  /** Link count in the current selection (UX08-WP08: inspect exactly one). */
  linkCount?: number;
  selection: CommandSelection;
  /**
   * "New sub-diagram": true when the selection is exactly one element that owns
   * no sub-diagram yet. `selection` already says which element that is.
   */
  canCreateSubdiagram?: boolean;
  onNewSubdiagram?: () => void;
  onResetDiagramLayout: () => void;
  onClose: () => void;
}

/** The six alignments, in reading order (used by the Arrange submenu). */
function alignItems(ctrl: CanvasController, enabled: boolean): MenuItem[] {
  return [
    { id: 'align-left', label: s('Align left'), onSelect: () => ctrl.alignSelected('left'), disabled: !enabled },
    { id: 'align-center-x', label: s('Align centre (horizontal)'), onSelect: () => ctrl.alignSelected('centerX'), disabled: !enabled },
    { id: 'align-right', label: s('Align right'), onSelect: () => ctrl.alignSelected('right'), disabled: !enabled },
    { id: 'align-top', label: s('Align top'), onSelect: () => ctrl.alignSelected('top'), disabled: !enabled },
    { id: 'align-center-y', label: s('Align middle (vertical)'), onSelect: () => ctrl.alignSelected('centerY'), disabled: !enabled },
    { id: 'align-bottom', label: s('Align bottom'), onSelect: () => ctrl.alignSelected('bottom'), disabled: !enabled },
    { id: 'distribute-x', label: s('Distribute horizontally'), onSelect: () => ctrl.distributeSelected('x'), disabled: ctrl.snapshot.selection.objects.length < 3 },
    { id: 'distribute-y', label: s('Distribute vertically'), onSelect: () => ctrl.distributeSelected('y'), disabled: ctrl.snapshot.selection.objects.length < 3 },
    { id: 'equal-size', label: s('Equal size'), onSelect: () => ctrl.equalSizeSelected(), disabled: !enabled },
  ];
}

/** The four ordering commands, in the order they stack (FILE-FORMAT §3). */
function orderItems(ctrl: CanvasController): MenuItem[] {
  return [
    { id: 'bring-to-front', label: s('Bring to front'), onSelect: () => ctrl.orderSelected('front'), disabled: !ctrl.canOrder('front') },
    { id: 'bring-forward', label: s('Bring forward'), onSelect: () => ctrl.orderSelected('forward'), disabled: !ctrl.canOrder('forward') },
    { id: 'send-backward', label: s('Send backward'), onSelect: () => ctrl.orderSelected('backward'), disabled: !ctrl.canOrder('backward') },
    { id: 'send-to-back', label: s('Send to back'), onSelect: () => ctrl.orderSelected('back'), disabled: !ctrl.canOrder('back') },
  ];
}

/** Objects, edges, canvas: direct commands, then one Arrange group. */
export function CanvasMenu({
  ctrl, x, y, selectionCount, linkCount = 0, selection,
  canCreateSubdiagram = false, onNewSubdiagram, onResetDiagramLayout, onClose,
}: CanvasMenuProps) {
  const many = selectionCount > 1;
  // UX08-WP08: the inspector exists for exactly one object or exactly one link;
  // the menu entry and Enter share controller.openProperties().
  const inspectable =
    (selectionCount === 1 && linkCount === 0) || (selectionCount === 0 && linkCount === 1);
  const canArrange = many || ctrl.snapshot.selection.objects.length >= 3;
  const arrange: MenuGroup = {
    id: 'arrange',
    label: s('Arrange'),
    // Alignment first (the common multi-selection task), then the four ordering
    // commands. They stay inside Arrange, so the top-level menu gains no entry.
    items: [...alignItems(ctrl, many), ...orderItems(ctrl)],
  };
  const items: ContextEntry[] = [
    {
      id: 'properties',
      label: s('Properties'),
      onSelect: () => ctrl.openProperties(),
      disabled: !inspectable,
    },
    {
      id: 'duplicate',
      label: s('Duplicate'),
      onSelect: () => ctrl.duplicateSelected(),
      disabled: selectionCount === 0,
    },
    {
      id: 'new-subdiagram',
      label: s('New sub-diagram'),
      // The command needs a document and a shell to open the child with; it is
      // offered here only when there is something to act on.
      onSelect: () => onNewSubdiagram?.(),
      disabled: !canCreateSubdiagram || onNewSubdiagram === undefined,
    },
    {
      id: 'copy',
      label: s('Copy'),
      onSelect: () => ctrl.copySelected(),
      disabled: selectionCount === 0,
    },
    {
      id: 'paste',
      label: s('Paste'),
      onSelect: () => ctrl.pasteCopied(),
      disabled: !ctrl.canPaste(),
    },
    {
      id: 'delete',
      label: s('Delete'),
      onSelect: () => ctrl.deleteSelection(),
      disabled: selectionCount === 0 && ctrl.snapshot.selection.links.length === 0,
    },
    // The group stays reachable (its entries explain themselves when disabled),
    // so no capability is removed by the regrouping.
    ...(canArrange ? [arrange] : [{ ...arrange, disabled: true } as MenuGroup]),
    {
      id: 'reset-diagram-layout',
      label: s('Reset diagram layout'),
      onSelect: onResetDiagramLayout,
    },
    ...(routeResetTarget(selection).kind === 'one'
      ? [{
        id: 'reset-route',
        label: s('Reset route'),
        onSelect: () => runRouteReset(ctrl, routeResetTarget(selection)),
      } as ContextEntry]
      : [{
        id: 'reset-all-routes',
        label: s('Reset all routes'),
        disabled: routeResetTarget(selection).kind === 'off',
        onSelect: () => runRouteReset(ctrl, routeResetTarget(selection)),
      } as ContextEntry]),
  ];
  return <ContextMenu x={x} y={y} items={items} onClose={onClose} />;
}

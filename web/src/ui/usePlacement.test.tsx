// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Drawing preference as App-side glue: adopt what the workspace restored, and make
// every change survive a reload. The mode is editor-only, so it lives in the
// workspace settings — never in the document the user is editing.
import { act, renderHook } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceManager } from '../workspace/workspace';
import { usePlacement } from './usePlacement';

function managerWith(canvasPlacement?: unknown) {
  const settings: { canvasPlacement?: unknown } = { canvasPlacement };
  const setSetting = vi.fn((key: string, value: unknown) => {
    if (key === 'canvasPlacement') settings.canvasPlacement = value;
  });
  return { manager: { settings, setSetting } as unknown as WorkspaceManager, settings, setSetting };
}

describe('usePlacement', () => {
  it('defaults to dropping a shape at the click', () => {
    const { manager } = managerWith(undefined);
    const { result } = renderHook(() => usePlacement(manager, true, 0));
    expect(result.current.mode).toBe('drop');
  });

  it('adopts the restored preference', () => {
    const { manager } = managerWith('draw');
    const { result } = renderHook(() => usePlacement(manager, true, 0));
    expect(result.current.mode).toBe('draw');
  });

  it('persists a change immediately so a reload keeps it', () => {
    const { manager, setSetting, settings } = managerWith('drop');
    const { result } = renderHook(() => usePlacement(manager, true, 0));
    act(() => result.current.setMode('draw'));
    expect(result.current.mode).toBe('draw');
    expect(setSetting).toHaveBeenCalledWith('canvasPlacement', 'draw');
    expect(settings.canvasPlacement).toBe('draw');
  });

  it('keeps a choice made before the workspace finished loading', () => {
    const { manager, settings } = managerWith('drop');
    let ready = false;
    const { result, rerender } = renderHook(() => usePlacement(manager, ready, 0));
    // The menu is usable while storage is still loading: the author picks draw.
    act(() => result.current.setMode('draw'));
    expect(settings.canvasPlacement).toBe('draw');
    ready = true;
    rerender();
    // Storage arriving does not undo the choice that is already persisted.
    expect(result.current.mode).toBe('draw');
  });

  it('re-adopts a value that changed in the workspace without a local choice', () => {
    const { manager, settings } = managerWith('drop');
    let version = 0;
    const { result, rerender } = renderHook(() => usePlacement(manager, true, version));
    expect(result.current.mode).toBe('drop');
    // Another tab (or a settings import) switched the preference to draw.
    settings.canvasPlacement = 'draw';
    version += 1;
    rerender();
    expect(result.current.mode).toBe('draw');
  });
});

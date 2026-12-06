// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// F-14 geometry commit: a gesture's positions are written after a short
// coalescing delay, and they must not be lost when the page goes away inside
// that window. The reported failure: drag an object, reload at once, and the
// object is back where it started because the timer died with the page.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/preact';
import { useGeometryCommit } from './useGeometryCommit';
import { WorkspaceManager } from '../workspace/workspace';
import { MemoryStorage } from '../workspace/store/memory';

const DOC = 'pcd 1.0\n\nsystem a "A"\nsystem b "B"\n';

/** A ready manager holding `DOC` as `untitled.pcd`, open and active. */
async function seeded(): Promise<WorkspaceManager> {
  const manager = new WorkspaceManager({ skipWelcome: true, storage: new MemoryStorage() });
  await manager.init();
  manager.createFileAt('untitled.pcd', DOC);
  return manager;
}

describe('geometry commit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes the moved position once the coalescing delay passes', async () => {
    const manager = await seeded();
    const commitDocRef = { current: null };
    const { result } = renderHook(() => useGeometryCommit(manager, commitDocRef));

    act(() => {
      result.current({ a: { x: 40, y: 24 } });
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(manager.text('untitled.pcd')).toContain('position a (40, 24)');
  });

  it('writes the pending positions when the page is hidden, before the delay', async () => {
    const manager = await seeded();
    const commitDocRef = { current: null };
    const { result } = renderHook(() => useGeometryCommit(manager, commitDocRef));

    act(() => {
      result.current({ a: { x: 40, y: 24 } });
    });
    // Nothing written yet: the gesture just ended.
    expect(manager.text('untitled.pcd')).not.toContain('position a');

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(manager.text('untitled.pcd')).toContain('position a (40, 24)');
  });

  it('writes nothing twice: the fired timer and a later hide do not repeat', async () => {
    const manager = await seeded();
    const commitDocRef = { current: null };
    const { result } = renderHook(() => useGeometryCommit(manager, commitDocRef));

    act(() => {
      result.current({ a: { x: 40, y: 24 } });
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    const afterTimer = manager.text('untitled.pcd');

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(manager.text('untitled.pcd')).toBe(afterTimer);
  });

  it('coalesces two gestures into one write that carries both', async () => {
    const manager = await seeded();
    const commitDocRef = { current: null };
    const { result } = renderHook(() => useGeometryCommit(manager, commitDocRef));

    act(() => {
      result.current({ a: { x: 40, y: 24 } });
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => {
      result.current({ b: { x: 200, y: 80 } });
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });

    const text = manager.text('untitled.pcd');
    expect(text).toContain('position a (40, 24)');
    expect(text).toContain('position b (200, 80)');
  });
});

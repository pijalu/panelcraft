// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onNextFrame } from './frames';

describe('onNextFrame', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('cancels what it scheduled, and cancelling twice is a no-op', () => {
    const cancel = vi.fn();
    let pending: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      pending = callback;
      return 7;
    });
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const run = vi.fn();

    const stop = onNextFrame(run);
    stop();
    stop();
    expect(cancel).toHaveBeenCalledWith(7);
    expect(run).not.toHaveBeenCalled();
    pending?.(0);
  });

  it('runs straight away where the environment has no frames', () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const run = vi.fn();

    const stop = onNextFrame(run);

    expect(run).toHaveBeenCalledOnce();
    expect(() => stop()).not.toThrow();
  });

  it('survives a frame request without a cancel', () => {
    // A global can arrive without the other (a test stubbing only one, jsdom without
    // visual mode); the cancel then has to do nothing instead of throwing.
    vi.stubGlobal('requestAnimationFrame', () => 3);
    vi.stubGlobal('cancelAnimationFrame', undefined);
    const run = vi.fn();

    const stop = onNextFrame(run);

    expect(run).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
  });
});

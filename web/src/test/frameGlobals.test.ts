// SPDX-License-Identifier: GPL-3.0-only
// The frame pair has to exist together. Preact decides once, when its hooks
// module loads, whether `requestAnimationFrame` is available, and then calls
// `cancelAnimationFrame` by name from a 35 ms paint timeout — so a realm that has
// the first without the second throws from a timer, after the test that caused it
// has already passed. The installer must fill in whichever half is missing.
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { installFrames } from './setup.dom';

const globals = globalThis as unknown as Record<string, unknown>;
const originals = {
  requestAnimationFrame: globals.requestAnimationFrame,
  cancelAnimationFrame: globals.cancelAnimationFrame,
};

function restore(): void {
  globals.requestAnimationFrame = originals.requestAnimationFrame;
  globals.cancelAnimationFrame = originals.cancelAnimationFrame;
}

afterEach(() => {
  vi.unstubAllGlobals();
  restore();
});

it('installs the canceller when only the frame request exists', () => {
  delete globals.cancelAnimationFrame;
  expect(typeof globals.requestAnimationFrame).toBe('function');
  installFrames();
  expect(typeof globals.cancelAnimationFrame).toBe('function');
});

it('installs the frame request when only the canceller exists', () => {
  delete globals.requestAnimationFrame;
  expect(typeof globals.cancelAnimationFrame).toBe('function');
  installFrames();
  expect(typeof globals.requestAnimationFrame).toBe('function');
});

it('leaves both halves callable after a test stubs and restores them', () => {
  delete globals.requestAnimationFrame;
  delete globals.cancelAnimationFrame;
  installFrames();
  let ran = false;
  vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
    ran = true;
    callback(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  (globals.requestAnimationFrame as (callback: (time: number) => void) => number)(() => {});
  expect(ran).toBe(true);
  vi.unstubAllGlobals();
  expect(typeof globals.requestAnimationFrame).toBe('function');
  expect(typeof globals.cancelAnimationFrame).toBe('function');
});

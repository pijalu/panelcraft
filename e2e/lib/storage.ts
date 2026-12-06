// SPDX-License-Identifier: GPL-3.0-only
//
// storage.ts — what the browser-backed workspace keeps, and how a scenario waits
// for it to be there.
//
// Since origin-private files became the preferred browser backend, a plain
// `page.goto('/')` no longer exercises IndexedDB. Specs whose whole point is
// that record (layout persistence, theme persistence, quota degradation) declare
// that intent instead of silently measuring a different store: the preferred
// backends are removed before the first script runs, so the app falls through to
// the legacy backend exactly as an older profile would.
//
// The reads at the bottom are for the opposite direction: a scenario that has to
// know the file is *written* before it reloads. The code view showing a line
// means the buffer has it; it does not mean the store has it yet.
import type { Page } from '@playwright/test';

/** Serialized into the page; must not reference module scope. */
export function legacyIndexedDbOnly(): void {
  Object.defineProperty(navigator.storage, 'getDirectory', { value: undefined, configurable: true });
  Object.defineProperty(window, 'localStorage', {
    get() {
      throw new DOMException('blocked for a legacy-storage spec', 'SecurityError');
    },
    configurable: true,
  });
}

/**
 * Read a file the app owns without racing its own save. Those files are written by
 * swapping a temporary file into place, so a read taken while the app is saving can
 * land on the file mid-swap and the browser then reports `NotReadableError` (the
 * reference was taken before the swap) or `NotFoundError` (the read lands between the
 * two names). Both clear within a few milliseconds — a probe of 18,784 reads running
 * concurrently with autosave saw 18 of them, all of these two kinds — so the read is
 * retried. Any other error, or a file that stays unreadable, still fails the test.
 */
export async function readQuietly<T>(read: () => Promise<T>, tries = 40): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const transient = /NotReadableError|NotFoundError/.test(String(error));
      if (!transient || attempt >= tries) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

/** Text of a file in the origin-private workspace, as the store currently holds it. */
export function opfsWorkspaceText(page: Page, name: string): Promise<string> {
  return readQuietly(() => page.evaluate(async (file) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('panelcraft-workspace');
    return (await (await dir.getFileHandle(file)).getFile()).text();
  }, name));
}

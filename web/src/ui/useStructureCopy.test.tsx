// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// "Copy structure without resources" (Goal 8): what the action offers, what it
// writes, and what it says when it wrote nothing. The copy itself is the shared
// printer's output (see engine/format/structureCopy.test.ts); this file is about
// the promise the button makes to the reader.
import { describe, expect, it, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/preact';
import { afterEach } from 'vitest';
import { copyAvailability, useStructureCopy, type StructureCopyHandle } from './useStructureCopy';
import type { SyncSnapshot } from './codeview/sync';

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/gH/rKkHAAAAAElFTkSuQmCC';

const DOC = `pcd 1.0

system shop "Webshop" {
  icon brand
}

icon brand {
  media "image/svg+xml"
  text "<svg xmlns=\\"http://www.w3.org/2000/svg\\"><path d=\\"M0 0h10v10z\\"/></svg>"
}

icon shot {
  media "image/png"
  data "${PNG_1PX}"
}
`;

const snapshot = (over: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  state: 'clean',
  codeText: DOC,
  diagnostics: [],
  divergedFromSaved: false,
  ...over,
});

/** Mounts the action and hands its handle (and its button) back to the test. */
function mount(writeText: (text: string) => Promise<void>): {
  handle: () => StructureCopyHandle;
  button: HTMLButtonElement;
} {
  let current: StructureCopyHandle | null = null;
  function Harness(): preact.JSX.Element {
    current = useStructureCopy({ snapshot: snapshot(), writeText });
    return <button type="button" onClick={() => { void current!.copy(); }}>copy</button>;
  }
  const { container } = render(<Harness />);
  return {
    handle: () => {
      if (current === null) throw new Error('harness did not render');
      return current;
    },
    button: container.querySelector('button')!,
  };
}

afterEach(cleanup);

describe('copyAvailability', () => {
  it('offers the copy while the code is clean', () => {
    expect(copyAvailability(snapshot())).toEqual({ available: true, reason: null });
  });

  it('explains itself while the buffer is still being applied', () => {
    const availability = copyAvailability(snapshot({ state: 'editing' }));
    expect(availability.available).toBe(false);
    expect(availability.reason).toContain('still being applied');
  });

  it('names the error that blocks it', () => {
    const availability = copyAvailability(snapshot({
      state: 'error',
      diagnostics: [{ code: 'E121', message: 'icon declaration requires text', line: 7, col: 3, severity: 'error' }],
    }));
    expect(availability.available).toBe(false);
    expect(availability.reason).toBe('The code has an error at 7:3 (E121). Fix it to copy the structure.');
  });

  it('explains an error state that carries no diagnostic', () => {
    const availability = copyAvailability(snapshot({ state: 'error' }));
    expect(availability.available).toBe(false);
    expect(availability.reason).toContain('still being applied');
  });
});

describe('useStructureCopy', () => {
  it('writes the printed structure and reports the size', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    const harness = mount(writeText);
    await harness.handle().copy();
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]![0];
    expect(copied).toContain('icon brand'); // the reference stays
    expect(copied).not.toContain(PNG_1PX); // the payload does not
    expect(copied).not.toContain('core'); // nothing invented
    expect(harness.handle().message).toEqual({
      kind: 'ok',
      text: `Copied the structure without its resources (${sizeOf(copied)}).`,
    });
  });

  it('reports a clipboard refusal as a failure', async () => {
    const writeText = vi.fn(async () => { throw new Error('denied'); });
    const harness = mount(writeText);
    await harness.handle().copy();
    await waitFor(() => expect(harness.handle().message?.kind).toBe('error'));
    expect(harness.handle().message?.text).toContain('refused clipboard access');
    expect(harness.handle().message?.text).not.toContain('Copied');
  });

  it('copies nothing and says why when the buffer has no document', async () => {
    const writeText = vi.fn(async () => {});
    let handle: StructureCopyHandle | null = null;
    function Harness(): preact.JSX.Element {
      handle = useStructureCopy({
        snapshot: snapshot({ state: 'error', codeText: 'pcd 1.0\n\nsystem\n' }),
        writeText,
      });
      return <p>{handle.message?.text ?? 'idle'}</p>;
    }
    render(<Harness />);
    await handle!.copy();
    await waitFor(() => expect(handle!.message?.kind).toBe('error'));
    expect(writeText).not.toHaveBeenCalled();
    expect(handle!.message?.text).toContain('Nothing was copied');
  });

  it('dismisses the outcome sentence', async () => {
    const writeText = vi.fn(async () => {});
    const harness = mount(writeText);
    await harness.handle().copy();
    await waitFor(() => expect(harness.handle().message).not.toBeNull());
    harness.handle().dismiss();
    await waitFor(() => expect(harness.handle().message).toBeNull());
    expect(writeText).toHaveBeenCalledTimes(1); // dismissing copies nothing
  });
});

/** Size wording of a copied text, mirroring the handle's own formatter. */
function sizeOf(text: string): string {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  return `${kib < 10 ? kib.toFixed(1) : Math.round(kib)} KiB`;
}

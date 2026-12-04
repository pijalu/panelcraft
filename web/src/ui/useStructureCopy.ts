// SPDX-License-Identifier: GPL-3.0-only
// "Copy structure without resources" (Goal 8) — the action, its availability and
// the sentence each outcome leaves behind.
//
// Two rules shape this file. The copy is the printer's output (see
// engine/format/structureCopy.ts), so it is only offered for text the app itself
// has parsed and applied; while the buffer is mid-edit or broken there is no
// document to describe, and the action says so instead of copying a guess. And
// the outcome is reported as what happened: a clipboard refusal is a failure, not
// a quiet success, because a reader who pastes whatever the clipboard holds next
// deserves to know the copy never arrived.

import { useCallback, useState } from 'preact/hooks';
import { structureCopy } from '../engine/format/structureCopy';
import { formatByteSize } from '../engine/format/resourceSpans';
import type { SyncSnapshot } from './codeview/sync';
import { s, type StringKey } from './strings';

/** What the button may say about itself before it is pressed. */
export interface CopyAvailability {
  available: boolean;
  /** Why the action is unavailable; `null` while it is available. */
  reason: string | null;
}

/** Outcome of the last attempt, worded for a status line. */
export interface CopyMessage {
  kind: 'ok' | 'error';
  text: string;
}

export interface StructureCopyHandle extends CopyAvailability {
  /** Title (tooltip) for the button: what the action does, or why it is off. */
  title: string;
  message: CopyMessage | null;
  copy(): Promise<void>;
  dismiss(): void;
}

/**
 * Availability from the sync state alone: `clean` means the buffer parsed and is
 * the canonical print of the document the canvas shows, which is exactly the
 * document the copy describes.
 */
export function copyAvailability(snapshot: SyncSnapshot): CopyAvailability {
  if (snapshot.state === 'clean') return { available: true, reason: null };
  const first = snapshot.diagnostics.find((d) => d.severity === 'error') ?? snapshot.diagnostics[0];
  if (snapshot.state === 'error' && first !== undefined) {
    return {
      available: false,
      reason: s('The code has an error at {line}:{col} ({code}). Fix it to copy the structure.', {
        line: first.line,
        col: first.col,
        code: first.code ?? '',
      }),
    };
  }
  return { available: false, reason: s('The code is still being applied. The copy follows the document once it is.') };
}

const KEY: StringKey = 'Copy the document structure without its resource payloads';

/** Write text to the clipboard; the browser is allowed to refuse. */
const writeClipboard = async (text: string): Promise<void> => {
  await navigator.clipboard.writeText(text);
};

export interface StructureCopyDeps {
  snapshot: SyncSnapshot;
  /** Overridable for tests: the app uses the real clipboard. */
  writeText?: (text: string) => Promise<void>;
}

/** The action and its reporting, as one handle the pane renders. */
export function useStructureCopy(deps: StructureCopyDeps): StructureCopyHandle {
  const [message, setMessage] = useState<CopyMessage | null>(null);
  const availability = copyAvailability(deps.snapshot);
  const writeText = deps.writeText ?? writeClipboard;
  const copy = useCallback(async (): Promise<void> => {
    const result = structureCopy(deps.snapshot.codeText);
    if (!result.ok) {
      setMessage({ kind: 'error', text: s('Nothing was copied: {reason}', { reason: result.message }) });
      return;
    }
    const size = formatByteSize(new TextEncoder().encode(result.text).length);
    try {
      await writeText(result.text);
      setMessage({ kind: 'ok', text: s('Copied the structure without its resources ({size}).', { size }) });
    } catch {
      setMessage({
        kind: 'error',
        text: s('The browser refused clipboard access. Select the code and copy it with your keyboard instead.'),
      });
    }
  }, [deps.snapshot, writeText]);
  return {
    ...availability,
    title: availability.reason ?? s(KEY),
    message,
    copy,
    dismiss: () => setMessage(null),
  };
}

// SPDX-License-Identifier: GPL-3.0-only
// Code pane (M4-WP1/WP3): header (title, sync-state chip, Format button) +
// the CodeMirror editor. Presentational — all sync logic lives in the
// machine (codeview/sync.ts) and its App-side wiring (useCodeSync.ts).
import type { SyncMachine, SyncSnapshot } from './codeview/sync';
import { CodeEditor } from './codeview/CodeEditor';
import { useStructureCopy, type StructureCopyHandle } from './useStructureCopy';
import { s } from './strings';

export interface CodePaneProps {
  machine: SyncMachine;
  snapshot: SyncSnapshot;
  /**
   * The machine holds the open file's text. Until then the editor is not shown:
   * an empty buffer that merely reports "clean" must never accept typing, or the
   * incoming file text would overwrite what the user just wrote.
   */
  loaded?: boolean;
  /** Format button / Shift-Alt-F hook (FR-K4). */
  onFormat: () => void;
  /** Hide the pane while keeping CodeMirror and its document history mounted. */
  collapsed?: boolean;
  /** F-22: canvas ↔ code mapping hooks. */
  revealRef?: { current: ((id: string) => void) | null };
  onCaretObject?: (id: string | null) => void;
}

/** Split-pane code view for the active file. */
export function CodePane({ machine, snapshot, loaded = true, onFormat, collapsed = false, revealRef, onCaretObject }: CodePaneProps) {
  // Goal 8: the structure copy describes the machine's own document, so the pane
  // owns the action — no shell wiring, and the button cannot drift from the buffer.
  const structureCopy = useStructureCopy({ snapshot });
  return (
    <section
      class="code-pane"
      data-testid="code-pane"
      aria-label={s('Code view')}
      hidden={collapsed}
      style={{ display: collapsed ? 'none' : undefined }}
    >
      <header class="code-pane-head">
        <span class="panel-title">{s('Code')}</span>
        <span
          class="muted"
          data-testid={collapsed ? undefined : 'sync-state'}
          data-sync-state={snapshot.state}
          data-diverged={String(snapshot.divergedFromSaved)}
        >
          {snapshot.state}
        </span>
        <button
          type="button"
          class="code-pane-btn"
          data-testid="format-code"
          title={s('Format the PDL buffer (Shift+Alt+F)')}
          onClick={onFormat}
        >
          {s('Format')}
        </button>
        <StructureCopyButton copy={structureCopy} />
      </header>
      <StructureCopyNote copy={structureCopy} />
      {loaded ? (
        <CodeEditor machine={machine} revealRef={revealRef} onCaretObject={onCaretObject} />
      ) : (
        <p class="muted panel-empty" data-testid="code-loading">
          {s('Loading the file…')}
        </p>
      )}
    </section>
  );
}

/**
 * Goal 8: copies the document with its resource payloads left out. The button is
 * disabled with a reason rather than hidden, so the action stays discoverable and
 * a reader who wonders why it is off gets an answer under the header.
 */
function StructureCopyButton({ copy }: { copy: StructureCopyHandle }) {
  return (
    <button
      type="button"
      class="code-pane-btn"
      data-testid="copy-structure"
      title={copy.title}
      aria-describedby="copy-structure-note"
      disabled={!copy.available}
      onClick={() => { void copy.copy(); }}
    >
      {s('Copy structure')}
    </button>
  );
}

/** The reason the action is unavailable, or what the last attempt did. */
function StructureCopyNote({ copy }: { copy: StructureCopyHandle }) {
  const message = copy.message;
  if (message === null && copy.reason === null) return null;
  return (
    <p
      id="copy-structure-note"
      class={message?.kind === 'error' ? 'code-pane-note code-pane-note-error' : 'code-pane-note'}
      data-testid="copy-structure-note"
      role={message?.kind === 'error' ? 'alert' : 'status'}
    >
      <span>{message?.text ?? copy.reason}</span>
      {message !== null && (
        <button type="button" class="code-pane-note-dismiss" aria-label={s('Dismiss')} onClick={copy.dismiss}>
          ×
        </button>
      )}
    </p>
  );
}

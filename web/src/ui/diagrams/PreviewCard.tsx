// SPDX-License-Identifier: GPL-3.0-only
// One drawing in the Diagrams grid: a picture, a name, where it lives, and the
// state of that picture. Presentational only — the home owns search, focus and
// the preview store — so a card can be rendered in a test without a browser.
//
// The picture is an `<img>` with a `data:` URI, not inlined SVG markup: a preview
// is untrusted document text that has already been serialized once, and an image
// element cannot run a script, resolve an external reference, or inherit the
// application's CSS.
import { useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { DiagramEntry } from './catalog';
import { stateWord, type PreviewState } from './previewStore';
import { useInView } from './useInView';
import { s } from '../strings';

export interface PreviewCardProps {
  entry: DiagramEntry;
  state: PreviewState;
  /** The drawing the editor is currently showing, marked for orientation. */
  active: boolean;
  /** Hands the focusable element to the home, which owns arrow-key movement. */
  register(path: string, element: HTMLButtonElement | null): void;
  onOpen(path: string): void;
  /** Called the first time the card is near the viewport. */
  onVisible(): void;
}

/**
 * The reason a card cannot show a picture, in one line. A file that does not
 * parse still gets a card: hiding it would look like the drawing was deleted.
 */
export function previewMessage(state: PreviewState, entry: DiagramEntry): string | null {
  if (entry.invalid !== null) return entry.invalid;
  if (state.kind === 'invalid') return state.message;
  if (state.kind === 'failed') return state.message;
  return null;
}

function Frame(props: { entry: DiagramEntry; state: PreviewState }): ComponentChildren {
  const { entry, state } = props;
  const message = previewMessage(state, entry);
  // A picture of nothing is not a picture: an empty drawing would otherwise show
  // the same blank frame as a card that has not rendered yet.
  if (message === null && entry.objectCount === 0 && state.kind === 'ready') {
    return (
      <span class="diagram-card-frame is-empty">
        <span class="diagram-card-reason">{s('Empty drawing')}</span>
      </span>
    );
  }
  if (message !== null) {
    return (
      <span class="diagram-card-frame is-invalid" data-testid={`diagram-card-invalid-${entry.path}`}>
        <span class="diagram-card-reason">{s('This file cannot be drawn')}</span>
        <span class="diagram-card-detail">{message}</span>
      </span>
    );
  }
  if (state.kind === 'ready') {
    return (
      <span class="diagram-card-frame is-ready">
        <img class="diagram-card-image" src={state.url} alt="" draggable={false} loading="lazy" />
      </span>
    );
  }
  return <span class="diagram-card-frame is-loading" aria-hidden="true" />;
}

export function PreviewCard(props: PreviewCardProps): ComponentChildren {
  const { entry, state } = props;
  const word = stateWord(state, entry);
  const element = useRef<HTMLButtonElement | null>(null);
  useInView(element, props.onVisible);
  const name = s('{title}, {path}, {state}', { title: entry.title, path: entry.path, state: s(word) });
  return (
    <li class="diagram-card-item">
      <button
        type="button"
        class={`diagram-card${props.active ? ' is-active' : ''}`}
        data-testid={`diagram-card-${entry.path}`}
        data-path={entry.path}
        data-state={word}
        data-active={props.active ? 'true' : 'false'}
        ref={(node) => {
          element.current = node;
          props.register(entry.path, node);
        }}
        aria-label={name}
        title={entry.path}
        onClick={() => props.onOpen(entry.path)}
        onFocus={() => props.onVisible()}
      >
        <Frame entry={entry} state={state} />
        <span class="diagram-card-meta">
          <span class="diagram-card-title">{entry.title}</span>
          <span class="diagram-card-path">{entry.path}</span>
        </span>
        {entry.invalid !== null || state.kind === 'invalid' ? (
          <span class="diagram-card-badge">{s('invalid')}</span>
        ) : null}
      </button>
    </li>
  );
}

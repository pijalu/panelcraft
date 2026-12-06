// SPDX-License-Identifier: GPL-3.0-only
// The Diagrams home: the view the application opens on, and the place Back
// returns to. It answers three questions in order — which drawings exist, how do
// I find one, how do I start a new one — and then shows pictures of them.
//
// Focus contract (ratified in the UX adoption update):
// - arriving puts focus on the search field, unless there is a card to return to;
// - Back focuses the card that opened the drawing, or the search field when that
//   card no longer exists (renamed or deleted file);
// - cards are ordinary buttons in visual order, and arrow keys / Home / End move
//   between them, so the grid is usable without Tab-ing through every card.
//
// Nothing here reads the network, and nothing here writes: opening a card hands
// the path to the shell.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { DiagramEntry } from './catalog';
import { filterCatalog } from './catalog';
import { PreviewCard } from './PreviewCard';
import { NewDiagramDialog } from './NewDiagramDialog';
import type { DiagramPreviewStore, PreviewRequest } from './previewStore';
import { s } from '../strings';
import type { PreviewTheme } from '../../engine/preview/documentPreview';

/** Card pictures are rendered at a fixed 16:9 size and scaled by CSS. */
export const CARD_FRAME = { width: 320, height: 180 } as const;

export interface DiagramsHomeProps {
  entries: DiagramEntry[];
  workspaceName: string;
  /** False while the workspace is still being read from storage. */
  ready: boolean;
  theme: PreviewTheme;
  previews: DiagramPreviewStore;
  /** Card to focus on arrival (the drawing the editor is showing), if any. */
  focusPath: string | null;
  /** The drawing the editor holds, marked as current. */
  activePath: string | null;
  onOpen(path: string): void;
  onNew(text: string): void;
  /** The Files view: the workspace tree with its own create/rename/delete actions. */
  files: ComponentChildren;
  onImport(files: FileList | null): void;
  onOpenFile(files: FileList | null): void;
}

/**
 * Pictures are drawn on the store's own schedule; this hook is only the bridge
 * that re-renders the grid when one arrives. Requesting from here instead of
 * from a card would render every drawing in the workspace on arrival, which is
 * exactly what lazy cards exist to avoid.
 */
function usePreviewStates(store: DiagramPreviewStore): void {
  const [, setTick] = useState(0);
  useEffect(() => store.subscribe(() => setTick((n) => n + 1)), [store]);
}

/** Cache identity of one card's picture at the current theme and frame size. */
export function requestFor(entry: DiagramEntry, theme: PreviewTheme): PreviewRequest {
  return {
    path: entry.path,
    contentKey: entry.key,
    source: entry.source,
    theme,
    width: CARD_FRAME.width,
    height: CARD_FRAME.height,
  };
}

/** Where a key press moves focus inside the grid. */
export type CardMove = 'next' | 'prev' | 'first' | 'last';

const MOVE_KEYS: Record<string, CardMove> = {
  ArrowRight: 'next',
  ArrowDown: 'next',
  ArrowLeft: 'prev',
  ArrowUp: 'prev',
  Home: 'first',
  End: 'last',
};

/**
 * The card a movement lands on, in visual order. Pure so the wrap-around rules
 * are testable without a browser: `next` from the last card is the first one,
 * and a movement with no current card enters the grid at the near end.
 */
export function cardTarget(order: string[], current: string | null, move: CardMove): string | undefined {
  if (order.length === 0) return undefined;
  if (move === 'first') return order[0];
  if (move === 'last') return order[order.length - 1];
  const at = current === null ? -1 : order.indexOf(current);
  if (at === -1) return move === 'next' ? order[0] : order[order.length - 1];
  return order[(at + (move === 'next' ? 1 : -1) + order.length) % order.length];
}

/** Which card currently holds focus, by path. */
function focusedCard(cards: { current: Map<string, HTMLButtonElement> }): string | null {
  for (const [path, element] of cards.current) {
    if (element === document.activeElement) return path;
  }
  return null;
}

/** Arrow-key / Home / End movement across the grid, in visual order. */
function useCardKeyboard(
  cards: { current: Map<string, HTMLButtonElement> },
  order: string[],
  onHomeFocus: () => void,
): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      onHomeFocus();
      return;
    }
    const move = MOVE_KEYS[event.key];
    if (move === undefined) return;
    event.preventDefault();
    const target = cardTarget(order, focusedCard(cards), move);
    if (target !== undefined) cards.current.get(target)?.focus();
  };
}

/** Which view of the workspace the home is showing. */
export type HomeView = 'cards' | 'files';

/**
 * Cards or Files. The two answer different questions — "which drawing?" and
 * "which files?" — and choosing one is a single press, so neither hides the
 * other. Files is where the tree's own actions live; a card carries none.
 */
function HomeViews(props: { view: HomeView; onChange(next: HomeView): void }): ComponentChildren {
  const views: readonly { id: HomeView; label: string }[] = [
    { id: 'cards', label: s('Drawings') },
    { id: 'files', label: s('Files') },
  ];
  return (
    <div class="diagrams-views" role="group" aria-label={s('Workspace views')}>
      {views.map((view) => (
        <button
          key={view.id}
          type="button"
          class="diagrams-view"
          data-testid={`diagrams-view-${view.id}`}
          aria-pressed={props.view === view.id}
          onClick={() => props.onChange(view.id)}
        >
          {view.label}
        </button>
      ))}
    </div>
  );
}

/** The card grid, or the sentence that explains why it is empty. */
function HomeGrid(props: {
  shown: DiagramEntry[];
  total: number;
  query: string;
  previews: DiagramPreviewStore;
  theme: PreviewTheme;
  activePath: string | null;
  cards: { current: Map<string, HTMLButtonElement> };
  onKeyDown: (event: KeyboardEvent) => void;
  onOpen(path: string): void;
}): ComponentChildren {
  if (props.shown.length === 0) {
    return (
      <p class="diagrams-empty" data-testid="diagrams-empty" role="status">
        {props.total === 0
          ? s('No diagrams yet. Create one, or import files.')
          : s('No diagram matches “{query}”.', { query: props.query })}
      </p>
    );
  }
  return (
    <ul class="diagrams-grid" data-testid="diagrams-grid" aria-label={s('Diagrams')} onKeyDown={props.onKeyDown}>
      {props.shown.map((entry) => (
        <PreviewCard
          key={entry.path}
          entry={entry}
          state={props.previews.state(requestFor(entry, props.theme))}
          active={entry.path === props.activePath}
          register={(path, element) => {
            if (element === null) props.cards.current.delete(path);
            else props.cards.current.set(path, element);
          }}
          onOpen={props.onOpen}
          onVisible={() => props.previews.request(requestFor(entry, props.theme))}
        />
      ))}
    </ul>
  );
}

/** Search, New, Open and Import — the row that starts a visit to the home. */
function HomeActions(props: {
  query: string;
  onQuery(value: string): void;
  searchRef: { current: HTMLInputElement | null };
  fileRef: { current: HTMLInputElement | null };
  importRef: { current: HTMLInputElement | null };
  onNew(): void;
  onOpenFile(files: FileList | null): void;
  onImport(files: FileList | null): void;
}): ComponentChildren {
  return (
    <div class="diagrams-actions" role="group" aria-label={s('Diagram actions')}>
      <input
        type="search"
        class="diagrams-search"
        data-testid="diagrams-search"
        ref={props.searchRef}
        value={props.query}
        placeholder={s('Search diagrams')}
        aria-label={s('Search diagrams')}
        onInput={(event) => props.onQuery((event.currentTarget as HTMLInputElement).value)}
      />
      <button type="button" class="diagrams-action primary" data-testid="diagrams-new" onClick={props.onNew}>
        {s('New diagram')}
      </button>
      <button
        type="button"
        class="diagrams-action"
        data-testid="diagrams-open"
        onClick={() => props.fileRef.current?.click()}
      >
        {s('Open')}
      </button>
      <button
        type="button"
        class="diagrams-action"
        data-testid="diagrams-import"
        onClick={() => props.importRef.current?.click()}
      >
        {s('Import')}
      </button>
      <input
        type="file"
        class="visually-hidden"
        ref={props.fileRef}
        accept=".pcd,.mmd,.mermaid,.txt"
        aria-label={s('Open a diagram file')}
        data-testid="diagrams-open-input"
        onChange={(event) => props.onOpenFile((event.currentTarget as HTMLInputElement).files)}
      />
      <input
        type="file"
        class="visually-hidden"
        ref={props.importRef}
        accept=".pcd,.mmd,.mermaid,.txt,.zip"
        multiple
        aria-label={s('Import diagram files')}
        data-testid="diagrams-import-input"
        onChange={(event) => props.onImport((event.currentTarget as HTMLInputElement).files)}
      />
    </div>
  );
}

export function DiagramsHome(props: DiagramsHomeProps): ComponentChildren {
  const [query, setQuery] = useState('');
  const [view, setView] = useState<HomeView>('cards');
  const [newOpen, setNewOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const cards = useRef(new Map<string, HTMLButtonElement>());
  const fileRef = useRef<HTMLInputElement | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);
  const shown = useMemo(() => filterCatalog(props.entries, query), [props.entries, query]);
  usePreviewStates(props.previews);

  // Arrival focus: the card that was open, else the search field.
  useEffect(() => {
    const focusArrival = (): void => {
      // The reader's own focus always wins. Arriving is not one gesture the home
      // is guaranteed to see once: this effect runs again when the shell
      // re-creates the home, and an unconditional focus took the switch a reader
      // had just reached — the next Enter then activated the card underneath
      // instead of the view they aimed at. Only a focus that fell to the document
      // itself is free to take.
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      const target = props.focusPath === null ? undefined : cards.current.get(props.focusPath);
      (target ?? searchRef.current)?.focus();
    };
    focusArrival();
    // The pressed Back button belongs to a subtree that turns inert in the same
    // commit, and the browser clears its focus after that commit: focus can still
    // land on <body> one frame from here, so the arrival gets the same guarded
    // second chance instead of an unconditional grab.
    const frame = requestAnimationFrame(focusArrival);
    return () => cancelAnimationFrame(frame);
    // Re-focusing on every render would steal focus back from the field the reader
    // is typing in, so this is an arrival intent, read once.
  }, []);

  const onKeyDown = useCardKeyboard(
    cards,
    shown.map((entry) => entry.path),
    () => searchRef.current?.focus(),
  );
  const total = props.entries.length;
  return (
    <section class="diagrams-home" data-testid="diagrams-home" aria-label={s('Diagrams')}>
      <div class="diagrams-home-inner">
        <header class="diagrams-head">
          <h1 class="diagrams-title">{s('Diagrams')}</h1>
          <p class="diagrams-workspace" data-testid="diagrams-workspace">
            {props.ready
              ? s('{count} in {name}', { count: countLabel(total), name: props.workspaceName })
              : s('Reading the workspace…')}
          </p>
        </header>
        <HomeViews view={view} onChange={setView} />
        {view === 'files' ? (
          <div class="diagrams-files" data-testid="diagrams-files">
            {props.files}
          </div>
        ) : (
          <>
            {/* Search and New/Open/Import are about drawings, so they belong to
                the view that shows drawings. The Files view carries its own
                actions on the tree, where they apply to the file they affect. */}
            <HomeActions
              query={query}
              onQuery={(value) => setQuery(value)}
              searchRef={searchRef}
              fileRef={fileRef}
              importRef={importRef}
              onNew={() => setNewOpen(true)}
              onOpenFile={props.onOpenFile}
              onImport={props.onImport}
            />
            <HomeGrid
              shown={shown}
              total={total}
              query={query}
              previews={props.previews}
              theme={props.theme}
              activePath={props.activePath}
              cards={cards}
              onKeyDown={onKeyDown}
              onOpen={props.onOpen}
            />
          </>
        )}
      </div>
      {newOpen ? (
        <NewDiagramDialog
          onCreate={(text) => {
            setNewOpen(false);
            props.onNew(text);
          }}
          onCancel={() => setNewOpen(false)}
        />
      ) : null}
    </section>
  );
}

function countLabel(count: number): string {
  return count === 1 ? s('1 diagram') : s('{count} diagrams', { count });
}

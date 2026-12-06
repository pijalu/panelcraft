// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// The home's own contract: what a card announces, when it asks for a picture,
// where focus lands, and what the empty and invalid states say.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DocumentPreviewInput,
  DocumentPreviewRenderer,
  DocumentPreviewResult,
} from '../../engine/preview/documentPreview';
import { buildCatalog, type CatalogSources, type DiagramEntry } from './catalog';
import { DiagramsHome } from './DiagramsHome';
import { DiagramPreviewStore } from './previewStore';

const DOC = `pcd 1.0

system shop "Shop"
system pay "Payments"

shop -> pay : "charges"
`;

function catalogOf(files: Record<string, string>): DiagramEntry[] {
  const sources: CatalogSources = {
    list: () => Object.keys(files),
    read: (path) => files[path] ?? null,
  };
  return buildCatalog(sources);
}

function renderer(answer?: (input: DocumentPreviewInput) => DocumentPreviewResult): DocumentPreviewRenderer & {
  calls: DocumentPreviewInput[];
} {
  const calls: DocumentPreviewInput[] = [];
  return {
    calls,
    render: async (input) => {
      calls.push(input);
      return answer === undefined
        ? { kind: 'svg', svg: '<svg/>', width: 320, height: 180, diagnostics: [] }
        : answer(input);
    },
    dispose() {},
  };
}

/** IntersectionObserver that reports nothing until the test asks it to. */
let observed: Array<() => void> = [];

class QuietObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}

  observe(element: Element): void {
    observed.push(() =>
      this.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], this as unknown as IntersectionObserver),
    );
  }

  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  observed = [];
  vi.stubGlobal('IntersectionObserver', QuietObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

function mount(props: Partial<Parameters<typeof DiagramsHome>[0]> & { entries: DiagramEntry[] }) {
  const previews = new DiagramPreviewStore(renderer(), { read: () => null });
  const handlers = {
    onOpen: vi.fn(),
    onNew: vi.fn(),
    onImport: vi.fn(),
    onOpenFile: vi.fn(),
  };
  const utils = render(
    <DiagramsHome
      entries={props.entries}
      workspaceName="home"
      ready
      theme="light"
      previews={previews}
      focusPath={props.focusPath ?? null}
      activePath={props.activePath ?? null}
      onOpen={handlers.onOpen}
      onNew={handlers.onNew}
      files={props.files ?? null}
      onImport={handlers.onImport}
      onOpenFile={handlers.onOpenFile}
    />,
  );
  return { ...utils, previews, handlers };
}

describe('DiagramsHome', () => {
  it('shows one card per drawing, named title, path and state', async () => {
    mount({ entries: catalogOf({ 'flows/checkout.pcd': DOC, 'warehouse.pcd': DOC }) });
    await flush();
    const cards = screen.getAllByRole('button', { name: /, .*\.pcd, (loading|ready)$/ });
    expect(cards).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'checkout, flows/checkout.pcd, loading' })).toBeTruthy();
  });

  it('does not draw a picture until the card is approached', async () => {
    const store = new DiagramPreviewStore(renderer(), { read: () => null });
    render(
      <DiagramsHome
        entries={catalogOf({ 'a.pcd': DOC })}
        workspaceName="home"
        ready
        theme="light"
        previews={store}
        focusPath={null}
        activePath={null}
        onOpen={vi.fn()}
        onNew={vi.fn()}
        files={null}
        onImport={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    );
    await flush();
    expect(store.state({
      path: 'a.pcd',
      contentKey: catalogOf({ 'a.pcd': DOC })[0]?.key ?? '',
      source: DOC,
      theme: 'light',
      width: 320,
      height: 180,
    }).kind).toBe('pending');
    const first = observed[0];
    expect(first).toBeDefined();
    await act(async () => {
      first?.();
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'a, a.pcd, ready' })).toBeTruthy();
  });

  it('opens the drawing a card names', async () => {
    const { handlers } = mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    await flush();
    fireEvent.click(screen.getByTestId('diagram-card-a.pcd'));
    expect(handlers.onOpen).toHaveBeenCalledWith('a.pcd');
  });

  it('filters as the query is typed and explains an empty result', async () => {
    mount({ entries: catalogOf({ 'checkout.pcd': DOC, 'warehouse.pcd': DOC }) });
    await flush();
    const search = screen.getByLabelText('Search diagrams');
    fireEvent.input(search, { target: { value: 'check' } });
    expect(screen.getByTestId('diagram-card-checkout.pcd')).toBeTruthy();
    expect(screen.queryByTestId('diagram-card-warehouse.pcd')).toBeNull();
    fireEvent.input(search, { target: { value: 'nothing here' } });
    expect(screen.getByTestId('diagrams-empty').textContent).toBe('No diagram matches “nothing here”.');
  });

  it('says the workspace is empty rather than showing an empty grid', async () => {
    mount({ entries: [] });
    await flush();
    expect(screen.getByTestId('diagrams-empty').textContent).toBe('No diagrams yet. Create one, or import files.');
  });

  it('names an empty drawing instead of showing a blank frame', async () => {
    mount({ entries: catalogOf({ 'empty.pcd': '' }) });
    await flush();
    const first = observed[0];
    await act(async () => {
      first?.();
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    const card = screen.getByTestId('diagram-card-empty.pcd');
    expect(card.textContent).toContain('Empty drawing');
  });

  it('shows an invalid file as a card with its reason, not as a gap', async () => {
    mount({ entries: catalogOf({ 'broken.pcd': 'pcd 1.0\nsystem\n' }) });
    await flush();
    const card = screen.getByTestId('diagram-card-broken.pcd');
    expect(card.getAttribute('data-state')).toBe('invalid');
    expect(card.getAttribute('aria-label')).toMatch(/^broken, broken\.pcd, invalid$/);
    expect(screen.getByTestId('diagram-card-invalid-broken.pcd').textContent).toContain('E');
  });

  it('offers New, Open and Import', async () => {
    const { handlers } = mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    fireEvent.click(screen.getByTestId('diagrams-new'));
    // New asks which template first: no file is created until one is chosen.
    expect(handlers.onNew).not.toHaveBeenCalled();
    expect(screen.getByTestId('new-diagram-dialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('new-diagram-cancel'));
    expect(screen.queryByTestId('new-diagram-dialog')).toBeNull();
    expect(handlers.onNew).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('diagrams-open'));
    fireEvent.click(screen.getByTestId('diagrams-import'));
    // The visible buttons drive the hidden file inputs; a click alone cannot
    // open a file dialog in a test, so the inputs are asserted by their labels.
    expect(screen.getByLabelText('Open a diagram file')).toBeTruthy();
    expect(screen.getByLabelText('Import diagram files')).toBeTruthy();
  });

  it('moves focus between cards with arrows, Home and End', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC, 'b.pcd': DOC, 'c.pcd': DOC }) });
    await flush();
    const grid = screen.getByTestId('diagrams-grid');
    const card = (path: string) => screen.getByTestId(`diagram-card-${path}`);
    card('a.pcd').focus();
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(card('b.pcd'));
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(card('a.pcd'));
    fireEvent.keyDown(grid, { key: 'End' });
    expect(document.activeElement).toBe(card('c.pcd'));
    fireEvent.keyDown(grid, { key: 'Home' });
    expect(document.activeElement).toBe(card('a.pcd'));
    // Wrapping keeps repeated presses useful instead of dead-ending.
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(card('c.pcd'));
  });

});

describe('DiagramsHome views', () => {
  it('shows file management in the Files view, not on a card', async () => {
    mount({
      entries: catalogOf({ 'a.pcd': DOC }),
      files: (
        <button type="button" data-testid="pane-marker">
          tree
        </button>
      ),
    });
    await flush();
    // Drawings is the view that answers "which drawing?" and it is the one the
    // home opens on, so the tree is present but not shown.
    expect(screen.queryByTestId('diagrams-files')).toBeNull();
    expect(screen.getByTestId('diagrams-grid')).toBeTruthy();
    fireEvent.click(screen.getByTestId('diagrams-view-files'));
    expect(screen.getByTestId('diagrams-files')).toBeTruthy();
    expect(screen.getByTestId('pane-marker')).toBeTruthy();
    expect(screen.queryByTestId('diagrams-grid')).toBeNull();
  });

  it('keeps each view honest about which one is showing', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    await flush();
    const cards = screen.getByTestId('diagrams-view-cards');
    const files = screen.getByTestId('diagrams-view-files');
    expect(cards.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(files);
    expect(files.getAttribute('aria-pressed')).toBe('true');
    expect(cards.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(cards);
    expect(cards.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('diagrams-grid')).toBeTruthy();
    // A card opens a drawing; rename, duplicate and delete belong to the file
    // view, so no card carries a file action of its own.
    expect(screen.queryAllByTestId(/^card-action-/)).toHaveLength(0);
  });

  it('keeps the drawing-only controls out of the Files view', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    await flush();
    // Search and New/Open/Import act on drawings; showing them over the tree
    // would offer a search field that cannot filter what is on screen.
    expect(screen.getByTestId('diagrams-search')).toBeTruthy();
    fireEvent.click(screen.getByTestId('diagrams-view-files'));
    expect(screen.queryByTestId('diagrams-search')).toBeNull();
    expect(screen.queryByTestId('diagrams-new')).toBeNull();
    expect(screen.queryByTestId('diagrams-import')).toBeNull();
    // …and the switch itself stays, so the way back needs no extra step.
    fireEvent.click(screen.getByTestId('diagrams-view-cards'));
    expect(screen.getByTestId('diagrams-search')).toBeTruthy();
  });

  it('keeps the arrival focus on the search field after a visit to the Files view', async () => {
    const first = mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    await flush();
    fireEvent.click(screen.getByTestId('diagrams-view-files'));
    first.unmount();
    mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    await flush();
    expect(document.activeElement).toBe(screen.getByLabelText('Search diagrams'));
  });
});

describe('DiagramsHome new diagram', () => {
  it('creates the file from the chosen template, blank included', async () => {
    const { handlers } = mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    fireEvent.click(screen.getByTestId('diagrams-new'));
    // Every starting point is one press away: blank and the three examples.
    for (const id of ['blank', 'c4', 'flow', 'mermaid']) {
      expect(screen.getByTestId(`new-template-${id}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId('new-template-c4'));
    expect(handlers.onNew).toHaveBeenCalledTimes(1);
    const text = handlers.onNew.mock.calls[0]?.[0] as string;
    expect(text).toContain('person user "Customer"');
    expect(screen.queryByTestId('new-diagram-dialog')).toBeNull();
  });

  it('starts a fresh file on the blank choice', async () => {
    const { handlers } = mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    fireEvent.click(screen.getByTestId('diagrams-new'));
    fireEvent.click(screen.getByTestId('new-template-blank'));
    expect(handlers.onNew).toHaveBeenCalledWith('pcd 1.0\n');
  });
});

describe('DiagramsHome focus', () => {
  it('focuses the search field on arrival', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC }) });
    await flush();
    expect(document.activeElement).toBe(screen.getByLabelText('Search diagrams'));
  });

  it('focuses the card that was open when returning', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC, 'b.pcd': DOC }), focusPath: 'b.pcd' });
    await flush();
    expect(document.activeElement).toBe(screen.getByTestId('diagram-card-b.pcd'));
  });

  it('falls back to the search field when the returning card is gone', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC }), focusPath: 'deleted.pcd' });
    await flush();
    expect(document.activeElement).toBe(screen.getByLabelText('Search diagrams'));
  });

  it('never takes a focus the reader already holds', async () => {
    // The home is re-created when the shell re-renders, so the arrival focus runs
    // more than once for one arrival. The reader may already have reached the view
    // switch by then, and a mount-time grab is what put a card under their next
    // Enter — the Files view never opened.
    const switchButton = document.createElement('button');
    switchButton.textContent = 'Files';
    document.body.appendChild(switchButton);
    switchButton.focus();
    mount({ entries: catalogOf({ 'a.pcd': DOC }), focusPath: 'a.pcd' });
    await flush();
    expect(document.activeElement).toBe(switchButton);
    switchButton.remove();
  });

  it('leaves a focus taken during the arrival frame alone', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC }), focusPath: 'a.pcd' });
    // The reader aims at something else before the frame that restores arrival
    // focus runs: the restore exists for a focus that fell on <body>, not to
    // overrule a press the reader already made.
    const elsewhere = document.createElement('button');
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('restores the arrival focus when the pressed button left focus on the body', async () => {
    mount({ entries: catalogOf({ 'a.pcd': DOC }), focusPath: 'a.pcd' });
    // What the unmounting Back button leaves behind.
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    expect(document.activeElement).toBe(screen.getByTestId('diagram-card-a.pcd'));
  });
});

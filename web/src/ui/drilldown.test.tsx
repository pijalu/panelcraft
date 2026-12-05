// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Sub-diagram drill-down + embedded source at the shell layer: the trail opens a
// child that lives inside its owner, the breadcrumbs walk back, the parent
// boundary is announced, and the source dialog shows text instead of running it.
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceManager } from '../workspace/workspace';
import { parsePDL } from '../engine/format/parser';
import type { Doc } from '../engine/model/types';
import { DrillBar } from './DrillBar';
import { SourceViewer } from './SourceViewer';
import { useDrillLayer } from './useDrilldown';
import { useActiveDocument } from './useDocumentSource';
import type { CanvasController } from './CanvasController';
import { freeSubdiagramPath } from '../engine/model/hierarchy';

const SHOP = `pcd 1.0
title "Shop"
system shop "Webshop" {
  source {
    language "go"
    text "func main() {"
    text "<script>alert(1)</script>"
    text "}"
  }
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    title "Shop containers"
    container api "API" {
      drilldown embedded "components/api.pcd" {
        pcd 1.0
        title "API components"
        component handler "Handler"
      }
    }
  }
}
`;

function makeManager(text = SHOP): WorkspaceManager {
  const manager = new WorkspaceManager({ skipWelcome: true });
  manager.createFileAt('shop.pcd', text);
  manager.openFile('shop.pcd');
  return manager;
}

/** One shell-layer harness: the document source, the trail hook, the chrome. */
function Harness(props: { manager: WorkspaceManager; objectId: string }) {
  const { source, setRef } = useActiveDocument(props.manager, props.manager.activePath, 1);
  const layer = useDrillLayer({
    activePath: props.manager.activePath,
    manager: props.manager,
    version: 1,
    revision: 1,
    ctrlRef: { current: null },
    commitDoc: (doc: Doc) => source.writeDoc(doc),
    openFile: (path) => props.manager.openFile(path),
    source,
    setRef,
  });
  return (
    <div>
      <DrillBar drill={layer.drill} />
      <pre data-testid="doc-title">{source.doc?.title ?? ''}</pre>
      <button
        type="button"
        data-testid="drill"
        onClick={() => layer.drill.drill(layer.drill.primary?.id ?? props.objectId)}
      >
        drill
      </button>
      {/* What the Properties panel's Decomposition section is handed. */}
      <pre data-testid="target-json">{JSON.stringify(layer.drill.targetOf(props.objectId))}</pre>
    </div>
  );
}

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(cleanup);

describe('drill-down navigation', () => {
  it('opens the embedded child and walks back through the breadcrumbs', async () => {
    const manager = makeManager();
    render(<Harness manager={manager} objectId="shop" />);
    // A root document has no trail chrome: nothing to go back to.
    expect(screen.queryByTestId('drill-crumbs')).toBeNull();
    expect(screen.getByTestId('doc-title').textContent).toBe('Shop');

    fireEvent.click(screen.getByTestId('drill'));
    await act(async () => {});
    // The child is part of the same file, so the tab never changes.
    expect(manager.activePath).toBe('shop.pcd');
    expect(screen.getByTestId('doc-title').textContent).toBe('Shop containers');
    expect(screen.getByTestId('drill-crumbs').textContent).toContain('Back to shop.pcd');
    expect(screen.getByTestId('parent-context').textContent).toContain('Webshop');

    const back = document.querySelector<HTMLButtonElement>('.drill-crumb');
    if (back === null) throw new Error('expected a back crumb');
    fireEvent.click(back);
    await act(async () => {});
    expect(screen.getByTestId('doc-title').textContent).toBe('Shop');
    expect(screen.queryByTestId('drill-crumbs')).toBeNull();
  });

  it('explains a broken relation instead of opening it', async () => {
    // The owner carries its child, so the only way a path can fail is its shape.
    const manager = makeManager(SHOP.replace('embedded "containers/shop.pcd"', 'embedded "../containers/shop.pcd"'));
    render(<Harness manager={manager} objectId="shop" />);
    fireEvent.click(screen.getByTestId('drill'));
    await act(async () => {});
    expect(screen.getByTestId('doc-title').textContent).toBe('Shop');
    expect(screen.getByTestId('drill-notice').textContent).toContain('escapes the workspace');
  });

  it('refuses to re-enter a diagram already in the trail (cycle)', async () => {
    // The nested child names the very path the trail is already showing.
    const cyc = SHOP.replace('embedded "components/api.pcd"', 'embedded "../containers/shop.pcd"');
    const manager = makeManager(cyc);
    render(<Harness manager={manager} objectId="shop" />);
    fireEvent.click(screen.getByTestId('drill'));
    await act(async () => {});
    expect(screen.getByTestId('doc-title').textContent).toBe('Shop containers');
    fireEvent.click(screen.getByTestId('drill'));
    await act(async () => {});
    expect(screen.getByTestId('drill-notice').textContent).toContain('already open');
  });

  it('treats a missing relation as an empty state, not a fault', async () => {
    const manager = makeManager('pcd 1.0\nsystem plain "Plain"\n');
    render(<Harness manager={manager} objectId="plain" />);
    // The Decomposition section draws "No subordinate diagram yet" from a null
    // target; a warning here would greet every element the author has not
    // decomposed yet, quoting an identifier nobody sees.
    expect(screen.getByTestId('target-json').textContent).toBe('null');
    fireEvent.click(screen.getByTestId('drill'));
    await act(async () => {});
    const notice = screen.getByTestId('drill-notice').textContent ?? '';
    expect(notice).toContain('"Plain" has no subordinate diagram');
    expect(notice).not.toContain('drilldown line');
  });

  it('still reports a relation that cannot be followed', () => {
    const manager = makeManager(SHOP.replace('embedded "containers/shop.pcd"', 'embedded "notes.md"'));
    render(<Harness manager={manager} objectId="shop" />);
    expect(screen.getByTestId('target-json').textContent).toContain('"code":"not-pcd"');
  });
});

describe('new sub-diagram command', () => {
  /** The command layer the hook pushes its one undoable step into. */
  function fakeCtrl() {
    const labels: string[] = [];
    const ctrl = {
      pushDocCommand: (label: string) => { labels.push(label); },
    } as unknown as CanvasController;
    return { ctrl, labels };
  }

  function CreateHarness(props: {
    manager: WorkspaceManager;
    objectId: string;
    ctrl: CanvasController;
    /** Bumped to re-resolve the document, the way a workspace write does. */
    version?: number;
  }) {
    const version = props.version ?? 1;
    const { source, setRef } = useActiveDocument(props.manager, props.manager.activePath, version);
    const layer = useDrillLayer({
      activePath: props.manager.activePath,
      manager: props.manager,
      version,
      revision: version,
      ctrlRef: { current: props.ctrl },
      commitDoc: (doc: Doc) => source.writeDoc(doc),
      openFile: (path) => props.manager.openFile(path),
      source,
      setRef,
    });
    return (
      <div>
        <DrillBar drill={layer.drill} />
        <pre data-testid="doc-title">{source.doc?.title ?? ''}</pre>
        <pre data-testid="doc-objects">{String(source.doc?.objects.length ?? -1)}</pre>
        <button
          type="button"
          data-testid="create"
          onClick={() => layer.drill.create(props.objectId)}
        >
          create
        </button>
      </div>
    );
  }

  it('creates one blank child inside the same file, then opens it', async () => {
    const manager = makeManager('pcd 1.0\nsystem plain "Plain"\n');
    const { ctrl, labels } = fakeCtrl();
    render(<CreateHarness manager={manager} objectId="plain" ctrl={ctrl} />);
    fireEvent.click(screen.getByTestId('create'));
    await act(async () => {});
    // One file, one write: the child travels inside the owner, named after its id.
    expect(manager.files().map((f) => f.path)).toEqual(['shop.pcd']);
    expect(manager.text('shop.pcd')).toContain('drilldown embedded "plain.pcd" {');
    // A single undoable step, labelled in the words the menu uses.
    expect(labels).toEqual(['New sub-diagram']);
    // The command ends where it says: the reader is in the blank child.
    expect(screen.getByTestId('doc-title').textContent).toBe('Plain');
    expect(screen.getByTestId('doc-objects').textContent).toBe('0');
    expect(screen.getByTestId('drill-crumbs').textContent).toContain('Back to shop.pcd');
    expect(screen.getByTestId('parent-context').textContent).toContain('Plain');
  });

  it('leaves an element that already owns a sub-diagram alone', async () => {
    const manager = makeManager(SHOP);
    const { ctrl, labels } = fakeCtrl();
    const before = manager.text('shop.pcd');
    render(<CreateHarness manager={manager} objectId="shop" ctrl={ctrl} />);
    fireEvent.click(screen.getByTestId('create'));
    await act(async () => {});
    // Replacing the drawing the author already made would lose it without a word.
    expect(labels).toEqual([]);
    expect(manager.text('shop.pcd')).toBe(before);
  });

  it('steps the derived path aside when the tree already claims it', async () => {
    const manager = makeManager('pcd 1.0\nsystem plain "Plain"\n');
    const { ctrl, labels } = fakeCtrl();
    render(<CreateHarness manager={manager} objectId="plain" ctrl={ctrl} />);
    fireEvent.click(screen.getByTestId('create'));
    await act(async () => {});
    expect(labels).toEqual(['New sub-diagram']);
    expect(manager.text('shop.pcd')).toContain('drilldown embedded "plain.pcd" {');
    // The next child of that id gets a path nothing in the tree claims yet.
    const doc = parsePDL(manager.text('shop.pcd')).doc;
    if (doc === null) throw new Error('expected the written file to parse');
    expect(freeSubdiagramPath(doc, 'shop.pcd', 'plain')).toBe('plain-2.pcd');
  });

  it('walks back to the file when the child is undone away', async () => {
    const manager = makeManager('pcd 1.0\nsystem plain "Plain"\n');
    const { ctrl } = fakeCtrl();
    const view = render(<CreateHarness manager={manager} objectId="plain" ctrl={ctrl} />);
    fireEvent.click(screen.getByTestId('create'));
    await act(async () => {});
    expect(screen.getByTestId('doc-objects').textContent).toBe('0');
    // Undo is the same write the command made, in reverse: the child disappears
    // while the reader stands in it, so the shell must not leave them in a
    // document that no longer exists.
    manager.saveText('shop.pcd', 'pcd 1.0\nsystem plain "Plain"\n');
    view.rerender(<CreateHarness manager={manager} objectId="plain" ctrl={ctrl} version={2} />);
    await act(async () => {});
    await act(async () => {});
    expect(screen.queryByTestId('drill-crumbs')).toBeNull();
    expect(screen.getByTestId('drill-notice').textContent).toContain('is no longer in');
  });
});

describe('embedded source viewer', () => {
  const obj = parsePDL(SHOP).doc?.objects.find((o) => o.id === 'shop');

  it('shows source as text and never as markup', () => {
    if (obj === undefined) throw new Error('fixture object missing');
    render(<SourceViewer obj={obj} onSave={() => undefined} onClose={() => undefined} />);
    const read = screen.getByTestId('source-read');
    expect(read.textContent).toContain('<script>alert(1)</script>');
    expect(document.querySelector('script')).toBeNull();
    expect(read.tagName).toBe('PRE');
  });

  it('saves edited text as one line list', () => {
    if (obj === undefined) throw new Error('fixture object missing');
    let saved: { language?: string; lines: string[] } | null = null;
    render(<SourceViewer obj={obj} onSave={(next) => { saved = next; }} onClose={() => undefined} />);
    fireEvent.click(screen.getByTestId('source-edit'));
    const editor = screen.getByTestId('source-editor') as HTMLTextAreaElement;
    fireEvent.input(editor, { target: { value: 'const a = 1;\nconst b = 2;' } });
    fireEvent.input(screen.getByTestId('source-language'), { target: { value: 'ts' } });
    fireEvent.click(screen.getByTestId('source-save'));
    expect(saved).toEqual({ language: 'ts', lines: ['const a = 1;', 'const b = 2;'] });
  });
});

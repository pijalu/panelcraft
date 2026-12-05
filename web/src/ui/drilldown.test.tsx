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

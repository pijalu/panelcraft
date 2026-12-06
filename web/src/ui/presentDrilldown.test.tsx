// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Regression for bugs.md "a flow cannot live inside a sub-diagram", presentation
// half: a reader presenting an architecture can open the drawing an element owns,
// come back up the same ownership chain the editor's breadcrumb walks, and keep
// the transport and the step counter they had. Playback pauses on a move, because
// a beat narrates the drawing it was written for.
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceManager } from '../workspace/workspace';
import type { Doc } from '../engine/model/types';
import { PresentLayer } from './PresentDock';
import { useDrillLayer } from './useDrilldown';
import { useActiveDocument } from './useDocumentSource';
import { FRESH, type FlowPlayerState } from './flows/flowController';
import type { FlowPlayerApi as PlayerApi } from './flows/useFlowPlayer';

const SHOP = `pcd 1.0
title "Shop"
system shop "Webshop" {
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    title "Shop containers"
    container api "API"
  }
}
container backoffice "Back office" {
  drilldown embedded "backoffice.pcd" {
    pcd 1.0
    title "Back office"
  }
}
`;

function makeManager(text = SHOP): WorkspaceManager {
  const manager = new WorkspaceManager({ skipWelcome: true });
  manager.createFileAt('shop.pcd', text);
  manager.openFile('shop.pcd');
  return manager;
}

interface FakePlayer extends PlayerApi {
  calls: string[];
}

function fakePlayer(patch: Partial<FlowPlayerState> = {}): FakePlayer {
  const calls: string[] = [];
  const player = {
    state: { ...FRESH, status: 'paused', progress: { index: 2, total: 5 }, ...patch },
    calls,
    start: () => calls.push('start'),
    exit: () => calls.push('exit'),
    pause: () => calls.push('pause'),
    resume: () => calls.push('resume'),
    replay: () => calls.push('replay'),
    restart: () => calls.push('restart'),
    next: () => calls.push('next'),
    stepTo: () => calls.push('stepTo'),
    playFrom: () => calls.push('playFrom'),
    choose: () => calls.push('choose'),
    refit: () => calls.push('refit'),
    enterCinematic: () => calls.push('enterCinematic'),
    setRectProvider: () => calls.push('setRectProvider'),
  };
  return player as unknown as FakePlayer;
}

/** The presentation shell over a real drill layer for an open file. */
function Harness(props: { manager: WorkspaceManager; player: PlayerApi }) {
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
      <PresentLayer player={props.player} drill={layer.drill} doc={layer.doc} />
      <pre data-testid="document">{source.label}</pre>
      <button type="button" data-testid="open-child" onClick={() => layer.drill.openByPath('containers/shop.pcd')}>
        open child
      </button>
      <button type="button" data-testid="open-other" onClick={() => layer.drill.openByPath('backoffice.pcd')}>
        open other
      </button>
      <button type="button" data-testid="open-root" onClick={() => layer.drill.openByPath('shop.pcd')}>
        open root
      </button>
      <button type="button" data-testid="open-missing" onClick={() => layer.drill.openByPath('nowhere.pcd')}>
        open missing
      </button>
    </div>
  );
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

describe('presentation drill-down', () => {
  it('offers every owner of the drawing on screen, and opens one', () => {
    const manager = makeManager();
    render(<Harness manager={manager} player={fakePlayer()} />);
    const bar = screen.getByTestId('present-hierarchy');
    expect(bar.textContent).toContain('Open sub-diagram Webshop');
    expect(bar.textContent).toContain('Open sub-diagram Back office');
    expect(screen.getByTestId('document').textContent).toBe('shop.pcd');

    fireEvent.click(screen.getByTestId('present-into-shop'));
    // The reader is now inside the child, and the walk back names the owner.
    expect(screen.getByTestId('document').textContent).toBe('containers/shop.pcd');
    expect(screen.getByTestId('present-back-0').textContent).toBe('Back to shop.pcd');
    // The child owns nothing here, so the way down is gone and the way up remains.
    expect(screen.queryByTestId('present-into-api')).toBeNull();
  });

  it('returns to the owner with the transport and the step counter intact', () => {
    const manager = makeManager();
    const player = fakePlayer();
    render(<Harness manager={manager} player={player} />);
    fireEvent.click(screen.getByTestId('present-into-shop'));
    fireEvent.click(screen.getByTestId('present-back-0'));
    expect(screen.getByTestId('document').textContent).toBe('shop.pcd');
    expect(screen.getByTestId('present-counter').textContent).toContain('2 / 5');
    expect(screen.getByTestId('present-dock').getAttribute('data-status')).toBe('paused');
    // The transport is still there and still wired to the runner.
    fireEvent.click(screen.getByTestId('present-next'));
    expect(player.calls).toContain('next');
  });

  it('steps on through the story rather than stopping at the frame’s last beat', () => {
    // A frame that has run out of beats is not the end of the story: the reader
    // stepping past a goto's last beat has to be handed back to the owner, so the
    // transport advances the story, not a clamped counter.
    const manager = makeManager();
    const player = fakePlayer();
    render(<Harness manager={manager} player={player} />);
    fireEvent.click(screen.getByTestId('present-next'));
    expect(player.calls).toEqual(['next']);
    expect(player.calls).not.toContain('stepTo');
  });

  it('pauses a playing flow before the drawing changes', () => {
    const manager = makeManager();
    const player = fakePlayer({ status: 'playing' });
    render(<Harness manager={manager} player={player} />);
    fireEvent.click(screen.getByTestId('present-into-shop'));
    expect(player.calls).toEqual(['pause']);
  });

  it('leaves a paused flow paused when the reader moves', () => {
    const manager = makeManager();
    const player = fakePlayer();
    render(<Harness manager={manager} player={player} />);
    fireEvent.click(screen.getByTestId('present-into-shop'));
    expect(player.calls).toEqual([]);
  });

  it('says nothing when the drawing owns nothing and the trail is one deep', () => {
    const manager = makeManager('pcd 1.0\ntitle "Flat"\nsystem only "Only"\n');
    render(<Harness manager={manager} player={fakePlayer()} />);
    expect(screen.queryByTestId('present-hierarchy')).toBeNull();
  });
});

describe('a document address is where a flow step arrives', () => {
  it('opens a child by the logical path its owner declares', () => {
    render(<Harness manager={makeManager()} player={fakePlayer()} />);
    fireEvent.click(screen.getByTestId('open-child'));
    expect(screen.getByTestId('document').textContent).toBe('containers/shop.pcd');
    expect(screen.getByTestId('present-back-0').textContent).toBe('Back to shop.pcd');
  });

  it('walks back to a document already open instead of listing it twice', () => {
    render(<Harness manager={makeManager()} player={fakePlayer()} />);
    fireEvent.click(screen.getByTestId('open-other'));
    expect(screen.getByTestId('document').textContent).toBe('backoffice.pcd');
    fireEvent.click(screen.getByTestId('open-root'));
    expect(screen.getByTestId('document').textContent).toBe('shop.pcd');
    expect(screen.queryByTestId('present-back-0')).toBeNull();
    fireEvent.click(screen.getByTestId('open-other'));
    // One crumb per level, never one per visit.
    expect(screen.getByTestId('present-back-0').textContent).toBe('Back to shop.pcd');
    expect(screen.queryByTestId('present-back-1')).toBeNull();
  });

  it('says so when the address names no document in the file', () => {
    render(<Harness manager={makeManager()} player={fakePlayer()} />);
    fireEvent.click(screen.getByTestId('open-missing'));
    expect(screen.getByTestId('document').textContent).toBe('shop.pcd');
    expect(screen.getByTestId('present-hierarchy').textContent).toContain('is not a document in');
  });
});

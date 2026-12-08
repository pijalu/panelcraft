// SPDX-License-Identifier: GPL-3.0-only
// Transport replay regression: every "Play" surface must ask the runner to
// replay the parked beat, not resume a frozen animation. The runner owns the
// semantics; these tests keep the dock, play bar and keyboard from diverging.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PresentDock, PresentLayer } from './PresentDock';
import { inertDrill } from '../test/inertDrill';
import { PlayBar } from './flows/PlayBar';
import type { FlowPlayerApi } from './flows/useFlowPlayer';
import { FRESH } from './flows/flowController';
import { applyPresentAction } from './usePresentKeys';

type FakePlayer = FlowPlayerApi & {
  replay: ReturnType<typeof vi.fn>;
  showAnimation: ReturnType<typeof vi.fn>;
};

const fakePlayer = (): FakePlayer =>
  ({
    state: { ...FRESH, status: 'paused', progress: { index: 2, total: 5 } },
    start: vi.fn(),
    exit: vi.fn(),
    pause: vi.fn(),
    replay: vi.fn(),
    showAnimation: vi.fn(),
    resume: vi.fn(),
    restart: vi.fn(),
    stepTo: vi.fn(),
    next: vi.fn(),
    playFrom: vi.fn(),
    choose: vi.fn(),
    refit: vi.fn(),
    setRectProvider: vi.fn(),
  }) as unknown as FakePlayer;

const expectReplayNotResume = (p: FakePlayer): void => {
  expect(p.replay).toHaveBeenCalledOnce();
  expect(p.resume).not.toHaveBeenCalled();
};

describe('Play surfaces replay the parked beat', () => {
  afterEach(cleanup);

  it('presentation dock Play asks the runner to replay', () => {
    const p = fakePlayer();
    render(<PresentDock player={p} />);
    fireEvent.click(screen.getByTestId('present-toggle'));
    expectReplayNotResume(p);
  });

  it('play bar Play uses the same runner operation', () => {
    const p = fakePlayer();
    render(<PlayBar player={p} />);
    fireEvent.click(screen.getByTestId('pb-toggle'));
    expectReplayNotResume(p);
  });

  it('presentation keyboard toggle uses the same runner operation', () => {
    const p = fakePlayer();
    applyPresentAction(p, 'toggle');
    expectReplayNotResume(p);
  });

  it('playing surfaces still pause, not replay', () => {
    const p = fakePlayer();
    p.state = { ...p.state, status: 'playing' };
    render(<PresentDock player={p} />);
    fireEvent.click(screen.getByTestId('present-toggle'));
    expect(p.pause).toHaveBeenCalledOnce();
    expect(p.replay).not.toHaveBeenCalled();
  });

  // bugs.md item 4: Play runs the story, Show animation replays the chosen step.
  // They are different operations, so they must not be wired to one another.
  it('Show animation asks the runner for the current step, not for the story', () => {
    const p = fakePlayer();
    render(<PresentDock player={p} />);
    const control = screen.getByTestId('present-animate');
    expect(control.getAttribute('aria-label')).toBe('Show animation');
    fireEvent.click(control);
    expect(p.showAnimation).toHaveBeenCalledOnce();
    expect(p.replay).not.toHaveBeenCalled();
    expect(p.pause).not.toHaveBeenCalled();
  });

  // bugs.md item 5: a dot's number does not say which step it is, so the dot
  // carries the step's own line — read out, hovered, and drawn as a tooltip.
  it('a step dot names its own step on hover and to assistive technology', () => {
    const p = fakePlayer();
    p.state = { ...p.state, stepTitles: ['opens', 'browses', '', 'pays', 'done'] };
    render(<PresentDock player={p} />);
    const dot = screen.getByTestId('present-dot-2');
    expect(dot.getAttribute('aria-label')).toBe('Step 2: browses');
    expect(dot.getAttribute('title')).toBe('Step 2: browses');
    const tip = dot.querySelector('.present-dot-tip');
    expect(tip?.textContent).toBe('Step 2: browses');
    expect(tip?.getAttribute('aria-hidden')).toBe('true'); // the name already says it
  });

  it('a step with no line falls back to its number', () => {
    const p = fakePlayer();
    p.state = { ...p.state, stepTitles: ['opens', 'browses', '   ', 'pays', 'done'] };
    render(<PresentDock player={p} />);
    const dot = screen.getByTestId('present-dot-3');
    expect(dot.getAttribute('aria-label')).toBe('Step 3');
    expect(dot.querySelector('.present-dot-tip')?.textContent).toBe('Step 3');
  });
});

// bugs.md item 3: the advance surface covers the canvas, so it has to carry the
// drawing's own navigation — otherwise a presentation cannot be panned or zoomed
// at all. A clean click still advances; the click that ends a pan must not.
describe('the advance surface navigates the drawing', () => {
  afterEach(cleanup);

  const surface = () => screen.getByTestId('present-advance');

  it('a drag pans the drawing instead of advancing the story', () => {
    const p = fakePlayer();
    const panBy = vi.fn();
    p.panBy = panBy;
    render(<PresentLayer player={p} drill={inertDrill} doc={null} />);
    fireEvent.pointerDown(surface(), { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(surface(), { clientX: 140, clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(surface(), { clientX: 140, clientY: 120, pointerId: 1 });
    expect(panBy).toHaveBeenCalledWith(40, 20);
    fireEvent.click(surface()); // the click that ends a pan
    expect(p.next).not.toHaveBeenCalled();
  });

  it('a press that barely moves is still a click, and advances', () => {
    const p = fakePlayer();
    const panBy = vi.fn();
    p.panBy = panBy;
    render(<PresentLayer player={p} drill={inertDrill} doc={null} />);
    fireEvent.pointerDown(surface(), { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(surface(), { clientX: 102, clientY: 101, pointerId: 1 });
    fireEvent.pointerUp(surface(), { clientX: 102, clientY: 101, pointerId: 1 });
    expect(panBy).not.toHaveBeenCalled();
    fireEvent.click(surface());
    expect(p.next).toHaveBeenCalledOnce();
  });

  it('the wheel zooms where the pointer is', () => {
    const p = fakePlayer();
    const zoomAt = vi.fn();
    p.zoomAt = zoomAt;
    render(<PresentLayer player={p} drill={inertDrill} doc={null} />);
    fireEvent.wheel(surface(), { clientX: 300, clientY: 200, deltaY: -100 });
    expect(zoomAt).toHaveBeenCalledWith(300, 200, 1.12);
    fireEvent.wheel(surface(), { clientX: 300, clientY: 200, deltaY: 100 });
    expect(zoomAt.mock.calls[1]?.[2]).toBeLessThan(1); // the other way out
  });
});

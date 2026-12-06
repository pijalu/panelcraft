// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Regression for bugs.md "Presentation has no fullscreen mode": the three
// outcomes of the browser request (granted, refused, unavailable) are values, and
// the dock keeps working in every one of them.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresentDock } from './PresentDock';
import {
  canRequestFullscreen,
  isFullscreen,
  leaveFullscreen,
  requestFullscreenOn,
} from './presentFullscreen';
import { fullscreenHostOf } from './usePresentFullscreen';
import type { FlowPlayerApi } from './flows/useFlowPlayer';
import { FRESH } from './flows/flowController';

interface FakeScreen {
  element: Element | null;
}

/** The document's fullscreen state is read-only in jsdom: stand one in. */
function fakeFullscreen(): FakeScreen {
  const state: FakeScreen = { element: null };
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => state.element });
  return state;
}

/**
 * Stand in for the element the dock asks: the dock renders without a shell here,
 * so the request lands on the document element (the shell case is covered by the
 * `fullscreenHostOf` test below).
 */
function stubRequest(behaviour: (fd: FakeScreen) => Promise<void>, fd: FakeScreen): () => void {
  const request = vi.fn(() => behaviour(fd));
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: request,
  });
  return request;
}

function stubExit(fd: FakeScreen): () => void {
  const exit = vi.fn(async () => {
    fd.element = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  return exit;
}

function granted(fd: FakeScreen): Promise<void> {
  fd.element = document.documentElement;
  document.dispatchEvent(new Event('fullscreenchange'));
  return Promise.resolve();
}

const refused = async (): Promise<void> => {
  throw new Error('Permissions policy blocks fullscreen');
};

function fakePlayer() {
  return {
    state: { ...FRESH, status: 'paused', progress: { index: 2, total: 5 } },
    start: vi.fn(), exit: vi.fn(), pause: vi.fn(), replay: vi.fn(), resume: vi.fn(),
    restart: vi.fn(), next: vi.fn(), stepTo: vi.fn(), playFrom: vi.fn(), choose: vi.fn(),
    refit: vi.fn(),
    setRectProvider: vi.fn(),
  } as unknown as FlowPlayerApi;
}

const pressed = (): string | null => screen.getByTestId('present-fullscreen').getAttribute('aria-pressed');

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
  delete (document as { exitFullscreen?: unknown }).exitFullscreen;
  delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
});

describe('fullscreen request outcomes', () => {
  it('reports an element with no requestFullscreen as unsupported', async () => {
    expect(canRequestFullscreen(null)).toBe(false);
    expect(canRequestFullscreen({})).toBe(false);
    expect(await requestFullscreenOn({})).toBe('unsupported');
    expect(await requestFullscreenOn(null)).toBe('unsupported');
  });

  it('reports a resolved request as granted', async () => {
    const host = { requestFullscreen: vi.fn(async () => undefined) };
    expect(await requestFullscreenOn(host)).toBe('granted');
    expect(host.requestFullscreen).toHaveBeenCalledOnce();
  });

  it('reports a rejected request as refused instead of throwing', async () => {
    expect(await requestFullscreenOn({ requestFullscreen: refused })).toBe('refused');
  });

  it('leaves fullscreen only when something holds it', async () => {
    const exitFullscreen = vi.fn(async () => undefined);
    expect(isFullscreen({ fullscreenElement: null })).toBe(false);
    await leaveFullscreen({ fullscreenElement: null, exitFullscreen });
    expect(exitFullscreen).not.toHaveBeenCalled();
    await leaveFullscreen({ fullscreenElement: {} as Element, exitFullscreen });
    expect(exitFullscreen).toHaveBeenCalledOnce();
  });

  it('survives an exit that the browser already performed', async () => {
    await expect(leaveFullscreen({
      fullscreenElement: {} as Element,
      exitFullscreen: async () => {
        throw new Error('no fullscreen element');
      },
    })).resolves.toBeUndefined();
  });
});

describe('the fullscreen control in the presentation dock', () => {
  it('asks for the screen and reflects the state back', async () => {
    const fd = fakeFullscreen();
    const request = stubRequest(granted, fd);
    render(<PresentDock player={fakePlayer()} />);
    const button = screen.getByTestId('present-fullscreen');
    expect(pressed()).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Fullscreen');
    fireEvent.click(button);
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    await waitFor(() => expect(pressed()).toBe('true'));
    expect(button.getAttribute('aria-label')).toBe('Exit fullscreen');
    expect(screen.queryByTestId('present-notice')).toBeNull();
  });

  it('asks again to leave the screen it holds', async () => {
    const fd = fakeFullscreen();
    stubRequest(granted, fd);
    const exit = stubExit(fd);
    render(<PresentDock player={fakePlayer()} />);
    fireEvent.click(screen.getByTestId('present-fullscreen'));
    await waitFor(() => expect(pressed()).toBe('true'));
    fireEvent.click(screen.getByTestId('present-fullscreen'));
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    await waitFor(() => expect(pressed()).toBe('false'));
  });

  it('says so when the request is refused and keeps the transport usable', async () => {
    const fd = fakeFullscreen();
    stubRequest(refused, fd);
    const p = fakePlayer();
    render(<PresentDock player={p} />);
    fireEvent.click(screen.getByTestId('present-fullscreen'));
    const notice = await screen.findByTestId('present-notice');
    expect(notice.getAttribute('data-reason')).toBe('refused');
    expect(notice.textContent).toContain('the presentation still works');
    // The presentation is untouched: same counter, and Next still steps.
    expect(screen.getByTestId('present-counter').textContent).toContain('2 / 5');
    fireEvent.click(screen.getByTestId('present-next'));
    expect(p.next).toHaveBeenCalledOnce();
    // The message is dismissable, so it never becomes permanent chrome.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('present-notice')).toBeNull();
  });

  it('says so when the browser has no fullscreen API at all', async () => {
    fakeFullscreen();
    render(<PresentDock player={fakePlayer()} />);
    fireEvent.click(screen.getByTestId('present-fullscreen'));
    const notice = await screen.findByTestId('present-notice');
    expect(notice.getAttribute('data-reason')).toBe('unsupported');
    expect(screen.getByTestId('present-dock').getAttribute('data-status')).toBe('paused');
  });

  it('leaves fullscreen with the presentation', async () => {
    const fd = fakeFullscreen();
    stubRequest(granted, fd);
    const exit = stubExit(fd);
    const view = render(<PresentDock player={fakePlayer()} />);
    fireEvent.click(screen.getByTestId('present-fullscreen'));
    await waitFor(() => expect(pressed()).toBe('true'));
    view.unmount();
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
  });

  it('gives the screen back without asking when Escape already left it', async () => {
    const fd = fakeFullscreen();
    stubRequest(granted, fd);
    const exit = stubExit(fd);
    const view = render(<PresentDock player={fakePlayer()} />);
    fireEvent.click(screen.getByTestId('present-fullscreen'));
    await waitFor(() => expect(pressed()).toBe('true'));
    // Escape: the browser drops fullscreen itself and announces the change.
    fd.element = null;
    document.dispatchEvent(new Event('fullscreenchange'));
    await waitFor(() => expect(pressed()).toBe('false'));
    view.unmount();
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('fullscreenHostOf', () => {
  it('walks up to the shell so the transport travels with the screen', () => {
    const shell = document.createElement('div');
    shell.className = 'app-shell';
    const dock = document.createElement('div');
    shell.append(dock);
    document.body.append(shell);
    expect(fullscreenHostOf(dock)).toBe(shell);
    expect(fullscreenHostOf(null)).toBe(document.documentElement);
    shell.remove();
  });
});

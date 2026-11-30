// SPDX-License-Identifier: GPL-3.0-only
// Step explanations are compact, non-modal presentation popups. Their accessible
// name is not a visible heading, and dismissal is scoped to the current step.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PresentDock } from './PresentDock';
import { FRESH, type FlowPlayerState } from './flows/flowController';
import type { FlowPlayerApi } from './flows/useFlowPlayer';

function player(patch: Partial<FlowPlayerState> = {}): FlowPlayerApi {
  return {
    state: {
      ...FRESH,
      status: 'paused',
      description: '## Why\nThe authored explanation.',
      progress: { index: 1, total: 2 },
      ...patch,
    },
    start: vi.fn(), exit: vi.fn(), pause: vi.fn(), resume: vi.fn(), replay: vi.fn(),
    restart: vi.fn(), stepTo: vi.fn(), playFrom: vi.fn(), choose: vi.fn(), refit: vi.fn(),
    setRectProvider: vi.fn(),
  } as unknown as FlowPlayerApi;
}

describe('step explanation popup', () => {
  afterEach(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('keeps an accessible name without a visible title, separator, modal or focus steal', () => {
    const focused = document.createElement('button');
    document.body.append(focused);
    focused.focus();
    const { container } = render(<PresentDock player={player()} />);
    const popup = screen.getByRole('complementary', { name: 'Step explanation' });
    expect(popup.textContent).toContain('The authored explanation.');
    expect(popup.textContent).not.toContain('Step explanation');
    expect(screen.queryByRole('heading', { name: 'Step explanation' })).toBeNull();
    expect(popup.querySelector('.present-explanation-title')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Close step explanation' })).not.toBeNull();
    expect(container.querySelector('[aria-modal="true"]')).toBeNull();
    expect(document.activeElement).toBe(focused);
    focused.remove();
  });

  it('closes by keyboard, returns focus to Show step explanation, and reopens', async () => {
    render(<PresentDock player={player()} />);
    const close = screen.getByRole('button', { name: 'Close step explanation' });
    close.focus();
    fireEvent.keyDown(close, { key: 'Enter', code: 'Enter' });
    fireEvent.click(close);
    const reopen = screen.getByRole('button', { name: 'Show step explanation' });
    await vi.waitFor(() => expect(document.activeElement).toBe(reopen));
    expect(screen.queryByTestId('step-explanation')).toBeNull();
    fireEvent.click(reopen);
    expect(screen.getByTestId('step-explanation')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Show step explanation' })).toBeNull();
  });

  it('resets dismissal on a new step without stealing transport focus', async () => {
    const p = player();
    const { rerender } = render(<PresentDock player={p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close step explanation' }));
    expect(screen.queryByTestId('step-explanation')).toBeNull();

    const next = screen.getByTestId('present-next');
    next.focus();
    p.state = { ...p.state, description: 'Second step explanation', progress: { index: 2, total: 2 } };
    rerender(<PresentDock player={p} />);
    expect(screen.getByTestId('step-explanation').textContent).toContain('Second step explanation');
    expect(document.activeElement).toBe(next);
  });
});

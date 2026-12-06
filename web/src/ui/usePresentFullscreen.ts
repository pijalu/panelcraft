// SPDX-License-Identifier: GPL-3.0-only
// Presentation fullscreen wiring (bugs.md "Presentation has no fullscreen mode"):
// the dock's control, the browser event that keeps its state honest, and the
// cleanup that hands the screen back when the presentation ends.
//
// The presentation never owns the screen: the presenter may enter fullscreen
// before starting a flow, or leave it with Escape while the flow plays. So the
// hook mirrors `fullscreenchange` instead of tracking its own flag, and only
// exits fullscreen on unmount when it was the one who asked for it.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  isFullscreen,
  leaveFullscreen,
  requestFullscreenOn,
  type FullscreenOutcome,
} from './presentFullscreen';

/** What the dock has to say about the last attempt (`null`: say nothing). */
export type FullscreenNotice = Exclude<FullscreenOutcome, 'granted'> | null;

export interface PresentFullscreenHandle {
  /** True while the presentation holds the screen. */
  active: boolean;
  /** Non-null after a refused or unavailable request, until dismissed. */
  notice: FullscreenNotice;
  toggle(): void;
  dismissNotice(): void;
}

/** Where the fullscreen request goes: the shell, so the transport travels with it. */
export function fullscreenHostOf(dock: Element | null): Element | null {
  const shell = dock?.closest('.app-shell') ?? null;
  if (shell !== null) return shell;
  return typeof document === 'undefined' ? null : document.documentElement;
}

export function usePresentFullscreen(target: () => Element | null): PresentFullscreenHandle {
  const [active, setActive] = useState(false);
  const [notice, setNotice] = useState<FullscreenNotice>(null);
  /** We asked for the screen, so leaving the presentation must give it back. */
  const owned = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const doc = document;
    const sync = (): void => setActive(isFullscreen(doc));
    sync();
    doc.addEventListener('fullscreenchange', sync);
    return () => {
      mounted.current = false;
      doc.removeEventListener('fullscreenchange', sync);
      // Escape already left fullscreen; this only covers the presentation ending
      // while the screen is still ours.
      if (owned.current) void leaveFullscreen(doc);
      owned.current = false;
    };
  }, []);
  const toggle = useCallback((): void => {
    const doc = document;
    setNotice(null);
    if (isFullscreen(doc)) {
      owned.current = false;
      void leaveFullscreen(doc);
      return;
    }
    owned.current = true;
    void requestFullscreenOn(target()).then((outcome) => {
      if (!mounted.current) return;
      if (outcome === 'granted') {
        setActive(true);
        return;
      }
      owned.current = false;
      setNotice(outcome);
    });
  }, [target]);
  return { active, notice, toggle, dismissNotice: () => setNotice(null) };
}

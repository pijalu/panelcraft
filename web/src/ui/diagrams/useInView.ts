// SPDX-License-Identifier: GPL-3.0-only
// "Has this card been approached?" — the one lazy-rendering primitive the
// Diagrams grid needs.
//
// A card asks for its picture only once it is near the viewport, so opening the
// home on a workspace with two hundred drawings does not parse and lay out two
// hundred documents. The observer is one-way: once a card has been seen it keeps
// asking, because scrolling back is common and a cached picture is already there.
//
// Environments without IntersectionObserver (jsdom, older browsers) report
// visible immediately: a missing observer must mean "render", never "render
// nothing forever".
import { useEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';

/** How far outside the viewport counts as "approached", in CSS pixels. */
export const APPROACH_MARGIN = '160px';

export function useInView(
  ref: RefObject<Element | null>,
  onVisible: () => void,
  enabled = true,
): void {
  const seen = useRef(false);
  const callback = useRef(onVisible);
  callback.current = onVisible;
  useEffect(() => {
    if (!enabled || seen.current) return undefined;
    const element = ref.current;
    if (element === null) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      seen.current = true;
      callback.current();
      return undefined;
    }
    const observer = new IntersectionObserver(
      (records) => {
        if (seen.current || !records.some((r) => r.isIntersecting)) return;
        seen.current = true;
        observer.disconnect();
        callback.current();
      },
      { rootMargin: APPROACH_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, enabled]);
}

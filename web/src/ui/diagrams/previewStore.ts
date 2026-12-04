// SPDX-License-Identifier: GPL-3.0-only
// Preview cache for the Diagrams grid.
//
// Two jobs the preview port itself does not do:
//
// - **Keying.** A card's picture is a function of the file's content *and* the
//   files it imports (the catalog bakes both into `entry.key`), the theme, and
//   the card's pixel size. Anything else — file order, scroll position, whether
//   the card was the last one opened — must not produce a different picture, so
//   it must not produce a different cache entry either.
// - **Queueing.** The port keeps only the newest render alive (starting one
//   aborts the one before it). That rule is right for one card that re-renders
//   on resize, and wrong for a grid, where twenty visible cards would cancel
//   each other forever. The store renders one card at a time in request order
//   and keeps the results, so a visible card is drawn once per distinct key.
//
// The store is deliberately framework-free: it holds no Preact state and no DOM,
// which is what makes the lazy/cache behaviour testable without a browser.
import type { DocumentPreviewRenderer, PreviewTheme } from '../../engine/preview/documentPreview';
import type { DiagramEntry } from './catalog';

/** What a card can show right now. */
export type PreviewState =
  | { kind: 'pending' }
  | { kind: 'ready'; url: string; diagnostics: number }
  | { kind: 'invalid'; message: string }
  | { kind: 'failed'; message: string };

/** The identity of one picture: content (imports included), theme, size. */
export interface PreviewRequest {
  path: string;
  /** Catalog key of the source file — content plus reachable imports. */
  contentKey: string;
  source: string;
  theme: PreviewTheme;
  width: number;
  height: number;
}

/** Cache identity of a request; exported so tests can assert the key shape. */
export function previewKey(request: PreviewRequest): string {
  return [request.path, request.contentKey, request.theme, `${request.width}x${request.height}`].join('\u0000');
}

/** Standalone SVG → a `data:` URI, so a card never loads anything from another origin. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Read-only workspace access the renderer needs to resolve imports. */
export interface PreviewSources {
  read(path: string): string | null;
}

interface Job {
  key: string;
  request: PreviewRequest;
}

/**
 * Bounded, keyed preview cache with a single render at a time.
 *
 * `size` bounds the number of retained pictures: a grid may hold hundreds of
 * drawings, and every retained picture is SVG text in memory. Evicted pictures
 * are re-rendered on demand, so the bound trades work for memory, never
 * correctness.
 */
export class DiagramPreviewStore {
  private readonly states = new Map<string, PreviewState>();
  private readonly queue: Job[] = [];
  private readonly queued = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private running = false;
  private disposed = false;

  constructor(
    private readonly renderer: DocumentPreviewRenderer,
    private readonly index: PreviewSources,
    private readonly size = 24,
  ) {}

  /** Current state of a picture; unknown pictures are `pending`, not `idle`. */
  state(request: PreviewRequest): PreviewState {
    return this.states.get(previewKey(request)) ?? { kind: 'pending' };
  }

  /**
   * Ask for a picture. Already-cached pictures are returned unchanged, a
   * duplicate request while queued is dropped, and a changed key for the same
   * file (edited content, other theme, resized card) is a different picture.
   */
  request(request: PreviewRequest): void {
    if (this.disposed) return;
    const key = previewKey(request);
    const known = this.states.get(key);
    if (known !== undefined && known.kind !== 'pending') {
      this.touch(key, known); // most-recently-used wins the retention bound
      return;
    }
    if (this.queued.has(key)) return;
    this.queued.add(key);
    this.states.set(key, { kind: 'pending' });
    this.queue.push({ key, request });
    void this.pump();
  }

  /** Subscribe to state changes; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.queued.clear();
    this.states.clear();
    this.listeners.clear();
    this.renderer.dispose();
  }

  /** Re-insert as most-recently-used: Map keeps insertion order. */
  private touch(key: string, state: PreviewState): void {
    this.states.delete(key);
    this.states.set(key, state);
  }

  private settle(key: string, state: PreviewState): void {
    this.queued.delete(key);
    this.states.set(key, state);
    this.evict();
    for (const listener of [...this.listeners]) listener();
  }

  /** Drop the oldest finished pictures once the bound is exceeded. */
  private evict(): void {
    if (this.states.size <= this.size) return;
    for (const [key, state] of this.states) {
      if (this.states.size <= this.size) return;
      if (state.kind === 'pending' || this.queued.has(key)) continue;
      this.states.delete(key);
    }
  }

  /**
   * Render queued pictures in order. A card that scrolls away does not cancel
   * its render — the picture is cached for the way back — but a disposed store
   * stops the queue, which is what leaving the home must do.
   */
  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const job = this.queue.shift();
        if (job === undefined) break;
        if (this.disposed) break;
        const state = await this.render(job.request);
        if (this.disposed) break;
        this.settle(job.key, state);
      }
    } finally {
      this.running = false;
    }
  }

  private async render(request: PreviewRequest): Promise<PreviewState> {
    const read = (path: string): string | null => this.index.read(path);
    let result;
    try {
      result = await this.renderer.render({
        path: request.path,
        source: request.source,
        workspace: { read },
        width: request.width,
        height: request.height,
        theme: request.theme,
      });
    } catch (error) {
      return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
    switch (result.kind) {
      case 'svg':
        return { kind: 'ready', url: svgDataUrl(result.svg), diagnostics: result.diagnostics.length };
      case 'invalid-document':
        return { kind: 'invalid', message: result.message };
      case 'cancelled':
        return { kind: 'failed', message: 'preview cancelled' };
    }
  }
}

/** Waiting network-free queue used when a test only needs the card's chrome. */
export function isShown(state: PreviewState): boolean {
  return state.kind === 'ready';
}

/** The card's screen-reader state word (Ratified: loading, ready, or invalid). */
export type CardStateWord = 'loading' | 'ready' | 'invalid';

export function stateWord(state: PreviewState, entry: DiagramEntry): CardStateWord {
  // A file that does not parse is invalid before any render is attempted, and a
  // render that refuses it says the same thing: both are announced as invalid.
  if (entry.invalid !== null || state.kind === 'invalid' || state.kind === 'failed') return 'invalid';
  if (state.kind === 'ready') return 'ready';
  return 'loading';
}

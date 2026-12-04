// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import type {
  DocumentPreviewInput,
  DocumentPreviewRenderer,
  DocumentPreviewResult,
} from '../../engine/preview/documentPreview';
import { DiagramPreviewStore, previewKey, stateWord, svgDataUrl, type PreviewRequest } from './previewStore';
import type { DiagramEntry } from './catalog';

/** A renderer that records calls and answers with a canned result. */
function fakeRenderer(answer: (input: DocumentPreviewInput) => DocumentPreviewResult | Promise<DocumentPreviewResult> = () => ({
  kind: 'svg',
  svg: '<svg/>',
  width: 320,
  height: 180,
  diagnostics: [],
})): DocumentPreviewRenderer & { calls: DocumentPreviewInput[]; disposed: boolean } {
  const calls: DocumentPreviewInput[] = [];
  const renderer = {
    calls,
    disposed: false,
    render: async (input: DocumentPreviewInput) => {
      calls.push(input);
      return answer(input);
    },
    dispose() {
      renderer.disposed = true;
    },
  };
  return renderer;
}

const index = { read: (path: string) => (path === 'shared.pcd' ? 'pcd 1.0' : null) };

function request(overrides: Partial<PreviewRequest> = {}): PreviewRequest {
  return {
    path: 'a.pcd',
    contentKey: 'c0',
    source: 'pcd 1.0',
    theme: 'light',
    width: 320,
    height: 180,
    ...overrides,
  };
}

function entry(overrides: Partial<DiagramEntry> = {}): DiagramEntry {
  return {
    path: 'a.pcd',
    title: 'a',
    folder: '',
    source: 'pcd 1.0',
    key: 'c0',
    invalid: null,
    objectCount: 1,
    ...overrides,
  };
}

/** Let the store's render queue drain (it awaits one promise per render). */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe('previewKey', () => {
  it('separates content, theme and size', () => {
    const base = previewKey(request());
    expect(previewKey(request({ contentKey: 'c1' }))).not.toBe(base);
    expect(previewKey(request({ theme: 'dark' }))).not.toBe(base);
    expect(previewKey(request({ width: 400 }))).not.toBe(base);
    expect(previewKey(request({ path: 'b.pcd' }))).not.toBe(base);
  });

  it('is stable for the same picture', () => {
    expect(previewKey(request())).toBe(previewKey(request()));
  });
});

describe('DiagramPreviewStore', () => {
  it('renders once per key and answers from the cache afterwards', async () => {
    const renderer = fakeRenderer();
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request());
    await settle();
    expect(store.state(request())).toMatchObject({ kind: 'ready' });
    store.request(request());
    await settle();
    expect(renderer.calls).toHaveLength(1);
    store.dispose();
  });

  it('passes content, theme, size and read-only imports to the port', async () => {
    const renderer = fakeRenderer();
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request({ theme: 'dark', width: 400, height: 200 }));
    await settle();
    expect(renderer.calls[0]).toMatchObject({
      path: 'a.pcd',
      source: 'pcd 1.0',
      theme: 'dark',
      width: 400,
      height: 200,
    });
    expect(renderer.calls[0]?.workspace?.read('shared.pcd')).toBe('pcd 1.0');
    store.dispose();
  });

  it('renders queued pictures one at a time, in request order', async () => {
    let active = 0;
    let peak = 0;
    const renderer = fakeRenderer(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return { kind: 'svg', svg: '<svg/>', width: 320, height: 180, diagnostics: [] };
    });
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request({ path: 'a.pcd' }));
    store.request(request({ path: 'b.pcd' }));
    store.request(request({ path: 'c.pcd' }));
    await settle();
    expect(peak).toBe(1);
    expect(renderer.calls.map((c) => c.path)).toEqual(['a.pcd', 'b.pcd', 'c.pcd']);
    store.dispose();
  });
});

describe('DiagramPreviewStore retention and lifetime', () => {
  it('keeps an invalid document as a card state with its message', async () => {
    const renderer = fakeRenderer(() => ({
      kind: 'invalid-document',
      message: 'E104 at 2:1: unexpected token',
      diagnostics: [],
    }));
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request());
    await settle();
    expect(store.state(request())).toEqual({ kind: 'invalid', message: 'E104 at 2:1: unexpected token' });
    store.dispose();
  });

  it('reports a throwing renderer as a failed card instead of breaking the grid', async () => {
    const renderer = fakeRenderer(() => {
      throw new Error('scene exploded');
    });
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request());
    await settle();
    expect(store.state(request())).toEqual({ kind: 'failed', message: 'scene exploded' });
    store.dispose();
  });

  it('notifies subscribers when a picture settles', async () => {
    const renderer = fakeRenderer();
    const store = new DiagramPreviewStore(renderer, index);
    const listener = vi.fn();
    store.subscribe(listener);
    store.request(request());
    expect(listener).not.toHaveBeenCalled();
    await settle();
    expect(listener).toHaveBeenCalled();
    store.dispose();
  });

  it('drops duplicate requests while one is queued', async () => {
    const renderer = fakeRenderer();
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request());
    store.request(request());
    await settle();
    expect(renderer.calls).toHaveLength(1);
    store.dispose();
  });

  it('bounds retained pictures by dropping the least recently used', async () => {
    const renderer = fakeRenderer((input) => ({
      kind: 'svg',
      svg: `<svg data-path="${input.path}"/>`,
      width: 320,
      height: 180,
      diagnostics: [],
    }));
    const store = new DiagramPreviewStore(renderer, index, 2);
    for (const path of ['a.pcd', 'b.pcd', 'c.pcd']) {
      store.request(request({ path }));
      await settle();
    }
    expect(store.state(request({ path: 'a.pcd' }))).toMatchObject({ kind: 'pending' });
    expect(store.state(request({ path: 'c.pcd' }))).toMatchObject({ kind: 'ready' });
    // Re-requesting an evicted picture renders it again rather than showing a hole.
    store.request(request({ path: 'a.pcd' }));
    await settle();
    expect(store.state(request({ path: 'a.pcd' }))).toMatchObject({ kind: 'ready' });
    store.dispose();
  });

  it('re-requesting a cached picture makes it recent, so the untouched one goes', async () => {
    const renderer = fakeRenderer(() => ({ kind: 'svg', svg: '<svg/>', width: 320, height: 180, diagnostics: [] }));
    const store = new DiagramPreviewStore(renderer, index, 2);
    store.request(request({ path: 'a.pcd' }));
    await settle();
    store.request(request({ path: 'b.pcd' }));
    await settle();
    store.request(request({ path: 'a.pcd' })); // re-reading a card is a use
    store.request(request({ path: 'c.pcd' }));
    await settle();
    expect(store.state(request({ path: 'a.pcd' }))).toMatchObject({ kind: 'ready' });
    expect(store.state(request({ path: 'b.pcd' }))).toMatchObject({ kind: 'pending' });
    store.dispose();
  });

  it('stops rendering and forgets everything once disposed', async () => {
    const renderer = fakeRenderer();
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request({ path: 'a.pcd' }));
    store.dispose();
    store.request(request({ path: 'b.pcd' }));
    await settle();
    expect(renderer.disposed).toBe(true);
    expect(store.state(request({ path: 'b.pcd' }))).toEqual({ kind: 'pending' });
  });

  it('never emits a remote URL for a picture', async () => {
    const renderer = fakeRenderer(() => ({
      kind: 'svg',
      svg: '<svg><image href="data:image/png;base64,AA"/></svg>',
      width: 320,
      height: 180,
      diagnostics: [],
    }));
    const store = new DiagramPreviewStore(renderer, index);
    store.request(request());
    await settle();
    const state = store.state(request());
    expect(state.kind).toBe('ready');
    expect(state.kind === 'ready' ? state.url.startsWith('data:image/svg+xml') : null).toBe(true);
    expect(state.kind === 'ready' ? /(?:https?:)?\/\//.test(state.url) : null).toBe(false);
    store.dispose();
  });
});

describe('svgDataUrl', () => {
  it('encodes the SVG so the markup cannot end the URI early', () => {
    expect(svgDataUrl('<svg a="b#c"/>')).toBe(
      'data:image/svg+xml;charset=utf-8,%3Csvg%20a%3D%22b%23c%22%2F%3E',
    );
  });
});

describe('stateWord', () => {
  it('names what a screen reader announces for a card', () => {
    expect(stateWord({ kind: 'pending' }, entry())).toBe('loading');
    expect(stateWord({ kind: 'ready', url: 'data:,', diagnostics: 0 }, entry())).toBe('ready');
    expect(stateWord({ kind: 'invalid', message: 'x' }, entry())).toBe('invalid');
    // A file that cannot parse is invalid before any render is attempted.
    expect(stateWord({ kind: 'pending' }, entry({ invalid: 'E1' }))).toBe('invalid');
  });
});

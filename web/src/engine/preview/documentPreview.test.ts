// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Read-only preview port (Goal 4 of the diagram-browser plan). The tests pin the
// contract the card grid depends on: a picture of a file that can be drawn twice
// at once, cancelled, thrown away, and never reaches outside the app.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDocumentPreviewRenderer,
  renderDocumentSvg,
  type PreviewWorkspace,
} from './documentPreview';
import { renderDiagram } from '../../cliRender';
import './../../ui/app.css';

const SOURCE = `pcd 1.0
person ada "Ada"
system web "Web"
ada -> web : "calls"
layout saved
position ada (40, 60)
position web (280, 60)
`;

const LIB = `pcd 1.0
datastore orders "Orders"
`;

/** The same drawing as SOURCE, with the positions left to speak for themselves. */
const PLACED = `pcd 1.0
person ada "Ada"
system web "Web"
ada -> web : "calls"
position ada (40, 60)
position web (280, 60)
`;


const WITH_IMPORT = `pcd 1.0
import lib as "lib.pcd"
system shop "Shop"
shop -> lib.orders : "reads"
`;

/** theme tokens are CSS variables scoped to the preview host; in jsdom the
 *  cascade is not resolved, so the palette is served per host attribute. */
function mockThemedPalette(): { reads: string[] } {
  const computed = window.getComputedStyle;
  const reads: string[] = [];
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const theme = (element as HTMLElement).dataset?.theme;
    if (theme !== 'light' && theme !== 'dark') return computed(element, pseudo);
    reads.push(theme);
    const dark = theme === 'dark';
    const values: Record<string, string> = {
      '--pc-bg': dark ? '#14161a' : '#ffffff',
      '--pc-panel-bg': dark ? '#1e2126' : '#ffffff',
      '--pc-canvas': dark ? '#0f1115' : '#fafafa',
    };
    return { getPropertyValue: (name: string) => values[name] ?? '' } as CSSStyleDeclaration;
  });
  return { reads };
}

/**
 * External origins are a hard rule: the app makes no runtime network calls, so
 * every reference a preview emits has to be local.
 */
function externalRefs(svg: string): string[] {
  const urls = [...svg.matchAll(/(?:href|src)="([^"]+)"|url\(([^)]+)\)/g)]
    .map((m) => (m[1] ?? m[2] ?? '').trim())
    .filter((value) => value !== '');
  return urls.filter((value) => !value.startsWith('#') && !value.startsWith('data:'));
}

/** The world group's transform: where the camera put the drawing. */
function worldTranslation(svg: string): string {
  return /class="pc-world" transform="([^"]*)"/.exec(svg)?.[1] ?? '';
}

afterEach(() => {
  document.body.textContent = '';
  delete document.documentElement.dataset.theme;
  vi.restoreAllMocks();
});

describe('read-only document preview', () => {
  it('renders a self-contained SVG of the document', () => {
    mockThemedPalette();
    const result = renderDocumentSvg({ path: 'a.pcd', source: SOURCE, width: 800, theme: 'light' });
    expect(result.kind).toBe('svg');
    if (result.kind !== 'svg') return;
    expect(result.width).toBe(800);
    expect(result.height).toBe(450);
    expect(result.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(result.svg).toContain('data-id="ada"');
    expect(result.svg).toContain('calls');
    // Static render: no editor chrome and no CLI marker leak into a preview.
    expect(result.svg).not.toContain('data-cli-render');
    expect(result.svg).not.toContain('pc-layer-overlay');
    expect(result.svg).toContain('data-static-render="true"');
    expect(result.diagnostics).toEqual([]);
  });

  it('draws a hand-placed drawing where the file says, without a layout directive', () => {
    // A file the app itself writes: positions, no `layout saved` line. Laying it
    // out again would put every object somewhere the author never put it, which
    // is why the card, the export and the CLI must read the stated positions.
    mockThemedPalette();
    const result = renderDocumentSvg({ path: 'a.pcd', source: PLACED, width: 800, theme: 'light' });
    expect(result.kind).toBe('svg');
    if (result.kind !== 'svg') return;
    expect(result.svg).toContain('data-id="ada"');
    // The object sits at its stated place inside the world, so the frame keeps
    // the union of the stated boxes rather than a dagre arrangement.
    const stated = renderDocumentSvg({ path: 'a.pcd', source: SOURCE, width: 800, theme: 'light' });
    expect(stated.kind).toBe('svg');
    if (stated.kind !== 'svg') return;
    expect(worldTranslation(result.svg)).toEqual(worldTranslation(stated.svg));
  });

  it('returns a typed invalid result instead of throwing on unparsable source', () => {
    const result = renderDocumentSvg({
      path: 'broken.pcd',
      source: 'pcd 1.0\nperson broken "B" {\n',
      width: 400,
      theme: 'light',
    });
    expect(result.kind).toBe('invalid-document');
    if (result.kind !== 'invalid-document') return;
    expect(result.message).toMatch(/E104/);
    expect(result.diagnostics.some((d) => d.severity === 'error')).toBe(true);
    // Nothing was mounted and no partial SVG escaped.
    expect(document.querySelector('[data-preview-host]')).toBeNull();
  });

  it('rejects a non-positive frame instead of drawing at zero size', () => {
    const wide = renderDocumentSvg({ path: 'a.pcd', source: SOURCE, width: 0, theme: 'light' });
    expect(wide).toMatchObject({ kind: 'invalid-document', message: 'width must be a positive number' });
    const tall = renderDocumentSvg({
      path: 'a.pcd', source: SOURCE, width: 800, height: -1, theme: 'light',
    });
    expect(tall).toMatchObject({ kind: 'invalid-document', message: 'height must be a positive number' });
  });

  it('reports a fallback drawing style as a nonfatal diagnostic, or not at all', () => {
    const source = `${SOURCE}drawingStyle missing\n`;
    const lenient = renderDocumentSvg({ path: 'a.pcd', source, width: 800, theme: 'light' });
    expect(lenient.kind).toBe('svg');
    if (lenient.kind !== 'svg') return;
    expect(lenient.diagnostics).toEqual([
      expect.objectContaining({ code: 'PV-STYLE-FALLBACK', severity: 'warning' }),
    ]);
    // The CLI must not silently substitute a different style.
    const strict = renderDocumentSvg({
      path: 'a.pcd', source, width: 800, theme: 'light', requireDrawingStyle: true,
    });
    expect(strict.kind).toBe('invalid-document');
    if (strict.kind !== 'invalid-document') return;
    expect(strict.message).toContain('--style-package');
  });

  it('resolves imports through the read port only', () => {
    mockThemedPalette();
    const reads: string[] = [];
    const workspace: PreviewWorkspace = {
      read(path) {
        reads.push(path);
        return path === 'lib.pcd' ? LIB : null;
      },
    };
    const result = renderDocumentSvg({
      path: 'diagram.pcd', source: WITH_IMPORT, workspace, width: 800, theme: 'light',
    });
    expect(result.kind).toBe('svg');
    if (result.kind !== 'svg') return;
    expect(reads).toEqual(['lib.pcd']);
    // The imported object is drawn read-only under its qualified reference.
    expect(result.svg).toContain('data-id="lib.orders"');
    expect(result.diagnostics).toEqual([]);
  });

  it('reports a missing import as a warning and still draws the document', () => {
    const workspace: PreviewWorkspace = { read: () => null };
    const result = renderDocumentSvg({
      path: 'diagram.pcd', source: WITH_IMPORT, workspace, width: 800, theme: 'light',
    });
    expect(result.kind).toBe('svg');
    if (result.kind !== 'svg') return;
    expect(result.svg).toContain('data-id="shop"');
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'I-MISSING', severity: 'warning' }),
    ]);
  });

  it('emits no external URL for icons, fonts, styles, markers or images', () => {
    const source = `pcd 1.0
icon rocket {
  media "image/svg+xml"
  text "<svg xmlns=\\"http://www.w3.org/2000/svg\\">"
  text "  <path d=\\"M0 0L8 8\\"/>"
  text "</svg>"
}
system web "Web" {
  icon rocket
}
person ada "Ada"
ada -> web : "uses"
`;
    const result = renderDocumentSvg({ path: 'a.pcd', source, width: 640, theme: 'dark' });
    expect(result.kind).toBe('svg');
    if (result.kind !== 'svg') return;
    expect(externalRefs(result.svg)).toEqual([]);
    expect(result.svg).not.toMatch(/(href|src)="https?:/);
    // The document icon is embedded as local bytes, which is the only reason the
    // scan above can be trusted for the icon path at all.
    expect(result.svg).toContain('data:image/svg+xml');
  });

});

describe('preview isolation (theme and SVG ids)', () => {
  it('isolates two concurrent previews: no shared theme or SVG ids', async () => {
    const { reads } = mockThemedPalette();
    document.documentElement.dataset.theme = 'dark';
    const renderer = createDocumentPreviewRenderer();
    const [light, dark] = await Promise.all([
      renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' }),
      renderer.render({ path: 'b.pcd', source: SOURCE, width: 500, theme: 'dark' }),
    ]);
    renderer.dispose();
    // The newest call wins; the older one is reported stale, never painted.
    expect(light).toEqual({ kind: 'cancelled', reason: 'superseded' });
    expect(dark.kind).toBe('svg');
    if (dark.kind !== 'svg') return;

    const ids = [...dark.svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    // The marker references point at this render's own defs, not a bare id.
    const markerEnd = /marker-end="url\(#([^)]+)\)"/.exec(dark.svg)?.[1];
    expect(markerEnd).toBeDefined();
    expect(ids).toContain(markerEnd!);
    expect([...new Set(reads)]).toEqual(['dark']);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('keeps two previews of the same document id-disjoint', async () => {
    const renderer = createDocumentPreviewRenderer();
    const first = await renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' });
    const second = await renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' });
    renderer.dispose();
    expect(first.kind).toBe('svg');
    expect(second.kind).toBe('svg');
    if (first.kind !== 'svg' || second.kind !== 'svg') return;
    const idsOf = (svg: string) => [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
    const overlap = idsOf(first.svg).filter((id) => idsOf(second.svg).includes(id));
    expect(overlap).toEqual([]);
  });

});

describe('preview cancellation and disposal', () => {
  it('cancels an aborted render and never returns a partial SVG', async () => {
    const renderer = createDocumentPreviewRenderer();
    const pre = new AbortController();
    pre.abort();
    await expect(
      renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light', signal: pre.signal }),
    ).resolves.toEqual({ kind: 'cancelled', reason: 'aborted' });

    const late = new AbortController();
    const pending = renderer.render({
      path: 'a.pcd', source: SOURCE, width: 400, theme: 'light', signal: late.signal,
    });
    late.abort();
    await expect(pending).resolves.toEqual({ kind: 'cancelled', reason: 'aborted' });
    renderer.dispose();
  });

  it('disposes in-flight renders and refuses new ones', async () => {
    const renderer = createDocumentPreviewRenderer();
    const pending = renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' });
    renderer.dispose();
    await expect(pending).resolves.toEqual({ kind: 'cancelled', reason: 'disposed' });
    await expect(
      renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' }),
    ).resolves.toEqual({ kind: 'cancelled', reason: 'disposed' });
  });

  it('releases the DOM, listeners and object URLs it created', async () => {
    mockThemedPalette();
    const createObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL }));
    const added: string[] = [];
    const removed: string[] = [];
    const addListener = window.addEventListener.bind(window);
    const removeListener = window.removeEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type, fn, opts) => {
      added.push(type);
      addListener(type, fn, opts);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((type, fn, opts) => {
      removed.push(type);
      removeListener(type, fn, opts);
    });

    const renderer = createDocumentPreviewRenderer();
    const result = await renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' });
    renderer.dispose();
    expect(result.kind).toBe('svg');

    // Every controller listener is detached, and nothing stays in the document.
    expect(added.length).toBeGreaterThan(0);
    expect(removed.sort()).toEqual([...added].sort());
    expect(document.querySelector('[data-preview-host]')).toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

});

describe('preview stays in step with the CLI path', () => {
  it('renders the same source to the same picture, theme re-applied each time', async () => {
    const { reads } = mockThemedPalette();
    document.documentElement.dataset.theme = 'dark';
    const renderer = createDocumentPreviewRenderer();
    const first = await renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' });
    const second = await renderer.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' });
    renderer.dispose();
    expect(first.kind).toBe('svg');
    expect(second.kind).toBe('svg');
    if (first.kind !== 'svg' || second.kind !== 'svg') return;
    const withoutIds = (svg: string) => svg.replace(/pv\d+-/g, 'pv-');
    expect(withoutIds(second.svg)).toBe(withoutIds(first.svg));
    // The application root keeps its own theme; a preview never accumulates state.
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect([...new Set(reads)]).toEqual(['light']);
  });

  it('keeps separate renderers independent', async () => {
    const a = createDocumentPreviewRenderer();
    const b = createDocumentPreviewRenderer();
    const [fromA, fromB] = await Promise.all([
      a.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'light' }),
      b.render({ path: 'a.pcd', source: SOURCE, width: 400, theme: 'dark' }),
    ]);
    a.dispose();
    b.dispose();
    // Each renderer owns its lifetime: disposing one cannot cancel the other's work.
    expect(fromA.kind).toBe('svg');
    expect(fromB.kind).toBe('svg');
  });

  it('draws the same picture as the CLI path', () => {
    mockThemedPalette();
    const preview = renderDocumentSvg({ path: 'a.pcd', source: SOURCE, width: 800, theme: 'dark' });
    const cli = renderDiagram(SOURCE, { width: 800, theme: 'dark' });
    expect(preview.kind).toBe('svg');
    if (preview.kind !== 'svg') return;
    // The CLI only adds its own marker attribute and id prefix; geometry, labels
    // and the frozen palette are the shared render.
    const normalize = (svg: string) => svg
      .replace(/ data-cli-render="true"/, '')
      .replace(/pv\d+-/g, 'pv-');
    expect(normalize(preview.svg)).toBe(normalize(cli.svg));
  });
});

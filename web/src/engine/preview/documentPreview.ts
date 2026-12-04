// SPDX-License-Identifier: GPL-3.0-only
// Read-only document preview: one narrow port that turns PDL source into a
// self-contained SVG, shared by the Diagrams cards and the `panelcraft render`
// CLI path. A preview is a *picture* of a file, not an editing session:
//
// - the palette comes from the preview's own host element (`data-theme`), never
//   from mutating the application root, so a light and a dark card can render at
//   the same time and the editor's appearance can never shift;
// - every render owns an id prefix, so two previews in one document cannot
//   resolve each other's marker/grid definitions;
// - nothing is written: imports are resolved through a read-only port;
// - the host element, the controller listeners and the DOM are released in a
//   `finally`, and a superseded render returns `cancelled` instead of overwriting
//   a newer one.
//
// Layer note: like the CLI entry it replaces, this module composes the engine
// (parse → layout → scene) with the canvas controller that serializes a scene.
// The controller is used read-only: no undo, no persistence, no flows.

import { parsePDL } from '../format/parser';
import type { Diagnostic } from '../format/diagnostics';
import { dagreLayoutGeometry } from '../layout/dagre';
import { fitRect, unionRects } from '../render/viewport';
import { iconResourcesOf } from '../render/resourceResolver';
import { parentMap } from '../model/parents';
import { resolveImportGhosts, type ImportErrorCode } from '../model/imports';
import type { Dir, Doc } from '../model/types';
import {
  createDrawingStyleRegistry,
  type DrawingStylePackage,
  type ResolvedDrawingStyle,
} from '../render/drawingStyle';
import { parseDrawingStylePackage } from '../render/drawingStylePackage';
import { CanvasController, DEFAULT_SHAPE } from '../../ui/CanvasController';
import { layoutGhosts } from '../../ui/ghostLayout';
import { effectiveLayout, fadeSets } from '../../ui/layoutDoc';
import { docToState } from '../../workspace/workspace';
import { exportSvg, svgExportStyle } from '../../workspace/io';

export type PreviewTheme = 'light' | 'dark';

/**
 * Read-only file access for previews. Deliberately `read` only: a preview can
 * never create, write or navigate, so a card grid cannot have filesystem side
 * effects. Returning `null` means "unknown path" (reported, not thrown).
 */
export interface PreviewWorkspace {
  read(path: string): string | null;
}

/** Nonfatal problem found while previewing — rendered, but worth showing. */
export interface PreviewDiagnostic {
  code: string;
  severity: Diagnostic['severity'];
  message: string;
  line?: number;
  col?: number;
}

export interface DocumentPreviewInput {
  /** Workspace path of `source` — the base for import resolution. */
  path: string;
  source: string;
  /** Read-only dependency access; omitted means "resolve no imports". */
  workspace?: PreviewWorkspace;
  width: number;
  /** Defaults to a 16:9 frame, matching the CLI's framing. */
  height?: number;
  theme: PreviewTheme;
  /**
   * `offscreen` (the default) keeps a card's render invisible; `inline` puts it
   * at the viewport origin so a page screenshot shows the picture and its palette.
   */
  placement?: 'offscreen' | 'inline';
  /** Aborting yields a `cancelled` result instead of a partial SVG. */
  signal?: AbortSignal;
  /** Extra root attributes on the produced SVG (the CLI keeps its own marker). */
  svgAttributes?: Readonly<Record<string, string>>;
  /** Raw style-package JSON, as supplied by `panelcraft render --style-package`. */
  drawingStylePackage?: string;
  /**
   * Fail instead of drawing the fallback style when a document requests an
   * unavailable drawing style. The CLI sets this: an exported file must not
   * silently differ from the requested style.
   */
  requireDrawingStyle?: boolean;
}

export interface PreviewSvgResult {
  kind: 'svg';
  svg: string;
  width: number;
  height: number;
  diagnostics: PreviewDiagnostic[];
}

/** The document cannot be drawn at all; `message` is safe to display. */
export interface PreviewInvalidResult {
  kind: 'invalid-document';
  message: string;
  diagnostics: PreviewDiagnostic[];
}

export type PreviewCancelReason = 'aborted' | 'superseded' | 'disposed';

/** The render stopped without producing a picture — nothing was drawn. */
export interface PreviewCancelledResult {
  kind: 'cancelled';
  reason: PreviewCancelReason;
}

export type DocumentPreviewResult =
  | PreviewSvgResult
  | PreviewInvalidResult
  | PreviewCancelledResult;

/** The port: previews only ever render, and only until they are disposed. */
export interface DocumentPreviewRenderer {
  render(input: DocumentPreviewInput): Promise<DocumentPreviewResult>;
  /** Cancels in-flight renders; later renders return `cancelled: disposed`. */
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Distinguishes host elements of concurrent previews (tests and debugging). */
let previewSeq = 0;

const IMPORT_CODES: Record<ImportErrorCode, string> = {
  missing: 'I-MISSING',
  cycle: 'I-CYCLE',
  escape: 'I-ESCAPE',
  unreadable: 'I-UNREADABLE',
};

/** Internal signal that a render was cancelled between two slices of work. */
class PreviewCancelled extends Error {
  constructor(readonly reason: PreviewCancelReason) {
    super(`preview ${reason}`);
  }
}

function assertLive(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return;
  const reason = signal.reason === 'disposed' || signal.reason === 'superseded'
    ? signal.reason
    : 'aborted';
  throw new PreviewCancelled(reason);
}

function invalid(message: string, diagnostics: PreviewDiagnostic[] = []): PreviewInvalidResult {
  return { kind: 'invalid-document', message, diagnostics };
}

function toDiagnostic(d: Diagnostic): PreviewDiagnostic {
  return { code: d.code, severity: d.severity, message: d.message, line: d.line, col: d.col };
}

function drawingStyleFor(
  doc: Doc,
  rawPackage: string | undefined,
): ResolvedDrawingStyle {
  let custom: DrawingStylePackage | undefined;
  if (rawPackage !== undefined && rawPackage !== '') custom = parseDrawingStylePackage(rawPackage);
  if (custom && custom.id !== doc.drawingStyle) {
    throw new Error(
      `style package id '${custom.id}' does not match document drawingStyle '${doc.drawingStyle ?? ''}'`,
    );
  }
  return createDrawingStyleRegistry(custom ? [custom] : []).resolve(doc.drawingStyle);
}

/**
 * A card's render is measured but never seen (offscreen by default); the CLI
 * places it at the viewport origin for a full-page PNG capture. The host carries
 * the palette: theme tokens are subtree-scoped CSS variables, so a preview picks
 * its theme without touching `document.documentElement`.
 */
function createHost(
  width: number,
  height: number,
  theme: PreviewTheme,
  placement: 'offscreen' | 'inline',
): HTMLElement {
  const host = document.createElement('div');
  host.dataset.previewHost = String((previewSeq += 1));
  host.dataset.previewPlacement = placement;
  host.dataset.theme = theme;
  host.setAttribute('aria-hidden', 'true');
  const at = placement === 'inline' ? 'left:0;top:0' : 'left:-100000px;top:0';
  host.setAttribute(
    'style',
    `position:fixed;${at};width:${width}px;height:${height}px;` +
      'background:var(--pc-canvas);pointer-events:none;',
  );
  return host;
}

/** Clone the live canvas into standalone SVG text, freezing `host`'s palette. */
function standaloneSvg(
  svg: SVGSVGElement,
  host: HTMLElement,
  width: number,
  height: number,
): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', SVG_NS);
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  // Chrome captures PNG after the render returns, so the live SVG carries the
  // same frozen palette as the exported clone.
  svg.setAttribute('style', svgExportStyle(width, height, host));
  return exportSvg(clone, { paletteOf: host });
}

/** Layout positions for a document without saved geometry. */
function autoLayout(
  ctrl: CanvasController,
  doc: Doc,
  ev: ReturnType<typeof effectiveLayout>,
  dir: Dir,
): void {
  const current = ctrl.currentPositions();
  const parentOf = parentMap(doc);
  const nodes = doc.objects.map((o) => ({
    id: o.id,
    parent: parentOf.get(o.id),
    size: { width: DEFAULT_SHAPE[o.kind]?.w ?? 120, height: DEFAULT_SHAPE[o.kind]?.h ?? 60 },
    pinnedAt: ev.pins.has(o.id) ? (ev.positions.get(o.id) ?? current[o.id]) : undefined,
  }));
  const edges = doc.links.map((l) => ({ from: l.from, to: l.to, label: l.label }));
  const geometry = dagreLayoutGeometry(nodes, edges, { dir });
  ctrl.applyPositions(geometry.positions);
  // Containers get their computed size back: a boundary must enclose its contents.
  const positioned = ctrl.snapshot;
  ctrl.loadState({
    ...positioned,
    objects: positioned.objects.map((o) => {
      const size = o.kind === 'group' ? geometry.sizes[o.id] : undefined;
      return size ? { ...o, w: size.width, h: size.height, size: { w: size.width, h: size.height } } : o;
    }),
  });
}

interface Frame {
  width: number;
  height: number;
}

function isInvalid(value: unknown): value is PreviewInvalidResult {
  return (value as { kind?: string }).kind === 'invalid-document';
}

/** Frame check: the CLI and cards both need a positive, finite canvas. */
function frameOf(input: DocumentPreviewInput): Frame | PreviewInvalidResult {
  const width = input.width;
  const height = input.height ?? Math.round(width * 9 / 16);
  if (!Number.isFinite(width) || width <= 0) return invalid('width must be a positive number');
  if (!Number.isFinite(height) || height <= 0) return invalid('height must be a positive number');
  return { width, height };
}

/** Parse, then split fatal from nonfatal diagnostics. */
function parseFor(
  source: string,
): { doc: Doc; diagnostics: PreviewDiagnostic[] } | PreviewInvalidResult {
  const parsed = parsePDL(source);
  const diagnostics = parsed.diagnostics
    .filter((d) => d.severity !== 'error')
    .map(toDiagnostic);
  const failure = parsed.diagnostics.find((d) => d.severity === 'error');
  if (parsed.doc === null || failure) {
    const message = failure
      ? `${failure.code} at ${failure.line}:${failure.col}: ${failure.message}`
      : 'PDL parse failed';
    return invalid(message, parsed.diagnostics.map(toDiagnostic));
  }
  return { doc: parsed.doc, diagnostics };
}

/** Document drawing style, unless the caller refuses a fallback. */
function styleFor(
  doc: Doc,
  input: DocumentPreviewInput,
  diagnostics: PreviewDiagnostic[],
): ResolvedDrawingStyle | PreviewInvalidResult {
  let style: ResolvedDrawingStyle;
  try {
    style = drawingStyleFor(doc, input.drawingStylePackage);
  } catch (error) {
    return invalid(error instanceof Error ? error.message : String(error), diagnostics);
  }
  if (!style.fallback) return style;
  const message =
    `drawingStyle '${style.requestedId}' is unavailable; ` +
    `pass --style-package style.json with matching id '${style.requestedId}'`;
  if (input.requireDrawingStyle === true) return invalid(message, diagnostics);
  diagnostics.push({ code: 'PV-STYLE-FALLBACK', severity: 'warning', message });
  return style;
}

/** Read-only import resolution; failures are reported, never silently dropped. */
function resolveGhosts(
  ctrl: CanvasController,
  input: DocumentPreviewInput,
  doc: Doc,
  state: ReturnType<typeof docToState>,
  diagnostics: PreviewDiagnostic[],
): void {
  const read = input.workspace;
  if (read === undefined || doc.imports.length === 0) return;
  const resolution = resolveImportGhosts(doc, input.path, (p) => read.read(p));
  for (const error of resolution.errors) {
    diagnostics.push({ code: IMPORT_CODES[error.code], severity: 'warning', message: error.message });
  }
  ctrl.setGhosts(layoutGhosts(resolution.ghosts, state));
}

/** Build the host and scene, then serialize; cleanup happens in one `finally`. */
function drawScene(
  doc: Doc,
  drawingStyle: ResolvedDrawingStyle,
  frame: Frame,
  input: DocumentPreviewInput,
  diagnostics: PreviewDiagnostic[],
): PreviewSvgResult {
  const { width, height } = frame;
  const placement = input.placement ?? 'offscreen';
  // An inline host is the capture surface for a page screenshot, so it stays put
  // after the render; the next inline render replaces it instead of stacking.
  if (placement === 'inline') {
    for (const stale of document.querySelectorAll('[data-preview-placement="inline"]')) stale.remove();
  }
  const host = createHost(width, height, input.theme, placement);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'pc-canvas');
  // Static render: the stylesheet freezes animation/transition on this subtree so
  // a preview can never be captured mid-transition.
  svg.setAttribute('data-static-render', 'true');
  for (const [name, value] of Object.entries(input.svgAttributes ?? {})) {
    svg.setAttribute(name, value);
  }
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  host.appendChild(svg);
  document.body.appendChild(host);

  // Per-render id space: two previews may live in one document at once.
  const ctrl = new CanvasController(svg, { idPrefix: `pv${previewSeq}-` });
  try {
    ctrl.setDrawingStyle(drawingStyle);
    ctrl.setIconResources(iconResourcesOf(doc));
    const state = docToState(doc);
    ctrl.loadState(state);
    assertLive(input.signal);
    resolveGhosts(ctrl, input, doc, state, diagnostics);

    const ev = effectiveLayout(doc);
    if (ev.layout.mode === 'auto') autoLayout(ctrl, doc, ev, ev.layout.dir);
    assertLive(input.signal);
    const faded = fadeSets(doc, ev);
    ctrl.setFaded(faded.objects, faded.links);
    const bounds = unionRects(ctrl.snapshot.objects);
    if (bounds) ctrl.applyCamera(fitRect(bounds, { w: width, h: height }));

    const text = standaloneSvg(svg, host, width, height);
    assertLive(input.signal);
    return { kind: 'svg', svg: text, width, height, diagnostics };
  } finally {
    // Releases the controller's window/svg listeners before the host leaves the
    // document — a preview never leaves an observer behind.
    ctrl.destroy();
    if (placement === 'offscreen') host.remove();
  }
}

/**
 * One synchronous preview render. Used directly by the CLI path (which must stay
 * synchronous for the headless renderer) and wrapped by
 * `createDocumentPreviewRenderer` for cancellable, supersede-aware previews.
 *
 * `signal` is only checked between slices of work: the render itself is a
 * synchronous batch, so a caller aborting mid-batch is observed at the next
 * slice rather than in the middle of a half-built scene graph.
 */
export function renderDocumentSvg(input: DocumentPreviewInput): PreviewSvgResult | PreviewInvalidResult {
  const frame = frameOf(input);
  if (isInvalid(frame)) return frame;
  assertLive(input.signal);
  const parsed = parseFor(input.source);
  if (isInvalid(parsed)) return parsed;
  assertLive(input.signal);
  const style = styleFor(parsed.doc, input, parsed.diagnostics);
  if (isInvalid(style)) return style;
  return drawScene(parsed.doc, style, frame, input, parsed.diagnostics);
}

/** Merge an input signal with the renderer's own lifetime/supersede signals. */
function mergeSignals(signals: Array<AbortSignal | undefined>): AbortSignal {
  const live = signals.filter((s): s is AbortSignal => s !== undefined);
  if (live.length === 1) return live[0]!;
  const controller = new AbortController();
  for (const signal of live) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

/**
 * Cancellable preview renderer. The newest call wins: starting a render aborts
 * the one before it, so a slow card can never paint over a newer one, and
 * `dispose()` stops everything that is still in flight.
 */
export function createDocumentPreviewRenderer(): DocumentPreviewRenderer {
  const lifetime = new AbortController();
  let inFlight: AbortController | null = null;
  let latest = 0;
  let disposed = false;

  return {
    async render(input) {
      if (disposed) return { kind: 'cancelled', reason: 'disposed' };
      inFlight?.abort('superseded');
      const mine = new AbortController();
      inFlight = mine;
      const seq = (latest += 1);
      const signal = mergeSignals([input.signal, mine.signal, lifetime.signal]);
      // Yield once: a render started later in the same tick must win, and an
      // immediate `dispose()`/abort must be observed before any DOM work.
      await Promise.resolve();
      if (disposed) return { kind: 'cancelled', reason: 'disposed' };
      if (seq !== latest) return { kind: 'cancelled', reason: 'superseded' };
      if (signal.aborted) {
        const reason = signal.reason === 'disposed' ? 'disposed' : 'aborted';
        return { kind: 'cancelled', reason };
      }
      try {
        return renderDocumentSvg({ ...input, signal });
      } catch (error) {
        if (error instanceof PreviewCancelled) return { kind: 'cancelled', reason: error.reason };
        throw error;
      } finally {
        if (inFlight === mine) inFlight = null;
      }
    },

    dispose() {
      disposed = true;
      latest += 1;
      inFlight?.abort('disposed');
      inFlight = null;
      lifetime.abort('disposed');
    },
  };
}

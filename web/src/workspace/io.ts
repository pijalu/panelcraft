// SPDX-License-Identifier: GPL-3.0-only
// M3-WP4: per-file import/export (FR-W3/W4).
// - import: .pcd passthrough; .mmd/.mermaid/.txt via the M1 mermaid import
//   converter (target files are always .pcd in the workspace).
// - export: .pcd (canonical re-print), .mmd (engine/format/mermaidExport —
//   full FILE-FORMAT §9 exporter with declared drops, M4-WP5), .svg
//   (renderer serialize + sanitize, N6), .png (OffscreenCanvas).
// Browser-only adapters (download anchors, file pickers) live in ui/ — this
// module stays DOM-safe except where an SVGElement is passed in.
import { readFile, type FsNode } from './fs';
import { parsePDL } from '../engine/format/parser';
import { printDoc } from '../engine/format/printer';
import { fromMermaid, M } from '../engine/format/mermaid';
import { docToMermaid, type MermaidExportResult as MermaidExport } from '../engine/format/mermaidExport';
import { unionRects, type Rect } from '../engine/render/viewport';

export { docToMermaid } from '../engine/format/mermaidExport';

export const PCARD_IMPORT_EXTS = ['.pcd', '.mmd', '.mermaid', '.txt'] as const;
export const EXPORT_EXTS = ['.pcd', '.mmd', '.svg', '.png'] as const;

/** Workspace path for an imported file: mermaid sources become `.pcd`. */
export function targetPathForImport(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pcd')) return name;
  return name.replace(/\.(mmd|mermaid|txt)$/i, '.pcd');
}

export interface ImportedFile {
  path: string;
  content: string;
  /** Non-fatal converter diagnostics (M100 ignored / M200 unsupported). */
  diagnostics: string[];
}

/** Convert imported text to workspace (.pcd) content. Throws on fatal errors. */
export function importText(name: string, text: string): ImportedFile {
  const lower = name.toLowerCase();
  const path = targetPathForImport(name);
  if (lower.endsWith('.pcd')) {
    assertParses(text, name);
    return { path, content: text, diagnostics: [] };
  }
  if (lower.endsWith('.mmd') || lower.endsWith('.mermaid') || lower.endsWith('.txt')) {
    const result = fromMermaid(text);
    const diagnostics = result.diagnostics.map((d) => `${d.code}: ${d.message}`);
    if (!result.doc) {
      throw new Error(`mermaid import failed for ${name}: ${diagnostics.join('; ') || 'no output'}`);
    }
    return { path, content: printDoc(result.doc), diagnostics };
  }
  throw new Error(`unsupported import type: ${name}`);
}

function assertParses(text: string, name: string): void {
  const result = parsePDL(text);
  const fatal = result.diagnostics?.filter((d) => d.severity === 'error') ?? [];
  if (fatal.length > 0) {
    throw new Error(`invalid .pcd (${name}): ${fatal[0]?.message ?? 'parse error'}`);
  }
}

/** Export as canonical .pcd (printer round-trip normalizes legacy text). */
export function exportPcd(root: FsNode, path: string): string {
  const source = readFile(root, path);
  const result = parsePDL(source);
  if (!result.doc) {
    const first = result.diagnostics[0];
    throw new Error(`cannot export invalid .pcd (${path}): ${first?.message ?? 'parse error'}`);
  }
  return printDoc(result.doc);
}

/**
 * PDL → mermaid flowchart TD (FILE-FORMAT §9, M4-WP5): kind→shape inverse,
 * tag→classDef, fill→style, imports flattened with %% marks, declared feature
 * drop. Imports resolve inside this workspace; a missing import is reported
 * (P200 semantics), never silently skipped.
 */
export function exportMmd(root: FsNode, path: string): MermaidExport {
  const result = parsePDL(readFile(root, path));
  if (!result.doc) {
    const first = result.diagnostics[0];
    throw new Error(`cannot export invalid .pcd (${path}): ${first?.message ?? 'parse error'}`);
  }
  return docToMermaid(result.doc, {
    resolveImport: (p) => {
      try {
        return readFile(root, p);
      } catch {
        return null; // missing import (P200) — exporter declares it
      }
    },
  });
}

/* ---- SVG/PNG export ---- */

const SVG_NS = 'http://www.w3.org/2000/svg';
const EXPORT_VARS = [
  '--pc-bg', '--pc-surface', '--pc-fg', '--pc-muted', '--pc-accent', '--pc-info',
  '--pc-warn', '--pc-border', '--pc-canvas', '--pc-match', '--pc-panel-bg',
  '--pc-activity-bg', '--pc-input-border', '--pc-text-xs', '--pc-text-sm', '--pc-text-md',
  '--pc-radius-sm', '--pc-radius-md', '--pc-dur-med', '--pc-ease',
  '--pc-spark-core', '--pc-spark-glow', '--pc-spark-trail',
  // Drawing-style paint tokens: a style is a document choice, so its colours travel
  // with the exported SVG instead of being lost with the editor stylesheet.
  '--pc-cyber-stroke', '--pc-cyber-glow', '--pc-cyber-label-bg',
  '--pc-cyber-info', '--pc-cyber-accent', '--pc-cyber-warn', '--pc-cyber-muted',
] as const;

/** Canvas drawing rules only; editor chrome and its root tokens stay out. */
function embeddedStyles(): string {
  return Array.from(document.styleSheets)
    .flatMap((sheet) => Array.from(sheet.cssRules))
    .map((rule) => rule.cssText)
    .filter((css) => css.includes('.pc-') && !css.includes('pc-grid'))
    .join('\n');
}

/**
 * Freeze the computed palette and local font on the exported SVG root. The
 * palette is read from `paletteOf` — the default is the document root, while a
 * read-only preview passes its own host so it can pick a theme without mutating
 * the application's root attributes.
 */
export function svgExportStyle(
  width: number,
  height: number,
  paletteOf: Element = document.documentElement,
): string {
  const computed = getComputedStyle(paletteOf);
  const vars = EXPORT_VARS.map((name) => {
    const value = computed.getPropertyValue(name).trim();
    return value ? `${name}:${value};` : '';
  }).join('');
  return `${vars}font-family:system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;` +
    `width:${width}px;height:${height}px;background:var(--pc-canvas);`;
}

function exportSize(svg: SVGSVGElement): { width: number; height: number } {
  const width = svg.width?.baseVal.value || Number.parseFloat(svg.getAttribute('width') ?? '') || 800;
  const height = svg.height?.baseVal.value || Number.parseFloat(svg.getAttribute('height') ?? '') || 600;
  return { width, height };
}

const EXPORT_PADDING = 32;

function layerBounds(layer: SVGGElement): Rect | null {
  if (typeof layer.getBBox !== 'function') return null;
  const box = layer.getBBox();
  if (![box.x, box.y, box.width, box.height].every(Number.isFinite)) return null;
  return { x: box.x, y: box.y, w: box.width, h: box.height };
}

/** Diagram-space paint bounds; editor grid, handles and camera are excluded. */
function paintedBounds(svg: SVGSVGElement): Rect | null {
  const layers = Array.from(svg.querySelectorAll<SVGGElement>(
    '.pc-layer-objects, .pc-layer-links, .pc-layer-labels',
  ));
  const boxes = layers.map(layerBounds).filter((box): box is Rect => box !== null);
  if (boxes.length === 0 || boxes.every((box) => box.w === 0 && box.h === 0)) return null;
  return unionRects(boxes);
}

/** Clone the live canvas into a styled, intrinsically sized standalone SVG. */
export function exportSvg(svg: SVGSVGElement, options: { paletteOf?: Element } = {}): string {
  const { width, height } = exportSize(svg);
  // Chromium reports zero boxes on detached SVG, so measure before cloning.
  const bounds = paintedBounds(svg);
  const source = svg.cloneNode(true) as SVGSVGElement;
  source.setAttribute('width', String(width));
  source.setAttribute('height', String(height));
  if (bounds) {
    source.setAttribute('viewBox', [
      bounds.x - EXPORT_PADDING,
      bounds.y - EXPORT_PADDING,
      bounds.w + EXPORT_PADDING * 2,
      bounds.h + EXPORT_PADDING * 2,
    ].join(' '));
    source.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    source.querySelector('.pc-world')?.removeAttribute('transform');
  } else {
    source.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }
  source.setAttribute('style', svgExportStyle(width, height, options.paletteOf));
  const style = document.createElementNS(SVG_NS, 'style');
  style.textContent = embeddedStyles();
  source.insertBefore(style, source.firstChild);
  return sanitizeSvg(new XMLSerializer().serializeToString(source));
}

const UNSAFE_TAG = /<\s*(script|foreignObject|iframe)\b[\s\S]*?<\/\s*\1\s*>/gi;
const UNSAFE_ATTR = /\s(on[a-z]+|srcdoc|(?:[a-z]+:)?href\s*=\s*["']?\s*javascript:)[^ >/]*/gi;
const ACTIVE_TAG = /^(script|foreignobject|iframe)$/;
/** Editor-only grid geometry (UX08-WP05) — never part of an export. */
const GRID_PATTERN_TAG = /<pattern\b[^>]*pc-grid[^>]*>[\s\S]*?<\/pattern\s*>/gi;
const GRID_RECT_TAG = /<rect\b[^>]*pc-grid[^>]*\/>/gi;
/** Editor interaction overlay (UX08-WP06) — also stripped when parsing failed. */
const OVERLAY_TAG = /<g\b[^>]*pc-layer-overlay[^>]*>[\s\S]*?<\/g\s*>/gi;

/**
 * Remove scripts/foreignObject/iframes and script-URL/event attributes from
 * SVG text (SPEC N6). DOM-based: parse → prune → re-serialize, so output is
 * always well-formed and hostile text inside escaped attribute values can
 * never corrupt quoting (a pure-regex strip could eat the closing quote and
 * turn inert text back into markup — found by the M7 fuzz suite). The regex
 * pass remains only as a last resort for non-well-formed input, where the
 * document could not ship anyway.
 */
export function sanitizeSvg(svgText: string): string {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const root = doc.documentElement;
  const broken =
    !root ||
    root.tagName.toLowerCase() !== 'svg' ||
    root.getElementsByTagName('parsererror').length > 0;
  if (broken) {
    return svgText
      .replace(UNSAFE_TAG, '')
      .replace(UNSAFE_ATTR, '')
      .replace(GRID_PATTERN_TAG, '')
      .replace(GRID_RECT_TAG, '')
      .replace(OVERLAY_TAG, '');
  }
  pruneActive(root);
  pruneEditorChrome(root);
  return new XMLSerializer().serializeToString(root);
}

/**
 * UX08-WP05: editor-only geometry must never leave the application. The canvas
 * grid (and its patterns) are a viewer preference — an exported SVG/PNG with a
 * grid baked in would claim the grid is part of the diagram.
 */
function pruneEditorChrome(root: Element): void {
  // UX08-WP06: the interaction overlay (rubber band, guides, resize handles and
  // size hints) is transient editor chrome like the grid — never part of a file.
  for (const el of Array.from(root.querySelectorAll(
    '.pc-grid, #pc-grid-pattern-dots, #pc-grid-pattern-lines, .pc-layer-overlay',
  ))) {
    el.remove();
  }
}

/** Walk the tree: drop active elements, strip event/script-URL attributes. */
function pruneActive(el: Element): void {
  for (const child of Array.from(el.children)) {
    if (ACTIVE_TAG.test(child.tagName.toLowerCase())) {
      child.remove();
      continue;
    }
    for (const attr of Array.from(child.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.toLowerCase().replace(/\s+/g, '');
      const dangerous =
        name.startsWith('on') ||
        ((name === 'href' || name.endsWith(':href') || name === 'srcdoc') && value.includes('javascript:'));
      if (dangerous) child.removeAttribute(attr.name);
    }
    pruneActive(child);
  }
}

export interface PngExport {
  blob: Blob;
  width: number;
  height: number;
}

async function decodeRasterSource(blob: Blob): Promise<CanvasImageSource> {
  try {
    return await createImageBitmap(blob);
  } catch (bitmapError) {
    // Some Chromium builds reject every SVG blob in createImageBitmap. An
    // HTMLImageElement decodes the same local, sanitized source without network.
    if (typeof Image !== 'function' || typeof URL.createObjectURL !== 'function') throw bitmapError;
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * Rasterize an SVG element to PNG via OffscreenCanvas (FR-W4). Requires
 * `createImageBitmap` + `OffscreenCanvas` (all evergreen browsers; jsdom
 * tests stub them or exercise the guard).
 */
export async function exportPng(svg: SVGSVGElement, scale = 2): Promise<PngExport> {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.OffscreenCanvas !== 'function' || typeof g.createImageBitmap !== 'function') {
    throw new Error('png export requires OffscreenCanvas + createImageBitmap');
  }
  const width = svg.width.baseVal.value || 800;
  const height = svg.height.baseVal.value || 600;
  // exportSvg measures the live painted layers before making its own clone.
  // Raster sizing stays independent of the canvas' percentage CSS sizing.
  const text = exportSvg(svg);
  const svgBlob = new Blob([text], { type: 'image/svg+xml' });
  const bitmap = await decodeRasterSource(svgBlob);
  const canvas = new OffscreenCanvas(Math.ceil(width * scale), Math.ceil(height * scale)) as OffscreenCanvas;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('2d context unavailable');
  ctx.drawImage(bitmap as unknown as CanvasImageSource, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return { blob, width: canvas.width, height: canvas.height };
}

/* ---- shared bits ---- */

export const MERMAID_DIAG = M;

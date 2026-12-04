// SPDX-License-Identifier: GPL-3.0-only
// Isolated browser entry for `panelcraft render` (SPEC S6/FR-X). No workspace,
// IndexedDB, service worker or network access: the Go CLI supplies PDL directly.
//
// The render itself lives in the shared read-only preview port
// (`engine/preview/documentPreview`), so the CLI and the Diagrams cards cannot
// drift apart. Only the CLI's own contract stays here: the explicit theme, the
// style-package flag, and the marker attributes the headless harness relies on.
import { renderDocumentSvg, type PreviewDiagnostic } from './engine/preview/documentPreview';

export interface CliRenderOptions {
  width: number;
  height?: number;
  theme: 'light' | 'dark';
  /** Raw JSON supplied explicitly by `panelcraft render --style-package`. */
  stylePackage?: string;
}

export interface CliRenderResult {
  svg: string;
  width: number;
  height: number;
}

/** Thrown for input the CLI must reject instead of rendering a substitute. */
function cliError(diagnostics: PreviewDiagnostic[], message: string): Error {
  const first = diagnostics.find((d) => d.severity === 'error');
  return new Error(first ? `${first.code} at ${first.line ?? 0}:${first.col ?? 0}: ${first.message}` : message);
}

/** Render PDL synchronously after the browser bundle has loaded. */
export function renderDiagram(source: string, options: CliRenderOptions): CliRenderResult {
  const result = renderDocumentSvg({
    path: '',
    source,
    width: options.width,
    height: options.height,
    theme: options.theme,
    // The headless PNG capture screenshots the page: the render must fill the
    // frame and paint its own palette, not sit offscreen.
    placement: 'inline',
    drawingStylePackage: options.stylePackage,
    requireDrawingStyle: true,
    // The headless PNG capture and the C4 golden assert these markers, and the
    // stylesheet freezes transitions on them so no capture catches a mid-frame.
    svgAttributes: { 'data-cli-render': 'true' },
  });
  if (result.kind !== 'svg') throw cliError(result.diagnostics, result.message);
  return { svg: result.svg, width: result.width, height: result.height };
}

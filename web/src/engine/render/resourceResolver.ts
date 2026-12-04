// SPDX-License-Identifier: GPL-3.0-only
// Resource resolution for the renderer (IR v16, FILE-FORMAT §3.1).
//
// One question, answered once: *what should this `icon name` draw?* Everything
// that paints an icon — canvas, previews (the Diagrams home cards, which render
// through the canvas), SVG export, PNG export (a rasterised SVG export), picker
// thumbnails — asks this module, so a handle cannot mean two different pictures in
// two surfaces. The minimap is a schematic overview of boxes and routes and draws
// no icons at all, so it has nothing to disagree about. Three outcomes:
//
//   builtin — the name is one of the shipped glyphs (engine/render/icons.ts).
//   project — a declaration of the open document resolved to local bytes: SVG
//             text re-checked against the allowlist *here* (a file written by
//             another tool never passed through our editor), a legacy Base64
//             SVG payload, or a PNG/JPEG whose bytes we verified and decoded
//             far enough to know their size.
//   broken  — a typed, explainable failure: `unknown-handle`, `unsafe-svg`,
//             `signature-mismatch`, … The renderer draws a placeholder and the
//             object keeps its label, geometry and every other object.
//
// Every outcome carries an `identity` string. The scene renderer keys its
// structural diff on it, so a replaced payload repaints and an unchanged one
// does not. Resolution is pure and local: no network, no DOM, no side effects.

import type { Doc, IconDecl } from '../model/types';
import {
  decodeIconBase64,
  encodeIconSvg,
  ICON_MAX_RASTER_BYTES,
  ICON_MAX_RASTER_SIDE,
  iconSource,
  isRasterMedia,
  isCanonicalBase64,
  rasterSignatureOk,
  svgIssues,
} from '../format/iconSvg';
import { isIcon } from './icons';

/** Why a handle could not be drawn. Stable strings (tests and aria-label text). */
export type BrokenReason =
  | 'unknown-handle'
  | 'unsupported-media'
  | 'no-payload'
  | 'not-base64'
  | 'not-utf8'
  | 'malformed-svg'
  | 'unsafe-svg'
  | 'signature-mismatch'
  | 'undecodable'
  | 'oversized'
  | 'dimension-limit';

/** A shipped glyph; nothing to embed. */
export interface BuiltinResource {
  kind: 'builtin';
  handle: string;
  identity: string;
}

/** A drawable project resource: local bytes plus a `data:` URI for embedding. */
export interface ProjectResource {
  kind: 'project';
  handle: string;
  /** Declared media type — `image/svg+xml`, `image/png` or `image/jpeg`. */
  mediaType: string;
  /** `data:` URI of the verified payload (never a URL that could be fetched). */
  dataUri: string;
  /** Sanitized SVG source for text payloads; absent for rasters. */
  text?: string;
  /** Decoded pixel size of a raster, absent for SVG. */
  width?: number;
  height?: number;
  identity: string;
}

/** A reference that cannot be drawn, with the reason a reader can act on. */
export interface BrokenResource {
  kind: 'broken';
  handle: string;
  reason: BrokenReason;
  /** One sentence for a tooltip or a screen reader. */
  message: string;
  /** The specific offending content behind the reason, when there is one. */
  detail?: string;
  identity: string;
}

export type ResolvedResource = BuiltinResource | ProjectResource | BrokenResource;

/** Handles of one document → their resolution (first declaration wins). */
export type ResourceTable = ReadonlyMap<string, ProjectResource | BrokenResource>;

/** Human-readable text per reason, used for titles and aria descriptions. */
const REASON_TEXT: Record<BrokenReason, string> = {
  'unknown-handle': 'no built-in icon and no declaration with that name',
  'unsupported-media': 'the declared media type is not supported',
  'no-payload': 'the declaration carries no payload',
  'not-base64': 'the payload is not canonical Base64',
  'not-utf8': 'the payload does not decode as UTF-8 text',
  'malformed-svg': 'the payload is not readable SVG',
  'unsafe-svg': 'the SVG carries content a diagram may not run',
  'signature-mismatch': 'the bytes do not match the declared image format',
  undecodable: 'the image bytes could not be decoded',
  oversized: 'the payload is larger than the limit',
  'dimension-limit': `the image is larger than ${ICON_MAX_RASTER_SIDE} px on a side`,
};

/** FNV-1a over a payload, as an 8-character hex string (cheap content identity). */
function contentKey(data: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 1) {
    hash ^= data.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const bytesKey = (bytes: Uint8Array): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i] as number;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
};

/* ---- raster headers ----------------------------------------------------- */

/** Pixel size from a PNG IHDR chunk, or `null` when the header is unreadable. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  // 8 signature bytes, 4 length, 4 "IHDR", then width/height as big-endian u32.
  if (bytes.length < 24) return null;
  const tag = String.fromCharCode(bytes[12] as number, bytes[13] as number, bytes[14] as number, bytes[15] as number);
  if (tag !== 'IHDR') return null;
  const read = (at: number): number =>
    (((bytes[at] as number) << 24) | ((bytes[at + 1] as number) << 16)
      | ((bytes[at + 2] as number) << 8) | (bytes[at + 3] as number)) >>> 0;
  const width = read(16);
  const height = read(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Frame size from a JPEG start-of-frame segment, or `null`. Walks the marker
 * chain rather than scanning for `FF C0`, because entropy-coded data can hold
 * those bytes; the walk stops at the first SOS or end of input.
 */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  let i = 2; // past SOI (FF D8)
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1] as number;
    if (isStandaloneMarker(marker)) {
      i += 2; // no length field
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // EOI / start of scan: no frame header
    const length = be16(bytes, i + 2);
    if (length < 2) return null;
    if (isFrameMarker(marker)) return frameSizeAt(bytes, i);
    i += 2 + length;
  }
  return null;
}

/** Big-endian 16-bit word at `at` (0 when the range is short). */
const be16 = (bytes: Uint8Array, at: number): number =>
  ((bytes[at] as number) << 8) | (bytes[at + 1] as number);

/** Markers that carry no length field. */
const isStandaloneMarker = (marker: number): boolean =>
  marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);

/** SOF0–SOF15 minus DHT/JPG/DAC, the markers that carry the frame geometry. */
const isFrameMarker = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** Width/height of a start-of-frame segment starting at the `FF` mark at `i`. */
function frameSizeAt(bytes: Uint8Array, i: number): { width: number; height: number } | null {
  // FF, marker, length(2), precision, height(2), width(2)
  if (i + 9 > bytes.length) return null;
  const height = be16(bytes, i + 5);
  const width = be16(bytes, i + 7);
  return width > 0 && height > 0 ? { width, height } : null;
}

/* ---- one declaration ---------------------------------------------------- */

const broken = (
  handle: string,
  reason: BrokenReason,
  detail?: string,
): BrokenResource => ({
  handle,
  kind: 'broken',
  reason,
  ...(detail === undefined ? {} : { detail }),
  // The specific offending content ("script", "foreignObject", …) is what makes
  // the sentence actionable, so it follows the category rather than replacing it.
  message: `icon ${handle} cannot be drawn: ${REASON_TEXT[reason]}${detail === undefined ? '' : ` (${detail})`}`,
  identity: detail === undefined ? `broken:${handle}:${reason}` : `broken:${handle}:${reason}:${detail}`,
});

/** SVG outcome: re-run the allowlist, then embed the *sanitized source*. */
function resolveSvg(decl: IconDecl): ProjectResource | BrokenResource {
  const text = iconSource(decl);
  if (text === null) return broken(decl.id, 'not-utf8');
  if (text.trim() === '') return broken(decl.id, 'no-payload');
  const issues = svgIssues(text);
  if (issues.includes('too-large') && issues.length === 1) return broken(decl.id, 'oversized');
  if (issues.length > 0) {
    return broken(
      decl.id,
      issues.includes('malformed') ? 'malformed-svg' : 'unsafe-svg',
      issues.join(', '),
    );
  }
  const key = contentKey(text);
  return {
    kind: 'project',
    handle: decl.id,
    mediaType: 'image/svg+xml',
    // Re-encoding here (not trusting the stored Base64) is what makes the
    // `data:` URI provably the checked source.
    dataUri: `data:image/svg+xml;base64,${encodeIconSvg(text)}`,
    text,
    identity: `asset:${decl.id}:svg:${key}`,
  };
}

/** Raster outcome: signature, size limits, decodable header — then embed. */
function resolveRaster(decl: IconDecl): ProjectResource | BrokenResource {
  const data = decl.data;
  if (data === undefined) return broken(decl.id, 'no-payload');
  if (!isCanonicalBase64(data)) return broken(decl.id, 'not-base64');
  const bytes = decodeIconBase64(data);
  if (bytes === null) return broken(decl.id, 'not-base64');
  if (!rasterSignatureOk(decl.mediaType, bytes)) return broken(decl.id, 'signature-mismatch');
  if (bytes.length > ICON_MAX_RASTER_BYTES) return broken(decl.id, 'oversized');
  const size = decl.mediaType === 'image/png' ? pngSize(bytes) : jpegSize(bytes);
  if (size === null) return broken(decl.id, 'undecodable');
  if (size.width > ICON_MAX_RASTER_SIDE || size.height > ICON_MAX_RASTER_SIDE) {
    return broken(decl.id, 'dimension-limit');
  }
  return {
    kind: 'project',
    handle: decl.id,
    mediaType: decl.mediaType,
    dataUri: `data:${decl.mediaType};base64,${data}`,
    width: size.width,
    height: size.height,
    identity: `asset:${decl.id}:${decl.mediaType}:${bytesKey(bytes)}`,
  };
}

/** Resolution of one declaration (no document context needed). */
export function resolveDeclaration(decl: IconDecl): ProjectResource | BrokenResource {
  if (!isRasterMedia(decl.mediaType) && decl.mediaType !== 'image/svg+xml') {
    return broken(decl.id, 'unsupported-media');
  }
  return isRasterMedia(decl.mediaType) ? resolveRaster(decl) : resolveSvg(decl);
}

/** Resolutions of every declaration in a document, keyed by handle. */
export function iconResourcesOf(doc: Doc): ResourceTable {
  const table = new Map<string, ProjectResource | BrokenResource>();
  for (const decl of doc.icons) {
    if (table.has(decl.id)) continue; // first declaration wins, like the parser's projection
    table.set(decl.id, resolveDeclaration(decl));
  }
  return table;
}

/** Same handles and same identities — lets callers skip no-op republishes. */
export function sameResources(a: ResourceTable | null, b: ResourceTable | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.size !== b.size) return false;
  for (const [handle, res] of a) {
    if (b.get(handle)?.identity !== res.identity) return false;
  }
  return true;
}

/**
 * A payload the resolver accepted but the browser cannot decode after all: the
 * header looked valid, the pixel data does not. Same placeholder and same reason
 * vocabulary as every other broken resource, so a truncated PNG reads exactly
 * like a missing handle instead of like the browser's own broken-image glyph.
 */
export const decodeFailure = (res: ProjectResource): BrokenResource => ({
  handle: res.handle,
  kind: 'broken',
  reason: 'undecodable',
  message: `icon ${res.handle} cannot be drawn: ${REASON_TEXT.undecodable}`,
  identity: `broken:${res.identity}`,
});

/** Built-in glyph by that name, when one exists. */
const builtin = (handle: string): BuiltinResource => ({
  kind: 'builtin',
  handle,
  identity: `builtin:${handle}`,
});

/**
 * What `handle` draws in this document: a declaration (drawable or broken), a
 * built-in glyph, or `unknown-handle`. `undefined` handle means "no icon".
 */
export function resolveResource(
  handle: string | undefined,
  table: ResourceTable | null | undefined,
): ResolvedResource | undefined {
  if (handle === undefined || handle === '') return undefined;
  const declared = table?.get(handle);
  if (declared !== undefined) return declared;
  if (isIcon(handle)) return builtin(handle);
  return broken(handle, 'unknown-handle');
}

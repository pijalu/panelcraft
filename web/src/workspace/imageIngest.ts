// SPDX-License-Identifier: GPL-3.0-only
// Image ingest (IR v9/v16, FILE-FORMAT §3.1): one port for "the bytes a user
// pasted, dropped or picked" → the payload a declaration stores, or a typed
// reason why it cannot be stored.
//
// Two rules make this both safe and testable:
//
//   * The *bytes* decide the format. A file named `logo.png` that carries GIF
//     bytes is a GIF, and GIF is refused with its own sentence; an OS MIME type
//     is a claim, not evidence, so it is never used to choose the decoder.
//   * Anything that has to be *decoded* goes through {@link RasterDecoder}, a
//     port the browser implements with `createImageBitmap` and tests implement
//     with a fake. That keeps "the decoder rejected these bytes" a case we can
//     pin without a browser, and it means the editor never stores an image the
//     canvas would then fail to draw.
//
// SVG keeps the allowlist reconstruction it already had (iconIngest.ts): the
// input is parsed, everything not named is dropped, and the payload is
// re-serialized from the surviving nodes.

import {
  ICON_MAX_BYTES,
  ICON_MAX_RASTER_BYTES,
  ICON_MAX_RASTER_SIDE,
  decodeIconBase64,
  encodeIconBase64,
  isCanonicalBase64,
  isJpegBytes,
  isPngBytes,
} from '../engine/format/iconSvg';
import { ingestIconInput, ingestSvgText } from './iconIngest';
import type { IconDecl } from '../engine/model/types';

/** Media types a stored image payload may declare. */
export type ImageMediaType = 'image/svg+xml' | 'image/png' | 'image/jpeg';

/** Media types whose payload is bytes rather than source text. */
export type RasterMediaType = 'image/png' | 'image/jpeg';

/** Pixel size of a decoded raster. */
export interface RasterSize {
  width: number;
  height: number;
}

/**
 * Trusted image decoding behind an interface: the browser implementation decodes
 * the real bytes and reports their size, `null` when the payload is not a
 * decodable image of that media type. Never throws by contract (a throwing
 * implementation is treated as a decode failure).
 */
export interface RasterDecoder {
  decode(bytes: Uint8Array, mediaType: RasterMediaType): Promise<RasterSize | null>;
}

/** Stored payload of one image declaration, already validated. */
export type ImagePayload =
  | { mediaType: 'image/svg+xml'; svg: string; data?: undefined; width?: undefined; height?: undefined }
  | { mediaType: RasterMediaType; data: string; width: number; height: number; svg?: undefined };

/** Handle, label and source position a declaration is built with. */
export interface DeclarationIdentity {
  id: string;
  label?: string;
  pos: { line: number; col: number };
  comments?: string[];
}

/**
 * Declaration for a validated payload, narrowed to the field its media type
 * stores (`text` source for SVG, Base64 bytes for the rasters). One function, so
 * no surface can build a declaration the printer would have to guess at.
 */
export function declarationOf(payload: ImagePayload, identity: DeclarationIdentity): IconDecl {
  const base = {
    id: identity.id,
    ...(identity.label === undefined ? {} : { label: identity.label }),
    pos: identity.pos,
    ...(identity.comments === undefined ? {} : { comments: identity.comments }),
  };
  return payload.mediaType === 'image/svg+xml'
    ? { ...base, mediaType: 'image/svg+xml', svg: payload.svg }
    : { ...base, mediaType: payload.mediaType, data: payload.data };
}

/** What a declaration may be built from, or why it may not be built at all. */
export type ImageIngestOutcome =
  | { ok: true; payload: ImagePayload }
  | { ok: false; error: string };

/** Input of the port: pasted text, or the bytes of a picked/dropped file. */
export type ImageInput =
  | { kind: 'text'; text: string }
  | { kind: 'bytes'; bytes: Uint8Array };

const fail = (error: string): ImageIngestOutcome => ({ ok: false, error });

/** The bytes a refusal talks about, without quoting the whole payload. */
const PNG = 'PNG';
const JPEG = 'JPEG';

/** Signatures we recognize by name, including the two we refuse by name. */
export type SniffedImage =
  | RasterMediaType
  | 'image/svg+xml'
  | 'gif'
  | 'webp'
  | 'unknown';

const startsWithAscii = (bytes: Uint8Array, text: string, at = 0): boolean => {
  if (bytes.length < at + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[at + i] !== text.charCodeAt(i)) return false;
  }
  return true;
};

/** First non-whitespace, non-BOM byte looks like the start of markup. */
function looksLikeMarkup(bytes: Uint8Array): boolean {
  let i = 0;
  // UTF-8 BOM, then XML whitespace
  if (startsWithAscii(bytes, '\u00ef\u00bb\u00bf', 0)) i = 3;
  for (; i < bytes.length; i += 1) {
    const b = bytes[i] as number;
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) continue;
    return b === 0x3c; // '<'
  }
  return false;
}

/**
 * What these bytes are, decided by their own content. GIF and WebP are named
 * rather than lumped into `unknown`, because "GIF is not supported" is a
 * sentence a user can act on and "unknown file" is not.
 */
export function sniffImageBytes(bytes: Uint8Array): SniffedImage {
  if (bytes.length === 0) return 'unknown';
  if (isPngBytes(bytes)) return 'image/png';
  if (isJpegBytes(bytes)) return 'image/jpeg';
  if (startsWithAscii(bytes, 'GIF87a') || startsWithAscii(bytes, 'GIF89a')) return 'gif';
  if (startsWithAscii(bytes, 'RIFF') && startsWithAscii(bytes, 'WEBP', 8)) return 'webp';
  if (looksLikeMarkup(bytes)) return 'image/svg+xml';
  return 'unknown';
}

const unsupported = (what: string): ImageIngestOutcome =>
  fail(`${what} images are not supported — use PNG, JPEG or SVG`);

/** Decoded raster → stored payload, with the limits that make it drawable. */
async function ingestRaster(
  bytes: Uint8Array,
  mediaType: RasterMediaType,
  decoder: RasterDecoder,
): Promise<ImageIngestOutcome> {
  // Cheap refusal before the expensive one: never hand a megabyte blob to the
  // decoder only to throw it away afterwards.
  if (bytes.length > ICON_MAX_RASTER_BYTES) {
    return fail(`the image is larger than ${ICON_MAX_RASTER_BYTES / 1024} KiB`);
  }
  let size: RasterSize | null;
  try {
    size = await decoder.decode(bytes, mediaType);
  } catch {
    size = null; // a decoder that throws is a decoder that refused
  }
  if (size === null || !(size.width > 0) || !(size.height > 0)) {
    return fail(`these are not ${mediaType === 'image/png' ? PNG : JPEG} bytes the browser can decode`);
  }
  if (size.width > ICON_MAX_RASTER_SIDE || size.height > ICON_MAX_RASTER_SIDE) {
    return fail(`the image is larger than ${ICON_MAX_RASTER_SIDE} px on a side`);
  }
  return {
    ok: true,
    payload: {
      mediaType,
      data: encodeIconBase64(bytes),
      width: size.width,
      height: size.height,
    },
  };
}

/** Bytes → stored payload. The signature decides; the caller's claim does not. */
async function ingestBytes(
  bytes: Uint8Array,
  decoder: RasterDecoder,
): Promise<ImageIngestOutcome> {
  if (bytes.length === 0) return fail('that file is empty');
  const sniffed = sniffImageBytes(bytes);
  switch (sniffed) {
    case 'image/png':
    case 'image/jpeg':
      return ingestRaster(bytes, sniffed, decoder);
    case 'gif':
      return unsupported('GIF');
    case 'webp':
      return unsupported('WebP');
    case 'image/svg+xml': {
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        return fail('the SVG source is not valid UTF-8 text');
      }
      const ingested = ingestSvgText(text);
      return ingested.svg === null
        ? fail(ingested.error ?? 'that is not usable SVG')
        : { ok: true, payload: { mediaType: 'image/svg+xml', svg: ingested.svg } };
    }
    default:
      return fail('that file is not an SVG, PNG or JPEG image');
  }
}

/** `data:image/png;base64,…` pasted as text still goes through the byte path. */
const DATA_URI = /^data:([a-z]+\/[a-z0-9.+-]+);base64,/i;

/** Text input: SVG markup (sanitized), a `data:` URI, or bare Base64 SVG. */
async function ingestText(text: string, decoder: RasterDecoder): Promise<ImageIngestOutcome> {
  const raw = text.trim();
  if (raw === '') return fail('that paste is empty');
  if (raw.startsWith('<')) return svgOutcome(raw);
  const uri = DATA_URI.exec(raw);
  if (uri !== null) return dataUriOutcome(uri, raw, decoder);
  // Bare Base64 keeps the legacy meaning it has had since IR v9: SVG source.
  return svgOutcome(raw, true);
}

/** SVG markup through the allowlist reconstruction. */
function svgOutcome(text: string, legacyBase64 = false): ImageIngestOutcome {
  const ingested = legacyBase64 ? ingestIconInput(text) : ingestSvgText(text);
  return ingested.svg === null
    ? fail(ingested.error ?? 'that is not usable SVG')
    : { ok: true, payload: { mediaType: 'image/svg+xml', svg: ingested.svg } };
}

/** `data:` URI text: decode it, then let the bytes decide what it really is. */
async function dataUriOutcome(
  uri: RegExpExecArray,
  raw: string,
  decoder: RasterDecoder,
): Promise<ImageIngestOutcome> {
  const declared = (uri[1] ?? '').toLowerCase();
  if (declared === 'image/gif') return unsupported('GIF');
  if (declared === 'image/webp') return unsupported('WebP');
  const payload = raw.slice(uri[0].length).replace(/\s+/g, '');
  const bytes = isCanonicalBase64(payload) ? decodeIconBase64(payload) : null;
  if (bytes === null) return fail('the data: URI payload is not canonical Base64');
  // The declared type is only a hint: the bytes below decide what we store.
  return ingestBytes(bytes, decoder);
}

/**
 * The port: bytes or text in, a storable payload or a typed error out. Pure with
 * respect to the document — it never parses PDL, never writes a file and never
 * touches the canvas, so a caller can ingest first and decide afterwards.
 */
export async function ingestImage(
  input: ImageInput,
  decoder: RasterDecoder,
): Promise<ImageIngestOutcome> {
  return input.kind === 'bytes' ? ingestBytes(input.bytes, decoder) : ingestText(input.text, decoder);
}

/** Size limit that applies to a payload, for the editor's "how big" hint. */
export const imageByteLimit = (mediaType: ImageMediaType): number =>
  mediaType === 'image/svg+xml' ? ICON_MAX_BYTES : ICON_MAX_RASTER_BYTES;

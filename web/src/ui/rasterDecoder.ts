// SPDX-License-Identifier: GPL-3.0-only
// The browser's half of the image-ingest port (`workspace/imageIngest.ts`).
//
// Ingest must never *claim* an image works because its header looked plausible;
// the same bytes have to survive a real decode, or the canvas ends up drawing a
// broken-image glyph and the user thinks the paste failed silently. So the
// checked step is a decode the browser performs on the bytes we are about to
// store — never a fetch, never a URL, so the no-runtime-network rule holds.
//
// `createImageBitmap` is preferred: it decodes off the main thread, gives the
// true intrinsic size and closes deterministically. Some builds refuse certain
// Blob types there, so an `Image` with a short-lived object URL is the fallback —
// and the object URL is revoked in every path, success or failure.

import type { RasterDecoder, RasterMediaType, RasterSize } from '../workspace/imageIngest';

/** Decode with `createImageBitmap`; `null` when this build refuses the blob. */
async function bitmapSize(blob: Blob): Promise<RasterSize | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/** Decode through an `<img>`; `null` on any load/decoding error. */
function imageSize(blob: Blob): Promise<RasterSize | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const cleanup = (size: RasterSize | null): void => {
      URL.revokeObjectURL(url);
      resolve(size);
    };
    const img = new Image();
    img.onload = () => {
      const size = { width: img.naturalWidth, height: img.naturalHeight };
      cleanup(size.width > 0 && size.height > 0 ? size : null);
    };
    img.onerror = () => cleanup(null);
    img.src = url;
  });
}

/**
 * The real decoder. A `null` answer means "these bytes are not a decodable image
 * of that media type" — the caller turns that into one sentence, the same one a
 * fake decoder produces in the unit tests.
 */
export const browserRasterDecoder: RasterDecoder = {
  async decode(bytes: Uint8Array, mediaType: RasterMediaType): Promise<RasterSize | null> {
    const blob = new Blob([bytes as unknown as BlobPart], { type: mediaType });
    return (await bitmapSize(blob)) ?? (await imageSize(blob));
  },
};

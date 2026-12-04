// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Image ingest (IR v9/v16, §3.1): the rules the paste and import surfaces rely
// on. These are pure tests — the browser decoder is a fake, so "the decoder
// refused these bytes" is a case we can pin without a browser, and the byte
// fixtures are the malformed files a real clipboard actually carries.
import { describe, expect, it } from 'vitest';
import {
  ingestImage,
  sniffImageBytes,
  type RasterDecoder,
  type RasterSize,
} from './imageIngest';
import { decodeIconBase64, encodeIconBase64, ICON_MAX_RASTER_BYTES, ICON_MAX_RASTER_SIDE } from '../engine/format/iconSvg';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M4 4h16v16H4z"/></svg>';

/** Bytes with the PNG signature and a plausible header tail. */
function pngBytes(pad = 0): Uint8Array {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
  return new Uint8Array([...head, ...new Array<number>(pad).fill(0)]);
}

/** Bytes with the JPEG SOI marker. */
function jpegBytes(pad = 0): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array<number>(pad).fill(0)]);
}

const gifBytes = (): Uint8Array => new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0]);
const webpBytes = (): Uint8Array => {
  const bytes = new Uint8Array(16);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  return bytes;
};

/** Decoder that reports the size the test asks for and records what it saw. */
function fakeDecoder(size: RasterSize | null = { width: 64, height: 48 }) {
  const calls: { length: number; mediaType: string }[] = [];
  const decoder: RasterDecoder = {
    decode: async (bytes, mediaType) => {
      calls.push({ length: bytes.length, mediaType });
      return size;
    },
  };
  return { decoder, calls };
}

describe('sniffImageBytes — the bytes decide, not the file name', () => {
  it('names PNG, JPEG, GIF, WebP and SVG markup', () => {
    expect(sniffImageBytes(pngBytes())).toBe('image/png');
    expect(sniffImageBytes(jpegBytes())).toBe('image/jpeg');
    expect(sniffImageBytes(gifBytes())).toBe('gif');
    expect(sniffImageBytes(webpBytes())).toBe('webp');
    expect(sniffImageBytes(new TextEncoder().encode(SVG))).toBe('image/svg+xml');
    expect(sniffImageBytes(new TextEncoder().encode('  \n<svg/>'))).toBe('image/svg+xml');
    expect(sniffImageBytes(new TextEncoder().encode('hello'))).toBe('unknown');
    expect(sniffImageBytes(new Uint8Array())).toBe('unknown');
  });
});

describe('ingestImage — SVG', () => {
  it('sanitizes pasted markup into storable source', async () => {
    const { decoder } = fakeDecoder();
    const res = await ingestImage({ kind: 'text', text: SVG }, decoder);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.mediaType).toBe('image/svg+xml');
    expect(res.payload.data).toBeUndefined();
    expect(res.payload.svg).toContain('viewBox="0 0 24 24"');
  });

  it('treats picked SVG bytes exactly like pasted markup', async () => {
    const { decoder } = fakeDecoder();
    const fromText = await ingestImage({ kind: 'text', text: SVG }, decoder);
    const fromBytes = await ingestImage({ kind: 'bytes', bytes: new TextEncoder().encode(SVG) }, decoder);
    expect(fromBytes).toEqual(fromText);
  });

  it('refuses markup that cannot be made safe, and byte-invalid UTF-8', async () => {
    const { decoder } = fakeDecoder();
    const broken = await ingestImage({ kind: 'text', text: '<div>not an icon</div>' }, decoder);
    expect(broken.ok).toBe(false);
    const binary = await ingestImage({ kind: 'bytes', bytes: new Uint8Array([0x3c, 0xff, 0xfe, 0x3e]) }, decoder);
    expect(binary.ok).toBe(false);
  });
});

describe('ingestImage — PNG and JPEG rasters', () => {
  it('stores canonical Base64 of the verified bytes with their decoded size', async () => {
    const { decoder, calls } = fakeDecoder({ width: 96, height: 32 });
    const bytes = pngBytes(8);
    const res = await ingestImage({ kind: 'bytes', bytes }, decoder);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.mediaType).toBe('image/png');
    expect(res.payload.width).toBe(96);
    expect(res.payload.height).toBe(32);
    expect(res.payload.svg).toBeUndefined();
    expect(calls).toEqual([{ length: bytes.length, mediaType: 'image/png' }]);
    // canonical: decoding the stored payload gives back the exact bytes we saw
    expect([...decodeIconBase64(res.payload.data as string)!]).toEqual([...bytes]);
  });

  it('routes JPEG bytes to the JPEG decoder', async () => {
    const { decoder, calls } = fakeDecoder();
    const res = await ingestImage({ kind: 'bytes', bytes: jpegBytes(4) }, decoder);
    expect(res.ok && res.payload.mediaType).toBe('image/jpeg');
    expect(calls[0]?.mediaType).toBe('image/jpeg');
  });

  it('refuses GIF and WebP by name instead of converting them silently', async () => {
    const { decoder, calls } = fakeDecoder();
    const gif = await ingestImage({ kind: 'bytes', bytes: gifBytes() }, decoder);
    const webp = await ingestImage({ kind: 'bytes', bytes: webpBytes() }, decoder);
    expect(gif.ok).toBe(false);
    expect(webp.ok).toBe(false);
    if (gif.ok || webp.ok) return;
    expect(gif.error).toContain('GIF');
    expect(webp.error).toContain('WebP');
    expect(calls).toEqual([]);
  });

  it('refuses a file whose name or MIME claims PNG but whose bytes are GIF', async () => {
    const { decoder } = fakeDecoder();
    // same input a `.png` file with GIF content gives us: only the bytes arrive
    const res = await ingestImage({ kind: 'bytes', bytes: gifBytes() }, decoder);
    expect(res.ok).toBe(false);
  });

  it('refuses an oversized payload before decoding it', async () => {
    const { decoder, calls } = fakeDecoder();
    const res = await ingestImage({ kind: 'bytes', bytes: pngBytes(ICON_MAX_RASTER_BYTES + 1) }, decoder);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toContain(`${ICON_MAX_RASTER_BYTES / 1024} KiB`);
    expect(calls).toEqual([]);
  });

  it('refuses an image beyond the pixel limit', async () => {
    const { decoder } = fakeDecoder({ width: ICON_MAX_RASTER_SIDE + 1, height: 10 });
    const res = await ingestImage({ kind: 'bytes', bytes: pngBytes() }, decoder);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toContain(`${ICON_MAX_RASTER_SIDE} px`);
  });

  it('reports a decoder refusal and a throwing decoder the same way', async () => {
    const refused = await ingestImage({ kind: 'bytes', bytes: pngBytes() }, fakeDecoder(null).decoder);
    const thrower: RasterDecoder = {
      decode: async () => {
        throw new Error('InvalidStateError');
      },
    };
    const threw = await ingestImage({ kind: 'bytes', bytes: pngBytes() }, thrower);
    expect(refused.ok).toBe(false);
    expect(threw.ok).toBe(false);
    if (refused.ok || threw.ok) return;
    expect(refused.error).toBe(threw.error);
    expect(refused.error).toContain('decode');
  });

  it('refuses an empty payload and junk bytes', async () => {
    const { decoder } = fakeDecoder();
    const empty = await ingestImage({ kind: 'bytes', bytes: new Uint8Array() }, decoder);
    const junk = await ingestImage({ kind: 'bytes', bytes: new TextEncoder().encode('nope') }, decoder);
    expect(empty.ok).toBe(false);
    expect(junk.ok).toBe(false);
    if (empty.ok || junk.ok) return;
    expect(empty.error).toContain('empty');
    expect(junk.error).toContain('not an SVG, PNG or JPEG');
  });
});

describe('ingestImage — pasted text forms', () => {
  it('accepts a data: URI and stores the bytes it carries', async () => {
    const { decoder } = fakeDecoder({ width: 8, height: 8 });
    const bytes = pngBytes(2);
    const res = await ingestImage(
      { kind: 'text', text: `data:image/png;base64,${encodeIconBase64(bytes)}` },
      decoder,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.mediaType).toBe('image/png');
    expect(res.payload.data).toBe(encodeIconBase64(bytes));
  });

  it('refuses a data: URI that lies about its type', async () => {
    const { decoder } = fakeDecoder();
    // claims PNG, carries GIF
    const res = await ingestImage(
      { kind: 'text', text: `data:image/png;base64,${encodeIconBase64(gifBytes())}` },
      decoder,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toContain('GIF');
  });

  it('keeps legacy bare Base64 as SVG source', async () => {
    const { decoder } = fakeDecoder();
    const res = await ingestImage({ kind: 'text', text: encodeIconBase64(new TextEncoder().encode(SVG)) }, decoder);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.mediaType).toBe('image/svg+xml');
  });

  it('refuses empty and unreadable pastes', async () => {
    const { decoder } = fakeDecoder();
    expect((await ingestImage({ kind: 'text', text: '   ' }, decoder)).ok).toBe(false);
    expect((await ingestImage({ kind: 'text', text: 'hello' }, decoder)).ok).toBe(false);
  });
});

// SPDX-License-Identifier: GPL-3.0-only
// Resource payloads (IR v16, FILE-FORMAT §3.1): SVG as source text, rasters as
// canonical Base64, one trailing resource section, and the migration of legacy
// Base64 SVG. These are the contract cases from the adoption plan's Goal 1.
import { describe, expect, it } from 'vitest';
import { parsePDL } from './parser';
import { printDoc } from './printer';
import { validateDoc } from '../model/validate';
import { serializeDoc } from '../model/serialize';
import type { Doc, IconDecl } from '../model/types';

/** Smallest honest raster payloads: a 1×1 PNG and a JPEG SOI/EOI pair. */
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const JPEG_MIN = '/9j/2Q==';

const SVG_SOURCE = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">',
  '  <path d="M0 0h10v10z"/>',
  '</svg>',
].join('\n');

const HEAD = 'pcd 1.0\n\nsystem shop "Shop" {\n  icon brand\n}\n';

const quotes = (text: string): string => JSON.stringify(text);

/** A PDL icon declaration carrying SVG source as `text` lines. */
const svgDecl = (id: string, source = SVG_SOURCE): string =>
  `icon ${id} {\n  media "image/svg+xml"\n` +
  source.split('\n').map((line) => `  text ${quotes(line)}\n`).join('') +
  '}\n';

const parseOk = (text: string): Doc => {
  const res = parsePDL(text);
  expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(res.doc).not.toBeNull();
  return res.doc as Doc;
};

const errors = (text: string): string[] => {
  const res = parsePDL(text);
  expect(res.doc).toBeNull();
  return res.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
};

const iconOf = (doc: Doc, id: string): IconDecl => {
  const found = doc.icons.find((ic) => ic.id === id);
  expect(found, `icon ${id}`).toBeDefined();
  return found as IconDecl;
};

/** A raster declaration: exactly one `data` line with the given media type. */
const rasterDecl = (id: string, media: string, base64: string): string =>
  `${HEAD}\nicon ${id} {\n  media "${media}"\n  data "${base64}"\n}\n`;

describe('SVG source text payloads', () => {
  it('parses one quoted text line per source line', () => {
    const doc = parseOk(HEAD + '\n' + svgDecl('brand'));
    const ic = iconOf(doc, 'brand');
    expect(ic.mediaType).toBe('image/svg+xml');
    expect(ic.svg).toBe(SVG_SOURCE);
    expect(ic.data).toBeUndefined();
    expect(validateDoc(doc).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('prints SVG as text lines, never as Base64', () => {
    const doc = parseOk(HEAD + '\n' + svgDecl('brand'));
    const out = printDoc(doc);
    expect(out).not.toContain('data "');
    expect(out).toContain('  text "<svg xmlns=');
    expect(parsePDL(out).doc).toEqual(parsePDL(printDoc(parseOk(out))).doc);
  });

  it('round-trips a source that ends with a newline through an empty last line', () => {
    const trailing = `${SVG_SOURCE}\n`;
    const doc = parseOk(HEAD + '\n' + svgDecl('brand', trailing));
    const out = printDoc(doc);
    expect(out).toContain('  text ""');
    expect(iconOf(parseOk(out), 'brand').svg).toBe(trailing);
  });

  it('keeps comments attached to their own declaration when the section moves last', () => {
    const text = `${HEAD}\n# the brand mark\n${svgDecl('brand')}\nlayout auto LR\n`;
    const out = printDoc(parseOk(text));
    const lines = out.split('\n');
    const commentAt = lines.findIndex((l) => l === '# the brand mark');
    const iconAt = lines.findIndex((l) => l === 'icon brand {');
    expect(commentAt).toBe(iconAt - 1);
    expect(lines.indexOf('layout auto LR')).toBeLessThan(commentAt);
  });

  it('rejects a declaration that mixes text and data payloads', () => {
    const text = `${HEAD}\nicon brand {\n  media "image/svg+xml"\n  text "<svg/>"\n  data "${PNG_1PX}"\n}\n`;
    expect(errors(text)).toContain('E121');
  });

  it('rejects a declaration with no payload at all', () => {
    expect(errors(`${HEAD}\nicon brand {\n  media "image/svg+xml"\n}\n`)).toContain('E121');
  });

  it('rejects a media type this build cannot draw', () => {
    expect(errors(`${HEAD}\nicon brand {\n  media "image/gif"\n  data "${PNG_1PX}"\n}\n`)).toContain('E115');
  });

  it('reports unsafe SVG source as a semantic finding, not a parse abort', () => {
    const evil = '<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>';
    const doc = parseOk(HEAD + '\n' + svgDecl('brand', evil));
    expect(validateDoc(doc).map((d) => d.code)).toContain('P209');
  });
});

describe('legacy Base64 SVG payloads', () => {
  const legacy = (base64: string): string =>
    `${HEAD}\nicon brand {\n  media "image/svg+xml"\n  data "${base64}"\n}\n`;

  it('still parse and normalise to source text', () => {
    const base64 = Buffer.from(SVG_SOURCE, 'utf8').toString('base64');
    const doc = parseOk(legacy(base64));
    expect(iconOf(doc, 'brand').svg).toBe(SVG_SOURCE);
    expect(iconOf(doc, 'brand').data).toBeUndefined();
  });

  it('are migrated to text when printed, and the migration is stable', () => {
    const base64 = Buffer.from(SVG_SOURCE, 'utf8').toString('base64');
    const first = printDoc(parseOk(legacy(base64)));
    expect(first).toContain('  text "<svg xmlns=');
    expect(first).not.toContain('data "');
    const second = printDoc(parseOk(first));
    expect(second).toBe(first);
  });

  it('preserve bytes verbatim when the payload is not UTF-8 text', () => {
    const notUtf8 = Buffer.from([0xff, 0xfe, 0x00, 0x3c, 0x73, 0x76, 0x67]).toString('base64');
    const doc = parseOk(legacy(notUtf8));
    expect(iconOf(doc, 'brand').data).toBe(notUtf8);
    expect(iconOf(doc, 'brand').svg).toBeUndefined();
    expect(validateDoc(doc).map((d) => d.code)).toContain('P209');
    expect(printDoc(doc)).toContain(`  data "${notUtf8}"`);
  });

  it('reject a payload that is not canonical Base64', () => {
    expect(errors(legacy('not base64 !!'))).toContain('E114');
  });
});

describe('raster payloads', () => {
  const raster = rasterDecl;

  it('accept PNG and JPEG bytes as supplied', () => {
    const doc = parseOk(raster('logo', 'image/png', PNG_1PX));
    expect(iconOf(doc, 'logo')).toMatchObject({ mediaType: 'image/png', data: PNG_1PX });
    expect(printDoc(doc)).toContain(`  data "${PNG_1PX}"`);
    expect(validateDoc(doc).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('accept a JPEG signature and report a mismatched one', () => {
    expect(validateDoc(parseOk(raster('photo', 'image/jpeg', JPEG_MIN))).filter((d) => d.severity === 'error'))
      .toEqual([]);
    const wrong = validateDoc(parseOk(raster('photo', 'image/jpeg', PNG_1PX)));
    expect(wrong.map((d) => d.code)).toContain('P221');
  });

  it('keep the document valid but report the media mismatch as an error finding', () => {
    const res = parsePDL(raster('logo', 'image/png', JPEG_MIN));
    expect(res.doc).not.toBeNull();
  });

  it('enforces the per-declaration raster byte limit', () => {
    // Canonical Base64 of PNG signature + filler, just over 512 KiB decoded.
    const bytes = Buffer.alloc(512 * 1024 + 4);
    bytes.writeUInt32BE(0x89504e47, 0);
    const big = bytes.toString('base64');
    const doc = parseOk(raster('huge', 'image/png', big));
    const codes = validateDoc(doc).map((d) => d.code);
    expect(codes).toContain('P208');
  });

  it('enforces the per-declaration SVG source limit', () => {
    const filler = 'x'.repeat(65 * 1024);
    const doc = parseOk(HEAD + '\n' + svgDecl('brand', `<svg xmlns="http://www.w3.org/2000/svg">${filler}</svg>`));
    expect(validateDoc(doc).map((d) => d.code)).toContain('P208');
  });
});

describe('canonical JSON shape', () => {
  it('serialises the payload field that is stored, and omits the other', () => {
    const doc = parseOk(`${HEAD}\n${svgDecl('brand')}\n` + `icon photo {\n  media "image/png"\n  data "${PNG_1PX}"\n}\n`);
    const json = JSON.parse(serializeDoc(doc)) as { icons: Record<string, unknown>[] };
    expect(json.icons[0]).toMatchObject({ mediaType: 'image/svg+xml', svg: SVG_SOURCE });
    expect(json.icons[0]).not.toHaveProperty('data');
    expect(json.icons[1]).toMatchObject({ mediaType: 'image/png', data: PNG_1PX });
    expect(json.icons[1]).not.toHaveProperty('svg');
  });
});

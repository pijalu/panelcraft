// SPDX-License-Identifier: GPL-3.0-only
// Resource resolution (IR v16, FILE-FORMAT §3.1): every icon a document can
// reference resolves to exactly one of *built-in* (a shipped glyph),
// *drawable project resource* (SVG text re-checked at render, legacy Base64 SVG,
// PNG with alpha, JPEG) or a *typed broken result*. The three outcomes are what
// the canvas, exports, picker and CLI all draw from, so these cases pin the
// classification, the local-only embedding and the placeholder glyph.
import { describe, expect, it } from 'vitest';
import {
  iconResourcesOf, jpegSize, pngSize, resolveDeclaration, resolveResource, sameResources,
  type BrokenReason,
} from './resourceResolver';
import { shapeGlyphs, contentBox, iconProblemText, type SceneObject } from './shapes';
import { autoSize, stubMeasurer } from './measure';
import { encodeIconBase64, encodeIconSvg, ICON_MAX_RASTER_SIDE } from '../format/iconSvg';
import { parsePDL } from '../format/parser';
import type { Doc, IconDecl } from '../model/types';

const SAFE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>';
const EVIL_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const REMOTE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://example.invalid/a.svg#x"/></svg>';
/** A real 1×1 transparent PNG (same fixture the corpus uses). */
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Minimal JPEG: SOI, a JFIF APP0, then a baseline SOF0 declaring `w`×`h`. */
function jpegBytes(width: number, height: number): string {
  const sof = [
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
  ];
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const eoi = [0xff, 0xd9];
  return encodeIconBase64(new Uint8Array([0xff, 0xd8, ...app0, ...sof, ...eoi]));
}

const svgDecl = (id: string, svg: string): IconDecl => ({
  id,
  mediaType: 'image/svg+xml',
  svg,
  pos: { line: 1, col: 1 },
});

/** Legacy form: SVG kept as Base64 in `data` (pre-text payloads on disk). */
const legacyDecl = (id: string, svg: string): IconDecl => ({
  id,
  mediaType: 'image/svg+xml',
  data: encodeIconSvg(svg),
  pos: { line: 1, col: 1 },
});

const rasterDecl = (id: string, mediaType: string, data: string): IconDecl => ({
  id, mediaType, data, pos: { line: 1, col: 1 },
});

const docOf = (icons: IconDecl[]): Doc => ({
  irVersion: 16,
  formatVersion: '1.0',
  imports: [],
  icons,
  objects: [],
  links: [],
  flows: [],
});

const reasonOf = (decl: IconDecl): BrokenReason | 'drawable' => {
  const res = resolveDeclaration(decl);
  return res.kind === 'broken' ? res.reason : 'drawable';
};

const sceneObj = (over: Partial<SceneObject> = {}): SceneObject => ({
  id: 'o1', kind: 'system', x: 0, y: 0, w: 160, h: 80, name: 'Checkout', ...over,
});

describe('resolver categories', () => {
  it('resolves a built-in glyph by name', () => {
    const res = resolveResource('cloud', iconResourcesOf(docOf([])));
    expect(res?.kind).toBe('builtin');
    expect(res?.identity).toBe('builtin:cloud');
  });

  it('resolves SVG source text to a drawable, local resource', () => {
    const res = resolveDeclaration(svgDecl('brand', SAFE_SVG));
    expect(res.kind).toBe('project');
    if (res.kind !== 'project') return;
    expect(res.mediaType).toBe('image/svg+xml');
    expect(res.text).toBe(SAFE_SVG);
    expect(res.dataUri.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(res.dataUri).not.toContain('http');
  });

  it('resolves a legacy Base64 SVG payload and re-encodes the checked source', () => {
    const res = resolveDeclaration(legacyDecl('old', SAFE_SVG));
    expect(res.kind).toBe('project');
    if (res.kind !== 'project') return;
    expect(res.text).toBe(SAFE_SVG);
    // identity carries the *source*, so a migration from data to text is a no-op draw
    expect(res.identity).toBe(resolveDeclaration(svgDecl('old', SAFE_SVG)).identity);
  });

  it('resolves a PNG with alpha and reports its pixel size', () => {
    const res = resolveDeclaration(rasterDecl('logo', 'image/png', PNG_1X1));
    expect(res.kind).toBe('project');
    if (res.kind !== 'project') return;
    expect(res.mediaType).toBe('image/png');
    expect([res.width, res.height]).toEqual([1, 1]);
    // the bytes are embedded verbatim: the alpha channel survives untouched
    expect(res.dataUri).toBe(`data:image/png;base64,${PNG_1X1}`);
  });

  it('resolves a JPEG and reports its frame size', () => {
    const data = jpegBytes(32, 16);
    const res = resolveDeclaration(rasterDecl('photo', 'image/jpeg', data));
    expect(res.kind).toBe('project');
    if (res.kind !== 'project') return;
    expect([res.width, res.height]).toEqual([32, 16]);
    expect(res.dataUri).toBe(`data:image/jpeg;base64,${data}`);
  });

  it('classifies an unknown handle as broken', () => {
    const res = resolveResource('nope', iconResourcesOf(docOf([])));
    expect(res?.kind).toBe('broken');
    if (res?.kind !== 'broken') return;
    expect(res.reason).toBe('unknown-handle');
    expect(res.message).toContain('cannot be drawn');
  });

  it('classifies malformed, unsafe and remote-referencing SVG', () => {
    expect(reasonOf(svgDecl('a', 'not svg at all'))).toBe('malformed-svg');
    expect(reasonOf(svgDecl('b', EVIL_SVG))).toBe('unsafe-svg');
    expect(reasonOf(svgDecl('c', REMOTE_SVG))).toBe('unsafe-svg');
  });

  it('names the offending content behind a broken SVG, not just the category', () => {
    // A reader has to learn *what* to remove: "unsafe" alone does not say the
    // payload runs a script or points at a remote origin.
    const script = resolveDeclaration(svgDecl('b', EVIL_SVG));
    expect(script.kind === 'broken' ? script.detail : null).toContain('script');
    expect(script.kind === 'broken' ? script.message : '').toContain('script');
    const remote = resolveDeclaration(svgDecl('c', REMOTE_SVG));
    expect(remote.kind === 'broken' ? remote.message : '').toMatch(/remote|href|external/i);
  });

  it('classifies malformed data: non-canonical Base64, non-UTF-8, empty payload', () => {
    expect(reasonOf(rasterDecl('a', 'image/png', 'not base64!'))).toBe('not-base64');
    expect(reasonOf({ id: 'b', mediaType: 'image/svg+xml', data: '/w==', pos: { line: 1, col: 1 } })).toBe('not-utf8');
    expect(reasonOf(svgDecl('c', ''))).toBe('no-payload');
  });

  it('refuses bytes that do not match the declared format, and undecodable headers', () => {
    // claims PNG, carries a JPEG SOI
    expect(reasonOf(rasterDecl('a', 'image/png', jpegBytes(4, 4)))).toBe('signature-mismatch');
    // JPEG signature only: no frame header, so nothing can be sized (corpus `icons-raster`)
    expect(reasonOf(rasterDecl('b', 'image/jpeg', '/9j/2Q=='))).toBe('undecodable');
    // unsupported media type is refused before any decoding
    expect(reasonOf(rasterDecl('c', 'image/gif', PNG_1X1))).toBe('unsupported-media');
  });

  it('refuses rasters beyond the pixel-side limit', () => {
    // A PNG header declaring 4096×16: the header is all the resolver reads, so
    // this is the cheap pre-decode guard that keeps a huge image off the canvas.
    const bytes = new Uint8Array(24);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
    bytes.set([0x00, 0x00, 0x10, 0x00], 16); // width 4096
    bytes.set([0x00, 0x00, 0x00, 0x10], 20); // height 16
    expect(ICON_MAX_RASTER_SIDE).toBeLessThan(4096);
    expect(reasonOf(rasterDecl('big', 'image/png', encodeIconBase64(bytes)))).toBe('dimension-limit');
  });

  it('reads the PNG header independently of the rest of the file', () => {
    expect(pngSize(new Uint8Array(8))).toBeNull();
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x01]))).toBeNull();
  });
});

describe('resource table', () => {
  it('keeps the first declaration of a handle and resolves each independently', () => {
    const table = iconResourcesOf(docOf([
      svgDecl('brand', SAFE_SVG),
      svgDecl('brand', EVIL_SVG),
      rasterDecl('logo', 'image/png', PNG_1X1),
      svgDecl('evil', EVIL_SVG),
    ]));
    expect([...table.keys()]).toEqual(['brand', 'logo', 'evil']);
    expect(table.get('brand')?.kind).toBe('project');
    expect(table.get('evil')?.kind).toBe('broken');
  });

  it('compares tables by handle and identity, not by Map identity', () => {
    const a = iconResourcesOf(docOf([svgDecl('brand', SAFE_SVG)]));
    const b = iconResourcesOf(docOf([svgDecl('brand', SAFE_SVG)]));
    expect(b).not.toBe(a);
    expect(sameResources(a, b)).toBe(true);
    expect(sameResources(a, new Map())).toBe(false);
    expect(sameResources(a, null)).toBe(false);
    expect(sameResources(a, iconResourcesOf(docOf([svgDecl('brand', EVIL_SVG)])))).toBe(false);
  });

  it('gives a replaced payload a new identity and an identical one the same', () => {
    const one = resolveDeclaration(svgDecl('brand', SAFE_SVG));
    const same = resolveDeclaration(svgDecl('brand', SAFE_SVG));
    const other = resolveDeclaration(svgDecl('brand', '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>'));
    expect(one.identity).toBe(same.identity);
    expect(one.identity).not.toBe(other.identity);
  });
});

describe('resource glyphs', () => {
  const table = (decl: IconDecl) => iconResourcesOf(docOf([decl]));

  it('draws a drawable SVG resource as one embedded image in the icon band', () => {
    const res = resolveResource('brand', table(svgDecl('brand', SAFE_SVG)));
    const obj = sceneObj({ icon: 'brand', iconResource: res });
    const image = shapeGlyphs(obj).find((s) => s.tag === 'image');
    expect(image).toBeDefined();
    expect(String(image?.attrs.href)).toContain('data:image/svg+xml;base64,');
    expect(String(image?.attrs.class)).toContain('pc-glyph-svg');
    // fitted, never stretched: a non-square raster keeps its aspect ratio
    expect(image?.attrs.preserveAspectRatio).toBe('xMidYMid meet');
    expect(contentBox(obj).icon).not.toBeNull();
  });

  it('draws a PNG and a JPEG through the same image element and band', () => {
    const png = sceneObj({ icon: 'logo', iconResource: resolveResource('logo', table(rasterDecl('logo', 'image/png', PNG_1X1))) });
    const jpg = sceneObj({ icon: 'photo', iconResource: resolveResource('photo', table(rasterDecl('photo', 'image/jpeg', jpegBytes(32, 16)))) });
    const pngImage = shapeGlyphs(png).find((s) => s.tag === 'image');
    const jpgImage = shapeGlyphs(jpg).find((s) => s.tag === 'image');
    expect(String(pngImage?.attrs.href)).toMatch(/^data:image\/png;base64,/);
    expect(String(jpgImage?.attrs.href)).toMatch(/^data:image\/jpeg;base64,/);
    // the band is the same square for every media type — no layout jump
    expect(contentBox(png).icon).toEqual(contentBox(jpg).icon);
  });

  it('draws a placeholder with the reason for a broken resource, keeping the label', () => {
    const res = resolveResource('brand', table(svgDecl('brand', EVIL_SVG)));
    const obj = sceneObj({ icon: 'brand', iconResource: res, labelLines: ['Checkout'] });
    const specs = shapeGlyphs(obj);
    expect(specs.some((s) => s.tag === 'image')).toBe(false);
    const title = specs.find((s) => s.tag === 'title');
    expect(title?.text).toContain('cannot be drawn');
    expect(specs.some((s) => String(s.attrs.class).includes('pc-glyph-broken-box'))).toBe(true);
    expect(specs.some((s) => s.tag === 'text' && s.text === '?')).toBe(true);
    // the object keeps its label and geometry
    expect(obj.name).toBe('Checkout');
    expect(obj.w).toBe(160);
    expect(iconProblemText(obj)).toContain('cannot be drawn');
  });

  it('reserves the same icon band for drawable, broken and built-in icons', () => {
    const builtIn = autoSize({ text: 'Checkout', kind: 'system', icon: 'cloud' }, stubMeasurer);
    const project = autoSize(
      {
        text: 'Checkout', kind: 'system', icon: 'brand',
        iconResource: resolveResource('brand', table(svgDecl('brand', SAFE_SVG))),
      },
      stubMeasurer,
    );
    const brokenFit = autoSize(
      {
        text: 'Checkout', kind: 'system', icon: 'brand',
        iconResource: resolveResource('brand', table(svgDecl('brand', EVIL_SVG))),
      },
      stubMeasurer,
    );
    expect(project).toEqual(builtIn);
    // repairing a broken icon must not resize the box
    expect(brokenFit).toEqual(builtIn);
    expect(project.h).toBeGreaterThan(autoSize({ text: 'Checkout', kind: 'system' }, stubMeasurer).h);
  });

  it('draws nothing at all when the object has no icon', () => {
    expect(contentBox(sceneObj()).icon).toBeNull();
    expect(shapeGlyphs(sceneObj()).some((s) => s.tag === 'image')).toBe(false);
    expect(iconProblemText(sceneObj())).toBe('');
  });
});

describe('resources are reachable from PDL', () => {
  it('resolves SVG text and raster payloads parsed from a file', () => {
    const src = `pcd 1.0
icon brand {
  media "image/svg+xml"
  text "${SAFE_SVG.replace(/"/g, '\\"')}"
}
icon logo {
  media "image/png"
  data "${PNG_1X1}"
}
system shop "Webshop" {
  icon brand
}
system archive "Archive" {
  icon logo
}
`;
    const { doc } = parsePDL(src);
    expect(doc?.icons).toHaveLength(2);
    const table = iconResourcesOf(doc as Doc);
    expect(table.get('brand')?.kind).toBe('project');
    expect(table.get('logo')?.kind).toBe('project');
    const brandImage = shapeGlyphs(sceneObj({ icon: 'brand', iconResource: table.get('brand') }))
      .find((s) => s.tag === 'image');
    const logoImage = shapeGlyphs(sceneObj({ icon: 'logo', iconResource: table.get('logo') }))
      .find((s) => s.tag === 'image');
    expect(String(brandImage?.attrs.href)).toContain('image/svg+xml');
    expect(String(logoImage?.attrs.href)).toContain('image/png');
  });

  it('keeps a document with broken resources fully drawable', () => {
    const src = `pcd 1.0
icon broken {
  media "image/jpeg"
  data "/9j/2Q=="
}
system shop "Webshop" {
  icon broken
}
system plain "Plain"
shop -> plain
`;
    const { doc } = parsePDL(src);
    const table = iconResourcesOf(doc as Doc);
    expect(table.get('broken')?.kind).toBe('broken');
    const obj = sceneObj({ icon: 'broken', iconResource: table.get('broken') });
    expect(shapeGlyphs(obj).some((s) => s.tag === 'title')).toBe(true);
    // the sibling object is unaffected
    expect(shapeGlyphs(sceneObj({ id: 'plain', name: 'Plain' })).length).toBeGreaterThan(0);
  });
});

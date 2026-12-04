// SPDX-License-Identifier: GPL-3.0-only
// Resource span derivation (FILE-FORMAT §3.1): the code view folds a resource by
// the range these spans name, and its folded summary reports the media type and
// payload size that come from the same lexer pass.
import { describe, expect, it } from 'vitest';
import { formatByteSize, resourceSpans, resourceSummary, spanAtLine } from './resourceSpans';

const SVG_3LINES = '<svg xmlns="http://www.w3.org/2000/svg">\n  <path d="M0 0h10v10z"/>\n</svg>';
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/gH/rKkHAAAAAElFTkSuQmCC';

const DOC = `pcd 1.0

system shop "Webshop" {
  icon brand
}

icon brand {
  label "Company mark"
  media "image/svg+xml"
  text "<svg xmlns=\\"http://www.w3.org/2000/svg\\">"
  text "  <path d=\\"M0 0h10v10z\\"/>"
  text "</svg>"
}

icon shot {
  media "image/png"
  data "${PNG_1PX}"
}

icon empty {
  media "image/svg+xml"
}
`;

/** Slice the text by a span's fold range — what a folded block hides. */
const hidden = (text: string, from: number, to: number): string => text.slice(from, to);

describe('resourceSpans', () => {
  it('names one span per complete declaration, with its lines', () => {
    const spans = resourceSpans(DOC);
    expect(spans.map((s) => [s.id, s.from, s.to, s.complete])).toEqual([
      ['brand', 7, 13, true],
      ['shot', 15, 18, true],
      ['empty', 20, 22, true],
    ]);
  });

  it('reports the payload form, media type and decoded size', () => {
    const [brand, shot, empty] = resourceSpans(DOC);
    expect(brand).toMatchObject({ media: 'image/svg+xml', payload: 'svg', payloadLines: 3 });
    // The payload bytes are the joined source, not the sum of the three lines.
    expect(brand?.bytes).toBe(new TextEncoder().encode(SVG_3LINES).length);
    expect(shot).toMatchObject({ media: 'image/png', payload: 'base64', payloadLines: 1 });
    expect(shot?.bytes).toBe(69); // the 1×1 PNG decodes to 69 bytes
    expect(empty).toMatchObject({ payload: 'none', bytes: 0, payloadLines: 0 });
  });

  it('folds exactly the body: the header and closing brace stay visible', () => {
    const text = DOC;
    const brand = resourceSpans(text)[0];
    expect(brand).toBeDefined();
    const body = hidden(text, brand!.foldFrom, brand!.foldTo);
    expect(body).toContain('label "Company mark"');
    expect(body).toContain('image/svg+xml');
    expect(body.trimEnd().endsWith('</svg>"')).toBe(true);
    // The header line and the closing brace are outside the folded range.
    expect(text.slice(0, brand!.foldFrom).endsWith('icon brand {')).toBe(true);
    expect(text.slice(brand!.foldTo, brand!.foldTo + 1)).toBe('}');
  });

  it('covers a brace or an arrow inside a payload without ending the block early', () => {
    const tricky = `pcd 1.0

icon odd {
  media "image/svg+xml"
  text "<svg>{ } <- -> <!-- } --></svg>"
}
`;
    const [span] = resourceSpans(tricky);
    expect(span).toMatchObject({ id: 'odd', from: 3, to: 6, complete: true, payload: 'svg' });
    expect(hidden(tricky, span!.foldFrom, span!.foldTo)).toContain('<!-- } -->');
  });

  it('keeps a truncated block, marked incomplete and unfoldable', () => {
    const broken = 'pcd 1.0\n\nicon half {\n  media "image/png"\n';
    const [span] = resourceSpans(broken);
    expect(span).toMatchObject({ id: 'half', from: 3, complete: false });
    expect(span!.foldFrom).toBe(span!.foldTo);
  });

  it('finds nothing in a document without resources or in a non-declaration', () => {
    expect(resourceSpans('pcd 1.0\n\nsystem a "A"\n')).toEqual([]);
    // `icon brand` as an object attribute is a reference, not a declaration.
    expect(resourceSpans('pcd 1.0\n\nsystem a "A" {\n  icon brand\n}\n')).toEqual([]);
  });

  it('gives a one-line block nothing to fold but still its size', () => {
    const oneLine = `pcd 1.0\n\nicon tiny { media "image/png" data "${PNG_1PX}" }\n`;
    const [span] = resourceSpans(oneLine);
    expect(span).toMatchObject({ id: 'tiny', from: 3, to: 3, complete: true });
    expect(span?.bytes).toBe(69);
    expect(span!.foldTo).toBeGreaterThan(span!.foldFrom); // same line, but a real range
  });
});

describe('spanAtLine', () => {
  it('finds the declaration by its header line and ignores truncated ones', () => {
    const spans = resourceSpans(DOC);
    expect(spanAtLine(spans, 7)?.id).toBe('brand');
    expect(spanAtLine(spans, 8)).toBeNull(); // a body line is not a header
    const broken = resourceSpans('pcd 1.0\n\nicon half {\n');
    expect(spanAtLine(broken, 3)).toBeNull();
  });
});

describe('resourceSummary', () => {
  it('states the media type, size and payload form instead of the payload', () => {
    const [brand, shot, empty] = resourceSpans(DOC);
    expect(resourceSummary(brand!)).toBe(`image/svg+xml · ${formatByteSize(brand!.bytes)} · 3 lines`);
    expect(resourceSummary(shot!)).toBe('image/png · 69 B · 1 line');
    expect(resourceSummary(empty!)).toBe('image/svg+xml · no payload');
    for (const span of [brand!, shot!, empty!]) {
      expect(resourceSummary(span)).not.toContain('svg xmlns'); // no payload content
      expect(resourceSummary(span)).not.toContain(PNG_1PX);
    }
  });

  it('says "no media" when the required line is missing', () => {
    const [span] = resourceSpans('pcd 1.0\n\nicon nameless {\n  text "<svg/>"\n}\n');
    expect(resourceSummary(span!)).toBe('no media · 6 B · 1 line');
  });
});

describe('formatByteSize', () => {
  it('reads as bytes below 1 KiB and KiB above', () => {
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(1023)).toBe('1023 B');
    expect(formatByteSize(1024)).toBe('1.0 KiB');
    expect(formatByteSize(1536)).toBe('1.5 KiB');
    expect(formatByteSize(64 * 1024)).toBe('64 KiB');
  });
});

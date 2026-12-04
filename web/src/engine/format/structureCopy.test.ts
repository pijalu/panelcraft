// SPDX-License-Identifier: GPL-3.0-only
// Structure-only copy (Goal 8): the copy is the shared printer's output for the
// same document with the resource section emptied, so these tests compare against
// `printDoc` rather than against a hand-written string — a second serializer is
// exactly what this feature must not become.
import { describe, expect, it } from 'vitest';
import { parsePDL } from './parser';
import { printDoc } from './printer';
import { printStructure, structureCopy } from './structureCopy';

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/gH/rKkHAAAAAElFTkSuQmCC';

const DOC = `pcd 1.0

system shop "Webshop" {
  icon brand
}

person shopper "Shopper"

shop -> shopper as L1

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
`;

/** Parse without asserting, so a refusal test can look at the diagnostics. */
const parsed = (text: string): NonNullable<ReturnType<typeof parsePDL>['doc']> => {
  const doc = parsePDL(text).doc;
  if (doc === null) throw new Error('fixture must parse');
  return doc;
};

describe('printStructure', () => {
  it('is the canonical print of the same document without its resources', () => {
    const doc = parsed(DOC);
    expect(printStructure(doc)).toBe(printDoc({ ...doc, icons: [] }));
    expect(printStructure(doc)).not.toContain('icon brand {');
    expect(printStructure(doc)).not.toContain(PNG_1PX);
    expect(printStructure(doc)).not.toContain('image/svg+xml');
  });

  it('keeps object icon references, styles, links and comments', () => {
    const text = printStructure(parsed(DOC));
    expect(text).toContain('system shop "Webshop" {\n  icon brand\n}');
    expect(text).toContain('shop -> shopper as L1');
  });

  it('keeps a reference whose resource is missing (only the payload section goes)', () => {
    const doc = parsed('pcd 1.0\n\nsystem shop "Webshop" {\n  icon ghost\n}\n');
    const text = printStructure(doc);
    expect(text).toContain('icon ghost');
    expect(text).toBe(printDoc(doc)); // nothing to omit
  });

  it('leaves an inherited style icon alone', () => {
    const source = `pcd 1.0

system shop "Webshop" {
  style {
    icon brand
  }
}

icon brand {
  media "image/svg+xml"
  text "<svg/>"
}
`;
    const text = printStructure(parsed(source));
    expect(text).toContain('icon brand');
    expect(text).not.toContain('media "image/svg+xml"');
  });
});

describe('structureCopy', () => {
  it('copies the structure of a clean buffer', () => {
    const result = structureCopy(DOC);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe(printStructure(parsed(DOC)));
  });

  it('refuses text that does not parse, naming the first diagnostic', () => {
    const result = structureCopy('pcd 1.0\n\nsystem\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unparseable');
    expect(result.message).toMatch(/^E\d+ at \d+:\d+: /);
  });

  it('refuses a resource with a missing payload and names its error', () => {
    const result = structureCopy(`pcd 1.0

icon broken {
  media "image/svg+xml"
}
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unparseable');
    expect(result.message).toContain('E121');
  });

  it('does not refuse a warning-only buffer (unknown icon handle)', () => {
    const result = structureCopy('pcd 1.0\n\nsystem shop "Webshop" {\n  icon ghost\n}\n');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toContain('icon ghost');
  });

  it('produces text this code base parses back to the same document', () => {
    const result = structureCopy(DOC);
    if (!result.ok) throw new Error('expected a structure copy');
    const again = parsePDL(result.text);
    expect(again.doc).not.toBeNull();
    expect(again.doc?.icons).toEqual([]);
    expect(printDoc(again.doc!)).toBe(result.text); // canonical, not a fragment
    expect(again.doc?.objects.map((o) => o.id)).toEqual(parsed(DOC).objects.map((o) => o.id));
  });

  it('keeps every other section byte-identical to a normal print', () => {
    const normal = printDoc(parsed(DOC));
    const result = structureCopy(DOC);
    if (!result.ok) throw new Error('expected a structure copy');
    const head = normal.slice(0, normal.indexOf('\nicon brand {'));
    expect(result.text.startsWith(head)).toBe(true); // everything before the section
  });
});

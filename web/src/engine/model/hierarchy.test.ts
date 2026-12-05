// SPDX-License-Identifier: GPL-3.0-only
// Sub-diagram rules (FILE-FORMAT §3.2, §3.3). A child always travels inside the
// document that owns it, so every rule here reads one document tree: no rule can
// depend on a file that might be missing, moved or edited behind the owner's back.
import { describe, expect, it } from 'vitest';
import { parsePDL } from '../format/parser';
import { printDoc } from '../format/printer';
import type { Diagnostic } from '../format/diagnostics';
import type { Doc } from './types';
import { validateDoc, type ImportSource } from './validate';
import {
  EMBED_MAX_DEPTH, EMBED_MAX_NODES, SOURCE_MAX_DOC_BYTES, SOURCE_MAX_OBJECT_LINES,
  blankSubdiagram, freeSubdiagramPath, resolveDrilldown,
} from './hierarchy';

const parse = (src: string): Doc => {
  const res = parsePDL(`pcd 1.0\n${src}\n`);
  if (res.doc === null) throw new Error(`parse failed: ${JSON.stringify(res.diagnostics)}`);
  return res.doc;
};

const codes = (diags: Diagnostic[]): string[] => diags.map((d) => d.code);

/** Only the sub-diagram and source rules; a fixture's lone objects also warn as orphans. */
const subDiagramCodes = (diags: Diagnostic[]): string[] =>
  codes(diags).filter((c) => ['P211', 'P213', 'P217', 'P218', 'P219', 'P220'].includes(c));

/** No workspace probe: a sub-diagram never needs to read another file. */
const noFiles: ImportSource = {
  classify: () => ({ kind: 'missing' }),
  importsOf: () => [],
  read: () => null,
};

describe('resolveDrilldown', () => {
  it('resolves a sibling path from the declaring file', () => {
    expect(resolveDrilldown('systems/shop.pcd', '../containers/shop.pcd'))
      .toEqual({ ok: true, path: 'containers/shop.pcd' });
  });

  it('resolves a nested path relative to the file', () => {
    expect(resolveDrilldown('systems/shop.pcd', 'children/api.pcd'))
      .toEqual({ ok: true, path: 'systems/children/api.pcd' });
  });

  it('rejects escapes, absolute paths and backslashes (P213)', () => {
    expect(resolveDrilldown('a.pcd', '../outside.pcd')).toEqual({ ok: false, problem: 'escape' });
    expect(resolveDrilldown('a.pcd', '/etc/x.pcd')).toEqual({ ok: false, problem: 'escape' });
    expect(resolveDrilldown('a.pcd', 'dir\\x.pcd')).toEqual({ ok: false, problem: 'escape' });
  });

  it('rejects a non-.pcd target (P213)', () => {
    expect(resolveDrilldown('a.pcd', 'notes.md')).toEqual({ ok: false, problem: 'not-pcd' });
  });
});

describe('drilldown round-trip', () => {
  it('rejects a legacy view id on a drilldown with E118', () => {
    const res = parsePDL('pcd 1.0\nsystem shop "Shop" {\n  drilldown "containers.pcd" view containers\n}\n');
    expect(res.doc).toBeNull();
    expect(res.diagnostics[0]?.code).toBe('E118');
  });

  it('prints the embedded child, then source, and re-parses unchanged', () => {
    const doc = parse(`system shop "Shop" {
  source {
    text "x"
    language "go"
  }
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    container api "API"
  }
}`);
    const text = printDoc(doc);
    expect(text).toContain('drilldown embedded "containers/shop.pcd" {');
    expect(text.indexOf('container api "API"')).toBeLessThan(text.indexOf('source {'));
    expect(printDoc(parsePDL(text).doc!)).toBe(text);
  });

  it('keeps blank and quoted source lines verbatim', () => {
    const doc = parse(`component c "C" {
  source {
    text ""
    text "say \\"hi\\""
    text "  and a literal tab:\tend"
  }
}`);
    expect(doc.objects[0]?.source).toEqual({
      lines: ['', 'say "hi"', '  and a literal tab:\tend'],
    });
    const again = parsePDL(printDoc(doc)).doc;
    expect(again?.objects[0]?.source).toEqual(doc.objects[0]?.source);
  });
});

describe('sub-diagram validation', () => {
  it('accepts one child per owner, whatever kind the owner is', () => {
    const doc = parse(`person analyst "Analyst" {
  drilldown embedded "detail/analyst.pcd" {
    pcd 1.0
    component notes "Notes"
  }
}
system shop "Shop" {
  drilldown embedded "detail/shop.pcd" {
    pcd 1.0
    level container
    container api "API"
  }
}`);
    expect(subDiagramCodes(validateDoc(doc, { file: 'shop.pcd', imports: noFiles }))).toEqual([]);
  });

  it('accepts a child that declares no level at all', () => {
    const doc = parse(`system shop "Shop" {
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    container api "API"
  }
}`);
    expect(subDiagramCodes(validateDoc(doc, { file: 'shop.pcd', imports: noFiles }))).toEqual([]);
  });

  it('reports two objects claiming the same child (P211)', () => {
    const doc = parse(`system a "A" {
  drilldown embedded "child.pcd" {
    pcd 1.0
  }
}
system b "B" {
  drilldown embedded "child.pcd" {
    pcd 1.0
  }
}`);
    expect(codes(validateDoc(doc, { file: 'shop.pcd', imports: noFiles }))).toContain('P211');
  });

  it('reports an escaping or non-pcd child path (P213)', () => {
    expect(codes(validateDoc(parse('system s "S" {\n  drilldown embedded "../out.pcd" {\n    pcd 1.0\n  }\n}'))))
      .toContain('P213');
    expect(codes(validateDoc(parse('system s "S" {\n  drilldown embedded "notes.md" {\n    pcd 1.0\n  }\n}'))))
      .toContain('P213');
  });

  it('reports the same child embedded under two different parents (P219)', () => {
    const doc = parse(`system a "A" {
  drilldown embedded "a.pcd" {
    pcd 1.0
    container inner "Inner" {
      drilldown embedded "shared.pcd" {
        pcd 1.0
      }
    }
  }
}
system b "B" {
  drilldown embedded "b.pcd" {
    pcd 1.0
    container inner "Inner" {
      drilldown embedded "shared.pcd" {
        pcd 1.0
      }
    }
  }
}`);
    expect(codes(validateDoc(doc, { file: 'root.pcd', imports: noFiles }))).toContain('P219');
  });

  it('reports a child that embeds the document it came from (P220)', () => {
    const doc = parse(`system shop "Shop" {
  drilldown embedded "child.pcd" {
    pcd 1.0
    system inner "Inner" {
      drilldown embedded "shop.pcd" {
        pcd 1.0
      }
    }
  }
}`);
    const diags = validateDoc(doc, { file: 'shop.pcd', imports: noFiles });
    expect(codes(diags)).toContain('P220');
    expect(diags.find((d) => d.code === 'P220')?.message).toContain('shop.pcd → child.pcd → shop.pcd');
  });

  it('reports a document tree with too many embedded children (P218)', () => {
    const owners = Array.from({ length: EMBED_MAX_NODES + 1 }, (_, i) => `system s${i} "S${i}" {
  drilldown embedded "c${i}.pcd" {
    pcd 1.0
  }
}`).join('\n');
    const diags = codes(validateDoc(parse(owners), { file: 'root.pcd', imports: noFiles }));
    expect(diags).toContain('P218');
    expect(EMBED_MAX_DEPTH).toBe(8);
  });
});

describe('source limits (P217)', () => {
  it('reports a single object over the line limit', () => {
    const lines = Array.from({ length: SOURCE_MAX_OBJECT_LINES + 1 }, () => 'text "x"').join('\n    ');
    const doc = parse(`container c "C" {\n  source {\n    ${lines}\n  }\n}`);
    expect(codes(validateDoc(doc))).toContain('P217');
  });

  it('reports a document over the byte limit', () => {
    const big = 'x'.repeat(60000);
    const chunk = `container c%d "C%d" {\n  source {\n    text "${big}"\n  }\n}`;
    const src = [0, 1, 2, 3, 4].map((i) => chunk.replaceAll('%d', String(i))).join('\n');
    const doc = parse(src);
    const hit = validateDoc(doc).filter((d) => d.code === 'P217' && d.message.includes('per document'));
    expect(hit).toHaveLength(1);
    expect(SOURCE_MAX_DOC_BYTES).toBe(262144);
  });
});

describe('authoring a new sub-diagram', () => {
  it('derives the logical path from the owner id', () => {
    const doc = parse('container api "API"\ncontainer db "DB"');
    expect(freeSubdiagramPath(doc, 'systems/shop.pcd', 'api')).toBe('api.pcd');
    expect(resolveDrilldown('systems/shop.pcd', 'api.pcd'))
      .toEqual({ ok: true, path: 'systems/api.pcd' });
  });

  it('steps aside from a path a sibling already claims', () => {
    const doc = parse(`container api "API" {
  drilldown embedded "api.pcd" {
    pcd 1.0
  }
}
container other "Other"`);
    expect(freeSubdiagramPath(doc, 'shop.pcd', 'api')).toBe('api-2.pcd');
  });

  it('steps aside from a path taken deeper in the tree', () => {
    // The nested child resolves `api.pcd` next to the root, so a second owner of
    // the same name would make the document report itself (P219).
    const doc = parse(`system front "Front" {
  drilldown embedded "front.pcd" {
    pcd 1.0
    container api "API" {
      drilldown embedded "api.pcd" {
        pcd 1.0
      }
    }
  }
}
container api "API"`);
    expect(freeSubdiagramPath(doc, 'shop.pcd', 'api')).toBe('api-2.pcd');
  });

  it('steps aside from the path of the file that would hold it', () => {
    // A step in the breadcrumb trail is identified by its path, so a child named
    // like the file it lives in could not be walked back to.
    const doc = parse('system shop "Webshop"');
    expect(freeSubdiagramPath(doc, 'shop.pcd', 'shop')).toBe('shop-2.pcd');
    // The same holds when the file sits in a folder: the resolved path is what counts.
    expect(freeSubdiagramPath(doc, 'sales/shop.pcd', 'shop')).toBe('shop-2.pcd');
  });

  it('starts a child from a blank document that validates and round-trips', () => {
    const doc = parse('container api "Checkout API"');
    const owner = doc.objects[0]!;
    const child = blankSubdiagram(owner);
    expect(child.objects).toEqual([]);
    expect(child.title).toBe('Checkout API');
    // The block the owner carries prints and parses back to the same drawing.
    const withChild: Doc = {
      ...doc,
      objects: [{ ...owner, drilldown: { path: 'api.pcd', doc: child } }],
    };
    const written = parsePDL(printDoc(withChild)).doc;
    if (written === null) throw new Error('round-trip failed');
    const carried = written.objects[0]?.drilldown?.doc;
    expect(carried?.title).toBe('Checkout API');
    expect(carried?.objects).toEqual([]);
    // A child nobody has drawn in yet reports no hierarchy problem, and the
    // owner keeps every kind — a container is where the rule was doubted.
    expect(subDiagramCodes(validateDoc(written, { file: 'shop.pcd', imports: noFiles }))).toEqual([]);
  });
});
